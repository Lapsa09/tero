import type { QueueMode, TicketStatus } from '@turnera/shared';

export interface OrderableTicket {
  id: string;
  status: TicketStatus;
  priority: number | null;
  scheduledAt: Date | null;
  checkedInAt: Date | null;
  createdAt: Date;
}

const LAST = 999;

function priorityKey(ticket: OrderableTicket): number {
  return ticket.priority ?? LAST;
}

function timeKey(value: Date | null): number {
  return value ? value.getTime() : Number.POSITIVE_INFINITY;
}

/**
 * Order used by "call next".
 * - guardia: triage priority first (1 is most severe), then arrival.
 * - scheduled: appointment time first, then check-in, then creation.
 */
export function compareTickets(mode: QueueMode, a: OrderableTicket, b: OrderableTicket): number {
  if (mode === 'guardia') {
    const byPriority = priorityKey(a) - priorityKey(b);
    if (byPriority !== 0) return byPriority;
    const byArrival = timeKey(a.checkedInAt) - timeKey(b.checkedInAt);
    if (byArrival !== 0) return byArrival;
    return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
  }

  const bySchedule = timeKey(a.scheduledAt) - timeKey(b.scheduledAt);
  if (bySchedule !== 0) return bySchedule;
  const byCheckIn = timeKey(a.checkedInAt) - timeKey(b.checkedInAt);
  if (byCheckIn !== 0) return byCheckIn;
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

/**
 * A ticket can be called when it is waiting, the patient is present (checked in),
 * and — in guardia — a triage priority has been assigned.
 */
export function isCallable(mode: QueueMode, ticket: OrderableTicket): boolean {
  if (ticket.status !== 'waiting') return false;
  if (!ticket.checkedInAt) return false;
  if (mode === 'guardia' && ticket.priority == null) return false;
  return true;
}

export function callOrder<T extends OrderableTicket>(mode: QueueMode, tickets: T[]): T[] {
  return tickets
    .filter((ticket) => isCallable(mode, ticket))
    .sort((a, b) => compareTickets(mode, a, b));
}

/** Patients this close to the front are told to come back to the waiting room. */
export const GET_READY_POSITIONS = 3;

export function nearFront<T extends OrderableTicket>(mode: QueueMode, tickets: T[]): T[] {
  return callOrder(mode, tickets).slice(0, GET_READY_POSITIONS);
}

export function nextCallable<T extends OrderableTicket>(mode: QueueMode, tickets: T[]): T | null {
  return callOrder(mode, tickets)[0] ?? null;
}
