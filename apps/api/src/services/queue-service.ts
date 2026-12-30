import { and, eq, inArray } from 'drizzle-orm';
import type {
  ExternalRoster,
  ManagementMetrics,
  QueueMode,
  QueueSnapshot,
  StaffRole,
  TicketStatus,
  TicketView,
  TriagePriority,
} from '@turnera/shared';
import type { CheckInInput } from '@turnera/shared';
import { randomInt } from 'node:crypto';
import type { Database } from '../db/client.js';
import type { AppConfig } from '../config.js';
import type { RealtimeHub } from '../realtime/hub.js';
import { AppError, conflict, notFound } from '../errors.js';
import { logger } from '../logger.js';
import { nextCallStep, type CallPolicy } from '../core/guardia-calls.js';
import { callOrder, nearFront, nextCallable } from '../core/ordering.js';
import { absencePolicy, transition } from '../core/ticket-machine.js';
import { durationStats, estimateQueue } from '../core/eta.js';
import { attendedDurationsSeconds, computeMetrics } from '../core/metrics.js';
import { reconcileTicket } from '../core/reconcile.js';
import { efectores, resources, services, tickets, type TicketRow } from '../db/schema.js';
import {
  claimCallStep,
  claimGetReady,
  getEfector,
  getService,
  getTicketByCode,
  getTicketById,
  getTicketRow,
  insertEvent,
  insertTicket,
  listActiveTickets,
  listAllTickets,
  listResources,
  listServices,
  listUnansweredGuardiaCalls,
  recentAttendedForService,
  searchTickets,
  ticketsInRange,
  toTicketView,
  updateTicket,
  type QueueScope,
  type TicketRowWithNames,
} from '../repositories/tickets.js';
import type { NotificationService } from './notifications.js';

export interface Actor {
  id: string;
  role: StaffRole | 'patient' | 'system';
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(mode: QueueMode): string {
  const prefix = mode === 'guardia' ? 'G' : 'T';
  let suffix = '';
  for (let index = 0; index < 4; index += 1) {
    suffix += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return `${prefix}-${suffix}`;
}

/** Forgets the current call, so its repeats and escalation never fire later. */
const CLEARED_CALL = {
  callCycleAt: null,
  lastCallAt: null,
  repeatCount: 0,
  escalatedAt: null,
  callDestination: null,
} satisfies Partial<TicketRow>;

/**
 * Starts a call cycle. Calling again an already called patient restarts the
 * repeats but keeps `calledAt`, which wait metrics and the ETA are based on.
 */
function callPatch(
  row: TicketRowWithNames,
  now: Date,
  graceSeconds: number,
  resourceId: string | null,
  destinationLabel: string | undefined,
): Partial<TicketRow> {
  const recall = row.status === 'called';
  const grace = new Date(now.getTime() + graceSeconds * 1000);
  return {
    status: 'called',
    calledAt: recall && row.calledAt ? row.calledAt : now,
    attentionStartedAt: null,
    closedAt: null,
    callCount: row.callCount + 1,
    resourceId: resourceId ?? row.resourceId,
    graceUntil: recall && row.graceUntil && row.graceUntil > grace ? row.graceUntil : grace,
    ...CLEARED_CALL,
    callCycleAt: now,
    lastCallAt: now,
    callDestination: destinationLabel ?? (recall && !resourceId ? row.callDestination : null),
  };
}

export class QueueService {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly db: Database,
    private readonly hub: RealtimeHub,
    private readonly notifications: NotificationService,
    private readonly config: AppConfig,
  ) {}

  private scope(tenantId: string, efectorId: string): QueueScope {
    return { tenantId, efectorId };
  }

  private async requireEfector(tenantId: string, efectorId: string) {
    const efector = await getEfector(this.db, this.scope(tenantId, efectorId));
    if (!efector) throw notFound('efector');
    return efector;
  }

  private async requireService(tenantId: string, efectorId: string, serviceId: string) {
    const service = await getService(this.db, this.scope(tenantId, efectorId), serviceId);
    if (!service) throw notFound('service');
    return service;
  }

  private publishQueue(ticket: TicketView): void {
    this.hub.publish(
      ticket.tenantId,
      ticket.efectorId,
      'queue.updated',
      { serviceId: ticket.serviceId, ticketId: ticket.id, status: ticket.status },
      ticket.serviceId,
    );
    this.hub.publish(ticket.tenantId, ticket.efectorId, 'ticket.updated', {
      ticketId: ticket.id,
      status: ticket.status,
    });
  }

  /**
   * Warns opted-in patients who are now near the front. Runs after the response:
   * staff must not wait on messages meant for other patients.
   */
  private queueGetReady(tenantId: string, efectorId: string, serviceId: string): void {
    const task = this.notifyNearFront(tenantId, efectorId, serviceId)
      .catch((error: unknown) => {
        logger.error('get_ready_failed', {
          efectorId,
          serviceId,
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => this.pending.delete(task));
    this.pending.add(task);
  }

  private async notifyNearFront(
    tenantId: string,
    efectorId: string,
    serviceId: string,
  ): Promise<void> {
    const scope = this.scope(tenantId, efectorId);
    const rows = await listActiveTickets(this.db, { ...scope, serviceId });
    // Scheduled only: guardia patients are already told to stay nearby.
    const near = nearFront(
      'scheduled',
      rows.filter((row) => row.mode === 'scheduled'),
    );
    await Promise.all(
      near
        .filter((row) => row.remoteWaiting)
        .map(async (row) => {
          if (!(await claimGetReady(this.db, scope, row.id))) return;
          await this.notifications.notifyStage(toTicketView(row), 'get_ready');
        }),
    );
  }

  /**
   * Repeats unanswered guardia calls and escalates them to staff. All state is in
   * the tickets, so a restarted API picks up where the previous one stopped.
   */
  async sweepGuardiaCalls(now = new Date()): Promise<{ repeated: number; escalated: number }> {
    const sweep = this.advanceGuardiaCalls(now);
    const settled = sweep.then(
      () => undefined,
      () => undefined,
    );
    this.pending.add(settled);
    try {
      return await sweep;
    } finally {
      this.pending.delete(settled);
    }
  }

  private async advanceGuardiaCalls(now: Date) {
    const policy: CallPolicy = {
      repeatSeconds: this.config.GUARDIA_REPEAT_SECONDS,
      maxRepeats: this.config.GUARDIA_MAX_REPEATS,
    };
    const dueBefore = new Date(now.getTime() - policy.repeatSeconds * 1000);
    const rows = await listUnansweredGuardiaCalls(this.db, dueBefore);
    const steps = await Promise.all(
      rows.map((row) =>
        // One failing ticket must not hold back the other patients.
        this.advanceGuardiaCall(row, now, policy).catch((error: unknown) => {
          logger.error('guardia_call_step_failed', {
            ticketId: row.id,
            error: error instanceof Error ? error.message : String(error),
          });
          return 'wait' as const;
        }),
      ),
    );
    return {
      repeated: steps.filter((step) => step === 'repeat').length,
      escalated: steps.filter((step) => step === 'escalate').length,
    };
  }

  private async advanceGuardiaCall(row: TicketRowWithNames, now: Date, policy: CallPolicy) {
    const step = nextCallStep(row, now, policy);
    if (step.type === 'wait') return 'wait';
    const repeatCount = step.type === 'repeat' ? step.repeatCount : null;
    if (!(await claimCallStep(this.db, row, repeatCount, now))) return 'wait';

    const fresh = await getTicketRow(this.db, this.scope(row.tenantId, row.efectorId), row.id);
    if (!fresh) return 'wait';
    const view = toTicketView(fresh);
    const system: Actor = { id: 'system', role: 'system' };
    this.publishQueue(view);

    if (step.type === 'escalate') {
      // No service filter: whoever is on duty may be looking at another queue.
      this.hub.publish(view.tenantId, view.efectorId, 'ticket.escalated', {
        ticketId: view.id,
        code: view.code,
        serviceId: view.serviceId,
        serviceName: row.serviceName,
      });
      await this.audit(view, 'call_escalated', system, 'called', 'called', {
        repeats: row.repeatCount,
      });
      return 'escalate';
    }

    await this.audit(view, 'call_repeated', system, 'called', 'called', { repeatCount });
    // Staff may have started attention since the claim.
    if (view.status === 'called') {
      await this.notifications.notifyStage(view, 'repeat', { destination: fresh.callDestination });
    }
    return 'repeat';
  }

  /** Resolves once background notifications are done; used on shutdown. */
  async drain(): Promise<void> {
    await Promise.all(this.pending);
  }

  private async audit(
    ticket: TicketView,
    type: string,
    actor: Actor,
    fromStatus: TicketStatus | null,
    toStatus: TicketStatus | null,
    payload?: Record<string, unknown>,
  ) {
    await insertEvent(this.db, {
      tenantId: ticket.tenantId,
      efectorId: ticket.efectorId,
      ticketId: ticket.id,
      type,
      actorId: actor.id,
      actorRole: actor.role,
      fromStatus,
      toStatus,
      payload: payload ?? null,
    });
  }

  async listEfectores(tenantId: string) {
    return this.db
      .select()
      .from(efectores)
      .where(eq(efectores.tenantId, tenantId))
      .orderBy(efectores.name);
  }

  async listServices(tenantId: string, efectorId: string) {
    await this.requireEfector(tenantId, efectorId);
    return listServices(this.db, this.scope(tenantId, efectorId));
  }

  async listResources(tenantId: string, efectorId: string) {
    await this.requireEfector(tenantId, efectorId);
    return listResources(this.db, this.scope(tenantId, efectorId));
  }

  async checkIn(tenantId: string, input: CheckInInput, actor: Actor): Promise<TicketView> {
    await this.requireEfector(tenantId, input.efectorId);
    const service = await this.requireService(tenantId, input.efectorId, input.serviceId);
    const scope = this.scope(tenantId, input.efectorId);

    if (input.code) {
      const existing = await getTicketByCode(this.db, scope, input.code);
      if (!existing) throw new AppError(404, 'UNKNOWN_CODE', 'ticket code not found');
      if (existing.serviceId !== input.serviceId) {
        throw conflict('SERVICE_MISMATCH', 'ticket belongs to a different service');
      }
      if (existing.status === 'attended' || existing.status === 'absent') {
        throw conflict('TICKET_CLOSED', 'ticket is already closed');
      }
      if (existing.checkedInAt) return toTicketView(existing);

      const patch: Partial<TicketRow> = {
        checkedInAt: new Date(),
        remoteWaiting: Boolean(
          input.contactPhone || input.companionPhone || input.contactChannel === 'web',
        ),
      };
      if (input.contactPhone) patch.contactPhone = input.contactPhone;
      if (input.companionPhone) patch.companionPhone = input.companionPhone;
      if (input.contactChannel) patch.contactChannel = input.contactChannel;

      const updated = await updateTicket(this.db, scope, existing.id, patch);
      if (!updated) throw notFound('ticket');
      const fresh = await getTicketRow(this.db, scope, existing.id);
      if (!fresh) throw notFound('ticket');
      const view = await this.viewWithEta(fresh);
      await this.audit(view, 'check_in', actor, existing.status, existing.status, { via: 'code' });
      this.publishQueue(view);
      if (view.remoteWaiting) {
        await this.notifications.notifyStage(view, 'estimate', {
          graceMinutes: Math.round(service.defaultGraceSeconds / 60),
        });
      }
      this.queueGetReady(tenantId, input.efectorId, input.serviceId);
      return view;
    }

    const now = new Date();
    const scheduledAt = input.scheduledAt
      ? new Date(input.scheduledAt)
      : service.mode === 'scheduled'
        ? now
        : null;
    const priority = (input.priority as TriagePriority | undefined) ?? null;
    if (priority !== null && (priority < 1 || priority > 5)) {
      throw new AppError(400, 'INVALID_PRIORITY', 'priority must be between 1 and 5');
    }

    let created: Awaited<ReturnType<typeof insertTicket>> | null = null;
    for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
      try {
        created = await insertTicket(this.db, {
          tenantId,
          efectorId: input.efectorId,
          serviceId: input.serviceId,
          mode: service.mode,
          status: 'waiting',
          code: randomCode(service.mode),
          patientName: input.patientName ?? null,
          patientDocument: input.patientDocument ?? null,
          patientAlias: input.patientAlias ?? null,
          contactPhone: input.contactPhone ?? null,
          companionPhone: input.companionPhone ?? null,
          contactChannel: input.contactChannel ?? null,
          priority,
          scheduledAt,
          checkedInAt: now,
          remoteWaiting: Boolean(
            input.contactPhone || input.companionPhone || input.contactChannel === 'web',
          ),
        });
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== '23505' || attempt === 4) throw error;
      }
    }
    if (!created) throw conflict('CODE_COLLISION', 'could not allocate a ticket code');

    const row = await getTicketRow(this.db, scope, created.id);
    if (!row) throw notFound('ticket');
    const view = await this.viewWithEta(row);
    await this.audit(view, 'check_in', actor, null, 'waiting', {
      mode: service.mode,
      priority,
    });
    this.publishQueue(view);
    if (view.remoteWaiting) {
      await this.notifications.notifyStage(view, 'estimate', {
        graceMinutes: Math.round(service.defaultGraceSeconds / 60),
      });
    }
    this.queueGetReady(tenantId, input.efectorId, input.serviceId);
    return view;
  }

  async search(tenantId: string, efectorId: string, query: string): Promise<TicketView[]> {
    await this.requireEfector(tenantId, efectorId);
    const rows = await searchTickets(this.db, this.scope(tenantId, efectorId), query);
    return Promise.all(rows.map((row) => this.viewWithEta(row)));
  }

  async getQueue(tenantId: string, efectorId: string, serviceId: string): Promise<QueueSnapshot> {
    const service = await this.requireService(tenantId, efectorId, serviceId);
    const rows = await listActiveTickets(this.db, { tenantId, efectorId, serviceId });
    const stats = await this.statsForService(tenantId, efectorId, serviceId);
    const waiting = callOrder(
      service.mode,
      rows.filter((row) => row.status === 'waiting'),
    );
    const etaByTicket = estimateQueue(
      waiting.map((row) => ({ id: row.id, scheduledAt: row.scheduledAt })),
      stats,
      new Date(),
    );
    const views = rows.map((row) => toTicketView(row, etaByTicket.get(row.id) ?? null));
    // Present the queue in call order: whoever is next must be at the top so a
    // single tap on "llamar" matches what the console shows.
    const orderIndex = new Map(waiting.map((row, index) => [row.id, index]));
    const statusRank = (status: TicketStatus) =>
      status === 'in_attention' ? 0 : status === 'called' ? 1 : 2;
    views.sort((a, b) => {
      const byStatus = statusRank(a.status) - statusRank(b.status);
      if (byStatus !== 0) return byStatus;
      if (a.status === 'waiting' && b.status === 'waiting') {
        return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0);
      }
      return a.createdAt.localeCompare(b.createdAt);
    });
    const oldest = rows
      .filter((row) => row.status === 'waiting' && row.checkedInAt)
      .map((row) => row.checkedInAt!.getTime())
      .sort((a, b) => a - b)[0];

    return {
      efectorId,
      serviceId,
      mode: service.mode,
      waitingCount: views.filter((view) => view.status === 'waiting').length,
      oldestWaitingSince: oldest ? new Date(oldest).toISOString() : null,
      tickets: views,
    };
  }

  async callNext(
    tenantId: string,
    input: {
      efectorId: string;
      serviceId: string;
      resourceId?: string;
      destinationLabel?: string;
    },
    actor: Actor,
  ): Promise<TicketView> {
    const service = await this.requireService(tenantId, input.efectorId, input.serviceId);
    const resource = await this.validateResource(tenantId, input.efectorId, input.resourceId);
    const rows = await listActiveTickets(this.db, {
      tenantId,
      efectorId: input.efectorId,
      serviceId: input.serviceId,
    });
    const next = nextCallable(service.mode, rows);
    if (!next) throw conflict('NO_WAITING_TICKET', 'there is no callable ticket');

    const result = transition({ mode: service.mode, status: next.status, action: 'call' });
    if (!result.ok) throw conflict(result.code, result.message);

    const now = new Date();
    const updated = await updateTicket(
      this.db,
      this.scope(tenantId, input.efectorId),
      next.id,
      callPatch(
        next,
        now,
        service.defaultGraceSeconds,
        resource?.id ?? null,
        input.destinationLabel,
      ),
    );
    if (!updated) throw notFound('ticket');

    const fresh = await getTicketRow(this.db, this.scope(tenantId, input.efectorId), next.id);
    if (!fresh) throw notFound('ticket');
    const view = await this.viewWithEta(fresh);
    const destination = input.destinationLabel ?? view.resourceName ?? 'mostrador';
    await this.audit(view, 'call', actor, next.status, 'called', {
      resourceId: resource?.id ?? null,
      destination,
    });
    this.publishQueue(view);
    this.queueGetReady(tenantId, input.efectorId, input.serviceId);
    await this.notifications.notifyStage(view, 'turn', {
      destination,
      graceMinutes: Math.round(service.defaultGraceSeconds / 60),
    });
    return view;
  }

  async act(
    tenantId: string,
    ticketId: string,
    input: {
      efectorId: string;
      action: 'call' | 'start' | 'attend' | 'mark_absent' | 'reschedule';
      resourceId?: string;
      destinationLabel?: string;
    },
    actor: Actor,
  ): Promise<TicketView> {
    const row = await getTicketRow(this.db, this.scope(tenantId, input.efectorId), ticketId);
    if (!row) throw notFound('ticket');
    const service = await this.requireService(tenantId, input.efectorId, row.serviceId);
    const resource = await this.validateResource(tenantId, input.efectorId, input.resourceId);

    const result = transition({ mode: row.mode, status: row.status, action: input.action });
    if (!result.ok) throw conflict(result.code, result.message);

    const now = new Date();
    const patch: Partial<TicketRow> = { status: result.status };
    let notificationStage: 'turn' | 'repeat' | 'absence' | null = null;

    if (input.action === 'call') {
      Object.assign(
        patch,
        callPatch(
          row,
          now,
          service.defaultGraceSeconds,
          resource?.id ?? null,
          input.destinationLabel,
        ),
      );
      notificationStage = row.status === 'called' ? 'repeat' : 'turn';
    } else if (input.action === 'start') {
      patch.attentionStartedAt = now;
    } else if (input.action === 'attend') {
      patch.closedAt = now;
    } else if (input.action === 'mark_absent') {
      patch.closedAt = now;
      notificationStage = 'absence';
      if (row.mode === 'guardia') {
        // Safety rule: a guardia no-show goes back to triage, never to the end
        // of the queue. Clearing priority forces a nurse reassessment.
        patch.status = 'waiting';
        patch.priority = null;
        patch.graceUntil = null;
        Object.assign(patch, CLEARED_CALL);
      }
    } else if (input.action === 'reschedule') {
      patch.checkedInAt = null;
      patch.priority = null;
      patch.calledAt = null;
      patch.closedAt = null;
      patch.graceUntil = null;
      patch.scheduledAt = null;
      patch.resourceId = null;
      patch.getReadyAt = null;
      Object.assign(patch, CLEARED_CALL);
    }

    const updated = await updateTicket(
      this.db,
      this.scope(tenantId, input.efectorId),
      ticketId,
      patch,
    );
    if (!updated) throw notFound('ticket');

    const fresh = await getTicketRow(this.db, this.scope(tenantId, input.efectorId), ticketId);
    if (!fresh) throw notFound('ticket');
    const view = await this.viewWithEta(fresh);

    await this.audit(view, input.action, actor, row.status, result.status, {
      resourceId: resource?.id ?? null,
    });

    if (input.action === 'mark_absent') {
      const policy = absencePolicy(row.mode);
      await this.audit(
        view,
        policy.outcome === 'retriage' ? 'returned_to_triage' : 'reschedule_offered',
        { id: 'system', role: 'system' },
        'absent',
        view.status,
        { outcome: policy.outcome },
      );
    }

    this.publishQueue(view);
    if (input.action === 'call') this.queueGetReady(tenantId, input.efectorId, row.serviceId);
    if (notificationStage) {
      await this.notifications.notifyStage(view, notificationStage, {
        destination: fresh.callDestination,
        graceMinutes: Math.round(service.defaultGraceSeconds / 60),
      });
    }
    return view;
  }

  async retriage(
    tenantId: string,
    efectorId: string,
    ticketId: string,
    priority: number,
    actor: Actor,
  ): Promise<TicketView> {
    const row = await getTicketRow(this.db, this.scope(tenantId, efectorId), ticketId);
    if (!row) throw notFound('ticket');
    if (row.mode !== 'guardia') {
      throw new AppError(409, 'TRIAGE_REQUIRED', 'triage only applies to guardia queues');
    }
    if (priority < 1 || priority > 5) {
      throw new AppError(400, 'INVALID_PRIORITY', 'priority must be between 1 and 5');
    }
    const result = transition({ mode: row.mode, status: row.status, action: 'retriage' });
    if (!result.ok) throw conflict(result.code, result.message);

    const updated = await updateTicket(this.db, this.scope(tenantId, efectorId), ticketId, {
      priority,
    });
    if (!updated) throw notFound('ticket');
    const fresh = await getTicketRow(this.db, this.scope(tenantId, efectorId), ticketId);
    if (!fresh) throw notFound('ticket');
    const view = await this.viewWithEta(fresh);
    await this.audit(view, 'retriage', actor, row.status, view.status, {
      previousPriority: row.priority,
      priority,
    });
    this.publishQueue(view);
    return view;
  }

  async onMyWay(ticketId: string, tenantId: string, graceSeconds?: number): Promise<TicketView> {
    const row = await getTicketById(this.db, tenantId, ticketId);
    if (!row) throw notFound('ticket');
    if (row.status === 'attended' || row.status === 'absent') {
      throw conflict('TICKET_CLOSED', 'ticket is already closed');
    }
    const service = await this.requireService(tenantId, row.efectorId, row.serviceId);
    const seconds = graceSeconds ?? service.defaultGraceSeconds;
    const now = new Date();
    const candidate = new Date(now.getTime() + seconds * 1000);
    const graceUntil =
      row.graceUntil && row.graceUntil.getTime() > candidate.getTime() ? row.graceUntil : candidate;

    await updateTicket(this.db, this.scope(tenantId, row.efectorId), ticketId, {
      onMyWayAt: now,
      graceUntil,
    });
    const fresh = await getTicketRow(this.db, this.scope(tenantId, row.efectorId), ticketId);
    if (!fresh) throw notFound('ticket');
    const view = await this.viewWithEta(fresh);
    await this.audit(
      view,
      'on_my_way',
      { id: 'patient', role: 'patient' },
      row.status,
      row.status,
      {
        graceUntil: graceUntil.toISOString(),
      },
    );
    this.hub.publish(view.tenantId, view.efectorId, 'ticket.updated', {
      ticketId: view.id,
      status: view.status,
    });
    return view;
  }

  /** Patient-facing view: only this ticket, plus its position in its queue. */
  async getPatientTicket(ticketId: string, tenantId: string) {
    const row = await getTicketById(this.db, tenantId, ticketId);
    if (!row) throw notFound('ticket');
    if (!row.checkedInAt) {
      return { ticket: toTicketView(row), aheadCount: null as number | null };
    }
    const rows = await listActiveTickets(this.db, {
      tenantId,
      efectorId: row.efectorId,
      serviceId: row.serviceId,
    });
    const stats = await this.statsForService(tenantId, row.efectorId, row.serviceId);
    const order = callOrder(
      row.mode,
      rows.filter((item) => item.status === 'waiting'),
    );
    const index = order.findIndex((item) => item.id === ticketId);
    const etaByTicket = estimateQueue(
      order.map((item) => ({ id: item.id, scheduledAt: item.scheduledAt })),
      stats,
      new Date(),
    );
    return {
      ticket: toTicketView(row, etaByTicket.get(ticketId) ?? null),
      aheadCount: index >= 0 ? index : null,
    };
  }

  /** Public screen payload: never names, never clinical data. */
  async getScreen(efectorId: string, serviceId: string) {
    const [service] = await this.db
      .select()
      .from(services)
      .where(and(eq(services.efectorId, efectorId), eq(services.id, serviceId)))
      .limit(1);
    if (!service) throw notFound('service');

    const rows = await this.db
      .select({
        code: tickets.code,
        alias: tickets.patientAlias,
        status: tickets.status,
        calledAt: tickets.calledAt,
        lastCallAt: tickets.lastCallAt,
        callCount: tickets.callCount,
        callDestination: tickets.callDestination,
        resourceId: tickets.resourceId,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.efectorId, efectorId),
          eq(tickets.serviceId, serviceId),
          inArray(tickets.status, ['waiting', 'called']),
        ),
      );

    const resourceIds = [...new Set(rows.map((row) => row.resourceId).filter(Boolean))] as string[];
    const resourceRows = resourceIds.length
      ? await this.db
          .select({ id: resources.id, name: resources.name })
          .from(resources)
          .where(inArray(resources.id, resourceIds))
      : [];
    const resourceNames = new Map(resourceRows.map((row) => [row.id, row.name]));

    const announcedAt = (row: (typeof rows)[number]) =>
      (row.lastCallAt ?? row.calledAt)?.getTime() ?? 0;
    const called = rows
      .filter((row) => row.status === 'called')
      .sort((a, b) => announcedAt(b) - announcedAt(a))
      .slice(0, 5)
      .map((row) => ({
        code: row.code,
        displayName: row.alias ?? row.code,
        destination:
          row.callDestination ??
          (row.resourceId ? (resourceNames.get(row.resourceId) ?? null) : null),
        callCount: row.callCount,
      }));

    return {
      efectorId,
      serviceId,
      mode: service.mode,
      waitingCount: rows.filter((row) => row.status === 'waiting').length,
      called,
    };
  }

  async metrics(
    tenantId: string,
    efectorId: string,
    serviceId: string | undefined,
    from: Date,
    to: Date,
  ): Promise<ManagementMetrics> {
    await this.requireEfector(tenantId, efectorId);
    const rows = await ticketsInRange(this.db, { tenantId, efectorId, serviceId, from, to });
    return computeMetrics({ efectorId, serviceId: serviceId ?? null, from, to, tickets: rows });
  }

  async getTicketForStaff(tenantId: string, efectorId: string, ticketId: string) {
    const row = await getTicketRow(this.db, this.scope(tenantId, efectorId), ticketId);
    if (!row) throw notFound('ticket');
    return this.viewWithEta(row);
  }

  async listAll(tenantId: string, efectorId: string, serviceId?: string) {
    await this.requireEfector(tenantId, efectorId);
    const rows = await listAllTickets(this.db, { tenantId, efectorId, serviceId });
    return rows.map((row) => toTicketView(row));
  }

  /**
   * Tier 1/2 ingest. Maps the external roster onto local tickets without ever
   * writing back to the external system. Service mapping is by name: the pilot
   * configures the same name in turnera and HSI.
   */
  async ingestRoster(tenantId: string, efectorId: string, roster: ExternalRoster, tier: 0 | 1 | 2) {
    await this.requireEfector(tenantId, efectorId);
    const localServices = await listServices(this.db, this.scope(tenantId, efectorId));
    const byName = new Map(localServices.map((service) => [service.name.toLowerCase(), service]));
    const byExternal = new Map<string, (typeof localServices)[number]>();

    for (const externalService of roster.services) {
      const local = byName.get(externalService.name.toLowerCase());
      if (local) byExternal.set(externalService.externalId, local);
    }

    const localResources = await listResources(this.db, this.scope(tenantId, efectorId));
    const resourceByName = new Map(
      localResources.map((resource) => [resource.name.toLowerCase(), resource]),
    );

    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const external of roster.tickets) {
      const service = byExternal.get(external.serviceExternalId);
      if (!service) {
        skipped += 1;
        continue;
      }
      const mappedResource = external.resourceLabel
        ? resourceByName.get(external.resourceLabel.toLowerCase())
        : undefined;
      const externalForReconcile = {
        ...external,
        serviceExternalId: service.id,
        resourceExternalId: mappedResource?.id ?? null,
      };

      const [row] = await this.db
        .select()
        .from(tickets)
        .where(
          and(
            eq(tickets.tenantId, tenantId),
            eq(tickets.efectorId, efectorId),
            eq(tickets.externalId, external.externalId),
          ),
        )
        .limit(1);

      if (!row) {
        await insertTicket(this.db, {
          tenantId,
          efectorId,
          serviceId: service.id,
          mode: service.mode,
          status: 'waiting',
          code: randomCode(service.mode),
          patientName: external.patientName,
          patientDocument: external.patientDocument,
          scheduledAt: external.scheduledAt ? new Date(external.scheduledAt) : null,
          priority: external.priority,
          resourceId: mappedResource?.id ?? null,
          externalId: external.externalId,
        });
        created += 1;
        continue;
      }

      const reconciled = reconcileTicket(
        {
          patientName: row.patientName,
          patientDocument: row.patientDocument,
          scheduledAt: row.scheduledAt,
          serviceId: row.serviceId,
          priority: row.priority,
          status: row.status,
          resourceId: row.resourceId,
          checkedInAt: row.checkedInAt,
          closedAt: row.closedAt,
        },
        externalForReconcile,
        tier,
      );
      await updateTicket(this.db, this.scope(tenantId, efectorId), row.id, {
        ...reconciled.ticket,
        // HSI moved the ticket: a local call must not repeat if it is called again.
        ...(reconciled.ticket.status === row.status ? {} : CLEARED_CALL),
      });
      if (reconciled.discrepancies.length > 0) {
        await insertEvent(this.db, {
          tenantId,
          efectorId,
          ticketId: row.id,
          type: 'reconciled',
          payload: { discrepancies: reconciled.discrepancies, tier },
        });
      }
      updated += 1;
    }
    return { created, updated, skipped };
  }

  private async statsForService(tenantId: string, efectorId: string, serviceId: string) {
    const recent = await recentAttendedForService(this.db, { tenantId, efectorId, serviceId });
    return durationStats(
      attendedDurationsSeconds(
        recent.map((row) => ({
          checkedInAt: null,
          calledAt: row.calledAt,
          closedAt: row.closedAt,
          createdAt: new Date(0),
          status: 'attended',
          remoteWaiting: false,
        })),
      ),
    );
  }

  private async viewWithEta(row: TicketRowWithNames): Promise<TicketView> {
    if (row.status !== 'waiting') return toTicketView(row);
    const rows = await listActiveTickets(this.db, {
      tenantId: row.tenantId,
      efectorId: row.efectorId,
      serviceId: row.serviceId,
    });
    const stats = await this.statsForService(row.tenantId, row.efectorId, row.serviceId);
    const order = callOrder(
      row.mode,
      rows.filter((item) => item.status === 'waiting'),
    );
    const index = order.findIndex((item) => item.id === row.id);
    if (index < 0) return toTicketView(row);
    const etaByTicket = estimateQueue(
      order.map((item) => ({ id: item.id, scheduledAt: item.scheduledAt })),
      stats,
      new Date(),
    );
    return toTicketView(row, etaByTicket.get(row.id) ?? null);
  }

  private async validateResource(tenantId: string, efectorId: string, resourceId?: string) {
    if (!resourceId) return null;
    const [row] = await this.db
      .select()
      .from(resources)
      .where(
        and(
          eq(resources.tenantId, tenantId),
          eq(resources.efectorId, efectorId),
          eq(resources.id, resourceId),
        ),
      )
      .limit(1);
    if (!row) throw notFound('resource');
    return row;
  }
}
