import type { QueueMode, TicketAction, TicketStatus } from '@turnera/shared';
import type { TriagePriority } from '@turnera/shared';

export type TransitionFailureCode = 'INVALID_TRANSITION' | 'TRIAGE_REQUIRED' | 'UNKNOWN_ACTION';

export type TransitionResult =
  { ok: true; status: TicketStatus } | { ok: false; code: TransitionFailureCode; message: string };

export interface TransitionInput {
  mode: QueueMode;
  status: TicketStatus;
  action: TicketAction;
}

const TERMINAL: TicketStatus[] = ['attended', 'absent'];

/**
 * Single source of truth for ticket state changes.
 *
 * Mode differences:
 * - scheduled: a never-called ticket can be marked absent ("no se presentó").
 * - guardia: a never-called ticket cannot be marked absent; absence always
 *   follows a call and sends the ticket back to triage.
 */
export function transition(input: TransitionInput): TransitionResult {
  const { mode, status, action } = input;

  switch (action) {
    case 'call':
      // Calling a called ticket again is the console's "Re-llamar".
      if (status === 'waiting' || status === 'called') return { ok: true, status: 'called' };
      return invalid(status, action, 'only waiting or called tickets can be called');

    case 'start':
      if (status === 'called') return { ok: true, status: 'in_attention' };
      return invalid(status, action, 'only called tickets can start attention');

    case 'attend':
      if (status === 'called' || status === 'in_attention') return { ok: true, status: 'attended' };
      return invalid(status, action, 'only called or in-attention tickets can be attended');

    case 'mark_absent':
      if (status === 'called' || status === 'in_attention') return { ok: true, status: 'absent' };
      if (mode === 'scheduled' && status === 'waiting') return { ok: true, status: 'absent' };
      if (mode === 'guardia' && status === 'waiting') {
        return invalid(status, action, 'guardia tickets must be called before being marked absent');
      }
      return invalid(status, action, 'ticket cannot be marked absent from its current state');

    case 'reschedule':
      if (status === 'absent') return { ok: true, status: 'waiting' };
      return invalid(status, action, 'only absent tickets can be rescheduled');

    case 'retriage':
      if (mode !== 'guardia') {
        return {
          ok: false,
          code: 'TRIAGE_REQUIRED',
          message: 'triage only applies to guardia queues',
        };
      }
      if (status === 'waiting') return { ok: true, status: 'waiting' };
      return invalid(status, action, 'only waiting tickets can be re-triaged');

    default:
      return { ok: false, code: 'UNKNOWN_ACTION', message: `unknown action: ${String(action)}` };
  }
}

function invalid(status: TicketStatus, action: TicketAction, reason: string): TransitionResult {
  return {
    ok: false,
    code: 'INVALID_TRANSITION',
    message: `cannot ${action} a ${status} ticket: ${reason}`,
  };
}

export function isTerminal(status: TicketStatus): boolean {
  return TERMINAL.includes(status);
}

/**
 * What happens when a called patient does not show up.
 * Scheduled queues offer a new turn; guardia re-triages instead of sending the
 * patient to the back of the queue (and never suggests leaving the vicinity).
 */
export function absencePolicy(mode: QueueMode): {
  outcome: 'reschedule' | 'retriage';
  patientMessage: string;
} {
  if (mode === 'guardia') {
    return {
      outcome: 'retriage',
      patientMessage:
        'No te pudimos ubicar. Acercate a enfermería para que te reevalúen: seguís en la guardia.',
    };
  }
  return {
    outcome: 'reschedule',
    patientMessage: 'No te pudimos ubicar. Podés reprogramar tu turno desde el mismo enlace.',
  };
}

export function isValidPriority(value: number): value is TriagePriority {
  return Number.isInteger(value) && value >= 1 && value <= 5;
}
