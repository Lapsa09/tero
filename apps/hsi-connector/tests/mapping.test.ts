import { describe, expect, it } from 'vitest';
import { mapHsiRoster, normalizeMode, normalizeStatus } from '../src/mapping.js';

const rawTurnos = [
  {
    id: 4711,
    servicio: { id: 'srv-1', nombre: 'Clínica Médica', tipo: 'turnos' },
    paciente: { nombre: 'Ana Pérez', documento: '30111222' },
    fechaTurno: '2026-12-04T10:30:00-03:00',
    estado: 'en espera',
    prioridad: 3,
    consultorio: 'Consultorio 4',
    // Clinical content that must never cross the ACL:
    motivoConsulta: 'dolor abdominal',
    diagnostico: 'CIE-10 R10.4',
    observaciones: 'paciente refiere dolor agudo',
  },
];

describe('HSI mapping (anti-corruption layer)', () => {
  it('maps a flat roster and drops every clinical field', () => {
    const roster = mapHsiRoster(rawTurnos, {
      tier: 2,
      fetchedAt: new Date('2026-12-04T12:00:00Z'),
    });

    expect(roster.tier).toBe(2);
    expect(roster.fetchedAt).toBe('2026-12-04T12:00:00.000Z');
    expect(roster.services).toEqual([
      { externalId: 'srv-1', name: 'Clínica Médica', mode: 'scheduled' },
    ]);
    expect(roster.tickets).toHaveLength(1);
    expect(roster.tickets[0]).toMatchObject({
      externalId: '4711',
      serviceExternalId: 'srv-1',
      patientName: 'Ana Pérez',
      patientDocument: '30111222',
      scheduledAt: '2026-12-04T13:30:00.000Z',
      priority: 3,
      status: 'waiting',
      resourceLabel: 'Consultorio 4',
    });

    const serialized = JSON.stringify(roster);
    for (const forbidden of ['motivoConsulta', 'diagnostico', 'observaciones', 'R10.4']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('tier 1 keeps only identity/schedule and leaves live state to the console', () => {
    const roster = mapHsiRoster(rawTurnos, { tier: 1 });
    const ticket = roster.tickets[0]!;
    expect(roster.services[0]!.mode).toBe('scheduled');
    expect(ticket).toMatchObject({
      patientName: 'Ana Pérez',
      scheduledAt: '2026-12-04T13:30:00.000Z',
      status: null,
      priority: null,
      resourceLabel: null,
      closedAt: null,
    });
  });

  it('maps service groups with nested ticket arrays', () => {
    const roster = mapHsiRoster(
      [
        {
          servicio: { id: 'g-1', nombre: 'Guardia', tipo: 'guardia' },
          turnos: [
            { id: 't-1', estado: 'llamado', prioridad: 1 },
            { id: 't-2', estado: 'atendido', prioridad: 2 },
          ],
        },
      ],
      { tier: 2 },
    );
    expect(roster.services[0]!.mode).toBe('guardia');
    expect(roster.tickets.map((ticket) => ticket.status)).toEqual(['called', 'attended']);
    expect(roster.tickets.map((ticket) => ticket.priority)).toEqual([1, 2]);
  });

  it('normalizes Spanish statuses and modes with and without accents', () => {
    expect(normalizeStatus('En atención')).toBe('in_attention');
    expect(normalizeStatus('EN_ATENCION')).toBe('in_attention');
    expect(normalizeStatus('no asistió')).toBe('absent');
    expect(normalizeStatus('desconocido')).toBeNull();
    expect(normalizeMode('Guardia central')).toBe('guardia');
    expect(normalizeMode('emergencia')).toBe('guardia');
    expect(normalizeMode('turnos programados')).toBe('scheduled');
    expect(normalizeMode(null)).toBe('scheduled');
  });

  it('skips rows without a ticket id or service', () => {
    const roster = mapHsiRoster(
      [{ servicio: { id: 'srv-1', nombre: 'Clínica' }, id: 't-1' }, { id: 'orphan-ticket' }],
      { tier: 2 },
    );
    expect(roster.tickets).toHaveLength(1);
  });
});
