// GET /api/broker/mcp/server-card — the desk's MCP server card: who this server is and where
// it listens, readable before any connection (SEP-2127 recommends the endpoint URL plus
// `/server-card`). Built from registry/desk.server.json, the manifest the MCP registry gets,
// so the card, the registry entry and the desk's own version can never say different things
// (the harness pins the manifest's version to DESK_VERSION).
//
// A card carries identity and transport only: no tools, no capabilities, nothing signable.

import { NextResponse } from 'next/server'
import manifest from '@/registry/desk.server.json'

export const runtime = 'nodejs'
export const dynamic = 'force-static'

export function GET() {
  const { name, title, description, version, websiteUrl, repository, remotes } = manifest
  return NextResponse.json(
    { name, title, description, version, websiteUrl, repository, remotes },
    { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=3600', 'Access-Control-Allow-Origin': '*' } },
  )
}
