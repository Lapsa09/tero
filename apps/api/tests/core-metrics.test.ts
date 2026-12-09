import { describe, expect, it } from 'vitest';
import {
  attendedDurationsSeconds,
  computeMetrics,
  type MetricTicket,
} from '../src/core/metrics.js';

const from = new Date('2026-01-01T00:00:00Z');
const to = new Date('2026-01-02T00:00:00Z');
const base = {
  checkedInAt: new Date('2026-01-01T10:00:00Z'),
  createdAt: new Date('2026-01-01T09:55:00Z'),
  remoteWaiting: false,
  status: 'attended',
  closedAt: new Date('2026-01-01T10:20:00Z'),
  calledAt: new Date('2026-01-01T10:10:00Z'),
};

describe('management metrics', () => {
  it('computes wait, remote ratio and no-show rate', () => {
    const tickets: MetricTicket[] = [
      base,
      { ...base, remoteWaiting: true, calledAt: new Date('2026-01-01T10:20:00Z') },
      { ...base, status: 'absent', calledAt: null, closedAt: null },
      { ...base, status: 'absent', calledAt: null, closedAt: null },
    ];
    const metrics = computeMetrics({ efectorId: 'e1', from, to, tickets });
    expect(metrics.ticketsTotal).toBe(4);
    expect(metrics.averageWaitSeconds).toBe(900); // (10 + 20) / 2 minutes
    expect(metrics.remoteWaitRatio).toBe(0.25);
    expect(metrics.noShowRate).toBe(0.5);
  });

  it('excludes tickets outside the period', () => {
    const metrics = computeMetrics({
      efectorId: 'e1',
      from,
      to,
      tickets: [
        {
          ...base,
          checkedInAt: new Date('2025-12-01T00:00:00Z'),
          createdAt: new Date('2025-12-01T00:00:00Z'),
        },
      ],
    });
    expect(metrics.ticketsTotal).toBe(0);
    expect(metrics.averageWaitSeconds).toBe(0);
  });

  it('never divides by zero', () => {
    const metrics = computeMetrics({ efectorId: 'e1', from, to, tickets: [] });
    expect(metrics).toMatchObject({
      ticketsTotal: 0,
      averageWaitSeconds: 0,
      remoteWaitRatio: 0,
      noShowRate: 0,
    });
  });

  it('extracts attended durations as ETA samples', () => {
    const durations = attendedDurationsSeconds([
      base,
      { ...base, status: 'waiting', closedAt: null, calledAt: null },
    ]);
    expect(durations).toEqual([600]);
  });
});
