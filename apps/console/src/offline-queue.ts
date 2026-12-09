import {
  TurneraApiError,
  type CheckInInput,
  type TicketActionInput,
  type TriagePriority,
  type TurneraClient,
} from '@turnera/shared';

export type PendingAction =
  | { id: string; kind: 'checkIn'; key: string; input: CheckInInput }
  | {
      id: string;
      kind: 'callNext';
      key: string;
      input: { efectorId: string; serviceId: string; resourceId?: string };
    }
  | { id: string; kind: 'act'; key: string; ticketId: string; input: TicketActionInput }
  | {
      id: string;
      kind: 'retriage';
      key: string;
      ticketId: string;
      efectorId: string;
      priority: TriagePriority;
    };

const STORAGE_KEY = 'turnera.console.pending';

export function loadPending(): PendingAction[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PendingAction[]) : [];
  } catch {
    return [];
  }
}

export function savePending(actions: PendingAction[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(actions));
}

export function newKey(): string {
  return crypto.randomUUID();
}

export interface FlushReport {
  sent: number;
  remaining: number;
  rejected: number;
}

/**
 * Sends buffered actions in order. A validation error will never succeed on
 * retry, so it is dropped and reported; a network/5xx error stops the flush so
 * ordering is preserved and the rest is retried on the next reconnect.
 */
export async function flushPending(
  client: TurneraClient,
  actions: PendingAction[],
): Promise<FlushReport> {
  let sent = 0;
  let rejected = 0;
  let index = 0;

  for (; index < actions.length; index += 1) {
    const action = actions[index]!;
    try {
      if (action.kind === 'checkIn') {
        await client.checkIn(action.input, action.key);
      } else if (action.kind === 'callNext') {
        await client.callNext(action.input, action.key);
      } else if (action.kind === 'act') {
        await client.act(action.ticketId, action.input, action.key);
      } else {
        await client.retriage(action.ticketId, action.efectorId, action.priority, action.key);
      }
      sent += 1;
    } catch (error) {
      if (error instanceof TurneraApiError && error.status < 500) {
        // 409 REQUEST_IN_FLIGHT means the original is still committing; retry.
        if (error.status === 409 && error.code === 'REQUEST_IN_FLIGHT') break;
        rejected += 1;
        continue;
      }
      break;
    }
  }

  const remaining = actions.slice(index);
  savePending(remaining);
  return { sent, remaining: remaining.length, rejected };
}
