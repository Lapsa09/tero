import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queueEvents, services, tickets } from '../src/db/schema.js';
import { QueueService } from '../src/services/queue-service.js';
import {
  api,
  isDatabaseAvailable,
  login,
  resetDatabase,
  seedFixture,
  startTestServer,
  testConfig,
  type Fixture,
  type TestServer,
} from './helpers/test-app.js';

const dbAvailable = await isDatabaseAvailable();

describe.skipIf(!dbAvailable)('unanswered guardia calls', () => {
  let server: TestServer;
  let fixture: Fixture;
  let admin: string;

  beforeAll(async () => {
    await resetDatabase();
    server = await startTestServer();
    fixture = await seedFixture(server.db);
    admin = (await login(server.baseUrl, fixture.users.admin.email)).token;
  });

  afterAll(async () => {
    await server.close();
  });

  const act = (id: string, action: string, extra: object = {}) =>
    api(server.baseUrl, `/queues/${id}/actions`, {
      method: 'POST',
      token: admin,
      body: { efectorId: fixture.efectorId, action, ...extra },
    });

  /** Each patient gets a queue of their own; returns them already called. */
  const calledPatient = async (mode: 'guardia' | 'scheduled' = 'guardia', extra: object = {}) => {
    const [service] = await server.db
      .insert(services)
      .values({
        tenantId: fixture.tenantId,
        efectorId: fixture.efectorId,
        name: `Servicio ${randomUUID()}`,
        mode,
      })
      .returning();
    const created = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: admin,
      body: {
        efectorId: fixture.efectorId,
        serviceId: service!.id,
        patientName: 'Paciente',
        contactPhone: '+5491100000040',
        ...(mode === 'guardia' ? { priority: 2 } : {}),
      },
    });
    expect(created.status).toBe(201);
    const id = created.body.ticket.id as string;
    const called = await act(id, 'call', extra);
    expect(called.status).toBe(200);
    return { id, serviceId: service!.id };
  };

  const row = async (id: string) => {
    const [ticket] = await server.db.select().from(tickets).where(eq(tickets.id, id));
    return ticket!;
  };
  const sweepAt = async (id: string, seconds: number, queue = server.queue) => {
    const { callCycleAt, calledAt } = await row(id);
    return queue.sweepGuardiaCalls(new Date((callCycleAt ?? calledAt)!.getTime() + seconds * 1000));
  };
  const messages = async (id: string) => {
    await server.queue.drain();
    return server.notifications.listForTicket(fixture.tenantId, id);
  };
  const stages = async (id: string) => (await messages(id)).map((message) => message.stage);
  const events = async (id: string) =>
    server.db.select().from(queueEvents).where(eq(queueEvents.ticketId, id));

  it('repeats twice with the destination, then escalates without closing the ticket', async () => {
    const { id } = await calledPatient('guardia', { destinationLabel: 'Box 2' });
    const before = await row(id);

    await sweepAt(id, 60);
    expect(await stages(id)).toEqual(['estimate', 'turn']);
    await sweepAt(id, 90);
    await sweepAt(id, 100);
    await sweepAt(id, 180);
    await sweepAt(id, 270);
    await sweepAt(id, 600);

    const sent = await messages(id);
    expect(sent.map((message) => message.stage)).toEqual(['estimate', 'turn', 'repeat', 'repeat']);
    expect(sent[3]!.message).toContain('Box 2');

    const after = await row(id);
    expect(after).toMatchObject({ status: 'called', callCount: 3, repeatCount: 2, priority: 2 });
    expect(after.escalatedAt).toBeTruthy();
    expect(after.calledAt).toEqual(before.calledAt);

    const automatic = (await events(id)).filter((event) => event.type.startsWith('call_'));
    expect(automatic.map((event) => event.type)).toEqual([
      'call_repeated',
      'call_repeated',
      'call_escalated',
    ]);
    expect(automatic.every((event) => event.actorRole === 'system')).toBe(true);
  });

  it.each(['start', 'attend', 'mark_absent'])('stops after staff choose %s', async (action) => {
    const { id } = await calledPatient();
    const { callCycleAt } = await row(id);
    expect((await act(id, action)).status).toBe(200);
    await server.queue.sweepGuardiaCalls(new Date(callCycleAt!.getTime() + 900_000));

    expect(await stages(id)).not.toContain('repeat');
    expect((await row(id)).escalatedAt).toBeNull();
  });

  it('starts a clean cycle when staff call again after an escalation', async () => {
    const { id } = await calledPatient('guardia', { destinationLabel: 'Box 4' });
    const { calledAt } = await row(id);
    await sweepAt(id, 270);

    const again = await act(id, 'call');
    expect(again.status).toBe(200);
    expect(again.body.ticket.escalatedAt).toBeNull();
    expect(await row(id)).toMatchObject({ calledAt, repeatCount: 0, callDestination: 'Box 4' });
    expect((await messages(id)).at(-1)).toMatchObject({ stage: 'repeat' });

    await sweepAt(id, 90);
    expect((await row(id)).repeatCount).toBe(1);
  });

  it('announces the call after a re-triage as a new one', async () => {
    const { id } = await calledPatient();
    await act(id, 'mark_absent');
    await api(server.baseUrl, `/queues/${id}/retriage`, {
      method: 'POST',
      token: admin,
      body: { efectorId: fixture.efectorId, priority: 3 },
    });
    await act(id, 'call');
    expect(await stages(id)).toEqual(['estimate', 'turn', 'absence', 'turn']);
  });

  it('sends each repeat once when sweeps race, also from a restarted API', async () => {
    const { id } = await calledPatient();
    const restarted = new QueueService(server.db, server.hub, server.notifications, testConfig);
    await Promise.all([sweepAt(id, 90), sweepAt(id, 90), sweepAt(id, 90, restarted)]);
    expect((await stages(id)).filter((stage) => stage === 'repeat')).toHaveLength(1);

    await sweepAt(id, 270, restarted);
    expect((await row(id)).escalatedAt).toBeTruthy();
  });

  it('escalates without repeating when the patient is on their way', async () => {
    const { id } = await calledPatient();
    await server.queue.onMyWay(id, fixture.tenantId);
    await sweepAt(id, 90);
    await sweepAt(id, 180);
    await sweepAt(id, 270);
    expect(await stages(id)).not.toContain('repeat');
    expect((await row(id)).escalatedAt).toBeTruthy();
  });

  it('never repeats scheduled calls', async () => {
    const { id } = await calledPatient('scheduled');
    await sweepAt(id, 900);
    expect(await stages(id)).not.toContain('repeat');
    expect((await row(id)).escalatedAt).toBeNull();
  });

  it('alerts the whole efector but no other tenant', async () => {
    const listen = (tenantId: string, efectorId: string, serviceId: string | null) => {
      const written: string[] = [];
      const response = { write: (chunk: string) => written.push(chunk) } as unknown as Response;
      const stop = server.hub.subscribe({ tenantId, efectorId, serviceId, response });
      return { stop, text: () => written.join('') };
    };
    const { id } = await calledPatient();
    const { code } = await row(id);
    const otherQueue = listen(fixture.tenantId, fixture.efectorId, fixture.scheduledServiceId);
    const otherTenant = listen(fixture.otherTenantId, fixture.otherEfectorId, null);

    await sweepAt(id, 270);
    otherQueue.stop();
    otherTenant.stop();

    expect(otherQueue.text()).toContain('event: ticket.escalated');
    expect(otherQueue.text()).toContain(code);
    expect(otherQueue.text()).not.toContain('Paciente');
    expect(otherTenant.text()).toBe('');
  });

  it('brings a repeated call back to the top of the screen', async () => {
    const first = await calledPatient('guardia', { destinationLabel: 'Box 1' });
    // A second patient of the same queue, called a minute later.
    const { code: firstCode, callCycleAt } = await row(first.id);
    const created = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: admin,
      body: {
        efectorId: fixture.efectorId,
        serviceId: first.serviceId,
        patientName: 'Segundo Paciente',
        priority: 3,
      },
    });
    const second = created.body.ticket;
    await act(second.id, 'call');
    const later = new Date(callCycleAt!.getTime() + 60_000);
    await server.db
      .update(tickets)
      .set({ calledAt: later, callCycleAt: later, lastCallAt: later })
      .where(eq(tickets.id, second.id));

    const screen = async () =>
      (await api(server.baseUrl, `/screens/${fixture.efectorId}/${first.serviceId}`)).body.screen
        .called;
    expect((await screen())[0]).toMatchObject({ code: second.code, callCount: 1 });

    await sweepAt(first.id, 90);
    expect((await screen())[0]).toEqual({
      code: firstCode,
      displayName: firstCode,
      destination: 'Box 1',
      callCount: 2,
    });
  });

  it('forgets the local call when HSI moves the ticket', async () => {
    const { id, serviceId } = await calledPatient();
    const [service] = await server.db.select().from(services).where(eq(services.id, serviceId));
    await server.db.update(tickets).set({ externalId: 'ext-1' }).where(eq(tickets.id, id));
    const roster = (status: 'waiting' | 'called') => ({
      services: [{ externalId: 'svc', name: service!.name, mode: 'guardia' as const }],
      tickets: [
        {
          externalId: 'ext-1',
          serviceExternalId: 'svc',
          patientName: 'Paciente',
          patientDocument: null,
          scheduledAt: null,
          priority: 2,
          status,
          resourceExternalId: null,
          resourceLabel: null,
          closedAt: null,
        },
      ],
      fetchedAt: new Date().toISOString(),
    });
    await server.queue.ingestRoster(fixture.tenantId, fixture.efectorId, roster('waiting'), 2);
    await server.queue.ingestRoster(fixture.tenantId, fixture.efectorId, roster('called'), 2);

    await sweepAt(id, 900);
    expect(await row(id)).toMatchObject({ status: 'called', callCycleAt: null, escalatedAt: null });
  });
});
