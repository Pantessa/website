-- Pantessa Checkout pay links (lib/checkout/links, 2026-12-18). Additive only.
--
-- checkout_pay_links          one row per link a merchant made. A link holds what is being paid for (title, params)
--                             and either a fixed amount or none: with none, the price is asked from the merchant's
--                             own quote address each time, server to server. It never holds a receiving address.
-- checkout_merchants.quote_url  where a link's price is asked. Set from a signed-in session only.
-- checkout_orders.pay_link_id   the link an order was opened from, when there was one.

CREATE TABLE IF NOT EXISTS checkout_pay_links (
  id text PRIMARY KEY,
  merchant_id text NOT NULL,
  title text NOT NULL,
  params jsonb,
  amount text,
  currency text,
  success_url text NOT NULL,
  cancel_url text,
  once boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  is_internal boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS checkout_pay_links_merchant_id_created_at_idx ON checkout_pay_links (merchant_id, created_at);

ALTER TABLE checkout_merchants ADD COLUMN IF NOT EXISTS quote_url text;
ALTER TABLE checkout_orders ADD COLUMN IF NOT EXISTS pay_link_id text;
CREATE INDEX IF NOT EXISTS checkout_orders_pay_link_id_created_at_idx ON checkout_orders (pay_link_id, created_at);
