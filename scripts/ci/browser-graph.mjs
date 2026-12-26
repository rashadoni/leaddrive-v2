#!/usr/bin/env node
/**
 * What the browser's build would refuse, told before the merge: a file a "use client" component reaches that imports a module of
 * Node («node:crypto»). The checks of a pull request do not build the application, so on 2026-12-26 such an import passed all of
 * them and stopped the release: a screen took a text helper from a file that also hashed.
 *
 *   node scripts/ci/browser-graph.mjs      — every chain from a screen to a Node module; exit 1 when there is one
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const IMPORTS = /(?:^|[\s;}])(?:import|export)\s+(?!type\b)(?:[^"'`;]*?\sfrom\s*)?["']([^"'\n]+)["']|\b(?:import|require)\(\s*["']([^"'\n]+)["']\s*\)/g
const NODE = /^node:/

export const importsOf = (source) => [...source.matchAll(IMPORTS)].map((found) => found[1] ?? found[2])
/** As the build sees it: an import that names only types is gone. */
export const builtImportsOf = (source, file) => importsOf(ts.transpileModule(source, { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, removeComments: true } }).outputText)
export const isClient = (source) => /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use client["']/.test(source)

/** `read(file)` — its source or null; names are relative to the root, with "/". */
export function resolver(has) {
  return (from, name) => {
    const base = name.startsWith("@/") ? `src/${name.slice(2)}` : name.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(from), name)) : null
    if (base === null) return null
    return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((one) => /\.tsx?$/.test(one) && has(one)) ?? null
  }
}

/** The chains «screen → … → node:x», one for each file that imports a Node module. */
export function chainsToNode(files, read) {
  const known = new Set(files), sources = new Map()
  const source = (file) => { if (!sources.has(file)) sources.set(file, read(file)); return sources.get(file) }
  const resolve = resolver((file) => known.has(file))
  const walk = (starts, importsIn, within) => {
    const cameFrom = new Map(starts.map((file) => [file, null])), queue = [...starts], bad = []
    for (let at = 0; at < queue.length; at += 1) {
      const file = queue[at]
      for (const name of importsIn(file)) {
        if (NODE.test(name)) { bad.push([file, name]); continue }
        const next = resolve(file, name)
        if (next && !cameFrom.has(next) && (!within || within.has(next))) { cameFrom.set(next, file); queue.push(next) }
      }
    }
    return { cameFrom, bad }
  }
  const clients = files.filter((file) => isClient(source(file)))
  // Read as text first, it is quick and sees too much; only what it suspects is read as the build reads it.
  const first = walk(clients, (file) => importsOf(source(file)))
  if (!first.bad.length) return []
  const parents = new Map()
  for (const file of first.cameFrom.keys()) for (const name of importsOf(source(file))) { const next = resolve(file, name); if (next) parents.set(next, [...(parents.get(next) ?? []), file]) }
  const suspects = new Set(first.bad.map(([file]) => file))
  for (const file of suspects) for (const parent of parents.get(file) ?? []) suspects.add(parent)
  const exact = walk(clients.filter((file) => suspects.has(file)), (file) => builtImportsOf(source(file), file), suspects)
  return exact.bad.map(([file, name]) => { const chain = [name]; for (let one = file; one; one = exact.cameFrom.get(one)) chain.unshift(one); return chain })
}

export function sourceFiles(folder = "src", root = ROOT) {
  const found = []
  const open = (name) => {
    for (const one of readdirSync(path.join(root, name))) {
      if (one === "__tests__" || one === "node_modules") continue
      const file = `${name}/${one}`
      if (statSync(path.join(root, file)).isDirectory()) open(file)
      else if (/\.tsx?$/.test(one) && !/\.d\.ts$/.test(one)) found.push(file)
    }
  }
  if (existsSync(path.join(root, folder))) open(folder)
  return found
}

export const currentChains = (root = ROOT) => chainsToNode(sourceFiles("src", root), (file) => readFileSync(path.join(root, file), "utf8"))

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const chains = currentChains()
  for (const chain of chains) console.log(chain.join("\n  → "))
  console.log(chains.length ? `browser-graph: ${chains.length} chain(s) from a screen to a module of Node — the build of the browser refuses them` : "browser-graph: no screen reaches a module of Node")
  process.exit(chains.length ? 1 : 0)
}
