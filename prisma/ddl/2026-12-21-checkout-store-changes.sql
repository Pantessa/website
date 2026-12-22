-- Pantessa Checkout: the record of every change to where a store is paid, where its links ask their price and where
-- its webhook goes (lib/checkout/changes, 2026-12-21). Additive only.
--
-- One row per change. A change to the payout address of a store that has a paid order is HELD: its row is `pending`
-- until effective_at, the store's own row keeps the old address until then, and one press cancels it.
--   field         payoutAddress, quoteUrl or webhookUrl
--   old_value     what it was. An address in full; a URL as its origin and path only (never its query)
--   new_value     what it becomes, written the same way. For a held payout change this is the address applied later
--   status        applied, pending, cancelled or replaced (a newer request took a pending one's place)
--   effective_at  a pending change takes effect then, and its cancel link stops working then
--   cancel_hash   the SHA-256 of the cancel link's single-use secret. The secret itself is never stored
--   cancel_used_at, cancelled_via   when the link was used; `email` or `dashboard`
--   notified      an email about this change was handed to the mail service

CREATE TABLE IF NOT EXISTS checkout_merchant_changes (
  id text PRIMARY KEY,
  merchant_id text NOT NULL,
  field text NOT NULL,
  old_value text,
  new_value text,
  status text NOT NULL,
  effective_at timestamptz(6),
  cancel_hash text,
  cancel_used_at timestamptz(6),
  cancelled_via text,
  notified boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  settled_at timestamptz(6)
);

CREATE INDEX IF NOT EXISTS checkout_merchant_changes_merchant_created_idx ON checkout_merchant_changes (merchant_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS checkout_merchant_changes_pending_key ON checkout_merchant_changes (merchant_id, field) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS checkout_merchant_changes_cancel_hash_key ON checkout_merchant_changes (cancel_hash);
