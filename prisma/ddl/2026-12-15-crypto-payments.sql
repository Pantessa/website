-- Paying for answers with crypto (lib/crypto-pay, 2026-12-15). Additive only.
--
-- crypto_payments  one row per payment: USDC through x402, or TESSA burned on-chain. Written before the money
--                  moves, so a payment that settled and could not be granted is found and granted later.
--                  pay_key is the payment's own one-time key; unique, so one payment is never processed twice.

CREATE TABLE IF NOT EXISTS crypto_payments (
  id text PRIMARY KEY,
  kind text NOT NULL,
  product text NOT NULL,
  payer text NOT NULL,
  network text NOT NULL,
  asset text NOT NULL,
  amount_atomic text NOT NULL,
  answers integer NOT NULL,
  status text NOT NULL,
  pay_key text NOT NULL,
  tx_hash text,
  is_internal boolean NOT NULL DEFAULT false,
  note text,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  settled_at timestamptz(6),
  granted_at timestamptz(6)
);

CREATE UNIQUE INDEX IF NOT EXISTS crypto_payments_pay_key_key ON crypto_payments (pay_key);
CREATE INDEX IF NOT EXISTS crypto_payments_payer_created_at_idx ON crypto_payments (payer, created_at);
CREATE INDEX IF NOT EXISTS crypto_payments_status_created_at_idx ON crypto_payments (status, created_at);
