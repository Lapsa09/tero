DROP INDEX IF EXISTS tickets_unanswered_calls_idx;
ALTER TABLE tickets
  DROP COLUMN IF EXISTS call_destination,
  DROP COLUMN IF EXISTS escalated_at,
  DROP COLUMN IF EXISTS repeat_count,
  DROP COLUMN IF EXISTS last_call_at,
  DROP COLUMN IF EXISTS call_cycle_at;
