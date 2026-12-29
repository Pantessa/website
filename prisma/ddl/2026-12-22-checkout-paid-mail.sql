-- Pantessa Checkout (2026-12-22): one email to the store's owner when an order is paid (lib/checkout/paid-mail).
-- Additive only. Run it BEFORE the code that reads it is deployed: every checkout read selects these columns.
-- paid_email is the owner's setting, on unless they turn it off.
ALTER TABLE checkout_merchants ADD COLUMN IF NOT EXISTS paid_email boolean NOT NULL DEFAULT true;
-- When the paid email of this order was taken up. Set once, by one caller, whether or not an email then went out.
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS paid_mail_at timestamptz;
