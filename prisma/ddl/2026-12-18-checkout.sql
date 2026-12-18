-- Pantessa Checkout (lib/checkout, 2026-12-18). Additive only.
--
-- checkout_merchants  one row per merchant: who owns it, where it is paid, where its webhook goes.
-- checkout_orders     one row per order. payout_address is a SNAPSHOT of the merchant's address taken when the
--                     order was made: the payment challenge is built from this row and nothing else.
--                     pay_key is the payment's own one-time key (payer and EIP-3009 nonce); unique, so one
--                     authorization pays one order, once.

CREATE TABLE IF NOT EXISTS checkout_merchants (
  id text PRIMARY KEY,
  owner text NOT NULL,
  name text NOT NULL,
  payout_address text NOT NULL,
  webhook_url text,
  webhook_secret text NOT NULL,
  paused boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  changed_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS checkout_merchants_owner_key ON checkout_merchants (owner);

CREATE TABLE IF NOT EXISTS checkout_orders (
  id text PRIMARY KEY,
  merchant_id text NOT NULL,
  payout_address text NOT NULL,
  network text NOT NULL,
  asset text NOT NULL,
  amount_atomic text NOT NULL,
  display_currency text NOT NULL,
  display_amount text NOT NULL,
  fx_rate double precision,
  reference text,
  metadata jsonb,
  success_url text NOT NULL,
  cancel_url text,
  status text NOT NULL DEFAULT 'open',
  expires_at timestamptz(6) NOT NULL,
  payer text,
  pay_key text,
  valid_before integer,
  tx_hash text,
  paid_at timestamptz(6),
  settling_at timestamptz(6),
  checked_at timestamptz(6),
  note text,
  webhook_attempts integer NOT NULL DEFAULT 0,
  webhook_last_at timestamptz(6),
  webhook_delivered_at timestamptz(6),
  is_internal boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS checkout_orders_pay_key_key ON checkout_orders (pay_key);
CREATE UNIQUE INDEX IF NOT EXISTS checkout_orders_tx_hash_key ON checkout_orders (tx_hash);
CREATE INDEX IF NOT EXISTS checkout_orders_merchant_id_created_at_idx ON checkout_orders (merchant_id, created_at);
CREATE INDEX IF NOT EXISTS checkout_orders_status_created_at_idx ON checkout_orders (status, created_at);
