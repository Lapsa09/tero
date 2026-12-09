import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorFeedEntry, ExternalRosterPayload } from '@turnera/shared';
import { syncOnce, type SyncDeps } from '../src/connector.js';
import type { CoreClient } from '../src/core-client.js';
import type { Logger } from '../src/logger.js';

interface FakeHsi {
  url: string;
  state: {
    logins: number;
    turnos: number;
    guardia: number;
    unauthorized: boolean;
    failTurnos: number;
    lastAuth: string | null;
  };
  close: () => Promise<void>;
  calls: { fetched: string[] };
}

async function startFakeHsi(): Promise<FakeHsi> {
  const state = {
    logins: 0,
    turnos: 0,
    guardia: 0,
    unauthorized: false,
    failTurnos: 0,
    lastAuth: null as string | null,
  };
  const calls = { fetched: [] as string[] };

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };

    if (request.method === 'POST' && request.url === '/api/auth/login') {
      state.logins += 1;
      request.resume();
      send(200, { token: `jwt-${state.logins}` });
      return;
    }

    state.lastAuth = request.headers.authorization ?? null;
    calls.fetched.push(request.url ?? '');

    if (state.unauthorized) {
      state.unauthorized = false;
      send(401, { error: 'expired' });
      return;
    }

    if (request.url === '/api/turnos') {
      if (state.failTurnos > 0) {
        state.failTurnos -= 1;
        send(503, { error: 'unavailable' });
        return;
      }
      state.turnos += 1;
      send(200, [
        {
          id: 't-1',
          servicio: { id: 'srv-1', nombre: 'Clínica Médica', tipo: 'turnos' },
          paciente: { nombre: 'Ana Pérez', documento: '30111222' },
          fechaTurno: '2026-12-04T10:30:00-03:00',
          estado: 'en espera',
          prioridad: 3,
          motivoConsulta: 'dolor abdominal',
          diagnostico: 'CIE-10 R10.4',
        },
      ]);
      return;
    }

    if (request.url === '/api/guardia') {
      state.guardia += 1;
      send(200, {
        turnos: [
          {
            id: 'g-1',
            servicio: { id: 'srv-g', nombre: 'Guardia', tipo: 'guardia' },
            paciente: { nombre: 'Luis Gómez' },
            estado: 'llamado',
            prioridad: 1,
            consultorio: 'Box 2',
          },
        ],
      });
      return;
    }

    send(404, { error: 'not found' });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fake HSI failed to listen');

  return {
    url: `http://127.0.0.1:${address.port}`,
    state,
    calls,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function entry(overrides: Partial<ConnectorFeedEntry> = {}): ConnectorFeedEntry {
  return {
    efectorId: 'efector-1',
    tenantId: 'tenant-1',
    tier: 2,
    enabled: true,
    baseUrl: 'http://127.0.0.1:1',
    username: 'turnera-readonly',
    secret: 'super-secret',
    pollIntervalSeconds: 30,
    ...overrides,
  };
}

function fakeCore() {
  const publishRoster = vi.fn(async (_entry: unknown, _roster: ExternalRosterPayload) => ({}));
  const reportStatus = vi.fn(
    async (_entry: unknown, _status: 'ok' | 'error', _error?: string | null) => undefined,
  );
  const core = {
    connectors: vi.fn(async () => []),
    publishRoster,
    reportStatus,
  } as unknown as CoreClient;
  return { core, publishRoster, reportStatus };
}

function deps(
  core: CoreClient,
  overrides: Partial<SyncDeps> = {},
): SyncDeps & { sleeps: number[] } {
  const sleeps: number[] = [];
  return {
    core,
    logger: silentLogger,
    paths: { login: '/api/auth/login', turnos: '/api/turnos', guardia: '/api/guardia' },
    timeoutMs: 2_000,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    sleeps,
    ...overrides,
  };
}

const servers: FakeHsi[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function fakeHsi(): Promise<FakeHsi> {
  const server = await startFakeHsi();
  servers.push(server);
  return server;
}

describe('HSI connector sync', () => {
  it('polls both turnos and guardia for tier 2 and publishes a clinical-free roster', async () => {
    const hsi = await fakeHsi();
    const { core, publishRoster, reportStatus } = fakeCore();

    const result = await syncOnce(entry({ baseUrl: hsi.url }), deps(core));

    expect(result.outcome).toBe('ok');
    expect(hsi.state.logins).toBe(1);
    expect(hsi.state.turnos).toBe(1);
    expect(hsi.state.guardia).toBe(1);
    expect(hsi.state.lastAuth).toMatch(/^Bearer jwt-/);

    expect(reportStatus).toHaveBeenCalledWith(expect.anything(), 'ok', null);
    const roster = publishRoster.mock.calls[0]![1];
    expect(roster.tier).toBe(2);
    expect(roster.services.map((service) => service.name)).toEqual(['Clínica Médica', 'Guardia']);
    expect(roster.tickets.map((ticket) => ticket.status)).toEqual(['waiting', 'called']);

    const serialized = JSON.stringify(roster);
    expect(serialized).not.toContain('motivoConsulta');
    expect(serialized).not.toContain('diagnostico');
    expect(serialized).not.toContain('dolor abdominal');
  });

  it('never calls HSI for tier 0', async () => {
    const hsi = await fakeHsi();
    const { core, publishRoster, reportStatus } = fakeCore();

    const result = await syncOnce(entry({ baseUrl: hsi.url, tier: 0 }), deps(core));

    expect(result.outcome).toBe('skipped');
    expect(hsi.calls.fetched).toHaveLength(0);
    expect(publishRoster).not.toHaveBeenCalled();
    expect(reportStatus).not.toHaveBeenCalled();
  });

  it('treats a disabled connector as skipped', async () => {
    const hsi = await fakeHsi();
    const { core, publishRoster } = fakeCore();

    const result = await syncOnce(entry({ baseUrl: hsi.url, enabled: false }), deps(core));

    expect(result.outcome).toBe('skipped');
    expect(hsi.calls.fetched).toHaveLength(0);
    expect(publishRoster).not.toHaveBeenCalled();
  });

  it('re-authenticates once on an expired token', async () => {
    const hsi = await fakeHsi();
    hsi.state.unauthorized = true;
    const { core, reportStatus } = fakeCore();

    const result = await syncOnce(entry({ baseUrl: hsi.url }), deps(core));

    expect(result.outcome).toBe('ok');
    expect(hsi.state.logins).toBe(2);
    expect(reportStatus).toHaveBeenCalledWith(expect.anything(), 'ok', null);
  });

  it('retries transient errors with backoff before succeeding', async () => {
    const hsi = await fakeHsi();
    hsi.state.failTurnos = 2;
    const { core } = fakeCore();
    const options = deps(core);

    const result = await syncOnce(entry({ baseUrl: hsi.url, tier: 1 }), options);

    expect(result.outcome).toBe('ok');
    expect(options.sleeps).toHaveLength(2);
    expect(options.sleeps[0]).toBeGreaterThan(0);
    expect(options.sleeps[1]).toBeGreaterThan(options.sleeps[0]!);
    expect(hsi.state.turnos).toBe(1);
  });

  it('degrades on an unreachable HSI without throwing and reports the error', async () => {
    const { core, publishRoster, reportStatus } = fakeCore();
    const result = await syncOnce(entry({ baseUrl: 'http://127.0.0.1:9', tier: 1 }), deps(core));

    expect(result.outcome).toBe('error');
    expect(publishRoster).not.toHaveBeenCalled();
    expect(reportStatus).toHaveBeenCalledWith(expect.anything(), 'error', expect.any(String));
    const reported = reportStatus.mock.calls[0]![2] as string;
    expect(reported).not.toMatch(/Ana|Pérez|dolor/i);
  });

  it('does not contact HSI when the stored configuration is incomplete', async () => {
    const hsi = await fakeHsi();
    const { core, reportStatus } = fakeCore();

    const result = await syncOnce(
      entry({ baseUrl: hsi.url, username: null, secret: null }),
      deps(core),
    );

    expect(result.outcome).toBe('error');
    expect(hsi.calls.fetched).toHaveLength(0);
    expect(reportStatus).toHaveBeenCalledWith(
      expect.anything(),
      'error',
      'connector configuration is incomplete',
    );
  });

  it('recovers on the next pass after a failure, without duplicating tickets', async () => {
    const hsi = await fakeHsi();
    const { core, publishRoster, reportStatus } = fakeCore();
    const options = deps(core);
    const config = entry({ baseUrl: hsi.url, tier: 1 });

    hsi.state.failTurnos = 5; // exhaust the client's retries
    const failed = await syncOnce(config, options);
    expect(failed.outcome).toBe('error');

    hsi.state.failTurnos = 0;
    const recovered = await syncOnce(config, options);
    expect(recovered.outcome).toBe('ok');

    const ids = publishRoster.mock.calls.flatMap((call) =>
      call[1].tickets.map((ticket) => ticket.externalId),
    );
    expect(ids).toEqual(['t-1']);
    expect(reportStatus).toHaveBeenLastCalledWith(expect.anything(), 'ok', null);
  });
});
