-- iPhone app connect (squad ios-connect, 2026-11-30, lib/app-device.ts). Additive only.
--
-- app_devices  one row per connected phone; holds the sha256 of its read-only yfa_ token
-- app_codes    one-use codes that become a device: 'signin' (PKCE) or 'pair' (8 characters)

CREATE TABLE IF NOT EXISTS app_devices (
  id text PRIMARY KEY,
  owner_address text NOT NULL,
  name text NOT NULL,
  token_hash text NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at timestamptz(6),
  revoked_at timestamptz(6)
);

CREATE UNIQUE INDEX IF NOT EXISTS app_devices_token_hash_key ON app_devices (token_hash);

CREATE INDEX IF NOT EXISTS app_devices_owner_address_idx ON app_devices (owner_address);

CREATE TABLE IF NOT EXISTS app_codes (
  id text PRIMARY KEY,
  kind text NOT NULL,
  code_hash text NOT NULL,
  owner_address text NOT NULL,
  challenge text,
  device_name text,
  device_id text,
  expires_at timestamptz(6) NOT NULL,
  used_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS app_codes_code_hash_key ON app_codes (code_hash);

CREATE INDEX IF NOT EXISTS app_codes_owner_address_idx ON app_codes (owner_address);
