import type { ManagementMetrics } from '@turnera/shared';

export interface MetricTicket {
  checkedInAt: Date | null;
  calledAt: Date | null;
  createdAt: Date;
  status: string;
  remoteWaiting: boolean;
  closedAt: Date | null;
}

const round = (value: number, digits = 4): number => Number(value.toFixed(digits));

export interface MetricsInput {
  efectorId: string;
  serviceId?: string | null;
  from: Date;
  to: Date;
  tickets: MetricTicket[];
}

/**
 * Management indicators. `averageWaitSeconds` averages checked-in -> called over
 * tickets that were actually called; the ratios use every ticket in the period.
 */
export function computeMetrics({
  efectorId,
  serviceId = null,
  from,
  to,
  tickets,
}: MetricsInput): ManagementMetrics {
  const inRange = tickets.filter((ticket) => {
    const reference = ticket.checkedInAt ?? ticket.createdAt;
    return reference >= from && reference <= to;
  });
  const total = inRange.length;
  const waits = inRange
    .filter((ticket) => ticket.checkedInAt && ticket.calledAt)
    .map((ticket) => (ticket.calledAt!.getTime() - ticket.checkedInAt!.getTime()) / 1000)
    .filter((seconds) => seconds >= 0);
  const averageWaitSeconds = waits.length
    ? Math.round(waits.reduce((sum, value) => sum + value, 0) / waits.length)
    : 0;
  const remote = inRange.filter((ticket) => ticket.remoteWaiting).length;
  const absent = inRange.filter((ticket) => ticket.status === 'absent').length;

  return {
    efectorId,
    serviceId,
    periodStart: from.toISOString(),
    periodEnd: to.toISOString(),
    ticketsTotal: total,
    averageWaitSeconds,
    remoteWaitRatio: total ? round(remote / total) : 0,
    noShowRate: total ? round(absent / total) : 0,
  };
}

/** Duration of each attended service, used as ETA samples. */
export function attendedDurationsSeconds(tickets: MetricTicket[]): number[] {
  return tickets
    .filter((ticket) => ticket.status === 'attended' && ticket.calledAt && ticket.closedAt)
    .map((ticket) => (ticket.closedAt!.getTime() - ticket.calledAt!.getTime()) / 1000)
    .filter((seconds) => seconds > 0);
}
