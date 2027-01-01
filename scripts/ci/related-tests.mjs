#!/usr/bin/env node
/**
 * Which tests a pull request needs (owner, 2027-01-01: «не надо всё подряд проверять»).
 *
 * A test is needed when something it reaches changed: every file it imports, and everything those import, to the end;
 * and the files and folders it names when it reads the repository itself. Nobody keeps a list — it is read from the
 * code on every run. Measured on the 300 changes before this: a third of the tests, on average.
 *
 * The full set still runs before every deploy (deploy.yml does not use this), and on a pull request when the change
 * is one this reading cannot judge: the schema, the dependencies, the test setup, the checks themselves. The label
 * `full-checks` asks for it by hand.
 *
 * In pr-checks.yml: writes the tests to leave out to a file and names it in VITEST_SKIP_FILE; vitest.config.ts
 * excludes them, so no gate step had to change. Anything that goes wrong here means the full set, never fewer tests.
 */
import { execFileSync } from "node:child_process"
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
import { join, posix } from "node:path"
import { pathToFileURL } from "node:url"

const CODE = /\.(tsx?|mjs|cjs|js)$/
export const TEST = /^src\/.*\.test\.tsx?$/
const ERP_TEST = /^src\/__tests__\/erp-/

/** A change to one of these is not judged: everything runs. */
const EVERYTHING = [
  /^prisma\//,
  /^package(-lock)?\.json$/,
  /^tsconfig[^/]*\.json$/,
  /^vitest\.config\.ts$/,
  /^test-baseline\.json$/,
  /^src\/__tests__\/(setup-env\.ts$|helpers\/)/,
  /^\.github\/workflows\/pr-checks\.yml$/,
  /^scripts\/(check-test-baseline|ci\/related-tests)\.mjs$/,
]

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|\bimportActual(?:<[^>]*>)?\(\s*|\bimportOriginal(?:<[^>]*>)?\(\s*)["'`]([^"'`\n]+)["'`]/g
const TYPE_IMPORT = /^\s*(?:import|export)\s+type\s[^;"']*?from\s*["'][^"'\n]+["']/gm
const READS_REPOSITORY = /\b(readFileSync|readFile|readdirSync|readdir|existsSync|statSync|createReadStream|globSync|execFileSync|execSync|spawnSync|spawn|execFile)\b/
const STRING = /["'`]([^"'`\n]{2,200})["'`]/g
const ENDINGS = ["", ".ts", ".tsx", ".mjs", ".js", ".json", "/index.ts", "/index.tsx"]

/** `files`: every path of the repository. `read`: a path's text. */
export function readGraph(files, read) {
  const all = new Set(files)
  const folders = new Set()
  for (const file of files) for (let dir = posix.dirname(file); dir !== "." && !folders.has(dir); dir = posix.dirname(dir)) folders.add(dir)

  const resolve = (from, name) => {
    const base = name.startsWith("@/") ? `src/${name.slice(2)}` : name.startsWith(".") ? posix.normalize(posix.join(posix.dirname(from), name)) : null
    if (!base) return null
    for (const ending of ENDINGS) if (all.has(base + ending)) return base + ending
    return null
  }

  const imports = new Map()
  /** Test-side files only: what they name when they read the repository. */
  const names = new Map()
  const load = (file) => {
    if (imports.has(file)) return
    const text = CODE.test(file) ? read(file) : ""
    const found = new Set()
    for (const [, name] of text.replace(TYPE_IMPORT, "").matchAll(IMPORT)) {
      const target = resolve(file, name)
      if (target) found.add(target)
    }
    imports.set(file, found)
    if (!file.startsWith("src/__tests__/") || !READS_REPOSITORY.test(text)) return
    const exact = new Set()
    const inside = new Set()
    for (const [, raw] of text.matchAll(STRING)) {
      // `messages/${locale}.json` and the like: everything that starts the same.
      const cut = raw.indexOf("${")
      const path = posix.normalize((cut === -1 ? raw : raw.slice(0, cut)).replace(/^(\.\.?\/)+/, "")).replace(/\/$/, "")
      if (!path || path === ".") continue
      if (all.has(path)) exact.add(path)
      else if (folders.has(path)) inside.add(`${path}/`)
      else if (cut > 0 && path.includes("/") && folders.has(posix.dirname(path))) inside.add(path)
    }
    // `git ls-files` with no folder named: it looks at everything.
    if (/ls-files/.test(text) && inside.size === 0) inside.add("")
    names.set(file, { exact, inside: [...inside] })
  }

  return {
    /** Everything a test reaches: files, and the beginnings of paths it looks into. */
    reach(test) {
      const seen = new Set([test])
      const starts = []
      const queue = [test]
      while (queue.length > 0) {
        const file = queue.pop()
        load(file)
        const named = names.get(file)
        if (named) starts.push(...named.inside)
        for (const next of [...imports.get(file), ...(named?.exact ?? [])]) {
          if (seen.has(next)) continue
          seen.add(next)
          queue.push(next)
        }
      }
      return { files: seen, starts }
    },
  }
}

/** What to leave out. `full`: why nothing is, or null. */
export function unrelatedTests({ changed, files, read, branch = "", labels = [] }) {
  const tests = files.filter((file) => TEST.test(file))
  const everything = (full) => ({ full, skip: [], tests: tests.length, erp: "full" })
  if (labels.includes("full-checks")) return everything("the label full-checks asks for it")
  if (changed.length === 0) return everything("no changed files were found")
  const unjudged = changed.find((file) => EVERYTHING.some((rule) => rule.test(file)))
  if (unjudged) return everything(unjudged)

  // A deleted file is still a file its importers named.
  const graph = readGraph([...new Set([...files, ...changed])], read)
  // The marks of the ERP plan are judged by a report of every ERP test, so a card's own branch runs them all.
  const erpAll = branch.startsWith("erp/") || changed.some((file) => file.startsWith("scripts/erp/"))
  const skip = tests.filter((test) => {
    if (erpAll && ERP_TEST.test(test)) return false
    const { files: reached, starts } = graph.reach(test)
    return !changed.some((file) => reached.has(file) || starts.some((start) => file.startsWith(start)))
  })
  return { full: null, skip, tests: tests.length, erp: skip.some((test) => ERP_TEST.test(test)) ? "partial" : "full" }
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })

function main() {
  const root = git("rev-parse", "--show-toplevel").trim()
  let result
  try {
    // The checkout is GitHub's merge of the pull request into main: its first parent is main, the difference is the change.
    if (process.env.GITHUB_ACTIONS) git("fetch", "--no-tags", "--quiet", "--depth=2", "origin", process.env.GITHUB_SHA)
    const base = process.argv[2] ?? "HEAD^1"
    const changed = git("diff", "--no-renames", "--name-only", "-z", base, "HEAD").split("\0").filter(Boolean)
    result = unrelatedTests({
      changed,
      files: git("ls-files", "-z").split("\0").filter(Boolean),
      read: (file) => {
        try {
          return readFileSync(join(root, file), "utf8")
        } catch {
          return ""
        }
      },
      branch: process.env.GITHUB_HEAD_REF ?? "",
      labels: JSON.parse(process.env.PR_LABELS || "[]"),
    })
  } catch (error) {
    console.log(`::warning::the change could not be read, so everything runs: ${String(error.message).split("\n")[0]}`)
    result = { full: "the change could not be read", skip: [], tests: 0, erp: "full" }
  }
  console.log(result.full ? `every test runs: ${result.full}` : `${result.tests - result.skip.length} of ${result.tests} test files are reached by this change; the full set runs before the deploy`)
  if (!process.env.GITHUB_ENV) return
  appendFileSync(process.env.GITHUB_ENV, `ERP_TESTS=${result.erp}\n`)
  if (result.skip.length === 0) return
  const file = join(process.env.RUNNER_TEMP, "unrelated-tests.json")
  writeFileSync(file, JSON.stringify(result.skip))
  appendFileSync(process.env.GITHUB_ENV, `VITEST_SKIP_FILE=${file}\n`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main()
