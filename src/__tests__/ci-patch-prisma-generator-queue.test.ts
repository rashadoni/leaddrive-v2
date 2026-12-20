/**
 * The generator patch must change how fast Prisma walks its input types and
 * nothing else. The walk is taken from the installed bundle itself, before and
 * after the patch, and both answer the same questions on the same graphs with
 * the same cache left behind. The script only ever touches disposable copies.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = process.cwd()
const SCRIPT = path.join(ROOT, "scripts/ci/patch-prisma-generator-queue.mjs")
const requireFromRoot = createRequire(path.join(ROOT, "package.json"))
const PRISMA_DIR = path.dirname(requireFromRoot.resolve("prisma/package.json"))
const VERSION = JSON.parse(readFileSync(path.join(PRISMA_DIR, "package.json"), "utf8")).version
const BUNDLE = path.join(PRISMA_DIR, "build/index.js")
const MARKER = "/* leaddrive: scripts/ci/patch-prisma-generator-queue.mjs */"
const NEEDLE = "let n=[{type:r}],i=new Set,a;for(;a=n.shift();)"
const PATCHED = `let n=[{type:r}],i=new Set,a,ldQueueHead=0;for(;a=n[ldQueueHead++];)${MARKER}`
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex")
// CI patches node_modules before the unit tests run, so the installed bundle
// may already be patched. The patch is one exact substitution, so the
// original is recovered from either state; anything in between is a failure.
const INSTALLED = readFileSync(BUNDLE, "utf8")
const installedState = [INSTALLED.split(NEEDLE).length - 1, INSTALLED.split(PATCHED).length - 1]
const ORIGINAL = INSTALLED.split(PATCHED).join(NEEDLE)
const installedBefore = sha256(BUNDLE)
const scratch = mkdtempSync(path.join(tmpdir(), "prisma-generator-queue-"))

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
  expect(sha256(BUNDLE)).toBe(installedBefore)
})

let projects = 0
function project(version = VERSION, bundle = ORIGINAL) {
  const root = path.join(scratch, `project-${++projects}`)
  const prisma = path.join(root, "node_modules/prisma")
  mkdirSync(path.join(prisma, "build"), { recursive: true })
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "probe", private: true }))
  writeFileSync(path.join(prisma, "package.json"), JSON.stringify({ name: "prisma", version }))
  writeFileSync(path.join(prisma, "build/index.js"), bundle)
  return { root, bundle: () => readFileSync(path.join(prisma, "build/index.js"), "utf8") }
}

const LOCAL_ENV = { ...process.env }
delete LOCAL_ENV.GITHUB_ACTIONS
function patch(root: string, flags = ["--allow-local"], ci = false) {
  const result = spawnSync(process.execPath, [SCRIPT, ...flags, root], {
    cwd: ROOT,
    env: { ...LOCAL_ENV, ...(ci ? { GITHUB_ACTIONS: "true" } : {}) },
    encoding: "utf8",
    timeout: 30_000,
  })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}

// The walk as the bundle has it: the class that owns typeNeedsGenericModelArg,
// built with a stand-in for the bundle's small Map-backed cache.
type InputType = { name: string; meta?: { source?: string }; fields: { inputTypes: TypeRef[] }[] }
type TypeRef = { location: "inputObjectTypes" | "fieldRefTypes" | "scalar"; type: string; namespace?: string }
class Cache {
  _map = new Map<unknown, { value: boolean }>()
  get(key: unknown) {
    return this._map.get(key)?.value
  }
  set(key: unknown, value: boolean) {
    this._map.set(key, { value })
  }
  getOrCreate(key: unknown, make: () => boolean) {
    const hit = this._map.get(key)
    if (hit) return hit.value
    const value = make()
    this.set(key, value)
    return value
  }
}
function walkerFrom(bundle: string) {
  const at = bundle.indexOf("typeNeedsGenericModelArg(r){return this._cache.getOrCreate")
  expect(at).toBeGreaterThan(0)
  const start = bundle.lastIndexOf("=class{", at)
  const end = bundle.indexOf("n=n.parent}};", at) + "n=n.parent}}".length
  const body = bundle.slice(start + 1, end).replace(/_cache=new \w+/, "_cache=new Cache")
  return new Function("Cache", `return ${body}`)(Cache) as new (dmmf: { resolveInputObjectType(ref: TypeRef): InputType | undefined }) => {
    typeNeedsGenericModelArg(type: InputType): boolean
    _cache: Cache
  }
}

function graph(seed: number, size: number) {
  let state = seed
  const next = () => (state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
  const types: InputType[] = Array.from({ length: size }, (_, index) => ({
    name: `T${index}`,
    ...(next() < 0.1 ? { meta: { source: "model" } } : {}),
    fields: [],
  }))
  for (const type of types) {
    const fields = Math.floor(next() * 6)
    for (let f = 0; f < fields; f++) {
      const refs: TypeRef[] = []
      const count = 1 + Math.floor(next() * 3)
      for (let r = 0; r < count; r++) {
        const pick = next()
        if (pick < 0.02) refs.push({ location: "fieldRefTypes", type: "IntFieldRef" })
        else if (pick < 0.3) refs.push({ location: "scalar", type: "String" })
        else refs.push({ location: "inputObjectTypes", type: types[Math.floor(next() * size)].name, namespace: "prisma" })
      }
      type.fields.push({ inputTypes: refs })
    }
  }
  const byName = new Map(types.map((type) => [`prisma.${type.name}`, type]))
  const dmmf = {
    resolveInputObjectType: (ref: TypeRef) =>
      ref.location === "inputObjectTypes" ? byName.get(`${ref.namespace}.${ref.type}`) : undefined,
  }
  const order = [...types].sort(() => next() - 0.5)
  return { types, dmmf, order }
}

describe("patch-prisma-generator-queue", () => {
  it("knows the installed prisma and changes only the two queue walks", () => {
    expect(VERSION).toBe("6.19.3")
    expect([[2, 0], [0, 2]]).toContainEqual(installedState)
    const copy = project()
    const before = copy.bundle()
    expect(before.split(NEEDLE)).toHaveLength(3)
    const run = patch(copy.root)
    expect(run.status, run.out).toBe(0)
    expect(run.out).toMatch(/patched/)
    expect(copy.bundle()).toBe(before.split(NEEDLE).join(PATCHED))

    const again = patch(copy.root)
    expect(again.status, again.out).toBe(0)
    expect(again.out).toMatch(/already patched/)
    expect(copy.bundle()).toBe(before.split(NEEDLE).join(PATCHED))
    expect(patch(copy.root, ["--check"]).status).toBe(0)
  })

  it("answers every question the same and leaves the same cache, only faster", () => {
    const original = walkerFrom(ORIGINAL)
    const patched = walkerFrom(ORIGINAL.split(NEEDLE).join(PATCHED))
    for (let seed = 1; seed <= 40; seed++) {
      const { types, dmmf, order } = graph(seed, 30 + seed * 5)
      const a = new original(dmmf)
      const b = new patched(dmmf)
      const answersA = order.map((type) => a.typeNeedsGenericModelArg(type))
      const answersB = order.map((type) => b.typeNeedsGenericModelArg(type))
      expect(answersB, `seed ${seed}`).toEqual(answersA)
      expect(types.map((type) => b._cache.get(type)), `seed ${seed}`).toEqual(types.map((type) => a._cache.get(type)))
    }
    // A schema-sized graph: hundreds of thousands of queue entries. The
    // patched walk finishes in well under the original's quadratic time.
    const { dmmf, order } = graph(7, 4000)
    const big = new patched(dmmf)
    const started = Date.now()
    for (const type of order) big.typeNeedsGenericModelArg(type)
    expect(Date.now() - started).toBeLessThan(20_000)
  })

  it("leaves another prisma, a changed bundle or a borrowed install as it is, and says so", () => {
    const other = project("6.20.0")
    const otherBefore = other.bundle()
    const otherRun = patch(other.root)
    expect(otherRun.status, otherRun.out).toBe(0)
    expect(otherRun.out).toMatch(/::warning::.*6\.20\.0/)
    expect(other.bundle()).toBe(otherBefore)

    const changed = project(VERSION, ORIGINAL.replace(NEEDLE, "/* gone */"))
    const changedBefore = changed.bundle()
    const changedRun = patch(changed.root)
    expect(changedRun.status, changedRun.out).toBe(0)
    expect(changedRun.out).toMatch(/::warning::.*1 unpatched/)
    expect(changed.bundle()).toBe(changedBefore)
    expect(patch(changed.root, ["--check"]).status).toBe(1)

    const owner = project()
    const borrowed = path.join(scratch, `borrowed-${projects}`)
    mkdirSync(borrowed)
    writeFileSync(path.join(borrowed, "package.json"), JSON.stringify({ name: "borrowed", private: true }))
    symlinkSync(path.join(owner.root, "node_modules"), path.join(borrowed, "node_modules"))
    const ownerBefore = owner.bundle()
    const borrowedRun = patch(borrowed)
    expect(borrowedRun.status, borrowedRun.out).toBe(0)
    expect(borrowedRun.out).toMatch(/::warning::.*shared or symlinked/)
    expect(owner.bundle()).toBe(ownerBefore)
  })

  it("runs in GitHub Actions, and elsewhere only when asked", () => {
    const local = project()
    const before = local.bundle()
    const refused = patch(local.root, [])
    expect(refused.status).toBe(1)
    expect(refused.out).toMatch(/--allow-local/)
    expect(local.bundle()).toBe(before)
    const ci = patch(local.root, [], true)
    expect(ci.status, ci.out).toBe(0)
    expect(local.bundle()).toBe(before.split(NEEDLE).join(PATCHED))
  })

  it("is applied before every full generate in the PR checks and the release", () => {
    const patchLine = "test ! -f scripts/ci/patch-prisma-generator-queue.mjs || node scripts/ci/patch-prisma-generator-queue.mjs"
    for (const workflow of [".github/workflows/pr-checks.yml", ".github/workflows/deploy.yml"]) {
      const lines = readFileSync(path.join(ROOT, workflow), "utf8").split("\n")
      expect(lines.filter((line) => /^\s*run: npx prisma generate( --schema prisma\/schema\.prisma)?\s*$/.test(line)), workflow).toEqual([])
      const full = lines
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => /^\s*npx prisma generate( --schema prisma\/schema\.prisma)?\s*$/.test(line))
      expect(full.length, workflow).toBeGreaterThan(0)
      for (const { index } of full) expect(lines[index - 1].trim(), `${workflow}:${index + 1}`).toBe(patchLine)
    }
  })
})
