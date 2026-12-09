import type { ConnectorFeedEntry, ExternalRosterPayload } from '@turnera/shared';
import type { ConnectorConfig } from './config.js';
import type { CoreClient } from './core-client.js';
import { HsiClient, type HsiPaths } from './hsi-client.js';
import type { Logger } from './logger.js';
import { mapHsiRoster } from './mapping.js';

export interface SyncDeps {
  core: CoreClient;
  logger: Logger;
  paths: HsiPaths;
  timeoutMs: number;
  maxAttempts?: number;
  /** Test seams: never set these in production. */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export type SyncOutcome = 'ok' | 'error' | 'skipped';

/**
 * One read-only pass for one efector. Tier 0 short-circuits before any HSI
 * call, and a failure is reported to the core so the console can degrade
 * visibly without ever blocking the local queue.
 */
export async function syncOnce(
  entry: ConnectorFeedEntry,
  deps: SyncDeps,
): Promise<{ outcome: SyncOutcome; roster?: ExternalRosterPayload }> {
  if (!entry.enabled || entry.tier === 0) return { outcome: 'skipped' };

  if (!entry.baseUrl || !entry.username || !entry.secret) {
    await reportSafely(deps, entry, 'error', 'connector configuration is incomplete');
    return { outcome: 'error' };
  }

  try {
    const client = new HsiClient({
      baseUrl: entry.baseUrl,
      username: entry.username,
      password: entry.secret,
      paths: deps.paths,
      timeoutMs: deps.timeoutMs,
      ...(deps.maxAttempts === undefined ? {} : { maxAttempts: deps.maxAttempts }),
      ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
      ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
      logger: deps.logger,
    });
    const raw = await client.fetch(entry.tier);
    const roster = mapHsiRoster(raw, { tier: entry.tier });
    await deps.core.publishRoster(entry, roster);
    await reportSafely(deps, entry, 'ok', null);
    deps.logger.info('connector_sync_ok', {
      efectorId: entry.efectorId,
      tier: entry.tier,
      services: roster.services.length,
      tickets: roster.tickets.length,
    });
    return { outcome: 'ok', roster };
  } catch (error) {
    const message = sanitizeError(error);
    await reportSafely(deps, entry, 'error', message);
    deps.logger.error('connector_sync_failed', { efectorId: entry.efectorId, error: message });
    return { outcome: 'error' };
  }
}

/** Only our own error messages are known to be payload-free. */
function sanitizeError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'HsiError' || error.name === 'CoreError') return error.message;
    if (error.name === 'AbortError') return 'request timed out';
  }
  return 'unexpected connector error';
}

async function reportSafely(
  deps: SyncDeps,
  entry: ConnectorFeedEntry,
  status: 'ok' | 'error',
  error: string | null,
): Promise<void> {
  try {
    await deps.core.reportStatus(entry, status, error);
  } catch (reportError) {
    deps.logger.warn('connector_status_report_failed', {
      efectorId: entry.efectorId,
      error: reportError instanceof Error ? reportError.message : 'unknown',
    });
  }
}

interface Scheduled {
  entry: ConnectorFeedEntry;
  nextAt: number;
  failures: number;
  running: boolean;
}

const MAX_BACKOFF_MS = 5 * 60 * 1000;

/**
 * Refreshes the enabled-connector list from the core and schedules each
 * efector independently. One efector's broken HSI never stops another's poll.
 */
export class ConnectorRuntime {
  private readonly schedule = new Map<string, Scheduled>();
  private configTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly config: ConnectorConfig,
    private readonly core: CoreClient,
    private readonly logger: Logger,
  ) {}

  private deps(): SyncDeps {
    return {
      core: this.core,
      logger: this.logger,
      paths: {
        login: this.config.HSI_LOGIN_PATH,
        turnos: this.config.HSI_TURNOS_PATH,
        guardia: this.config.HSI_GUARDIA_PATH,
      },
      timeoutMs: this.config.HSI_TIMEOUT_MS,
    };
  }

  async refresh(): Promise<void> {
    try {
      const entries = await this.core.connectors();
      const seen = new Set<string>();
      for (const entry of entries) {
        seen.add(entry.efectorId);
        const existing = this.schedule.get(entry.efectorId);
        if (existing) {
          existing.entry = entry;
          if (!entry.enabled) existing.nextAt = Number.POSITIVE_INFINITY;
        } else {
          this.schedule.set(entry.efectorId, {
            entry,
            nextAt: 0,
            failures: 0,
            running: false,
          });
        }
      }
      for (const efectorId of this.schedule.keys()) {
        if (!seen.has(efectorId)) this.schedule.delete(efectorId);
      }
      this.logger.debug('connector_config_refreshed', { connectors: entries.length });
    } catch (error) {
      this.logger.warn('connector_config_refresh_failed', {
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  async runOnce(): Promise<void> {
    const deps = this.deps();
    const due = [...this.schedule.values()].filter((item) => item.entry.enabled);
    await Promise.allSettled(
      due.map(async (item) => {
        const result = await syncOnce(item.entry, deps);
        this.logger.debug('connector_run_once', {
          efectorId: item.entry.efectorId,
          outcome: result.outcome,
        });
      }),
    );
  }

  start(): void {
    if (this.config.RUN_ONCE) {
      void this.refresh().then(() => this.runOnce());
      return;
    }

    void this.refresh();
    this.configTimer = setInterval(
      () => void this.refresh(),
      this.config.CONFIG_REFRESH_SECONDS * 1000,
    );
    this.tickTimer = setInterval(() => void this.tick(), 1000);
  }

  stop(): void {
    this.stopped = true;
    if (this.configTimer) clearInterval(this.configTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.configTimer = null;
    this.tickTimer = null;
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    const now = Date.now();
    const due = [...this.schedule.values()].filter(
      (item) => item.entry.enabled && !item.running && item.nextAt <= now,
    );
    if (due.length === 0) return;

    const deps = this.deps();
    await Promise.allSettled(
      due.map(async (item) => {
        item.running = true;
        try {
          const result = await syncOnce(item.entry, deps);
          if (result.outcome === 'ok') {
            item.failures = 0;
            item.nextAt = Date.now() + item.entry.pollIntervalSeconds * 1000;
          } else if (result.outcome === 'error') {
            item.failures += 1;
            const backoff = Math.min(
              MAX_BACKOFF_MS,
              item.entry.pollIntervalSeconds * 1000 * 2 ** item.failures,
            );
            item.nextAt = Date.now() + backoff;
          } else {
            item.nextAt = Date.now() + item.entry.pollIntervalSeconds * 1000;
          }
        } finally {
          item.running = false;
        }
      }),
    );
  }
}
