import type { EtaConfidence, EtaRange } from '@turnera/shared';

export interface DurationStats {
  p10: number;
  p50: number;
  p90: number;
  sampleSize: number;
}

export const FALLBACK_SERVICE_SECONDS = 15 * 60;

export function median(values: number[]): number {
  return quantile(values, 0.5);
}

/** Linear-interpolated quantile over a sorted copy of the sample. */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const lowerValue = sorted[lower] ?? sorted[0]!;
  const upperValue = sorted[upper] ?? lowerValue;
  return lowerValue + (upperValue - lowerValue) * (position - lower);
}

export function durationStats(samplesSeconds: number[]): DurationStats {
  const cleaned = samplesSeconds.filter((value) => Number.isFinite(value) && value > 0);
  if (cleaned.length === 0) {
    return {
      p10: FALLBACK_SERVICE_SECONDS,
      p50: FALLBACK_SERVICE_SECONDS,
      p90: FALLBACK_SERVICE_SECONDS,
      sampleSize: 0,
    };
  }
  return {
    p10: quantile(cleaned, 0.1),
    p50: quantile(cleaned, 0.5),
    p90: quantile(cleaned, 0.9),
    sampleSize: cleaned.length,
  };
}

export function confidenceFor(sampleSize: number): EtaConfidence {
  if (sampleSize >= 20) return 'high';
  if (sampleSize >= 8) return 'medium';
  return 'low';
}

export interface EtaInput {
  ahead: number;
  now: Date;
  stats: DurationStats;
  scheduledAt?: Date | null;
}

/**
 * Explained ETA: finishing the `ahead` patients plus this patient's own service.
 * Returns a range (p10..p90) instead of a fake exact time.
 */
export function estimateEta({ ahead, now, stats, scheduledAt }: EtaInput): EtaRange {
  const safeAhead = Math.max(0, ahead);
  let earliestMs = now.getTime() + stats.p10 * 1000 * safeAhead;
  const latestMs = now.getTime() + stats.p90 * 1000 * (safeAhead + 1);

  if (scheduledAt) {
    earliestMs = Math.max(earliestMs, scheduledAt.getTime());
  }

  return {
    earliest: new Date(earliestMs).toISOString(),
    latest: new Date(Math.max(latestMs, earliestMs)).toISOString(),
    confidence: confidenceFor(stats.sampleSize),
    sampleSize: stats.sampleSize,
  };
}

export interface EtaTicket {
  id: string;
  scheduledAt: Date | null;
}

/** Estimates every ticket in call order: index 0 is next. */
export function estimateQueue(
  tickets: EtaTicket[],
  stats: DurationStats,
  now: Date,
): Map<string, EtaRange> {
  const result = new Map<string, EtaRange>();
  tickets.forEach((ticket, index) => {
    result.set(
      ticket.id,
      estimateEta({ ahead: index, now, stats, scheduledAt: ticket.scheduledAt }),
    );
  });
  return result;
}
