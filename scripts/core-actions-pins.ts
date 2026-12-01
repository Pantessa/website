// scripts/core-actions-pins.ts — runs every core chain action pin file
// (scripts/core-actions-*-pins.ts), one process each, and fails if any does.
//   npm run pins:core-actions
// Pure pins only: no server, no database, no network. The live half is the
// matrix drive (npm run drive:core-actions) against `next start`.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const files = readdirSync(here).filter((f) => /^core-actions-[a-z-]+-pins\.ts$/.test(f)).sort()
if (files.length === 0) {
  console.error('no core-actions pin files found')
  process.exit(1)
}
let red = 0
for (const f of files) {
  console.log(`\n── ${f}`)
  const r = spawnSync('npx', ['tsx', join(here, f)], { stdio: 'inherit' })
  if (r.status !== 0) red++
}
console.log(`\n${files.length - red}/${files.length} pin files green`)
process.exit(red ? 1 : 0)
