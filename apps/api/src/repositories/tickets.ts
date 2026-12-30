import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type {
  EtaRange,
  NotificationChannel,
  QueueMode,
  TicketStatus,
  TicketView,
  TriagePriority,
} from '@turnera/shared';
import type { Database } from '../db/client.js';
import {
  efectores,
  queueEvents,
  resources,
  services,
  tickets,
  type NewTicketRow,
  type TicketRow,
} from '../db/schema.js';

export interface QueueScope {
  tenantId: string;
  efectorId: string;
}

export interface TicketRowWithNames {
  id: string;
  tenantId: string;
  efectorId: string;
  serviceId: string;
  serviceName: string;
  serviceMode: QueueMode;
  serviceGraceSeconds: number;
  resourceId: string | null;
  resourceName: string | null;
  code: string;
  mode: QueueMode;
  status: TicketStatus;
  patientName: string | null;
  patientDocument: string | null;
  patientAlias: string | null;
  contactPhone: string | null;
  companionPhone: string | null;
  contactChannel: NotificationChannel | null;
  priority: number | null;
  scheduledAt: Date | null;
  checkedInAt: Date | null;
  calledAt: Date | null;
  attentionStartedAt: Date | null;
  closedAt: Date | null;
  callCount: number;
  remoteWaiting: boolean;
  onMyWayAt: Date | null;
  graceUntil: Date | null;
  callCycleAt: Date | null;
  repeatCount: number;
  escalatedAt: Date | null;
  callDestination: string | null;
  externalId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const selection = {
  id: tickets.id,
  tenantId: tickets.tenantId,
  efectorId: tickets.efectorId,
  serviceId: tickets.serviceId,
  serviceName: services.name,
  serviceMode: services.mode,
  serviceGraceSeconds: services.defaultGraceSeconds,
  resourceId: tickets.resourceId,
  resourceName: resources.name,
  code: tickets.code,
  mode: tickets.mode,
  status: tickets.status,
  patientName: tickets.patientName,
  patientDocument: tickets.patientDocument,
  patientAlias: tickets.patientAlias,
  contactPhone: tickets.contactPhone,
  companionPhone: tickets.companionPhone,
  contactChannel: tickets.contactChannel,
  priority: tickets.priority,
  scheduledAt: tickets.scheduledAt,
  checkedInAt: tickets.checkedInAt,
  calledAt: tickets.calledAt,
  attentionStartedAt: tickets.attentionStartedAt,
  closedAt: tickets.closedAt,
  callCount: tickets.callCount,
  remoteWaiting: tickets.remoteWaiting,
  onMyWayAt: tickets.onMyWayAt,
  graceUntil: tickets.graceUntil,
  callCycleAt: tickets.callCycleAt,
  repeatCount: tickets.repeatCount,
  escalatedAt: tickets.escalatedAt,
  callDestination: tickets.callDestination,
  externalId: tickets.externalId,
  createdAt: tickets.createdAt,
  updatedAt: tickets.updatedAt,
};

function baseQuery(db: Database) {
  return db
    .select(selection)
    .from(tickets)
    .innerJoin(services, eq(services.id, tickets.serviceId))
    .leftJoin(resources, eq(resources.id, tickets.resourceId));
}

export function toTicketView(row: TicketRowWithNames, eta: EtaRange | null = null): TicketView {
  return {
    id: row.id,
    tenantId: row.tenantId,
    efectorId: row.efectorId,
    serviceId: row.serviceId,
    serviceName: row.serviceName,
    resourceId: row.resourceId,
    resourceName: row.resourceName,
    mode: row.mode,
    status: row.status,
    code: row.code,
    displayName: row.patientAlias ?? row.code,
    patientName: row.patientName,
    patientDocument: row.patientDocument,
    contactPhone: row.contactPhone,
    companionPhone: row.companionPhone,
    contactChannel: row.contactChannel,
    priority: (row.priority as TriagePriority | null) ?? null,
    scheduledAt: row.scheduledAt?.toISOString() ?? null,
    checkedInAt: row.checkedInAt?.toISOString() ?? null,
    calledAt: row.calledAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    callCount: row.callCount,
    remoteWaiting: row.remoteWaiting,
    onMyWayAt: row.onMyWayAt?.toISOString() ?? null,
    graceUntil: row.graceUntil?.toISOString() ?? null,
    escalatedAt: row.escalatedAt?.toISOString() ?? null,
    eta,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getEfector(db: Database, scope: QueueScope) {
  const [row] = await db
    .select()
    .from(efectores)
    .where(and(eq(efectores.tenantId, scope.tenantId), eq(efectores.id, scope.efectorId)))
    .limit(1);
  return row ?? null;
}

export async function getService(db: Database, scope: QueueScope, serviceId: string) {
  const [row] = await db
    .select()
    .from(services)
    .where(
      and(
        eq(services.tenantId, scope.tenantId),
        eq(services.efectorId, scope.efectorId),
        eq(services.id, serviceId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listServices(db: Database, scope: QueueScope) {
  return db
    .select()
    .from(services)
    .where(and(eq(services.tenantId, scope.tenantId), eq(services.efectorId, scope.efectorId)))
    .orderBy(asc(services.name));
}

export async function listResources(db: Database, scope: QueueScope) {
  return db
    .select()
    .from(resources)
    .where(and(eq(resources.tenantId, scope.tenantId), eq(resources.efectorId, scope.efectorId)))
    .orderBy(asc(resources.name));
}

export async function getTicketRow(
  db: Database,
  scope: QueueScope,
  ticketId: string,
): Promise<TicketRowWithNames | null> {
  const [row] = await baseQuery(db)
    .where(
      and(
        eq(tickets.tenantId, scope.tenantId),
        eq(tickets.efectorId, scope.efectorId),
        eq(tickets.id, ticketId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function getTicketById(
  db: Database,
  tenantId: string,
  ticketId: string,
): Promise<TicketRowWithNames | null> {
  const [row] = await baseQuery(db)
    .where(and(eq(tickets.tenantId, tenantId), eq(tickets.id, ticketId)))
    .limit(1);
  return row ?? null;
}

export async function getTicketByCode(
  db: Database,
  scope: QueueScope,
  code: string,
): Promise<TicketRowWithNames | null> {
  const [row] = await baseQuery(db)
    .where(
      and(
        eq(tickets.tenantId, scope.tenantId),
        eq(tickets.efectorId, scope.efectorId),
        eq(tickets.code, code.toUpperCase()),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listActiveTickets(
  db: Database,
  scope: QueueScope & { serviceId: string },
): Promise<TicketRowWithNames[]> {
  return baseQuery(db)
    .where(
      and(
        eq(tickets.tenantId, scope.tenantId),
        eq(tickets.efectorId, scope.efectorId),
        eq(tickets.serviceId, scope.serviceId),
        inArray(tickets.status, ['waiting', 'called', 'in_attention']),
      ),
    )
    .orderBy(asc(tickets.createdAt));
}

export async function listAllTickets(
  db: Database,
  scope: QueueScope & { serviceId?: string },
): Promise<TicketRowWithNames[]> {
  const filters: (SQL | undefined)[] = [
    eq(tickets.tenantId, scope.tenantId),
    eq(tickets.efectorId, scope.efectorId),
  ];
  if (scope.serviceId) filters.push(eq(tickets.serviceId, scope.serviceId));
  return baseQuery(db)
    .where(and(...filters))
    .orderBy(asc(tickets.createdAt));
}

export async function searchTickets(
  db: Database,
  scope: QueueScope,
  query: string,
  limit = 10,
): Promise<TicketRowWithNames[]> {
  const term = `%${query.trim()}%`;
  return baseQuery(db)
    .where(
      and(
        eq(tickets.tenantId, scope.tenantId),
        eq(tickets.efectorId, scope.efectorId),
        or(
          ilike(tickets.patientName, term),
          ilike(tickets.patientDocument, term),
          ilike(tickets.code, term),
        ),
      ),
    )
    .limit(limit);
}

export async function insertTicket(db: Database, values: NewTicketRow) {
  const [row] = await db.insert(tickets).values(values).returning();
  if (!row) throw new Error('ticket insert returned no row');
  return row;
}

export async function updateTicket(
  db: Database,
  scope: QueueScope,
  ticketId: string,
  patch: Partial<TicketRow>,
): Promise<TicketRow | null> {
  const [row] = await db
    .update(tickets)
    .set({ ...patch, updatedAt: new Date() })
    .where(
      and(
        eq(tickets.tenantId, scope.tenantId),
        eq(tickets.efectorId, scope.efectorId),
        eq(tickets.id, ticketId),
      ),
    )
    .returning();
  return row ?? null;
}

/**
 * Atomically reserves the one get-ready warning of a waiting ticket. Returns
 * false when it was already sent or the ticket left the queue in the meantime.
 */
export async function claimGetReady(
  db: Database,
  scope: QueueScope,
  ticketId: string,
): Promise<boolean> {
  const claimed = await db
    .update(tickets)
    .set({ getReadyAt: new Date() })
    .where(
      and(
        eq(tickets.tenantId, scope.tenantId),
        eq(tickets.efectorId, scope.efectorId),
        eq(tickets.id, ticketId),
        eq(tickets.status, 'waiting'),
        isNull(tickets.getReadyAt),
      ),
    )
    .returning({ id: tickets.id });
  return claimed.length > 0;
}

/**
 * Guardia calls made before `calledBefore` that are neither answered nor
 * escalated. Spans every tenant: only the scheduler uses it, and each row is
 * then handled within its own scope.
 */
export async function listUnansweredGuardiaCalls(
  db: Database,
  calledBefore: Date,
): Promise<TicketRowWithNames[]> {
  return baseQuery(db).where(
    and(
      eq(tickets.status, 'called'),
      eq(tickets.mode, 'guardia'),
      isNull(tickets.escalatedAt),
      lte(tickets.callCycleAt, calledBefore),
    ),
  );
}

/**
 * Atomically takes the next step of an unanswered call: a repeat, or the
 * escalation when `repeatCount` is null. Returns false when another sweep took
 * it, or staff acted on the ticket in the meantime.
 */
export async function claimCallStep(
  db: Database,
  row: TicketRowWithNames,
  repeatCount: number | null,
  now: Date,
): Promise<boolean> {
  if (!row.callCycleAt) return false;
  const claimed = await db
    .update(tickets)
    .set({
      updatedAt: now,
      ...(repeatCount === null
        ? { escalatedAt: now }
        : { repeatCount, lastCallAt: now, callCount: sql`${tickets.callCount} + 1` }),
    })
    .where(
      and(
        eq(tickets.tenantId, row.tenantId),
        eq(tickets.efectorId, row.efectorId),
        eq(tickets.id, row.id),
        eq(tickets.status, 'called'),
        eq(tickets.callCycleAt, row.callCycleAt),
        eq(tickets.repeatCount, row.repeatCount),
        isNull(tickets.escalatedAt),
      ),
    )
    .returning({ id: tickets.id });
  return claimed.length > 0;
}

export async function insertEvent(
  db: Database,
  values: {
    tenantId: string;
    efectorId: string;
    ticketId: string;
    type: string;
    actorId?: string | null;
    actorRole?: string | null;
    fromStatus?: TicketStatus | null;
    toStatus?: TicketStatus | null;
    payload?: Record<string, unknown> | null;
  },
) {
  const [row] = await db
    .insert(queueEvents)
    .values({
      tenantId: values.tenantId,
      efectorId: values.efectorId,
      ticketId: values.ticketId,
      type: values.type,
      actorId: values.actorId ?? null,
      actorRole: values.actorRole ?? null,
      fromStatus: values.fromStatus ?? null,
      toStatus: values.toStatus ?? null,
      payload: values.payload ?? null,
    })
    .returning();
  return row;
}

export async function listEvents(db: Database, tenantId: string, ticketId: string) {
  return db
    .select()
    .from(queueEvents)
    .where(and(eq(queueEvents.tenantId, tenantId), eq(queueEvents.ticketId, ticketId)))
    .orderBy(asc(queueEvents.createdAt));
}

export async function recentAttendedForService(
  db: Database,
  scope: QueueScope & { serviceId: string },
  limit = 50,
) {
  return db
    .select({
      calledAt: tickets.calledAt,
      closedAt: tickets.closedAt,
    })
    .from(tickets)
    .where(
      and(
        eq(tickets.tenantId, scope.tenantId),
        eq(tickets.efectorId, scope.efectorId),
        eq(tickets.serviceId, scope.serviceId),
        eq(tickets.status, 'attended'),
        gte(tickets.closedAt, new Date(0)),
      ),
    )
    .orderBy(desc(tickets.closedAt))
    .limit(limit);
}

export async function ticketsInRange(
  db: Database,
  scope: QueueScope & { serviceId?: string; from: Date; to: Date },
) {
  const filters: (SQL | undefined)[] = [
    eq(tickets.tenantId, scope.tenantId),
    eq(tickets.efectorId, scope.efectorId),
    gte(tickets.createdAt, scope.from),
    lte(tickets.createdAt, scope.to),
  ];
  if (scope.serviceId) filters.push(eq(tickets.serviceId, scope.serviceId));
  return db
    .select({
      status: tickets.status,
      checkedInAt: tickets.checkedInAt,
      calledAt: tickets.calledAt,
      closedAt: tickets.closedAt,
      remoteWaiting: tickets.remoteWaiting,
      createdAt: tickets.createdAt,
    })
    .from(tickets)
    .where(and(...filters));
}

export async function ticketStats(
  db: Database,
  tenantId: string,
  efectorId: string,
  serviceId: string,
) {
  const [row] = await db
    .select({
      waiting: sqlCount(and(eq(tickets.status, 'waiting'))),
      total: sqlCount(),
    })
    .from(tickets)
    .where(
      and(
        eq(tickets.tenantId, tenantId),
        eq(tickets.efectorId, efectorId),
        eq(tickets.serviceId, serviceId),
      ),
    );
  return { waiting: Number(row?.waiting ?? 0), total: Number(row?.total ?? 0) };
}

// Keeps the count expression explicit without pulling in `sql` at call sites.
function sqlCount(condition?: SQL) {
  const base = sql<number>`count(*)::int`;
  return condition ? sql<number>`count(*) filter (where ${condition})::int` : base;
}
