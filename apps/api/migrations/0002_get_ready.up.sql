-- Set once per appointment when the get-ready warning is claimed, so concurrent
-- calls and check-ins never send it twice.
ALTER TABLE tickets ADD COLUMN get_ready_at timestamptz;
