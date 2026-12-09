import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createDatabase, type Database } from '../../src/db/client.js';
import { migrateDown, migrateUp } from '../../src/db/migrate.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { efectores, resources, services, staffUsers, tenants } from '../../src/db/schema.js';
import { hashPassword } from '../../src/auth/password.js';
import { RealtimeHub } from '../../src/realtime/hub.js';
import { NotificationService } from '../../src/services/notifications.js';
import { QueueService } from '../../src/services/queue-service.js';
import { ConnectorService } from '../../src/services/connector-service.js';
import { createApp } from '../../src/app.js';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://turnera:turnera@localhost:5433/turnera_test';

export const TEST_PASSWORD = 'Turnera123!';

export async function isDatabaseAvailable(): Promise<boolean> {
  const client = new pg.Client({
    connectionString: TEST_DATABASE_URL,
    connectionTimeoutMillis: 2000,
  });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}

export async function resetDatabase(): Promise<void> {
  await migrateDown(TEST_DATABASE_URL, { all: true });
  await migrateUp(TEST_DATABASE_URL);
}

export async function truncateAll(db: Database): Promise<void> {
  await db.execute('TRUNCATE TABLE tenants CASCADE');
}

export const testConfig: AppConfig = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  AUTH_SECRET: 'test-secret-that-is-long-enough-0123456789',
  PUBLIC_BASE_URL: 'http://localhost:5174',
  CORS_ORIGINS: '*',
  NOTIFICATIONS_MODE: 'simulated',
  WHATSAPP_ENABLED: 'false',
  JOBS_ENABLED: 'false',
});

export type Role = 'admin' | 'reception' | 'nurse' | 'clinician';

export interface UserSeed {
  id: string;
  email: string;
}

export interface Fixture {
  tenantId: string;
  otherTenantId: string;
  efectorId: string;
  otherEfectorId: string;
  scheduledServiceId: string;
  guardiaServiceId: string;
  resourceId: string;
  otherResourceId: string;
  users: Record<Role | 'otherAdmin', UserSeed>;
}

export async function seedFixture(db: Database): Promise<Fixture> {
  const passwordHash = hashPassword(TEST_PASSWORD);

  const [tenant] = await db
    .insert(tenants)
    .values({ name: `Tenant A ${randomUUID()}` })
    .returning();
  const [otherTenant] = await db
    .insert(tenants)
    .values({ name: `Tenant B ${randomUUID()}` })
    .returning();
  if (!tenant || !otherTenant) throw new Error('could not seed tenants');

  const [efector] = await db
    .insert(efectores)
    .values({ tenantId: tenant.id, code: 'A', name: 'CAPS A' })
    .returning();
  const [otherEfector] = await db
    .insert(efectores)
    .values({ tenantId: otherTenant.id, code: 'B', name: 'CAPS B' })
    .returning();
  if (!efector || !otherEfector) throw new Error('could not seed efectores');

  const [scheduled] = await db
    .insert(services)
    .values({
      tenantId: tenant.id,
      efectorId: efector.id,
      name: 'Clínica médica',
      mode: 'scheduled',
      defaultGraceSeconds: 600,
    })
    .returning();
  const [guardia] = await db
    .insert(services)
    .values({
      tenantId: tenant.id,
      efectorId: efector.id,
      name: 'Guardia',
      mode: 'guardia',
      defaultGraceSeconds: 300,
    })
    .returning();
  if (!scheduled || !guardia) throw new Error('could not seed services');

  const [resource] = await db
    .insert(resources)
    .values({ tenantId: tenant.id, efectorId: efector.id, name: 'Consultorio 1' })
    .returning();
  const [otherResource] = await db
    .insert(resources)
    .values({ tenantId: tenant.id, efectorId: efector.id, name: 'Consultorio 2' })
    .returning();
  if (!resource || !otherResource) throw new Error('could not seed resources');

  const makeUser = async (
    tenantId: string,
    efectorId: string | null,
    role: Role,
    label: string,
  ): Promise<UserSeed> => {
    const email = `${label}-${randomUUID()}@turnera.local`;
    const [user] = await db
      .insert(staffUsers)
      .values({ tenantId, efectorId, email, passwordHash, role })
      .returning();
    if (!user) throw new Error('could not seed user');
    return { id: user.id, email: user.email };
  };

  return {
    tenantId: tenant.id,
    otherTenantId: otherTenant.id,
    efectorId: efector.id,
    otherEfectorId: otherEfector.id,
    scheduledServiceId: scheduled.id,
    guardiaServiceId: guardia.id,
    resourceId: resource.id,
    otherResourceId: otherResource.id,
    users: {
      admin: await makeUser(tenant.id, null, 'admin', 'admin'),
      reception: await makeUser(tenant.id, efector.id, 'reception', 'reception'),
      nurse: await makeUser(tenant.id, efector.id, 'nurse', 'nurse'),
      clinician: await makeUser(tenant.id, efector.id, 'clinician', 'clinician'),
      otherAdmin: await makeUser(otherTenant.id, null, 'admin', 'other-admin'),
    },
  };
}

export interface TestServer {
  baseUrl: string;
  db: Database;
  pool: pg.Pool;
  queue: QueueService;
  notifications: NotificationService;
  connectors: ConnectorService;
  hub: RealtimeHub;
  close: () => Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
  const { db, pool } = createDatabase(TEST_DATABASE_URL);
  const hub = new RealtimeHub();
  const notifications = new NotificationService({ db, hub, config: testConfig });
  const queue = new QueueService(db, hub, notifications, testConfig);
  const connectors = new ConnectorService(db, testConfig);
  const app = createApp({ config: testConfig, db, hub, queue, notifications, connectors });
  const server = app.listen(0);
  await once(server, 'listening');
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    db,
    pool,
    queue,
    notifications,
    connectors,
    hub,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    },
  };
}

export interface LoginResult {
  token: string;
  user: { id: string; email: string; role: Role; tenantId: string; efectorId: string | null };
}

export async function login(
  baseUrl: string,
  email: string,
  password = TEST_PASSWORD,
): Promise<LoginResult> {
  const response = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) {
    throw new Error(`login failed for ${email}: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as LoginResult;
}

export function authed(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

export async function api(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read ad-hoc JSON envelopes
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  return { status: response.status, body };
}
