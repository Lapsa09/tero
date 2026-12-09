import type { ConnectorTier } from '@turnera/shared';
import type { Logger } from './logger.js';

export class HsiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'HsiError';
  }
}

export interface HsiPaths {
  login: string;
  turnos: string;
  guardia: string;
}

export interface HsiClientOptions {
  baseUrl: string;
  username: string;
  password: string;
  paths: HsiPaths;
  timeoutMs?: number;
  maxAttempts?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  logger?: Logger;
  /** Some installations name the login fields differently; the spike pins this. */
  loginPayload?: (username: string, password: string) => unknown;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function jitter(ms: number): number {
  return Math.round(ms * (0.75 + Math.random() * 0.5));
}

function tokenFrom(body: unknown, response: Response): string | null {
  const header = response.headers.get('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7);
  if (typeof body === 'string' && body.split('.').length === 3) return body;
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  for (const key of ['token', 'accessToken', 'access_token', 'jwt', 'idToken']) {
    const value = record[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

const ARRAY_KEYS = ['turnos', 'tickets', 'content', 'data', 'items', 'colas'];

function hasServiceIdentity(value: Record<string, unknown>): boolean {
  const service = (value.servicio ?? value.service ?? {}) as Record<string, unknown>;
  return Boolean(service.id ?? service.idServicio ?? service.servicioId ?? service.serviceId);
}

/**
 * Tier 2 hits `/turnos` and `/guardia`. Both usually answer with a list;
 * tolerate wrappers (`{turnos: [...]}`) and grouped service sections as well.
 */
function mergeRaw(parts: unknown[]): unknown {
  const rows: unknown[] = [];
  for (const part of parts) {
    if (Array.isArray(part)) {
      rows.push(...part);
      continue;
    }
    if (typeof part !== 'object' || part === null) {
      rows.push(part);
      continue;
    }
    const record = part as Record<string, unknown>;
    const arrayKey = ARRAY_KEYS.find((key) => Array.isArray(record[key]));
    if (arrayKey && !hasServiceIdentity(record)) {
      rows.push(...(record[arrayKey] as unknown[]));
    } else {
      rows.push(record);
    }
  }
  return rows;
}

/**
 * Read-only HSI REST client. No write method exists by design: the overlay
 * never mutates the clinical record. It re-authenticates on 401, retries
 * transient failures with exponential backoff, and never logs payloads.
 */
export class HsiClient {
  private token: string | null = null;
  private loginPromise: Promise<void> | null = null;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;

  constructor(private readonly options: HsiClientOptions) {
    this.doFetch = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxAttempts = options.maxAttempts ?? 3;
  }

  private url(path: string): string {
    return new URL(path, this.options.baseUrl).toString();
  }

  private async withTimeout(): Promise<{ signal: AbortSignal; cancel: () => void }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    return { signal: controller.signal, cancel: () => clearTimeout(timer) };
  }

  async login(): Promise<void> {
    // Tier 2 fetches turnos and guardia in parallel: one shared login keeps
    // the HSI auth endpoint from seeing a burst of identical requests.
    if (!this.loginPromise) {
      this.loginPromise = this.performLogin().finally(() => {
        this.loginPromise = null;
      });
    }
    return this.loginPromise;
  }

  private async performLogin(): Promise<void> {
    const payload = this.options.loginPayload
      ? this.options.loginPayload(this.options.username, this.options.password)
      : { username: this.options.username, password: this.options.password };
    const { signal, cancel } = await this.withTimeout();
    try {
      const response = await this.doFetch(this.url(this.options.paths.login), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
        signal,
      });
      const text = await response.text();
      const body: unknown = text ? safeJson(text) : null;
      if (!response.ok) {
        throw new HsiError(
          `HSI login failed with ${response.status}`,
          response.status,
          response.status >= 500 || response.status === 429,
        );
      }
      const token = tokenFrom(body, response);
      if (!token) throw new HsiError('HSI login returned no token', response.status, false);
      this.token = token;
      this.options.logger?.debug('hsi_login_ok');
    } catch (error) {
      if (error instanceof HsiError) throw error;
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new HsiError(aborted ? 'HSI login timed out' : 'HSI login request failed', null, true);
    } finally {
      cancel();
    }
  }

  /** Fetches the raw HSI payload for a tier; mapping happens separately. */
  async fetch(tier: ConnectorTier): Promise<unknown> {
    if (tier === 0) throw new HsiError('tier 0 must not call HSI', null, false);
    if (tier === 1) return this.getJson(this.options.paths.turnos);
    const [turnos, guardia] = await Promise.all([
      this.getJson(this.options.paths.turnos),
      this.getJson(this.options.paths.guardia),
    ]);
    return mergeRaw([turnos, guardia]);
  }

  private async getJson(path: string): Promise<unknown> {
    let attempt = 0;
    let reauthenticated = false;

    for (;;) {
      attempt += 1;
      if (!this.token) await this.login();
      const usedToken = this.token;
      const { signal, cancel } = await this.withTimeout();
      try {
        const response = await this.doFetch(this.url(path), {
          method: 'GET',
          headers: {
            accept: 'application/json',
            authorization: `Bearer ${usedToken}`,
          },
          signal,
        });

        // Invalidate only the token this request actually used: a sibling
        // request may already have refreshed it, and re-login would stampede.
        if (response.status === 401 && !reauthenticated) {
          reauthenticated = true;
          if (this.token === usedToken) this.token = null;
          attempt -= 1;
          continue;
        }

        if (!response.ok) {
          const retryable = response.status === 429 || response.status >= 500;
          const retryAfter = Number(response.headers.get('retry-after'));
          if (retryable && attempt < this.maxAttempts) {
            const delay =
              Number.isFinite(retryAfter) && retryAfter > 0
                ? retryAfter * 1000
                : jitter(500 * 2 ** (attempt - 1));
            this.options.logger?.warn('hsi_retry', {
              status: response.status,
              attempt,
              delayMs: delay,
            });
            await this.sleep(delay);
            continue;
          }
          throw new HsiError(
            `HSI request failed with ${response.status}`,
            response.status,
            retryable,
          );
        }

        const text = await response.text();
        return text ? safeJson(text) : null;
      } catch (error) {
        if (error instanceof HsiError) throw error;
        const aborted = error instanceof Error && error.name === 'AbortError';
        if (attempt < this.maxAttempts) {
          const delay = jitter(500 * 2 ** (attempt - 1));
          this.options.logger?.warn('hsi_retry', {
            reason: aborted ? 'timeout' : 'network',
            attempt,
            delayMs: delay,
          });
          await this.sleep(delay);
          continue;
        }
        throw new HsiError(aborted ? 'HSI request timed out' : 'HSI request failed', null, true);
      } finally {
        cancel();
      }
    }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
