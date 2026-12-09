import { z } from 'zod';
import {
  CONNECTOR_TIERS,
  NOTIFICATION_CHANNELS,
  QUEUE_MODES,
  STAFF_ROLES,
  TICKET_STATUSES,
} from './domain.js';

const id = z.string().uuid();
const isoDateTime = z.string().datetime({ offset: true });
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9\s-]{5,19}$/, 'invalid phone number');

export const queueModeSchema = z.enum(QUEUE_MODES);
export const ticketStatusSchema = z.enum(TICKET_STATUSES);
export const staffRoleSchema = z.enum(STAFF_ROLES);
export const connectorTierSchema = z.union([
  z.literal(CONNECTOR_TIERS[0]),
  z.literal(CONNECTOR_TIERS[1]),
  z.literal(CONNECTOR_TIERS[2]),
]);
export const notificationChannelSchema = z.enum(NOTIFICATION_CHANNELS);

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(200),
});

export const checkInSchema = z
  .object({
    efectorId: id,
    serviceId: id,
    mode: queueModeSchema.optional(),
    code: z.string().trim().min(1).max(20).optional(),
    patientName: z.string().trim().min(1).max(120).optional(),
    patientDocument: z.string().trim().min(3).max(20).optional(),
    patientAlias: z.string().trim().min(1).max(40).optional(),
    contactPhone: phone.optional(),
    companionPhone: phone.optional(),
    contactChannel: notificationChannelSchema.optional(),
    scheduledAt: isoDateTime.optional(),
    priority: z.number().int().min(1).max(5).optional(),
  })
  .refine((value) => Boolean(value.code || value.patientName || value.patientDocument), {
    message: 'code, patientName or patientDocument is required',
    path: ['code'],
  });

export const searchTicketSchema = z.object({
  efectorId: id,
  query: z.string().trim().min(1).max(120),
});

export const callNextSchema = z.object({
  efectorId: id,
  serviceId: id,
  resourceId: id.optional(),
  destinationLabel: z.string().trim().min(1).max(120).optional(),
});

export const ticketActionSchema = z.object({
  efectorId: id,
  action: z.enum(['call', 'start', 'attend', 'mark_absent', 'reschedule']),
  resourceId: id.optional(),
  destinationLabel: z.string().trim().min(1).max(120).optional(),
});

export const retriageSchema = z.object({
  efectorId: id,
  priority: z.number().int().min(1).max(5),
});

export const onMyWaySchema = z.object({
  graceSeconds: z.number().int().min(0).max(7200).optional(),
});

export const metricsQuerySchema = z.object({
  efectorId: id,
  serviceId: id.optional(),
  from: isoDateTime,
  to: isoDateTime,
});

export const connectorConfigSchema = z.object({
  efectorId: id,
  tier: connectorTierSchema,
  enabled: z.boolean(),
  baseUrl: z.string().url().optional(),
  username: z.string().min(1).max(120).optional(),
  secret: z.string().min(1).max(500).optional(),
  pollIntervalSeconds: z.number().int().min(5).max(3600).optional(),
});

const nullableText = z.string().max(200).nullable();

export const externalRosterSchema = z.object({
  tier: connectorTierSchema,
  fetchedAt: z.string().datetime({ offset: true }),
  services: z.array(
    z.object({
      externalId: z.string().min(1).max(200),
      name: z.string().min(1).max(200),
      mode: queueModeSchema,
    }),
  ),
  tickets: z.array(
    z.object({
      externalId: z.string().min(1).max(200),
      serviceExternalId: z.string().min(1).max(200),
      patientName: nullableText,
      patientDocument: nullableText,
      scheduledAt: z.string().datetime({ offset: true }).nullable(),
      priority: z.number().int().min(1).max(5).nullable(),
      status: ticketStatusSchema.nullable(),
      resourceExternalId: nullableText,
      resourceLabel: nullableText,
      closedAt: z.string().datetime({ offset: true }).nullable(),
    }),
  ),
});

export type ExternalRosterPayload = z.infer<typeof externalRosterSchema>;

export type LoginInput = z.infer<typeof loginSchema>;
export type CheckInInput = z.infer<typeof checkInSchema>;
export type CallNextInput = z.infer<typeof callNextSchema>;
export type TicketActionInput = z.infer<typeof ticketActionSchema>;
export type RetriageInput = z.infer<typeof retriageSchema>;
export type MetricsQuery = z.infer<typeof metricsQuerySchema>;
export type ConnectorConfigInput = z.infer<typeof connectorConfigSchema>;
