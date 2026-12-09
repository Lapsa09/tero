import { describe, expect, it } from 'vitest';
import { fieldOwners, reconcileTicket, type LocalTicket } from '../src/core/reconcile.js';

const local: LocalTicket = {
  patientName: 'Nombre local',
  patientDocument: '111',
  scheduledAt: new Date('2026-01-01T10:00:00Z'),
  serviceId: 'local-service',
  priority: 3,
  status: 'called',
  resourceId: 'local-room',
  checkedInAt: new Date('2026-01-01T09:55:00Z'),
  closedAt: null,
};

const external = {
  externalId: 'hsi-1',
  serviceExternalId: 'local-service',
  patientName: 'Nombre HSI',
  patientDocument: '111',
  scheduledAt: '2026-01-01T10:00:00.000Z',
  priority: 1,
  status: 'waiting' as const,
  resourceExternalId: 'local-room',
  resourceLabel: 'Consultorio 1',
  closedAt: null,
};

describe('HSI reconciliation', () => {
  it('gives every field one owner per tier', () => {
    const tier1 = fieldOwners(1);
    expect(tier1.patientName).toBe('hsi');
    expect(tier1.status).toBe('console');
    const tier2 = fieldOwners(2);
    expect(tier2.status).toBe('hsi');
    expect(tier2.checkedInAt).toBe('console');
    expect(fieldOwners(0).patientName).toBe('console');
  });

  it('lets HSI own the roster at tier 1 and logs the conflict', () => {
    const result = reconcileTicket(local, external, 1);
    expect(result.ticket.patientName).toBe('Nombre HSI');
    expect(result.ticket.status).toBe('called');
    expect(result.discrepancies).toContainEqual({
      field: 'patientName',
      localValue: 'Nombre local',
      externalValue: 'Nombre HSI',
      winner: 'hsi',
    });
    expect(result.discrepancies.every((discrepancy) => discrepancy.winner === 'hsi')).toBe(false);
  });

  it('lets the console own the live queue at tier 1', () => {
    const result = reconcileTicket(local, external, 1);
    expect(result.ticket.status).toBe('called');
    expect(result.ticket.priority).toBe(3);
    const statusConflict = result.discrepancies.find((d) => d.field === 'status');
    expect(statusConflict?.winner).toBe('console');
  });

  it('lets HSI own the live queue at tier 2 but not physical presence', () => {
    const result = reconcileTicket(local, external, 2);
    expect(result.ticket.status).toBe('waiting');
    expect(result.ticket.priority).toBe(1);
    expect(result.ticket.checkedInAt).toEqual(local.checkedInAt);
    expect(result.discrepancies.find((d) => d.field === 'status')?.winner).toBe('hsi');
  });

  it('ignores fields the external system does not provide', () => {
    const result = reconcileTicket(local, { ...external, patientName: null }, 1);
    expect(result.ticket.patientName).toBe('Nombre local');
    expect(result.discrepancies.some((discrepancy) => discrepancy.field === 'patientName')).toBe(
      false,
    );
  });
});
