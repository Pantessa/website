// lib/core-actions/near-miss.ts — placeholder; squad chain-actions lane "net" owns this file.
//
// The last native stop before the planner: a sentence that is plainly a core
// chain action but that no strict grammar built is answered here, by name,
// and never handed to a model that only knows the connected MCP servers.
import type { CoreActionLayer } from './types'

export const nearMissLayer: CoreActionLayer = {
  id: 'near-miss',
  claims: () => false,
  run: async () => null,
}
