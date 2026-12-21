-- Pantessa Checkout (2026-12-21): what an order is for, in the shop's own words. Additive only.
-- Plain text, one short line, optional. The pay page shows it to the buyer; the merchant reads it back on the order.
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS description text;
