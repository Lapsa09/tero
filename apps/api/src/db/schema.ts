import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const queueModeEnum = pgEnum('queue_mode', ['scheduled', 'guardia']);
export const ticketStatusEnum = pgEnum('ticket_status', [
  'waiting',
  'called',
  'in_attention',
  'attended',
  'absent',
]);
export const staffRoleEnum = pgEnum('staff_role', ['admin', 'reception', 'nurse', 'clinician']);
export const notificationChannelEnum = pgEnum('notification_channel', [
  'web',
  'sms',
  'whatsapp',
  'screen',
]);
export const notificationStatusEnum = pgEnum('notification_status', [
  'pending',
  'sent',
  'failed',
  'simulated',
]);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
};

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  ...timestamps,
});

export const efectores = pgTable(
  'efectores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    timezone: text('timezone').notNull().default('America/Argentina/Buenos_Aires'),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('efectores_tenant_code_uq').on(table.tenantId, table.code),
    index('efectores_tenant_idx').on(table.tenantId),
  ],
);

export const services = pgTable(
  'services',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id')
      .notNull()
      .references(() => efectores.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    mode: queueModeEnum('mode').notNull(),
    defaultGraceSeconds: integer('default_grace_seconds').notNull().default(600),
    ...timestamps,
  },
  (table) => [
    index('services_tenant_efector_idx').on(table.tenantId, table.efectorId),
    uniqueIndex('services_efector_name_uq').on(table.efectorId, table.name),
  ],
);

export const resources = pgTable(
  'resources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id')
      .notNull()
      .references(() => efectores.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    ...timestamps,
  },
  (table) => [
    index('resources_tenant_efector_idx').on(table.tenantId, table.efectorId),
    uniqueIndex('resources_efector_name_uq').on(table.efectorId, table.name),
  ],
);

export const tickets = pgTable(
  'tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id')
      .notNull()
      .references(() => efectores.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    resourceId: uuid('resource_id').references(() => resources.id, { onDelete: 'set null' }),
    code: text('code').notNull(),
    mode: queueModeEnum('mode').notNull(),
    status: ticketStatusEnum('status').notNull().default('waiting'),
    patientName: text('patient_name'),
    patientDocument: text('patient_document'),
    patientAlias: text('patient_alias'),
    contactPhone: text('contact_phone'),
    companionPhone: text('companion_phone'),
    contactChannel: notificationChannelEnum('contact_channel'),
    priority: smallint('priority'),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true, mode: 'date' }),
    checkedInAt: timestamp('checked_in_at', { withTimezone: true, mode: 'date' }),
    calledAt: timestamp('called_at', { withTimezone: true, mode: 'date' }),
    attentionStartedAt: timestamp('attention_started_at', { withTimezone: true, mode: 'date' }),
    closedAt: timestamp('closed_at', { withTimezone: true, mode: 'date' }),
    callCount: integer('call_count').notNull().default(0),
    remoteWaiting: boolean('remote_waiting').notNull().default(false),
    onMyWayAt: timestamp('on_my_way_at', { withTimezone: true, mode: 'date' }),
    graceUntil: timestamp('grace_until', { withTimezone: true, mode: 'date' }),
    getReadyAt: timestamp('get_ready_at', { withTimezone: true, mode: 'date' }),
    callCycleAt: timestamp('call_cycle_at', { withTimezone: true, mode: 'date' }),
    lastCallAt: timestamp('last_call_at', { withTimezone: true, mode: 'date' }),
    repeatCount: smallint('repeat_count').notNull().default(0),
    escalatedAt: timestamp('escalated_at', { withTimezone: true, mode: 'date' }),
    callDestination: text('call_destination'),
    externalId: text('external_id'),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('tickets_efector_code_uq').on(table.efectorId, table.code),
    uniqueIndex('tickets_efector_external_uq').on(table.efectorId, table.externalId),
    index('tickets_queue_idx').on(table.tenantId, table.efectorId, table.serviceId, table.status),
    index('tickets_document_idx').on(table.tenantId, table.efectorId, table.patientDocument),
    index('tickets_unanswered_calls_idx')
      .on(table.callCycleAt)
      .where(sql`status = 'called' AND mode = 'guardia' AND escalated_at IS NULL`),
  ],
);

export const queueEvents = pgTable(
  'queue_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id')
      .notNull()
      .references(() => efectores.id, { onDelete: 'cascade' }),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    actorId: text('actor_id'),
    actorRole: text('actor_role'),
    fromStatus: ticketStatusEnum('from_status'),
    toStatus: ticketStatusEnum('to_status'),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [index('queue_events_ticket_idx').on(table.tenantId, table.ticketId)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id')
      .notNull()
      .references(() => efectores.id, { onDelete: 'cascade' }),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    stage: text('stage').notNull(),
    channel: notificationChannelEnum('channel').notNull(),
    status: notificationStatusEnum('status').notNull().default('pending'),
    destination: text('destination'),
    message: text('message'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    providerId: text('provider_id'),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [index('notifications_ticket_idx').on(table.tenantId, table.ticketId)],
);

export const connectorConfigs = pgTable(
  'connector_configs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id')
      .notNull()
      .references(() => efectores.id, { onDelete: 'cascade' }),
    tier: smallint('tier').notNull().default(0),
    enabled: boolean('enabled').notNull().default(false),
    baseUrl: text('base_url'),
    username: text('username'),
    secretCiphertext: text('secret_ciphertext'),
    pollIntervalSeconds: integer('poll_interval_seconds').notNull().default(30),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true, mode: 'date' }),
    lastSyncStatus: text('last_sync_status'),
    lastError: text('last_error'),
    ...timestamps,
  },
  (table) => [uniqueIndex('connector_configs_efector_uq').on(table.efectorId)],
);

export const metricSnapshots = pgTable(
  'metric_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id')
      .notNull()
      .references(() => efectores.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id').references(() => services.id, { onDelete: 'cascade' }),
    periodStart: timestamp('period_start', { withTimezone: true, mode: 'date' }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true, mode: 'date' }).notNull(),
    ticketsTotal: integer('tickets_total').notNull(),
    averageWaitSeconds: integer('average_wait_seconds').notNull(),
    remoteWaitRatio: text('remote_wait_ratio').notNull(),
    noShowRate: text('no_show_rate').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [index('metric_snapshots_period_idx').on(table.tenantId, table.efectorId)],
);

export const retentionRuns = pgTable('retention_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
  efectorId: uuid('efector_id').references(() => efectores.id, { onDelete: 'cascade' }),
  ticketsAnonymized: integer('tickets_anonymized').notNull().default(0),
  notificationsDeleted: integer('notifications_deleted').notNull().default(0),
  ranAt: timestamp('ran_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    route: text('route').notNull(),
    status: integer('status').notNull(),
    response: jsonb('response').$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.key] }),
    index('idempotency_keys_created_idx').on(table.createdAt),
  ],
);

export const staffUsers = pgTable(
  'staff_users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    efectorId: uuid('efector_id').references(() => efectores.id, { onDelete: 'set null' }),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: staffRoleEnum('role').notNull(),
    active: boolean('active').notNull().default(true),
    ...timestamps,
  },
  (table) => [uniqueIndex('staff_users_email_uq').on(table.email)],
);

export const tenantsRelations = relations(tenants, ({ many }) => ({
  efectores: many(efectores),
}));

export const efectoresRelations = relations(efectores, ({ one, many }) => ({
  tenant: one(tenants, { fields: [efectores.tenantId], references: [tenants.id] }),
  services: many(services),
  resources: many(resources),
}));

export const servicesRelations = relations(services, ({ one, many }) => ({
  efector: one(efectores, { fields: [services.efectorId], references: [efectores.id] }),
  tickets: many(tickets),
}));

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  service: one(services, { fields: [tickets.serviceId], references: [services.id] }),
  resource: one(resources, { fields: [tickets.resourceId], references: [resources.id] }),
  events: many(queueEvents),
  notifications: many(notifications),
}));

export type TicketRow = typeof tickets.$inferSelect;
export type NewTicketRow = typeof tickets.$inferInsert;
export type ServiceRow = typeof services.$inferSelect;
export type EfectorRow = typeof efectores.$inferSelect;
export type StaffUserRow = typeof staffUsers.$inferSelect;
export type ConnectorConfigRow = typeof connectorConfigs.$inferSelect;
