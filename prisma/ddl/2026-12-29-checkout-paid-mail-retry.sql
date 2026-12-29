-- Pantessa Checkout (2026-12-29): a paid-order email that failed is tried again (lib/checkout/paid-mail).
-- Additive only. Run it BEFORE the code that reads it is deployed: every checkout read selects these columns.
-- How many times the email of this order has been tried.
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS paid_mail_tries integer NOT NULL DEFAULT 0;
-- When it may be tried again. Empty: nothing is owed (it went out, there was nobody to write to, or the tries ran out).
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS paid_mail_retry_at timestamptz;
