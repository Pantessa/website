-- Pantessa Checkout: a record of every webhook attempt (lib/checkout/deliveries, 2026-12-21). Additive only.
--
-- One row per try (a delivery round is up to three tries). It says what happened, never what was sent: no secret,
-- no signature, no request body, no path or query of the URL. Only the URL's host is kept.
--   event_type   checkout.order.paid, or checkout.test (the dashboard's test, which never names an order)
--   order_id     the paid order, or NULL for a test
--   status_code  the HTTP status the store's server answered, or NULL when no answer came
--   error        one word when no 2xx came: http, timeout, network, redirect, not_public, bad_url
--   attempt      the try within its round (1 to 3); round is the paid event's round (order.webhook_attempts) or NULL

CREATE TABLE IF NOT EXISTS checkout_webhook_deliveries (
  id bigserial PRIMARY KEY,
  merchant_id text NOT NULL,
  order_id text,
  event_type text NOT NULL,
  event_id text NOT NULL,
  url_host text,
  status_code integer,
  error text,
  ms integer,
  attempt integer NOT NULL DEFAULT 1,
  round integer,
  manual boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS checkout_webhook_deliveries_merchant_created_idx ON checkout_webhook_deliveries (merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS checkout_webhook_deliveries_order_idx ON checkout_webhook_deliveries (order_id);
