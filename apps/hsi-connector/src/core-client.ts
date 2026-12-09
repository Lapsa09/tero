import type { ConnectorFeedEntry, ExternalRosterPayload } from '@turnera/shared';

export class CoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'CoreError';
  }
}

export interface CoreClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
}

/** Thin client for the core's token-guarded `/internal` endpoints. */
export function createCoreClient(options: CoreClientOptions) {
  const doFetch = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/$/, '');

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await doFetch(`${base}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-internal-token': options.token,
        ...(init.headers ?? {}),
      },
    });
    const text = await response.text();
    const body: unknown = text ? safeJson(text) : null;
    if (!response.ok) {
      throw new CoreError(`core request ${path} failed with ${response.status}`, response.status);
    }
    return body as T;
  }

  return {
    async connectors(): Promise<ConnectorFeedEntry[]> {
      const result = await call<{ connectors: ConnectorFeedEntry[] }>('/internal/connectors');
      return result.connectors;
    },
    async publishRoster(
      entry: Pick<ConnectorFeedEntry, 'tenantId' | 'efectorId'>,
      roster: ExternalRosterPayload,
    ): Promise<unknown> {
      return call('/internal/roster', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: entry.tenantId,
          efectorId: entry.efectorId,
          roster,
        }),
      });
    },
    async reportStatus(
      entry: Pick<ConnectorFeedEntry, 'tenantId' | 'efectorId'>,
      status: 'ok' | 'error',
      error?: string | null,
    ): Promise<void> {
      await call('/internal/connector-status', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: entry.tenantId,
          efectorId: entry.efectorId,
          status,
          error: error ?? null,
        }),
      });
    },
  };
}

export type CoreClient = ReturnType<typeof createCoreClient>;

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
