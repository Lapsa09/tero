import type { ConnectorTier, ExternalTicketRecord, TicketStatus } from '@turnera/shared';

export const RECONCILED_FIELDS = [
  'patientName',
  'patientDocument',
  'scheduledAt',
  'serviceId',
  'priority',
  'status',
  'resourceId',
  'checkedInAt',
  'closedAt',
] as const;

export type ReconciledField = (typeof RECONCILED_FIELDS)[number];
export type FieldOwner = 'hsi' | 'console';

export interface LocalTicket {
  patientName: string | null;
  patientDocument: string | null;
  scheduledAt: Date | null;
  serviceId: string;
  priority: number | null;
  status: TicketStatus;
  resourceId: string | null;
  checkedInAt: Date | null;
  closedAt: Date | null;
}

export interface Discrepancy {
  field: ReconciledField;
  localValue: unknown;
  externalValue: unknown;
  winner: FieldOwner;
}

export interface ReconcileResult<T extends LocalTicket> {
  ticket: T;
  discrepancies: Discrepancy[];
  tier: ConnectorTier;
}

/**
 * Field-level ownership between HSI and turnera.
 * Every field has exactly one owner; the owner wins and conflicts are logged.
 */
export function fieldOwners(tier: ConnectorTier): Record<ReconciledField, FieldOwner> {
  if (tier === 0) {
    return Object.fromEntries(RECONCILED_FIELDS.map((field) => [field, 'console'])) as Record<
      ReconciledField,
      FieldOwner
    >;
  }

  const roster: ReconciledField[] = ['patientName', 'patientDocument', 'scheduledAt', 'serviceId'];

  if (tier === 1) {
    return Object.fromEntries(
      RECONCILED_FIELDS.map((field) => [field, roster.includes(field) ? 'hsi' : 'console']),
    ) as Record<ReconciledField, FieldOwner>;
  }

  // Tier 2: HSI owns the live queue as well, except the physical presence that
  // only the console can observe at the door.
  return Object.fromEntries(
    RECONCILED_FIELDS.map((field) => [field, field === 'checkedInAt' ? 'console' : 'hsi']),
  ) as Record<ReconciledField, FieldOwner>;
}

const toDate = (value: string | null): Date | null => (value ? new Date(value) : null);

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

/**
 * Merges the external roster snapshot into a local ticket.
 * External values are mapped onto turnera fields before they get here.
 */
export function reconcileTicket<T extends LocalTicket>(
  local: T,
  external: ExternalTicketRecord,
  tier: ConnectorTier,
): ReconcileResult<T> {
  const owners = fieldOwners(tier);
  const merged: T = { ...local };
  const discrepancies: Discrepancy[] = [];

  const externalValues: Record<ReconciledField, unknown> = {
    patientName: external.patientName,
    patientDocument: external.patientDocument,
    scheduledAt: toDate(external.scheduledAt),
    serviceId: external.serviceExternalId,
    priority: external.priority,
    status: external.status,
    resourceId: external.resourceExternalId,
    checkedInAt: null,
    closedAt: toDate(external.closedAt),
  };

  for (const field of RECONCILED_FIELDS) {
    const externalValue = externalValues[field];
    if (externalValue === null || externalValue === undefined) continue;
    const localValue = local[field];
    if (owners[field] === 'hsi') {
      if (!sameValue(localValue, externalValue)) {
        discrepancies.push({ field, localValue, externalValue, winner: 'hsi' });
        // The externalIds are mapped to local ids before assignment upstream;
        // assigning `unknown` here is safe because the field list is closed.
        (merged as Record<string, unknown>)[field] = externalValue;
      }
    } else if (!sameValue(localValue, externalValue)) {
      discrepancies.push({ field, localValue, externalValue, winner: 'console' });
    }
  }

  return { ticket: merged, discrepancies, tier };
}
