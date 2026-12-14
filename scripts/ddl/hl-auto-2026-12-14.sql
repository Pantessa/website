-- Hyperliquid auto trades (lib/hl-auto.ts, lib/hl-auto-store.ts, squad hyper 2026-12-14). Additive only.
--
-- hl_auto_rules  one rule a wallet signed; the columns kind..signature are the signed terms
-- hl_auto_runs   append-only receipts; (rule_id, period_key) unique = one fire per period

CREATE TABLE IF NOT EXISTS hl_auto_rules (
  id text PRIMARY KEY,
  wallet text NOT NULL,
  network text NOT NULL,
  mode text NOT NULL DEFAULT 'practice',
  origin_env text NOT NULL DEFAULT 'dev',
  kind text NOT NULL,
  coin text NOT NULL,
  side text NOT NULL,
  usd double precision NOT NULL,
  leverage integer,
  direction text,
  trigger_px double precision,
  period text,
  times integer NOT NULL DEFAULT 1,
  stop_pct double precision,
  issued_at timestamptz(6) NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  nonce text NOT NULL,
  signature text NOT NULL,
  status text NOT NULL DEFAULT 'armed',
  fires_done integer NOT NULL DEFAULT 0,
  last_checked timestamptz(6),
  last_code text,
  last_note text,
  firing_since timestamptz(6),
  is_internal boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE hl_auto_rules ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'practice';

CREATE UNIQUE INDEX IF NOT EXISTS hl_auto_rules_wallet_nonce_key ON hl_auto_rules (wallet, nonce);
CREATE INDEX IF NOT EXISTS hl_auto_rules_status_last_checked_idx ON hl_auto_rules (status, last_checked);
CREATE INDEX IF NOT EXISTS hl_auto_rules_wallet_created_at_idx ON hl_auto_rules (wallet, created_at);

CREATE TABLE IF NOT EXISTS hl_auto_runs (
  id text PRIMARY KEY,
  rule_id text NOT NULL,
  wallet text NOT NULL,
  action text NOT NULL,
  mode text NOT NULL,
  period_key text,
  reason text NOT NULL,
  order_json jsonb,
  guard_report jsonb,
  hl_response jsonb,
  value_usd double precision,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS hl_auto_runs_rule_id_period_key_key ON hl_auto_runs (rule_id, period_key);
CREATE INDEX IF NOT EXISTS hl_auto_runs_rule_id_created_at_idx ON hl_auto_runs (rule_id, created_at);
CREATE INDEX IF NOT EXISTS hl_auto_runs_wallet_created_at_idx ON hl_auto_runs (wallet, created_at);
