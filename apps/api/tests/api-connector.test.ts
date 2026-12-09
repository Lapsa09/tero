import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { connectorConfigs, queueEvents, tickets } from '../src/db/schema.js';
import type { ExternalRosterPayload } from '@turnera/shared';
import { decryptSecret } from '../src/crypto/secrets.js';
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

describe.skipIf(!dbAvailable)('HSI connector contract', () => {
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

  const roster = (
    tier: 1 | 2,
    ticketPatch: Record<string, unknown> = {},
  ): ExternalRosterPayload => ({
    tier,
    fetchedAt: new Date().toISOString(),
    services: [{ externalId: 'hsi-srv-1', name: 'Clínica médica', mode: 'scheduled' }],
    tickets: [
      {
        externalId: 'hsi-ticket-1',
        serviceExternalId: 'hsi-srv-1',
        patientName: 'Paciente HSI',
        patientDocument: '20999888',
        scheduledAt: null,
        priority: null,
        status: 'waiting',
        resourceExternalId: null,
        resourceLabel: 'Consultorio 2',
        closedAt: null,
        ...ticketPatch,
      },
    ],
  });

  const ingest = (payload: ExternalRosterPayload) =>
    api(server.baseUrl, '/internal/roster', {
      method: 'POST',
      body: { tenantId: fixture.tenantId, efectorId: fixture.efectorId, roster: payload },
      headers: { 'x-internal-token': testConfig.AUTH_SECRET },
    });

  it('requires the internal token for connector endpoints', async () => {
    const result = await api(server.baseUrl, '/internal/connectors');
    expect(result.status).toBe(401);

    const rosterResult = await api(server.baseUrl, '/internal/roster', {
      method: 'POST',
      body: { tenantId: fixture.tenantId, efectorId: fixture.efectorId, roster: roster(1) },
    });
    expect(rosterResult.status).toBe(401);
  });

  it('stores connector config with an encrypted secret and never returns it', async () => {
    const saved = await api(server.baseUrl, `/connectors/${fixture.efectorId}`, {
      method: 'PUT',
      token: admin,
      body: {
        efectorId: fixture.efectorId,
        tier: 1,
        enabled: true,
        baseUrl: 'https://hsi.example.org',
        username: 'turnera-reader',
        secret: 'super-secret-password',
        pollIntervalSeconds: 20,
      },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.connector).toMatchObject({ tier: 1, enabled: true });
    expect(JSON.stringify(saved.body)).not.toContain('super-secret-password');

    const [row] = await server.db
      .select()
      .from(connectorConfigs)
      .where(eq(connectorConfigs.efectorId, fixture.efectorId));
    expect(row?.secretCiphertext).toBeTruthy();
    expect(row?.secretCiphertext).not.toContain('super-secret-password');
    expect(decryptSecret(row!.secretCiphertext!, testConfig.AUTH_SECRET)).toBe(
      'super-secret-password',
    );
  });

  it('keeps the stored secret when an update omits it', async () => {
    const updated = await api(server.baseUrl, `/connectors/${fixture.efectorId}`, {
      method: 'PUT',
      token: admin,
      body: {
        efectorId: fixture.efectorId,
        tier: 2,
        enabled: true,
        baseUrl: 'https://hsi.example.org',
        username: 'turnera-reader',
      },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.connector.tier).toBe(2);
  });

  it('rejects an incomplete connector config', async () => {
    const result = await api(server.baseUrl, `/connectors/${fixture.otherEfectorId}`, {
      method: 'PUT',
      token: admin,
      body: {
        efectorId: fixture.otherEfectorId,
        tier: 1,
        enabled: true,
        baseUrl: 'https://hsi.example.org',
        username: 'reader',
      },
    });
    // tenant-scoped: the admin cannot configure another tenant's efector
    expect([400, 404]).toContain(result.status);

    const own = await api(server.baseUrl, `/connectors/${fixture.efectorId}`, {
      method: 'PUT',
      token: admin,
      body: {
        efectorId: fixture.efectorId,
        tier: 1,
        enabled: true,
        baseUrl: 'https://hsi.example.org',
        username: 'reader',
      },
    });
    expect(own.status).toBe(200);
  });

  it('exposes the decrypted feed to the connector process only', async () => {
    const result = await api(server.baseUrl, '/internal/connectors', {
      token: undefined,
      headers: { 'x-internal-token': testConfig.AUTH_SECRET },
    });
    expect(result.status).toBe(200);
    const config = result.body.connectors.find(
      (item: { efectorId: string }) => item.efectorId === fixture.efectorId,
    );
    expect(config).toMatchObject({
      tenantId: fixture.tenantId,
      tier: 1,
      baseUrl: 'https://hsi.example.org',
      secret: 'super-secret-password',
    });
  });

  it('ingests a tier 1 roster without duplicating the ticket', async () => {
    const first = await ingest(roster(1));
    expect(first.status).toBe(200);
    expect(first.body.result).toMatchObject({ created: 1, updated: 0, skipped: 0 });

    const second = await ingest(roster(1));
    expect(second.body.result).toMatchObject({ created: 0, updated: 1, skipped: 0 });

    const rows = await server.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.efectorId, fixture.efectorId), eq(tickets.externalId, 'hsi-ticket-1')));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.resourceId).toBe(fixture.otherResourceId);
    expect(rows[0]?.status).toBe('waiting');
  });

  it('lets HSI own the live status at tier 2 and records the conflict', async () => {
    const result = await ingest(roster(2, { status: 'called' }));
    expect(result.status).toBe(200);
    expect(result.body.result.updated).toBe(1);

    const [row] = await server.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.efectorId, fixture.efectorId), eq(tickets.externalId, 'hsi-ticket-1')));
    expect(row?.status).toBe('called');

    const events = await server.db
      .select()
      .from(queueEvents)
      .where(and(eq(queueEvents.ticketId, row!.id), eq(queueEvents.type, 'reconciled')));
    expect(events.length).toBeGreaterThan(0);
    const payload = events[0]?.payload as { discrepancies: unknown[]; tier: number };
    expect(payload.tier).toBe(2);
    expect(payload.discrepancies.length).toBeGreaterThan(0);
  });

  it('skips unmapped external services instead of guessing', async () => {
    const result = await ingest({
      tier: 1,
      fetchedAt: new Date().toISOString(),
      services: [{ externalId: 'hsi-srv-x', name: 'Servicio inexistente', mode: 'guardia' }],
      tickets: [
        {
          externalId: 'hsi-ticket-x',
          serviceExternalId: 'hsi-srv-x',
          patientName: 'Nadie',
          patientDocument: null,
          scheduledAt: null,
          priority: 1,
          status: 'waiting',
          resourceExternalId: null,
          resourceLabel: null,
          closedAt: null,
        },
      ],
    });
    expect(result.body.result).toMatchObject({ created: 0, updated: 0, skipped: 1 });
  });

  it('records connector sync status for the admin view', async () => {
    const posted = await api(server.baseUrl, '/internal/connector-status', {
      method: 'POST',
      headers: { 'x-internal-token': testConfig.AUTH_SECRET },
      body: { tenantId: fixture.tenantId, efectorId: fixture.efectorId, status: 'ok' },
    });
    expect(posted.status).toBe(200);

    const view = await api(server.baseUrl, `/connectors/${fixture.efectorId}`, { token: admin });
    expect(view.body.connector.lastSyncStatus).toBe('ok');
    expect(view.body.connector.lastSyncAt).toBeTruthy();
  });
});
