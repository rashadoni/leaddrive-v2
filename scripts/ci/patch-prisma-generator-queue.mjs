#!/usr/bin/env node
/**
 * Make Prisma 6.19.3's client generator take items off its input-type queue in
 * constant time. `typeNeedsGenericModelArg` walks the input types breadth
 * first and took each item with `queue.shift()`, which moves the whole array.
 * The queue is not de-duplicated on push, and with ~740 models — Organization
 * alone has 500+ relations — it holds hundreds of thousands of entries, so
 * the walk was quadratic. A CPU profile of `prisma generate` on this schema
 * (2026-12-20) put 737 of 775 seconds in that one function; the GitHub jobs
 * spent 20–25 minutes there on every change to prisma/schema.prisma.
 *
 * The patch reads the queue with an index instead. Items are taken in the same
 * order, so the walk, its cache and the generated client are the same: on this
 * schema the whole generated directory was byte-identical, in 31 s instead of
 * 13 min on one core.
 *
 * This is a saving, not a condition. A different Prisma version, a bundle that
 * no longer has the expected code, or an install that is not the project's own
 * is left as it is with a warning, and `prisma generate` simply runs slower.
 *
 * node scripts/ci/patch-prisma-generator-queue.mjs [--allow-local | --check] [project-root]
 * --check exits 1 unless both copies are patched (for tests and diagnosis).
 * --allow-local permits a project-owned install outside GitHub Actions.
 */
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const NAME = "patch-prisma-generator-queue"
const VERSION = "6.19.3"
const TARGET = "build/index.js"
const COPIES = 2 // the CLI bundle carries this walk twice
const MARKER = "/* leaddrive: scripts/ci/patch-prisma-generator-queue.mjs */"
const NEEDLE = "let n=[{type:r}],i=new Set,a;for(;a=n.shift();)"
const PATCHED = `let n=[{type:r}],i=new Set,a,ldQueueHead=0;for(;a=n[ldQueueHead++];)${MARKER}`

class Skip extends Error {}

function occurrences(source, text) {
  return source.split(text).length - 1
}

function isInside(parent, child) {
  const relative = path.relative(parent, child)
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

function main() {
  const args = process.argv.slice(2)
  const checkOnly = args.includes("--check")
  const positional = args.filter((arg) => arg !== "--allow-local" && arg !== "--check")
  if (positional.length > 1 || positional.some((arg) => arg.startsWith("-"))) {
    throw new Error(`usage: node scripts/ci/${NAME}.mjs [--allow-local | --check] [project-root]`)
  }
  if (!checkOnly && process.env.GITHUB_ACTIONS !== "true" && !args.includes("--allow-local")) {
    throw new Error("refusing outside GitHub Actions without --allow-local; use only a project-owned install")
  }

  const root = realpathSync(path.resolve(positional[0] ?? process.cwd()))
  const expectedModules = path.join(root, "node_modules")
  const actualModules = realpathSync(expectedModules)
  if (actualModules !== expectedModules) {
    throw new Skip(`node_modules is shared or symlinked (${actualModules}); left as it is`)
  }

  const packageJson = realpathSync(createRequire(path.join(root, "package.json")).resolve("prisma/package.json"))
  if (!isInside(expectedModules, packageJson)) {
    throw new Skip(`prisma is outside the project's node_modules (${packageJson}); left as it is`)
  }
  const { version } = JSON.parse(readFileSync(packageJson, "utf8"))
  if (version !== VERSION) {
    throw new Skip(`installed prisma is ${version}; this patch knows only ${VERSION}. Generation runs unpatched — review and update or retire the patch.`)
  }

  const prismaDir = path.dirname(packageJson)
  const target = realpathSync(path.join(prismaDir, TARGET))
  if (!isInside(prismaDir, target)) {
    throw new Skip(`${TARGET} resolves outside the prisma package (${target}); left as it is`)
  }
  const source = readFileSync(target, "utf8")
  const unpatched = occurrences(source, NEEDLE)
  const patched = occurrences(source, PATCHED)
  const markers = occurrences(source, MARKER)
  const fresh = unpatched === COPIES && patched === 0 && markers === 0
  const done = unpatched === 0 && patched === COPIES && markers === COPIES
  if (checkOnly) {
    if (!done) throw new Error(`${TARGET} is not patched: ${unpatched} unpatched, ${patched} patched, ${markers} markers`)
    console.log(`${NAME}: verified ${target} (prisma ${version})`)
    return
  }
  if (!fresh && !done) {
    throw new Skip(`expected ${COPIES} copies of the queue walk in ${TARGET}; found ${unpatched} unpatched, ${patched} patched and ${markers} markers. Left as it is.`)
  }
  if (done) {
    console.log(`${NAME}: already patched ${target} (prisma ${version})`)
    return
  }
  if (statSync(target).nlink !== 1) {
    throw new Skip(`${target} is hard-linked to another file; left as it is`)
  }
  writeFileSync(target, source.split(NEEDLE).join(PATCHED))
  console.log(`${NAME}: patched ${target} (prisma ${version})`)
}

try {
  main()
} catch (error) {
  if (error instanceof Skip) {
    console.log(`::warning::${NAME}: ${error.message}`)
  } else {
    console.error(`::error::${NAME}: ${error.message}`)
    process.exitCode = 1
  }
}
