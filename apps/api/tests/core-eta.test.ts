import { describe, expect, it } from 'vitest';
import {
  confidenceFor,
  durationStats,
  estimateEta,
  estimateQueue,
  FALLBACK_SERVICE_SECONDS,
  quantile,
} from '../src/core/eta.js';

describe('ETA estimation', () => {
  it('computes quantiles with interpolation', () => {
    expect(quantile([100], 0.9)).toBe(100);
    expect(quantile([100, 200], 0.5)).toBe(150);
    expect(quantile([], 0.5)).toBe(0);
  });

  it('falls back when there is no history', () => {
    const stats = durationStats([]);
    expect(stats.sampleSize).toBe(0);
    expect(stats.p50).toBe(FALLBACK_SERVICE_SECONDS);
    expect(confidenceFor(stats.sampleSize)).toBe('low');
  });

  it('ignores non-positive samples', () => {
    const stats = durationStats([0, -5, Number.NaN, 600]);
    expect(stats.sampleSize).toBe(1);
    expect(stats.p50).toBe(600);
  });

  it('returns a range that widens with the queue ahead', () => {
    const stats = durationStats([600, 600, 600, 600, 600, 600, 600, 600]);
    const now = new Date('2026-01-01T12:00:00Z');
    const first = estimateEta({ ahead: 0, now, stats });
    const third = estimateEta({ ahead: 2, now, stats });
    expect(new Date(third.earliest).getTime()).toBeGreaterThan(new Date(first.earliest).getTime());
    expect(first.confidence).toBe('medium');
    expect(first.earliest).toBe('2026-01-01T12:00:00.000Z');
    expect(first.latest).toBe('2026-01-01T12:10:00.000Z');
  });

  it('anchors scheduled tickets to their appointment', () => {
    const stats = durationStats([600]);
    const now = new Date('2026-01-01T12:00:00Z');
    const eta = estimateEta({
      ahead: 0,
      now,
      stats,
      scheduledAt: new Date('2026-01-01T15:00:00Z'),
    });
    expect(eta.earliest).toBe('2026-01-01T15:00:00.000Z');
    expect(new Date(eta.latest).getTime()).toBeGreaterThanOrEqual(new Date(eta.earliest).getTime());
  });

  it('assigns one ETA per ticket in call order', () => {
    const stats = durationStats([600, 700, 800]);
    const etas = estimateQueue(
      [
        { id: 'a', scheduledAt: null },
        { id: 'b', scheduledAt: null },
      ],
      stats,
      new Date('2026-01-01T12:00:00Z'),
    );
    expect(etas.size).toBe(2);
    expect(new Date(etas.get('b')!.earliest).getTime()).toBeGreaterThan(
      new Date(etas.get('a')!.earliest).getTime(),
    );
  });
});
