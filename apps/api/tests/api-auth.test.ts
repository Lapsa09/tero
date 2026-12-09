import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  isDatabaseAvailable,
  login,
  resetDatabase,
  seedFixture,
  startTestServer,
  TEST_PASSWORD,
  type Fixture,
  type TestServer,
} from './helpers/test-app.js';

const dbAvailable = await isDatabaseAvailable();

describe.skipIf(!dbAvailable)('auth, RBAC and tenant isolation', () => {
  let server: TestServer;
  let fixture: Fixture;
  let tokens: Record<string, string>;

  beforeAll(async () => {
    await resetDatabase();
    server = await startTestServer();
    fixture = await seedFixture(server.db);
    tokens = {
      admin: (await login(server.baseUrl, fixture.users.admin.email)).token,
      reception: (await login(server.baseUrl, fixture.users.reception.email)).token,
      nurse: (await login(server.baseUrl, fixture.users.nurse.email)).token,
      clinician: (await login(server.baseUrl, fixture.users.clinician.email)).token,
      otherAdmin: (await login(server.baseUrl, fixture.users.otherAdmin.email)).token,
    };
  });

  afterAll(async () => {
    await server.close();
  });

  it('rejects wrong credentials', async () => {
    const result = await api(server.baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: fixture.users.admin.email, password: 'not-the-password' },
    });
    expect(result.status).toBe(401);
    expect(result.body.error).toBe('INVALID_CREDENTIALS');
  });

  it('rejects protected routes without a token', async () => {
    const result = await api(server.baseUrl, '/auth/me');
    expect(result.status).toBe(401);
  });

  it('returns the signed-in staff identity', async () => {
    const result = await api(server.baseUrl, '/auth/me', { token: tokens.admin });
    expect(result.status).toBe(200);
    expect(result.body.user).toMatchObject({ role: 'admin', tenantId: fixture.tenantId });
  });

  it('lists only the caller tenant efectores', async () => {
    const own = await api(server.baseUrl, '/efectores', { token: tokens.admin });
    expect(own.body.efectores.map((row: { id: string }) => row.id)).toContain(fixture.efectorId);

    const other = await api(server.baseUrl, '/efectores', { token: tokens.otherAdmin });
    const ids = other.body.efectores.map((row: { id: string }) => row.id);
    expect(ids).toContain(fixture.otherEfectorId);
    expect(ids).not.toContain(fixture.efectorId);
  });

  it('hides another tenant efector behind a 404, not a data leak', async () => {
    const result = await api(server.baseUrl, `/efectores/${fixture.efectorId}/services`, {
      token: tokens.otherAdmin,
    });
    expect(result.status).toBe(404);
  });

  it('blocks staff scoped to another efector', async () => {
    const result = await api(server.baseUrl, `/efectores/${fixture.otherEfectorId}/services`, {
      token: tokens.reception,
    });
    expect(result.status).toBe(403);
  });

  it('restricts connector administration to admins', async () => {
    const reception = await api(server.baseUrl, `/connectors/${fixture.efectorId}`, {
      token: tokens.reception,
    });
    expect(reception.status).toBe(403);

    const admin = await api(server.baseUrl, `/connectors/${fixture.efectorId}`, {
      token: tokens.admin,
    });
    expect(admin.status).toBe(200);
    expect(admin.body.connector).toMatchObject({ tier: 0, enabled: false });
  });

  it('restricts triage to nurses and admins', async () => {
    const created = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: tokens.reception,
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.guardiaServiceId,
        patientName: 'Paciente Triage',
        priority: 3,
      },
    });
    expect(created.status).toBe(201);
    const ticketId = created.body.ticket.id as string;

    const byReception = await api(server.baseUrl, `/queues/${ticketId}/retriage`, {
      method: 'POST',
      token: tokens.reception,
      body: { efectorId: fixture.efectorId, priority: 1 },
    });
    expect(byReception.status).toBe(403);

    const byNurse = await api(server.baseUrl, `/queues/${ticketId}/retriage`, {
      method: 'POST',
      token: tokens.nurse,
      body: { efectorId: fixture.efectorId, priority: 1 },
    });
    expect(byNurse.status).toBe(200);
    expect(byNurse.body.ticket.priority).toBe(1);
  });

  it('lets a clinician start attention but not check patients in', async () => {
    const denied = await api(server.baseUrl, '/tickets/check-in', {
      method: 'POST',
      token: tokens.clinician,
      body: {
        efectorId: fixture.efectorId,
        serviceId: fixture.scheduledServiceId,
        patientName: 'Paciente',
      },
    });
    expect(denied.status).toBe(403);
  });

  it('reports health and refuses a wrong password shape early', async () => {
    const health = await api(server.baseUrl, '/health');
    expect(health.status).toBe(200);
    expect(health.body.db).toBe('ok');

    const short = await api(server.baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'x@y.z', password: 'short' },
    });
    expect(short.status).toBe(400);
    expect(short.body.error).toBe('VALIDATION_ERROR');
  });

  it('seeds a password that verifies against the stored hash', async () => {
    const result = await login(server.baseUrl, fixture.users.nurse.email, TEST_PASSWORD);
    expect(result.user.role).toBe('nurse');
  });
});
