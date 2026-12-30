/** Two queue modes share one engine but promise different things to patients. */
export const QUEUE_MODES = ['scheduled', 'guardia'] as const;
export type QueueMode = (typeof QUEUE_MODES)[number];

/** Ticket lifecycle. `attended` and `absent` are terminal until rescheduled. */
export const TICKET_STATUSES = ['waiting', 'called', 'in_attention', 'attended', 'absent'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_ACTIONS = [
  'call',
  'start',
  'attend',
  'mark_absent',
  'reschedule',
  'retriage',
] as const;
export type TicketAction = (typeof TICKET_ACTIONS)[number];

/** 1 is the most severe triage level (see specification: guardia ordering). */
export type TriagePriority = 1 | 2 | 3 | 4 | 5;

export const STAFF_ROLES = ['admin', 'reception', 'nurse', 'clinician'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const CONNECTOR_TIERS = [0, 1, 2] as const;
export type ConnectorTier = (typeof CONNECTOR_TIERS)[number];

/** 'sms' is kept for stored tickets and old clients; the API sends it over WhatsApp. */
export const NOTIFICATION_CHANNELS = ['web', 'sms', 'whatsapp', 'screen'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_STAGES = ['estimate', 'get_ready', 'turn', 'repeat', 'absence'] as const;
export type NotificationStage = (typeof NOTIFICATION_STAGES)[number];

export const NOTIFICATION_STATUSES = ['pending', 'sent', 'failed', 'simulated'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const ETA_CONFIDENCES = ['low', 'medium', 'high'] as const;
export type EtaConfidence = (typeof ETA_CONFIDENCES)[number];

export interface EtaRange {
  earliest: string;
  latest: string;
  confidence: EtaConfidence;
  sampleSize: number;
}

export interface TicketView {
  id: string;
  tenantId: string;
  efectorId: string;
  serviceId: string;
  serviceName?: string;
  resourceId: string | null;
  resourceName?: string | null;
  mode: QueueMode;
  status: TicketStatus;
  code: string;
  displayName: string;
  patientName: string | null;
  patientDocument: string | null;
  contactPhone: string | null;
  companionPhone: string | null;
  contactChannel: NotificationChannel | null;
  priority: TriagePriority | null;
  scheduledAt: string | null;
  checkedInAt: string | null;
  calledAt: string | null;
  closedAt: string | null;
  callCount: number;
  remoteWaiting: boolean;
  onMyWayAt: string | null;
  graceUntil: string | null;
  /** Set when a guardia call went unanswered and staff must look for the patient. */
  escalatedAt: string | null;
  eta: EtaRange | null;
  createdAt: string;
  updatedAt: string;
}

export interface QueueSnapshot {
  efectorId: string;
  serviceId: string;
  mode: QueueMode;
  waitingCount: number;
  oldestWaitingSince: string | null;
  tickets: TicketView[];
}

export interface ManagementMetrics {
  efectorId: string;
  serviceId: string | null;
  periodStart: string;
  periodEnd: string;
  ticketsTotal: number;
  averageWaitSeconds: number;
  remoteWaitRatio: number;
  noShowRate: number;
}

export interface ConnectorState {
  efectorId: string;
  tier: ConnectorTier;
  enabled: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: 'ok' | 'error' | 'disabled' | null;
  lastError: string | null;
}

/**
 * Anti-corruption boundary: the only shape the connector hands to the core.
 * Field names here are turnera's, not HSI's.
 */
export interface ExternalTicketRecord {
  externalId: string;
  serviceExternalId: string;
  patientName: string | null;
  patientDocument: string | null;
  scheduledAt: string | null;
  priority: number | null;
  status: 'waiting' | 'called' | 'in_attention' | 'attended' | 'absent' | null;
  resourceExternalId: string | null;
  resourceLabel: string | null;
  closedAt: string | null;
}

export interface ExternalServiceRecord {
  externalId: string;
  name: string;
  mode: QueueMode;
}

export interface ExternalRoster {
  services: ExternalServiceRecord[];
  tickets: ExternalTicketRecord[];
  fetchedAt: string;
}
