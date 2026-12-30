import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { notifications, retentionRuns, tickets } from '../src/db/schema.js';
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

describe.skipIf(!dbAvailable)('data retention', () => {
  let server: TestServer;
  let fixture: Fixture;
  let admin: string;
  let ticketId: string;

  beforeAll(async () => {
    await resetDatabase();
    server = await startTestServer();
    fixture = await seedFixture(server.db);
    admin = (await login(server.baseUrl, fixture.users.admin.email)).token;

    const created = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: (await login(server.baseUrl, fixture.users.reception.email)).token,
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.scheduledServiceId,
        patientName: 'Paciente Viejo',
        patientDocument: '11222333',
        contactPhone: '+5491100000010',
        contactChannel: 'whatsapp',
      },
    });
    ticketId = created.body.ticket.id;

    // Age the ticket beyond the retention window, keeping it operational.
    await server.db
      .update(tickets)
      .set({ createdAt: sql`now() - interval '400 days'` })
      .where(eq(tickets.id, ticketId));
    await server.db
      .update(notifications)
      .set({ createdAt: sql`now() - interval '400 days'` })
      .where(eq(notifications.ticketId, ticketId));
  });

  afterAll(async () => {
    await server.close();
  });

  it('restricts retention runs to admins', async () => {
    const nurse = (await login(server.baseUrl, fixture.users.nurse.email)).token;
    const result = await api(server.baseUrl, '/admin/retention/run', {
      method: 'POST',
      token: nurse,
    });
    expect(result.status).toBe(403);
  });

  it('anonymizes identifiers but keeps operational history', async () => {
    const result = await api(server.baseUrl, '/admin/retention/run', {
      method: 'POST',
      token: admin,
    });
    expect(result.status).toBe(200);
    expect(result.body.retention.ticketsAnonymized).toBeGreaterThanOrEqual(1);
    expect(result.body.retention.notificationsDeleted).toBeGreaterThanOrEqual(1);

    const [row] = await server.db.select().from(tickets).where(eq(tickets.id, ticketId));
    expect(row).toBeTruthy();
    expect(row?.patientName).toBeNull();
    expect(row?.patientDocument).toBeNull();
    expect(row?.contactPhone).toBeNull();
    expect(row?.code).toBeTruthy();
    expect(row?.status).toBeTruthy();
  });

  it('keeps a log of retention runs for auditing', async () => {
    const result = await api(server.baseUrl, '/admin/retention/runs', { token: admin });
    expect(result.status).toBe(200);
    expect(result.body.runs.length).toBeGreaterThanOrEqual(1);

    const [row] = await server.db.select().from(retentionRuns).limit(1);
    expect(row?.ticketsAnonymized).toBeGreaterThanOrEqual(1);
  });

  it('is idempotent: a second run anonymizes nothing new', async () => {
    const result = await api(server.baseUrl, '/admin/retention/run', {
      method: 'POST',
      token: admin,
    });
    expect(result.body.retention.ticketsAnonymized).toBe(0);
    expect(result.body.retention.notificationsDeleted).toBe(0);
  });
});
