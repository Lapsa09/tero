-- 0000_init: turnera core schema
CREATE TYPE queue_mode AS ENUM ('scheduled', 'guardia');
CREATE TYPE ticket_status AS ENUM ('waiting', 'called', 'in_attention', 'attended', 'absent');
CREATE TYPE staff_role AS ENUM ('admin', 'reception', 'nurse', 'clinician');
CREATE TYPE notification_channel AS ENUM ('web', 'sms', 'whatsapp', 'screen');
CREATE TYPE notification_status AS ENUM ('pending', 'sent', 'failed', 'simulated');

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE efectores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  timezone text NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX efectores_tenant_code_uq ON efectores (tenant_id, code);
CREATE INDEX efectores_tenant_idx ON efectores (tenant_id);

CREATE TABLE services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid NOT NULL REFERENCES efectores(id) ON DELETE CASCADE,
  name text NOT NULL,
  mode queue_mode NOT NULL,
  default_grace_seconds integer NOT NULL DEFAULT 600,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX services_tenant_efector_idx ON services (tenant_id, efector_id);
CREATE UNIQUE INDEX services_efector_name_uq ON services (efector_id, name);

CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid NOT NULL REFERENCES efectores(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX resources_tenant_efector_idx ON resources (tenant_id, efector_id);
CREATE UNIQUE INDEX resources_efector_name_uq ON resources (efector_id, name);

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid NOT NULL REFERENCES efectores(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  resource_id uuid REFERENCES resources(id) ON DELETE SET NULL,
  code text NOT NULL,
  mode queue_mode NOT NULL,
  status ticket_status NOT NULL DEFAULT 'waiting',
  patient_name text,
  patient_document text,
  patient_alias text,
  contact_phone text,
  companion_phone text,
  contact_channel notification_channel,
  priority smallint,
  scheduled_at timestamptz,
  checked_in_at timestamptz,
  called_at timestamptz,
  attention_started_at timestamptz,
  closed_at timestamptz,
  call_count integer NOT NULL DEFAULT 0,
  remote_waiting boolean NOT NULL DEFAULT false,
  on_my_way_at timestamptz,
  grace_until timestamptz,
  external_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tickets_priority_range CHECK (priority IS NULL OR (priority >= 1 AND priority <= 5))
);
CREATE UNIQUE INDEX tickets_efector_code_uq ON tickets (efector_id, code);
CREATE UNIQUE INDEX tickets_efector_external_uq ON tickets (efector_id, external_id);
CREATE INDEX tickets_queue_idx ON tickets (tenant_id, efector_id, service_id, status);
CREATE INDEX tickets_document_idx ON tickets (tenant_id, efector_id, patient_document);

CREATE TABLE queue_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid NOT NULL REFERENCES efectores(id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  type text NOT NULL,
  actor_id text,
  actor_role text,
  from_status ticket_status,
  to_status ticket_status,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX queue_events_ticket_idx ON queue_events (tenant_id, ticket_id);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid NOT NULL REFERENCES efectores(id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  stage text NOT NULL,
  channel notification_channel NOT NULL,
  status notification_status NOT NULL DEFAULT 'pending',
  destination text,
  message text,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  provider_id text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_ticket_idx ON notifications (tenant_id, ticket_id);

CREATE TABLE connector_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid NOT NULL REFERENCES efectores(id) ON DELETE CASCADE,
  tier smallint NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT false,
  base_url text,
  username text,
  secret_ciphertext text,
  poll_interval_seconds integer NOT NULL DEFAULT 30,
  last_sync_at timestamptz,
  last_sync_status text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connector_tier_range CHECK (tier >= 0 AND tier <= 2)
);
CREATE UNIQUE INDEX connector_configs_efector_uq ON connector_configs (efector_id);

CREATE TABLE metric_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid NOT NULL REFERENCES efectores(id) ON DELETE CASCADE,
  service_id uuid REFERENCES services(id) ON DELETE CASCADE,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  tickets_total integer NOT NULL,
  average_wait_seconds integer NOT NULL,
  remote_wait_ratio text NOT NULL,
  no_show_rate text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX metric_snapshots_period_idx ON metric_snapshots (tenant_id, efector_id);

CREATE TABLE retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid REFERENCES efectores(id) ON DELETE CASCADE,
  tickets_anonymized integer NOT NULL DEFAULT 0,
  notifications_deleted integer NOT NULL DEFAULT 0,
  ran_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  efector_id uuid REFERENCES efectores(id) ON DELETE SET NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  role staff_role NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX staff_users_email_uq ON staff_users (email);
