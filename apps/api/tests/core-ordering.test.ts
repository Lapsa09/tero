import { describe, expect, it } from 'vitest';
import { callOrder, compareTickets, isCallable, nextCallable } from '../src/core/ordering.js';

const base = {
  createdAt: new Date('2026-01-01T10:00:00Z'),
  checkedInAt: new Date('2026-01-01T10:00:00Z'),
  scheduledAt: null,
  status: 'waiting' as const,
  priority: null,
};

describe('queue ordering', () => {
  it('orders scheduled tickets by appointment time then check-in', () => {
    const early = {
      ...base,
      id: 'early',
      scheduledAt: new Date('2026-01-01T09:00:00Z'),
      checkedInAt: new Date('2026-01-01T09:30:00Z'),
    };
    const late = {
      ...base,
      id: 'late',
      scheduledAt: new Date('2026-01-01T10:00:00Z'),
      checkedInAt: new Date('2026-01-01T09:00:00Z'),
    };
    expect(
      [late, early].sort((a, b) => compareTickets('scheduled', a, b)).map((t) => t.id),
    ).toEqual(['early', 'late']);
  });

  it('orders guardia by triage priority, not arrival', () => {
    const low = {
      ...base,
      id: 'low',
      priority: 4,
      checkedInAt: new Date('2026-01-01T08:00:00Z'),
    };
    const high = {
      ...base,
      id: 'high',
      priority: 1,
      checkedInAt: new Date('2026-01-01T11:00:00Z'),
    };
    expect(nextCallable('guardia', [low, high])?.id).toBe('high');
  });

  it('puts un-triaged guardia tickets last', () => {
    const untriaged = { ...base, id: 'none', priority: null };
    const triaged = { ...base, id: 'triaged', priority: 5 };
    expect(callOrder('guardia', [untriaged, triaged]).map((t) => t.id)).toEqual(['triaged']);
  });

  it('requires check-in and, in guardia, a priority', () => {
    expect(isCallable('scheduled', { ...base, id: 'a' })).toBe(true);
    expect(isCallable('scheduled', { ...base, id: 'a', checkedInAt: null })).toBe(false);
    expect(isCallable('guardia', { ...base, id: 'a' })).toBe(false);
    expect(isCallable('guardia', { ...base, id: 'a', priority: 2 })).toBe(true);
  });

  it('never selects called or attended tickets', () => {
    const called = { ...base, id: 'called', status: 'called' as const };
    expect(nextCallable('scheduled', [called])).toBeNull();
  });

  it('falls back to arrival when priorities tie', () => {
    const first = {
      ...base,
      id: 'first',
      priority: 2,
      checkedInAt: new Date('2026-01-01T08:00:00Z'),
    };
    const second = {
      ...base,
      id: 'second',
      priority: 2,
      checkedInAt: new Date('2026-01-01T09:00:00Z'),
    };
    expect(nextCallable('guardia', [second, first])?.id).toBe('first');
  });
});
