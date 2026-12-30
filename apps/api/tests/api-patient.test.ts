import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { services } from '../src/db/schema.js';
import { NotificationService } from '../src/services/notifications.js';
import { RealtimeHub } from '../src/realtime/hub.js';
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

describe.skipIf(!dbAvailable)('patient channel and public screen', () => {
  let server: TestServer;
  let fixture: Fixture;
  let reception: string;
  let ticketId: string;
  let link: string;

  beforeAll(async () => {
    await resetDatabase();
    server = await startTestServer();
    fixture = await seedFixture(server.db);
    reception = (await login(server.baseUrl, fixture.users.reception.email)).token;

    const created = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: reception,
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.scheduledServiceId,
        patientName: 'Paciente Remoto',
        patientAlias: 'Ana',
        contactPhone: '+5491100000009',
        contactChannel: 'whatsapp',
      },
    });
    expect(created.status).toBe(201);
    ticketId = created.body.ticket.id;
    expect(created.body.ticket.remoteWaiting).toBe(true);

    const linkResult = await api(
      server.baseUrl,
      `/tickets/${ticketId}/link?efectorId=${fixture.efectorId}`,
      { token: reception },
    );
    expect(linkResult.status).toBe(200);
    link = linkResult.body.url as string;
    expect(link).toContain('/t/');
  });

  afterAll(async () => {
    await server.close();
  });

  it('serves the QR as a PNG', async () => {
    const response = await fetch(
      `${server.baseUrl}/tickets/${ticketId}/qr?efectorId=${fixture.efectorId}`,
      { headers: { authorization: `Bearer ${reception}` } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/png');
    const buffer = Buffer.from(await response.arrayBuffer());
    expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('shows the patient only their own ticket and position', async () => {
    const token = link.split('/t/')[1]!;
    const result = await api(server.baseUrl, `/p/${token}`);
    expect(result.status).toBe(200);
    expect(result.body.ticket.id).toBe(ticketId);
    expect(result.body.ticket.patientName).toBe('Paciente Remoto');
    expect(result.body.aheadCount).toBe(0);
    expect(result.body.ticket.eta).toBeTruthy();
  });

  it('rejects a forged patient link', async () => {
    const result = await api(server.baseUrl, '/p/not-a-real-token');
    expect(result.status).toBe(403);
    expect(result.body.error).toBe('INVALID_LINK');
  });

  it('lets the patient signal they are on the way', async () => {
    const token = link.split('/t/')[1]!;
    const result = await api(server.baseUrl, `/p/${token}/on-my-way`, {
      method: 'POST',
      body: { graceSeconds: 1200 },
    });
    expect(result.status).toBe(200);
    expect(result.body.ticket.status).toBe('waiting');
    expect(new Date(result.body.ticket.graceUntil).getTime()).toBeGreaterThan(Date.now());
  });

  it('sends the check-in estimate on the chosen channel in simulated mode', async () => {
    const result = await api(
      server.baseUrl,
      `/tickets/${ticketId}/notifications?efectorId=${fixture.efectorId}`,
      { token: reception },
    );
    expect(result.status).toBe(200);
    expect(result.body.notifications.length).toBeGreaterThan(0);
    expect(result.body.notifications[0]).toMatchObject({ stage: 'estimate', status: 'simulated' });
  });

  it('publishes a screen payload with alias and destination only', async () => {
    await api(server.baseUrl, '/queues/call-next', {
      method: 'POST',
      token: reception,
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.scheduledServiceId,
        resourceId: fixture.resourceId,
      },
    });
    const screen = await api(
      server.baseUrl,
      `/screens/${fixture.efectorId}/${fixture.scheduledServiceId}`,
    );
    expect(screen.status).toBe(200);
    expect(screen.body.screen.called.length).toBe(1);
    expect(screen.body.screen.called[0]).toMatchObject({
      displayName: 'Ana',
      destination: 'Consultorio 1',
    });
    expect(JSON.stringify(screen.body)).not.toContain('Paciente Remoto');
    expect(JSON.stringify(screen.body)).not.toContain('1100000009');
  });

  it('records each attempt and falls back to the screen when WhatsApp fails', async () => {
    const created = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: reception,
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.scheduledServiceId,
        patientName: 'Paciente Fallback',
        contactPhone: '+5491100000010',
        contactChannel: 'whatsapp',
      },
    });
    expect(created.status).toBe(201);
    const ticket = created.body.ticket;

    const failingWhatsApp = {
      channel: 'whatsapp' as const,
      send: async () => ({ status: 'failed' as const, error: 'gateway down' }),
    };
    const service = new NotificationService({
      db: server.db,
      hub: new RealtimeHub(),
      config: testConfig,
      transports: { whatsapp: failingWhatsApp },
    });
    const liveWithoutWhatsApp = new NotificationService({
      db: server.db,
      hub: new RealtimeHub(),
      config: { ...testConfig, NOTIFICATIONS_MODE: 'live' },
      transports: {},
    });

    const result = await service.notifyStage(ticket, 'turn', { channel: 'whatsapp' });
    expect(result).toEqual({ channel: 'screen', status: 'sent' });

    const turnAttempts = (await service.listForTicket(ticket.tenantId, ticket.id)).filter(
      (row) => row.stage === 'turn',
    );
    expect(turnAttempts.map((row) => [row.channel, row.status])).toEqual([
      ['whatsapp', 'failed'],
      ['screen', 'sent'],
    ]);

    const legacySms = { ...ticket, contactChannel: 'sms' as const };
    expect(service.chooseChannel(legacySms)).toBe('whatsapp');
    expect(service.chooseChannel({ ...ticket, contactChannel: null })).toBe('whatsapp');
    expect(liveWithoutWhatsApp.chooseChannel(ticket)).toBe('screen');

    const withCompanion = { ...ticket, companionPhone: '+5491100000020' };
    expect(service.destinationFor(withCompanion, 'whatsapp')).toBe('+5491100000020');
  });

  describe('get-ready warning', () => {
    const checkIn = async (serviceId: string, minute: number, contact: object) => {
      const result = await api(server.baseUrl, '/tickets/check-in', {
        method: 'POST',
        token: reception,
        body: {
          efectorId: fixture.efectorId,
          serviceId,
          patientName: `Paciente ${minute}`,
          scheduledAt: new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString(),
          ...contact,
        },
      });
      expect(result.status).toBe(201);
      return result.body.ticket.id as string;
    };
    const stages = async (id: string) => {
      await server.queue.drain();
      const rows = await server.notifications.listForTicket(fixture.tenantId, id);
      return rows.map((row) => row.stage);
    };
    const callNext = (serviceId: string) =>
      api(server.baseUrl, '/queues/call-next', {
        method: 'POST',
        token: reception,
        body: { efectorId: fixture.efectorId, serviceId },
      });
    const addService = async (mode: 'scheduled' | 'guardia') => {
      const [service] = await server.db
        .insert(services)
        .values({
          tenantId: fixture.tenantId,
          efectorId: fixture.efectorId,
          name: `Servicio ${randomUUID()}`,
          mode,
        })
        .returning();
      return service!.id;
    };

    it('reaches each patient once, in order, as the queue advances', async () => {
      const serviceId = await addService('scheduled');
      const phone = { contactPhone: '+5491100000030' };
      await checkIn(serviceId, 0, {});
      const noContact = await checkIn(serviceId, 1, {});
      const third = await checkIn(serviceId, 2, phone);
      const fourth = await checkIn(serviceId, 3, phone);

      expect(await stages(third)).toEqual(['estimate', 'get_ready']);
      expect(await stages(fourth)).toEqual(['estimate']);

      await callNext(serviceId);
      expect(await stages(fourth)).toEqual(['estimate', 'get_ready']);

      await callNext(serviceId);
      await callNext(serviceId);
      expect(await stages(third)).toEqual(['estimate', 'get_ready', 'turn']);
      expect(await stages(fourth)).toEqual(['estimate', 'get_ready']);
      expect(await stages(noContact)).not.toContain('get_ready');
    });

    it('sends a single warning when check-ins race', async () => {
      const serviceId = await addService('scheduled');
      const ids = await Promise.all(
        [0, 1, 2].map((minute) => checkIn(serviceId, minute, { contactPhone: '+5491100000031' })),
      );
      for (const id of ids) {
        expect((await stages(id)).filter((stage) => stage === 'get_ready')).toHaveLength(1);
      }
    });

    it('does not apply to guardia', async () => {
      const serviceId = await addService('guardia');
      const id = await checkIn(serviceId, 0, { contactPhone: '+5491100000032', priority: 3 });
      expect(await stages(id)).toEqual(['estimate']);
    });
  });
});
