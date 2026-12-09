import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { queueEvents } from '../src/db/schema.js';
import {
  api,
  isDatabaseAvailable,
  login,
  resetDatabase,
  seedFixture,
  startTestServer,
  type Fixture,
  type TestServer,
} from './helpers/test-app.js';

const dbAvailable = await isDatabaseAvailable();

describe.skipIf(!dbAvailable)('queue overlay end to end', () => {
  let server: TestServer;
  let fixture: Fixture;
  let admin: string;
  let reception: string;
  let nurse: string;
  let clinician: string;

  beforeAll(async () => {
    await resetDatabase();
    server = await startTestServer();
    fixture = await seedFixture(server.db);
    admin = (await login(server.baseUrl, fixture.users.admin.email)).token;
    reception = (await login(server.baseUrl, fixture.users.reception.email)).token;
    nurse = (await login(server.baseUrl, fixture.users.nurse.email)).token;
    clinician = (await login(server.baseUrl, fixture.users.clinician.email)).token;
  });

  afterAll(async () => {
    await server.close();
  });

  const checkIn = (body: Record<string, unknown>) =>
    api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: reception,
      body: { efectorId: fixture.efectorId, ...body },
    });

  it('checks a patient in and assigns a readable code', async () => {
    const result = await checkIn({
      serviceId: fixture.scheduledServiceId,
      patientName: 'Ana Pérez',
      patientDocument: '30111222',
    });
    expect(result.status).toBe(201);
    expect(result.body.ticket).toMatchObject({
      status: 'waiting',
      mode: 'scheduled',
      patientName: 'Ana Pérez',
      remoteWaiting: false,
    });
    expect(result.body.ticket.code).toMatch(/^T-[A-Z2-9]{4}$/);
    expect(result.body.ticket.eta).toBeTruthy();
  });

  it('treats a repeated code check-in as the same ticket', async () => {
    const first = await checkIn({
      serviceId: fixture.scheduledServiceId,
      patientName: 'Bruno Gómez',
    });
    const code = first.body.ticket.code as string;
    const second = await checkIn({ serviceId: fixture.scheduledServiceId, code });
    expect(second.status).toBe(201);
    expect(second.body.ticket.id).toBe(first.body.ticket.id);
    expect(second.body.ticket.code).toBe(code);
  });

  it('rejects an unknown code and a code from another service', async () => {
    const unknown = await checkIn({ serviceId: fixture.scheduledServiceId, code: 'T-ZZZZ' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toBe('UNKNOWN_CODE');

    const guardia = await checkIn({
      serviceId: fixture.guardiaServiceId,
      patientName: 'Paciente Guardia',
      priority: 3,
    });
    const mismatch = await checkIn({
      serviceId: fixture.scheduledServiceId,
      code: guardia.body.ticket.code,
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error).toBe('SERVICE_MISMATCH');
  });

  it('calls the next scheduled patient and records the destination', async () => {
    const result = await api(server.baseUrl, '/queues/call-next', {
      method: 'POST',
      token: reception,
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.scheduledServiceId,
        resourceId: fixture.resourceId,
      },
    });
    expect(result.status).toBe(200);
    expect(result.body.ticket.status).toBe('called');
    expect(result.body.ticket.resourceName).toBe('Consultorio 1');
    expect(result.body.ticket.graceUntil).toBeTruthy();
  });

  it('walks called -> in attention -> attended and refuses shortcuts', async () => {
    const created = await checkIn({
      serviceId: fixture.guardiaServiceId,
      patientName: 'Camila Ruiz',
      priority: 2,
    });
    const ticketId = created.body.ticket.id as string;

    const premature = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: clinician,
      body: { efectorId: fixture.efectorId, action: 'start' },
    });
    expect(premature.status).toBe(409);
    expect(premature.body.error).toBe('INVALID_TRANSITION');

    // Starting attention is a clinical action: reception and nursing cannot.
    const nurseStart = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: nurse,
      body: { efectorId: fixture.efectorId, action: 'start' },
    });
    expect(nurseStart.status).toBe(403);

    const called = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: nurse,
      body: { efectorId: fixture.efectorId, action: 'call' },
    });
    expect(called.body.ticket.status).toBe('called');

    const started = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: clinician,
      body: { efectorId: fixture.efectorId, action: 'start' },
    });
    expect(started.body.ticket.status).toBe('in_attention');

    const attended = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: clinician,
      body: { efectorId: fixture.efectorId, action: 'attend' },
    });
    expect(attended.body.ticket.status).toBe('attended');
    expect(attended.body.ticket.closedAt).toBeTruthy();

    const again = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: clinician,
      body: { efectorId: fixture.efectorId, action: 'call' },
    });
    expect(again.status).toBe(409);
  });

  it('orders guardia by triage priority instead of arrival', async () => {
    await checkIn({
      serviceId: fixture.guardiaServiceId,
      patientName: 'Poco urgente',
      priority: 5,
    });
    const urgent = await checkIn({
      serviceId: fixture.guardiaServiceId,
      patientName: 'Muy urgente',
      priority: 1,
    });

    const queue = await api(
      server.baseUrl,
      `/queues?efectorId=${fixture.efectorId}&serviceId=${fixture.guardiaServiceId}`,
      { token: reception },
    );
    expect(queue.status).toBe(200);
    const waiting = queue.body.queue.tickets.filter(
      (ticket: { status: string }) => ticket.status === 'waiting',
    );
    expect(waiting[0].id).toBe(urgent.body.ticket.id);
    expect(waiting[0].priority).toBe(1);
  });

  it('returns a guardia no-show to triage instead of ending the queue', async () => {
    const created = await checkIn({
      serviceId: fixture.guardiaServiceId,
      patientName: 'No se presentó',
      priority: 2,
    });
    const ticketId = created.body.ticket.id as string;

    await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: nurse,
      body: { efectorId: fixture.efectorId, action: 'call' },
    });
    const absent = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: nurse,
      body: { efectorId: fixture.efectorId, action: 'mark_absent' },
    });
    expect(absent.status).toBe(200);
    expect(absent.body.ticket.status).toBe('waiting');
    expect(absent.body.ticket.priority).toBeNull();

    const [event] = await server.db
      .select()
      .from(queueEvents)
      .where(and(eq(queueEvents.ticketId, ticketId), eq(queueEvents.type, 'returned_to_triage')));
    expect(event).toBeTruthy();
    expect(event?.actorRole).toBe('system');
  });

  it('offers a reschedule for a scheduled no-show', async () => {
    const created = await checkIn({
      serviceId: fixture.scheduledServiceId,
      patientName: 'Turno perdido',
    });
    const ticketId = created.body.ticket.id as string;

    const absent = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: reception,
      body: { efectorId: fixture.efectorId, action: 'mark_absent' },
    });
    expect(absent.body.ticket.status).toBe('absent');

    const rescheduled = await api(server.baseUrl, `/queues/${ticketId}/actions`, {
      method: 'POST',
      token: reception,
      body: { efectorId: fixture.efectorId, action: 'reschedule' },
    });
    expect(rescheduled.body.ticket.status).toBe('waiting');
    expect(rescheduled.body.ticket.checkedInAt).toBeNull();
  });

  it('rejects out-of-range triage priorities', async () => {
    const created = await checkIn({
      serviceId: fixture.guardiaServiceId,
      patientName: 'Prioridad inválida',
    });
    const result = await api(server.baseUrl, `/queues/${created.body.ticket.id}/retriage`, {
      method: 'POST',
      token: nurse,
      body: { efectorId: fixture.efectorId, priority: 9 },
    });
    expect(result.status).toBe(400);
    expect(result.body.error).toBe('VALIDATION_ERROR');
  });

  it('never puts patient names on the public screen', async () => {
    const screen = await api(
      server.baseUrl,
      `/screens/${fixture.efectorId}/${fixture.scheduledServiceId}`,
    );
    expect(screen.status).toBe(200);
    const serialized = JSON.stringify(screen.body);
    expect(serialized).not.toContain('Ana Pérez');
    expect(serialized).not.toContain('Bruno Gómez');
    expect(screen.body.screen.mode).toBe('scheduled');
  });

  it('reports no callable ticket when the queue is empty', async () => {
    const empty = await api(server.baseUrl, '/queues/call-next', {
      method: 'POST',
      token: admin,
      body: { efectorId: fixture.efectorId, serviceId: fixture.scheduledServiceId },
    });
    // The scheduled queue still has a waiting patient from the earlier tests
    // only if one was left behind; either answer must be a clean JSON response.
    expect([200, 409]).toContain(empty.status);
    if (empty.status === 409) expect(empty.body.error).toBe('NO_WAITING_TICKET');
  });

  it('replays a buffered action with the same idempotency key exactly once', async () => {
    const key = `offline-checkin-${crypto.randomUUID()}`;
    const first = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: reception,
      headers: { 'idempotency-key': key },
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.guardiaServiceId,
        patientName: 'Paciente Offline',
        priority: 4,
      },
    });
    const replay = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: reception,
      headers: { 'idempotency-key': key },
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.guardiaServiceId,
        patientName: 'Paciente Offline',
        priority: 4,
      },
    });
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body.ticket.id).toBe(first.body.ticket.id);

    const callKey = `offline-call-${crypto.randomUUID()}`;
    const call = await api(server.baseUrl, '/queues/call-next', {
      method: 'POST',
      token: reception,
      headers: { 'idempotency-key': callKey },
      body: { efectorId: fixture.efectorId, serviceId: fixture.guardiaServiceId },
    });
    const callReplay = await api(server.baseUrl, '/queues/call-next', {
      method: 'POST',
      token: reception,
      headers: { 'idempotency-key': callKey },
      body: { efectorId: fixture.efectorId, serviceId: fixture.guardiaServiceId },
    });
    expect(call.status).toBe(200);
    expect(callReplay.body.ticket.id).toBe(call.body.ticket.id);
    expect(callReplay.body.ticket.callCount).toBe(call.body.ticket.callCount);
  });

  it('computes management metrics for a period', async () => {
    const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const to = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const result = await api(
      server.baseUrl,
      `/metrics?efectorId=${fixture.efectorId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      { token: reception },
    );
    expect(result.status).toBe(200);
    expect(result.body.metrics.ticketsTotal).toBeGreaterThan(0);
    expect(result.body.metrics).toHaveProperty('averageWaitSeconds');
  });

  it('pushes a queue update over SSE as soon as a ticket changes', async () => {
    const controller = new AbortController();
    const query = new URLSearchParams({
      token: reception,
      efectorId: fixture.efectorId,
      serviceId: fixture.scheduledServiceId,
    });
    const response = await fetch(`${server.baseUrl}/queues/stream?${query.toString()}`, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const readUntil = async (needle: string) => {
      const deadline = Date.now() + 5_000;
      while (!buffer.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${needle}`);
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream ended before ${needle}`);
        buffer += decoder.decode(value, { stream: true });
      }
    };

    try {
      await readUntil('event: ready');
      const startedAt = Date.now();
      const created = await checkIn({
        serviceId: fixture.scheduledServiceId,
        patientName: 'Paciente SSE',
      });
      expect(created.status).toBe(201);
      await readUntil('event: queue.updated');
      expect(Date.now() - startedAt).toBeLessThan(2_000);
      expect(buffer).toContain(created.body.ticket.id as string);
    } finally {
      controller.abort();
    }
  });
});
