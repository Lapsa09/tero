import type {
  ConnectorTier,
  ExternalRosterPayload,
  QueueMode,
  TicketStatus,
} from '@turnera/shared';

/**
 * Anti-corruption layer. The HSI schema is not pinned yet (see
 * docs/hsi-spike.md), so we read a small whitelist of known aliases and drop
 * everything else. That whitelist is the only place external field names
 * appear: a version change in HSI means editing this file, not the domain.
 */

type UnknownRecord = Record<string, unknown>;

const asRecord = (value: unknown): UnknownRecord =>
  typeof value === 'object' && value !== null ? (value as UnknownRecord) : {};

const firstString = (record: UnknownRecord, keys: string[]): string | null => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
};

const firstNumber = (record: UnknownRecord, keys: string[]): number | null => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return null;
};

const dateOrNull = (record: UnknownRecord, keys: string[]): string | null => {
  const raw = firstString(record, keys);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const STATUS_ALIASES: Record<string, TicketStatus> = {
  pendiente: 'waiting',
  esperando: 'waiting',
  'en espera': 'waiting',
  waiting: 'waiting',
  programado: 'waiting',
  agendado: 'waiting',
  llamado: 'called',
  calling: 'called',
  called: 'called',
  'en llamado': 'called',
  'en atencion': 'in_attention',
  'en atención': 'in_attention',
  atendiendo: 'in_attention',
  in_attention: 'in_attention',
  atendido: 'attended',
  finalizado: 'attended',
  cerrado: 'attended',
  attended: 'attended',
  ausente: 'absent',
  'no asistio': 'absent',
  'no asistió': 'absent',
  absent: 'absent',
};

export function normalizeStatus(value: string | null): TicketStatus | null {
  if (!value) return null;
  const key = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .trim();
  return STATUS_ALIASES[key] ?? STATUS_ALIASES[value.toLowerCase().trim()] ?? null;
}

export function normalizeMode(value: string | null): QueueMode {
  if (!value) return 'scheduled';
  const key = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return /guardia|urgencia|emergencia|triage/.test(key) ? 'guardia' : 'scheduled';
}

const ticketList = (raw: unknown): UnknownRecord[] => {
  if (Array.isArray(raw)) return raw.map(asRecord);
  const record = asRecord(raw);
  for (const key of ['turnos', 'tickets', 'content', 'data', 'items', 'colas']) {
    const value = record[key];
    if (Array.isArray(value)) return value.map(asRecord);
  }
  return [];
};

interface Extracted {
  serviceExternalId: string;
  serviceName: string;
  mode: QueueMode;
  ticket: UnknownRecord;
}

/**
 * Accepts two shapes seen in HIS exports: a flat ticket list where each row
 * carries its service, or service groups with a nested `turnos` array.
 */
function extract(raw: unknown): Extracted[] {
  const rows = ticketList(raw);
  const extracted: Extracted[] = [];

  for (const row of rows) {
    const nested = asRecord(row.turnos ?? row.tickets);
    const serviceSource = asRecord(row.servicio ?? row.service ?? row);
    const serviceExternalId = firstString(serviceSource, [
      'id',
      'idServicio',
      'servicioId',
      'serviceId',
      'codigo',
    ]);
    const serviceName = firstString(serviceSource, [
      'nombre',
      'name',
      'descripcion',
      'denominacion',
    ]);

    if (Array.isArray(row.turnos ?? row.tickets) && serviceExternalId && serviceName) {
      for (const ticket of Array.isArray(nested) ? nested : []) {
        extracted.push({
          serviceExternalId,
          serviceName,
          mode: normalizeMode(
            firstString(serviceSource, ['tipo', 'mode', 'modalidad', 'tipoCola']),
          ),
          ticket: asRecord(ticket),
        });
      }
      continue;
    }

    if (!serviceExternalId || !serviceName) continue;
    extracted.push({
      serviceExternalId,
      serviceName,
      mode: normalizeMode(firstString(serviceSource, ['tipo', 'mode', 'modalidad', 'tipoCola'])),
      ticket: row,
    });
  }

  return extracted;
}

export interface MapOptions {
  tier: ConnectorTier;
  fetchedAt?: Date;
}

export function mapHsiRoster(raw: unknown, options: MapOptions): ExternalRosterPayload {
  const fetchedAt = (options.fetchedAt ?? new Date()).toISOString();
  const services = new Map<string, ExternalRosterPayload['services'][number]>();
  const tickets: ExternalRosterPayload['tickets'] = [];

  for (const item of extract(raw)) {
    if (!services.has(item.serviceExternalId)) {
      services.set(item.serviceExternalId, {
        externalId: item.serviceExternalId,
        name: item.serviceName,
        // Tier 1 is roster-only: it feeds scheduled turns, not guardia.
        mode: options.tier === 1 ? 'scheduled' : item.mode,
      });
    }

    const ticketExternalId = firstString(item.ticket, [
      'id',
      'idTurno',
      'turnoId',
      'ticketId',
      'codigo',
    ]);
    if (!ticketExternalId) continue;

    const patient = asRecord(item.ticket.paciente ?? item.ticket.patient);
    const live = options.tier === 2;

    tickets.push({
      externalId: ticketExternalId,
      serviceExternalId: item.serviceExternalId,
      patientName: firstString({ ...patient, ...item.ticket }, [
        'nombreCompleto',
        'nombrePaciente',
        'patientName',
        'nombre',
        'apellidoNombre',
      ]),
      patientDocument: firstString({ ...patient, ...item.ticket }, [
        'documento',
        'document',
        'dni',
        'numeroDocumento',
        'patientDocument',
      ]),
      scheduledAt: dateOrNull(item.ticket, [
        'fechaTurno',
        'fechaHora',
        'scheduledAt',
        'fecha',
        'inicio',
      ]),
      priority: live
        ? firstNumber(item.ticket, ['prioridad', 'nivelTriage', 'triage', 'priority'])
        : null,
      status: live
        ? normalizeStatus(
            firstString(item.ticket, ['estado', 'status', 'estadoTurno', 'situacion']),
          )
        : null,
      resourceExternalId: live
        ? firstString(item.ticket, ['consultorioId', 'recursoId', 'resourceId'])
        : null,
      resourceLabel: live
        ? firstString(item.ticket, ['consultorio', 'recurso', 'resourceLabel', 'box'])
        : null,
      closedAt: live
        ? dateOrNull(item.ticket, ['fechaCierre', 'closedAt', 'fin', 'cerradoEn'])
        : null,
    });
  }

  return {
    tier: options.tier,
    fetchedAt,
    services: [...services.values()],
    tickets,
  };
}
