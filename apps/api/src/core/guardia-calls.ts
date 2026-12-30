import type { QueueMode, TicketStatus } from '@turnera/shared';

export interface CallPolicy {
  repeatSeconds: number;
  maxRepeats: number;
}

export interface CallCycle {
  mode: QueueMode;
  status: TicketStatus;
  /** When staff last called (or re-called) the patient; repeats do not move it. */
  callCycleAt: Date | null;
  repeatCount: number;
  escalatedAt: Date | null;
  onMyWayAt: Date | null;
}

export type CallStep =
  { type: 'wait' } | { type: 'repeat'; repeatCount: number } | { type: 'escalate' };

/**
 * What to do with an unanswered guardia call: repeat it every `repeatSeconds`,
 * then hand it to staff one interval after the last repeat. It never closes the
 * ticket: only a person can decide that a guardia patient is absent.
 *
 * "On my way" silences the repeats of this call but not the escalation: a
 * patient who said they were coming and did not arrive still needs a person.
 */
export function nextCallStep(cycle: CallCycle, now: Date, policy: CallPolicy): CallStep {
  if (cycle.mode !== 'guardia' || cycle.status !== 'called') return { type: 'wait' };
  if (!cycle.callCycleAt || cycle.escalatedAt) return { type: 'wait' };

  const elapsedMs = now.getTime() - cycle.callCycleAt.getTime();
  const intervals = Math.floor(elapsedMs / (policy.repeatSeconds * 1000));
  if (intervals > policy.maxRepeats) return { type: 'escalate' };

  const onMyWay = cycle.onMyWayAt !== null && cycle.onMyWayAt >= cycle.callCycleAt;
  // Counting elapsed intervals sends one repeat, not a burst, after a restart.
  if (intervals > cycle.repeatCount && !onMyWay) return { type: 'repeat', repeatCount: intervals };
  return { type: 'wait' };
}
