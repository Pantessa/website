-- Pantessa Checkout (2026-12-19): a merchant may receive Robinhood Chain stock tokens as they are. Additive only.
-- accept_stocks is the merchant's opt-in, off by default: a merchant who never sets it is paid in USDC on Base only.
ALTER TABLE checkout_merchants ADD COLUMN IF NOT EXISTS accept_stocks boolean NOT NULL DEFAULT false;
-- The share amounts the server priced for this order (lib/checkout/stock-direct): a list, each entry with its own
-- exact amounts. The payee is NOT in it: that is the order's payout_address and nothing else.
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS stock_quotes jsonb;
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS stock_quoted_at timestamptz;
-- What was read on chain when the order was marked paid by a token transfer: token, amount, chain, transaction.
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS received jsonb;
