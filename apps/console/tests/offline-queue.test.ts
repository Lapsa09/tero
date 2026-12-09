import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurneraApiError, type TurneraClient } from '@turnera/shared';
import {
  flushPending,
  loadPending,
  savePending,
  type PendingAction,
} from '../src/offline-queue.js';

class MemoryStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

beforeAll(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

beforeEach(() => {
  localStorage.clear();
});

const efectorId = '11111111-1111-4111-8111-111111111111';
const serviceId = '22222222-2222-4222-8222-222222222222';
const ticketId = '33333333-3333-4333-8333-333333333333';

function checkInAction(key: string): PendingAction {
  return {
    id: key,
    kind: 'checkIn',
    key,
    input: { efectorId, serviceId, patientName: 'Paciente' },
  };
}

function callAction(key: string): PendingAction {
  return { id: key, kind: 'callNext', key, input: { efectorId, serviceId } };
}

function actAction(key: string): PendingAction {
  return { id: key, kind: 'act', key, ticketId, input: { efectorId, action: 'attend' } };
}

function fakeClient(overrides: Partial<Record<'checkIn' | 'callNext' | 'act', unknown>> = {}) {
  return {
    checkIn: vi.fn(async () => ({ ticket: { id: ticketId } })),
    callNext: vi.fn(async () => ({ ticket: { id: ticketId } })),
    act: vi.fn(async () => ({ ticket: { id: ticketId } })),
    retriage: vi.fn(async () => ({ ticket: { id: ticketId } })),
    ...overrides,
  } as unknown as TurneraClient;
}

describe('offline console queue', () => {
  it('persists actions and drops only validation failures', async () => {
    const client = fakeClient({
      checkIn: vi.fn(async () => {
        throw new TurneraApiError(422, 'VALIDATION_ERROR');
      }),
      callNext: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    const actions = [
      checkInAction('key-checkin-1'),
      callAction('key-call-1'),
      actAction('key-act-1'),
    ];

    const report = await flushPending(client, actions);

    expect(report).toEqual({ sent: 0, remaining: 2, rejected: 1 });
    expect(loadPending().map((action) => action.key)).toEqual(['key-call-1', 'key-act-1']);
    expect(client.act).not.toHaveBeenCalled();
  });

  it('sends buffered actions in order exactly once', async () => {
    const client = fakeClient();
    const actions = [
      checkInAction('key-checkin-2'),
      callAction('key-call-2'),
      actAction('key-act-2'),
    ];

    const report = await flushPending(client, actions);

    expect(report).toEqual({ sent: 3, remaining: 0, rejected: 0 });
    expect(client.checkIn).toHaveBeenCalledTimes(1);
    expect(client.callNext).toHaveBeenCalledWith({ efectorId, serviceId }, 'key-call-2');
    expect(loadPending()).toEqual([]);
  });

  it('keeps the in-flight request and the rest when the server is still committing', async () => {
    const client = fakeClient({
      callNext: vi.fn(async () => {
        throw new TurneraApiError(409, 'REQUEST_IN_FLIGHT');
      }),
    });
    const actions = [callAction('key-call-3'), actAction('key-act-3')];

    const report = await flushPending(client, actions);

    expect(report).toEqual({ sent: 0, remaining: 2, rejected: 0 });
    expect(loadPending().map((action) => action.key)).toEqual(['key-call-3', 'key-act-3']);
  });

  it('round-trips the pending buffer through storage', () => {
    savePending([checkInAction('key-checkin-4')]);
    expect(loadPending()).toHaveLength(1);
    expect(loadPending()[0]!.kind).toBe('checkIn');
  });
});
