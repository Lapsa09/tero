-- Unanswered guardia calls: call_cycle_at is when staff called, last_call_at also
-- moves with automatic repeats, escalated_at is when staff were alerted.
-- Tickets already called keep call_cycle_at NULL and are left alone.
ALTER TABLE tickets
  ADD COLUMN call_cycle_at timestamptz,
  ADD COLUMN last_call_at timestamptz,
  ADD COLUMN repeat_count smallint NOT NULL DEFAULT 0,
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN call_destination text;

CREATE INDEX tickets_unanswered_calls_idx ON tickets (call_cycle_at)
  WHERE status = 'called' AND mode = 'guardia' AND escalated_at IS NULL;
