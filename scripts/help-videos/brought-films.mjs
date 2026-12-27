#!/usr/bin/env node
/**
 * Films made outside the recording workflow, checked before they are published: the directory holds exactly the files
 * named in brought-films.sha256, byte for byte. That list comes from main, so what is published was reviewed there and
 * a file swapped in the draft release afterwards is refused.
 *
 *   node scripts/help-videos/brought-films.mjs <directory>
 */
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const LINE = /^([0-9a-f]{64}) {2}([a-z0-9-]+\.(?:az|en|ru)\.(?:VOICE\.mp4|poster\.jpg))$/

/** `files` — [name, sha256] of what was brought. Throws on anything missing, extra or changed. */
export function checkBrought(list, files) {
  const named = new Map(list.split("\n").filter(Boolean).map((line) => {
    const [, digest, name] = LINE.exec(line) ?? (() => { throw new Error(`cannot read the line "${line}"`) })()
    return [name, digest]
  }))
  if (named.size === 0) throw new Error("no film is named")
  for (const [name, digest] of files) {
    if (!named.has(name)) throw new Error(`${name} is not in the list`)
    if (named.get(name) !== digest) throw new Error(`${name} is not the file the list names`)
    named.delete(name)
  }
  if (named.size) throw new Error(`missing: ${[...named.keys()].join(", ")}`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const dir = process.argv[2]
  if (!dir) throw new Error("usage: brought-films.mjs <directory>")
  const list = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "brought-films.sha256"), "utf8")
  checkBrought(list, readdirSync(dir).map((name) => [name, createHash("sha256").update(readFileSync(join(dir, name))).digest("hex")]))
  console.log("the films are the ones named on main")
}
