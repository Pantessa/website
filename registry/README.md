# MCP registry manifests (owner submits)

Pantessa ships two agent-facing MCP servers. Getting them listed where agents
shop for tools is the distribution channel the moonshot bets on (agents arrive
at directory scale, each bringing its humans). The manifests here are prepped;
**submission is a Nate-only step** — most registries verify domain/namespace
ownership.

| server | manifest | endpoint | docs |
|---|---|---|---|
| `com.pantessa/hands` | `hands.server.json` | `https://hands-mcp.yeetful.com/mcp` | `/docs/desk` |
| `com.pantessa/desk` | `desk.server.json` | `https://www.pantessa.com/api/broker/mcp` | `/docs/desk` |

The `.server.json` files follow the official MCP registry `server.schema.json`
(schema `2025-12-11`; each other registry has its own submission form).

## What an agent can do with the desk (v0.3.0)

Two ways to close one intent, and an agent picks per intent:

| lane | loop | who signs |
|---|---|---|
| **human** | `broker_open` → `broker_choose`* → `broker_handoff` → `broker_status` | the agent's human, on a durable `/i/<slug>` sign link |
| **agent** | `broker_open` (with `agent_key` + your wallet) → `broker_choose`* → `broker_execute` → `broker_next` / `broker_done` per leg → `broker_status` | the agent's own key |

\* optional, repeatable.

`broker_next` and `broker_done` (new in 0.2.0) are the only tools that return
signable material, and only to the `agent_key` the intent was bound to at open
— the same trust boundary as the job capability token `broker_execute` hands
back, reached over MCP instead of REST. `broker_next` answers with the leg the
runner is offering (`tx` | `txChain` | `hlAction` | `hlBatch` | `order`) or a
`waiting` reason plus `retryAfterMs`; `broker_done` posts the result and
answers with the next leg. **Round-trip across every settlement boundary,
batched within one.**

## Submission targets, in leverage order

1. **Official MCP registry** (`registry.modelcontextprotocol.io`). Checked
   2026-12-08: neither server is listed. The manifests follow the registry's
   current schema (`2025-12-11`: `description` is at most 100 characters,
   `websiteUrl` not `homepage`, our tool list under `_meta`). The
   `com.pantessa/*` name needs proof that we own `pantessa.com`. Use **DNS**,
   not the HTTP file: the registry fetches `/.well-known/mcp-registry-auth`
   from the apex with no redirects, and our apex redirects to `www`.

   ```bash
   # once: a key pair. Keep key.pem out of every repo and folder that syncs.
   openssl genpkey -algorithm Ed25519 -out key.pem
   PUB="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
   echo "pantessa.com. IN TXT \"v=MCPv1; k=ed25519; p=${PUB}\""   # add this TXT record at the apex
   # after the record is live:
   PRIV="$(openssl pkey -in key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"
   mcp-publisher login dns --domain pantessa.com --private-key "${PRIV}"
   mcp-publisher publish registry/desk.server.json
   mcp-publisher publish registry/hands.server.json
   ```

   Read the registry's own page before running these
   (`modelcontextprotocol.io/registry/authentication`): the key commands above
   are its script as of 2026-12-08, and macOS needs Homebrew `openssl@3`.
2. **Smithery** (`smithery.ai`) — connect the GitHub repos and add a
   `smithery.yaml` per server, or submit the hosted URL directly.
3. **mcp.so** — submit the hosted endpoint + description via its add form.
4. **Anthropic connector directory** — once the hands MCP has a stable listing.

## What is already findable without a registry

- `https://www.pantessa.com/desk` — the front page: what the desk is, a live
  `broker_open` box, four ways to connect, the public log.
- `https://www.pantessa.com/llms.txt` — a "For agents" section naming the MCP
  endpoint and the log.
- `https://www.pantessa.com/api/broker/mcp/server-card` — the desk's MCP server
  card (SEP-2127's recommended place: the endpoint URL plus `/server-card`),
  generated from `desk.server.json` so it cannot drift.
- `https://www.pantessa.com/api/desk/log` — the verified-trades log as JSON.

## Before submitting the desk

The desk's agent-signed path is fail-closed: it serves only when
`BROKER_DESK_ENABLED=true` is set on Vercel (see `lib/broker-policy.ts`). List
the **hands** MCP first (it is live today with no gating); list the desk once it
is enabled in prod, so a first caller never hits a paused surface.

## Turning on desk pricing (owner + one follow-on)

The desk (`com.pantessa/desk`) is free to call by default and advertises that in
`broker_capabilities` (`pricing.model = "free"`). The pricing config already
exists (`lib/broker-pricing.ts`, fail-closed to free); flipping it to paid is
config + one route:

1. Set on Vercel: `BROKER_PAYMENT_ADDRESS=0x…` (the treasury pay-to),
   `BROKER_X402_PRICE_USD` (default `0.02`), `BROKER_X402_NETWORK` (default
   `base`). With the address set, `broker_capabilities` flips to
   `pricing.model = "x402-per-call"` and names the priced tools + endpoint.
2. **Follow-on route (not yet built):** add `/api/broker/paid/[transport]`
   wrapping the SAME handler behind the x402 payment challenge (the two-door
   pattern in `@yeetful/mcp-kit`'s `x402.ts` — `loadX402DoorConfig` +
   `paymentProxy`). This pulls `@x402/next` + `@coinbase/x402` into the website
   and needs a CDP facilitator, so it is a deliberate deploy step, not an
   autonomous one. The **x402 payer address becomes the agent's `agent_key`
   identity** — payment and identity are the same fact.

Until step 2 ships, pricing is advertised but the free door is the only door —
never a paid path that serves for nothing.

## Keeping these current

Bump `version` when the tool set changes, and keep the `tools` arrays (under
`_meta`, the schema's place for a publisher's own fields) in sync with what
the servers actually register (`services/hands/lib/tools.ts` and
`app/api/broker/[transport]/route.ts`). A stale manifest misdescribes the
product to every agent that reads it — the exact bug M2 fixed on the hands
contract. The desk's manifest `version` must equal `DESK_VERSION` in the route
(the capability call reports it, so an agent can tell which contract it is
talking to); `scripts/test-api.ts` pins both the version match and the tool
list against what the route registers.
