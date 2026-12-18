-- Pantessa Checkout step 3 (2026-12-18): "pay with anything you hold". Additive only.
-- An order whose buyer has started converting holdings into USDC is "funding": its hold is extended ONCE, to a
-- fixed ceiling from the order's creation. funding_at set is what makes that once. funding_payer is the wallet the
-- plan was built for (a record for the merchant's support, never a payee and never checked at pay time).
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS funding_at timestamptz;
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS funding_payer text;
