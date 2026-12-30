import type {
  ConnectorState,
  ManagementMetrics,
  QueueSnapshot,
  StaffRole,
  TicketView,
  TriagePriority,
} from './domain.js';
import type { CheckInInput, ConnectorConfigInput, TicketActionInput } from './schemas.js';

export interface EfectorSummary {
  id: string;
  tenantId: string;
  code: string;
  name: string;
}

export interface ServiceSummary {
  id: string;
  tenantId: string;
  efectorId: string;
  name: string;
  mode: 'scheduled' | 'guardia';
  defaultGraceSeconds: number;
}

export interface ResourceSummary {
  id: string;
  tenantId: string;
  efectorId: string;
  name: string;
}

export interface StaffIdentity {
  id: string;
  email: string;
  role: StaffRole;
  tenantId: string;
  efectorId: string | null;
}

export interface LoginResponse {
  token: string;
  user: StaffIdentity;
}

export interface PatientView {
  ticket: TicketView;
  aheadCount: number | null;
}

/** Contract between the core and the out-of-process HSI connector. */
export interface ConnectorFeedEntry {
  efectorId: string;
  tenantId: string;
  tier: 0 | 1 | 2;
  enabled: boolean;
  baseUrl: string | null;
  username: string | null;
  secret: string | null;
  pollIntervalSeconds: number;
}

export interface ScreenView {
  efectorId: string;
  serviceId: string;
  mode: 'scheduled' | 'guardia';
  waitingCount: number;
  called: Array<{
    code: string;
    displayName: string;
    destination: string | null;
    /** Grows with every repeat, so the screen can announce the call again. */
    callCount: number;
  }>;
}

export class TurneraApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'TurneraApiError';
  }
}

export interface ClientOptions {
  baseUrl: string;
  token?: string | null;
  fetchImpl?: typeof fetch;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  token?: string | null;
}

/**
 * One client for the three frontends and the connector. Keeping it in
 * `@turnera/shared` means a contract change breaks every caller at once.
 */
export function createTurneraClient(options: ClientOptions) {
  const doFetch = options.fetchImpl ?? fetch;
  let token = options.token ?? null;

  async function request<T>(path: string, requestOptions: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const auth = requestOptions.token === undefined ? token : requestOptions.token;
    if (auth) headers.authorization = `Bearer ${auth}`;
    if (requestOptions.idempotencyKey) headers['idempotency-key'] = requestOptions.idempotencyKey;

    const response = await doFetch(`${options.baseUrl}${path}`, {
      method: requestOptions.method ?? 'GET',
      headers,
      body: requestOptions.body === undefined ? undefined : JSON.stringify(requestOptions.body),
    });

    const text = await response.text();
    const payload = text ? (JSON.parse(text) as unknown) : null;
    if (!response.ok) {
      const error = (payload ?? {}) as { error?: string; message?: string };
      throw new TurneraApiError(response.status, error.error ?? 'REQUEST_FAILED', error.message);
    }
    return payload as T;
  }

  const query = (params: Record<string, string | undefined>): string => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value) search.set(key, value);
    }
    const serialized = search.toString();
    return serialized ? `?${serialized}` : '';
  };

  return {
    setToken(next: string | null) {
      token = next;
    },
    getToken() {
      return token;
    },

    async login(email: string, password: string): Promise<LoginResponse> {
      const result = await request<LoginResponse>('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      token = result.token;
      return result;
    },
    me(): Promise<{ user: StaffIdentity }> {
      return request('/auth/me');
    },
    efectores(): Promise<{ efectores: EfectorSummary[] }> {
      return request('/efectores');
    },
    services(efectorId: string): Promise<{ services: ServiceSummary[] }> {
      return request(`/efectores/${efectorId}/services`);
    },
    resources(efectorId: string): Promise<{ resources: ResourceSummary[] }> {
      return request(`/efectores/${efectorId}/resources`);
    },
    queue(efectorId: string, serviceId: string): Promise<{ queue: QueueSnapshot }> {
      return request(`/queues${query({ efectorId, serviceId })}`);
    },
    checkIn(input: CheckInInput, idempotencyKey?: string): Promise<{ ticket: TicketView }> {
      return request('/tickets/check-in', { method: 'POST', body: input, idempotencyKey });
    },
    search(efectorId: string, q: string): Promise<{ tickets: TicketView[] }> {
      return request(`/tickets/search${query({ efectorId, q })}`);
    },
    ticket(ticketId: string, efectorId: string): Promise<{ ticket: TicketView }> {
      return request(`/tickets/${ticketId}${query({ efectorId })}`);
    },
    link(ticketId: string, efectorId: string): Promise<{ url: string; expiresInSeconds: number }> {
      return request(`/tickets/${ticketId}/link${query({ efectorId })}`);
    },
    callNext(
      input: {
        efectorId: string;
        serviceId: string;
        resourceId?: string;
        destinationLabel?: string;
      },
      idempotencyKey?: string,
    ): Promise<{ ticket: TicketView }> {
      return request('/queues/call-next', { method: 'POST', body: input, idempotencyKey });
    },
    act(
      ticketId: string,
      input: TicketActionInput,
      idempotencyKey?: string,
    ): Promise<{ ticket: TicketView }> {
      return request(`/queues/${ticketId}/actions`, {
        method: 'POST',
        body: input,
        idempotencyKey,
      });
    },
    retriage(
      ticketId: string,
      efectorId: string,
      priority: TriagePriority,
      idempotencyKey?: string,
    ): Promise<{ ticket: TicketView }> {
      return request(`/queues/${ticketId}/retriage`, {
        method: 'POST',
        body: { efectorId, priority },
        idempotencyKey,
      });
    },
    metrics(
      efectorId: string,
      from: string,
      to: string,
      serviceId?: string,
    ): Promise<{ metrics: ManagementMetrics }> {
      return request(`/metrics${query({ efectorId, from, to, serviceId })}`);
    },
    connector(efectorId: string): Promise<{ connector: ConnectorState }> {
      return request(`/connectors/${efectorId}`);
    },
    saveConnector(
      efectorId: string,
      input: ConnectorConfigInput,
    ): Promise<{ connector: ConnectorState }> {
      return request(`/connectors/${efectorId}`, { method: 'PUT', body: input });
    },

    patient(patientToken: string): Promise<PatientView> {
      return request(`/p/${encodeURIComponent(patientToken)}`, { token: null });
    },
    onMyWay(patientToken: string, graceSeconds?: number): Promise<{ ticket: TicketView }> {
      return request(`/p/${encodeURIComponent(patientToken)}/on-my-way`, {
        method: 'POST',
        token: null,
        body: graceSeconds === undefined ? {} : { graceSeconds },
      });
    },
    screen(efectorId: string, serviceId: string): Promise<{ screen: ScreenView }> {
      return request(`/screens/${efectorId}/${serviceId}`, { token: null });
    },

    /** SSE feed for the console. EventSource cannot send headers, so the token
     *  travels in the query string and is validated server-side. */
    subscribeQueue(
      efectorId: string,
      serviceId: string,
      handlers: { onEvent?: (event: string, data: unknown) => void; onError?: () => void },
    ): () => void {
      const url = `${options.baseUrl}/queues/stream${query({
        token: token ?? undefined,
        efectorId,
        serviceId,
      })}`;
      const source = new EventSource(url);
      const onMessage = (event: MessageEvent<string>) => {
        try {
          handlers.onEvent?.(event.type, event.data ? JSON.parse(event.data) : null);
        } catch {
          handlers.onEvent?.(event.type, event.data);
        }
      };
      for (const name of ['ready', 'queue.updated', 'ticket.updated', 'ticket.escalated']) {
        source.addEventListener(name, onMessage as EventListener);
      }
      source.onerror = () => handlers.onError?.();
      return () => source.close();
    },
  };
}

export type TurneraClient = ReturnType<typeof createTurneraClient>;
