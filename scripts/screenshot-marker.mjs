#!/usr/bin/env node
/**
 * Print the entry of `REAL_DATA_MARKERS` (scripts/screenshot-safety.mjs) for a
 * value that must never appear in a marketing screenshot.
 *
 *   node scripts/screenshot-marker.mjs text     # a name, a company, an address
 *   node scripts/screenshot-marker.mjs figure   # a sum from the books: 616,000
 *   node scripts/screenshot-marker.mjs phone    # a phone number, any format
 *
 * The value is read from stdin on purpose: an argument would stay in the shell
 * history, and this repository is public.
 */
import { readFileSync } from "node:fs"
import { createMarker } from "./screenshot-safety.mjs"

const kind = process.argv[2] ?? ""
if (process.argv.length !== 3) {
  console.error("Usage: node scripts/screenshot-marker.mjs text|figure|phone — then type the value and press Ctrl+D")
  process.exit(2)
}

try {
  const marker = createMarker(/** @type {import("./screenshot-safety.mjs").MarkerKind} */ (kind), readFileSync(0, "utf8").trim())
  console.log(`  ${JSON.stringify(marker).replaceAll(",", ", ")},`)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
