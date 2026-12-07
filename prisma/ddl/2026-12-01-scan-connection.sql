-- Called it: the free daily scan is also counted per connection (2026-12-01, squad scan-gtm).
-- A salted hash of the address (lib/turn-limits hashIp), never the address itself; null when there is none
-- (localhost, the harness). Additive only. Old code ignores the column; every existing row reads as
-- "connection unknown" and is not counted.
ALTER TABLE x_scans ADD COLUMN IF NOT EXISTS ip_hash text;
CREATE INDEX IF NOT EXISTS x_scans_ip_hash_started_at_idx ON x_scans (ip_hash, started_at);
