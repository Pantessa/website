-- The asset page's open chat (lib/symbol-chat.ts, /t/<SYMBOL>?tab=chat, 2026-12-07). Additive only.
--
-- symbol_chat_messages  one row per message in a market's room; removed_at hides a row (its author or an admin)

CREATE TABLE IF NOT EXISTS symbol_chat_messages (
  id text PRIMARY KEY,
  symbol text NOT NULL,
  author text NOT NULL,
  body text NOT NULL,
  is_internal boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at timestamptz(6)
);

CREATE INDEX IF NOT EXISTS symbol_chat_messages_symbol_created_at_idx ON symbol_chat_messages (symbol, created_at);
