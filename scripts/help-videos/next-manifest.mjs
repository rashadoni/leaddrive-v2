#!/usr/bin/env node
/**
 * The master set after new films: the manifest in the repository with the lines of the films in a directory replaced
 * or added, in the order `LC_ALL=C sort` gives (video/player/masters.sha256).
 *
 *   node scripts/help-videos/next-manifest.mjs <directory with *.VOICE.mp4 and *.poster.jpg> > masters.sha256
 *
 * The publishing workflow and the pull request that announces the version both make the file with this script: the
 * deploy pulls only a set whose manifest equals the committed one byte for byte.
 */
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const NAME = /^([a-z0-9-]+\.(?:az|en|ru))\.(VOICE\.mp4|poster\.jpg)$/
const LINE = /^([0-9a-f]{64}) {2}([a-z0-9-]+\.(?:az|en|ru)\.(?:VOICE\.mp4|poster\.jpg))$/

/** `films` — [name, sha256] of the new files. A film goes with its poster, and a set that changes nothing is an error. */
export function nextManifest(current, films) {
  const set = new Map()
  for (const line of current.split("\n").filter(Boolean)) {
    const [, digest, name] = LINE.exec(line) ?? (() => { throw new Error(`cannot read the line "${line}"`) })()
    set.set(name, digest)
  }
  if (set.size === 0) throw new Error("the current manifest is empty")
  if (films.length === 0) throw new Error("no new films")
  const kinds = new Map()
  for (const [name] of films) {
    const match = NAME.exec(name)
    if (!match) throw new Error(`not a film's name: ${name}`)
    kinds.set(match[1], (kinds.get(match[1]) ?? 0) + 1)
  }
  for (const [film, count] of kinds) if (count !== 2) throw new Error(`${film} needs both the film and its poster`)
  if (films.every(([name, digest]) => set.get(name) === digest)) throw new Error("the set already holds exactly these files")
  for (const [name, digest] of films) set.set(name, digest)
  return [...set].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, digest]) => `${digest}  ${name}\n`).join("")
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const dir = process.argv[2]
  if (!dir) throw new Error("usage: next-manifest.mjs <directory>")
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
  const films = readdirSync(dir).filter((name) => /\.(mp4|jpg)$/.test(name)).map((name) => [name, createHash("sha256").update(readFileSync(join(dir, name))).digest("hex")])
  process.stdout.write(nextManifest(readFileSync(join(root, "video/player/masters.sha256"), "utf8"), films))
}
