/**
 * Every CI production build runs scripts/ci/patch-next-build-worker-trace.mjs
 * before `next build`: with the webpack build worker, the server compiler's
 * result crosses IPC as one JSON string, and on 2026-10-21 its debug trace
 * events alone were 349,059,529 of V8's 536,870,888-character limit — the
 * build died there and hung until the step timeout.
 *
 * The patch edits node_modules, so it is tested on COPIES of the installed
 * Next files, never on the installed ones: that it changes exactly the one
 * line, says so again without changing anything, and refuses — changing
 * nothing — on a Next it was not written for, or outside GitHub Actions
 * without --allow-local (the copies pass that flag). The last case checks behaviour,
 * not text: with the value the patched launcher passes, the installed Next
 * trace module keeps no spans for the worker to send back.
 *
 * On 2026-12-29 the rest of that result crossed the limit too: a list of every
 * module that nothing reads. The worker leaves it out now, and the case below
 * runs the end of the worker, before and after.
 *
 * The script also takes several GiB off what the server compiler holds at its
 * end (2026-12-24: a release died on the 12 GiB heap). Those two changes are
 * checked by what they return — the same lists, the same names — and by what
 * they keep.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import Module, { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = process.cwd()
const SCRIPT = path.join(ROOT, "scripts", "ci", "patch-next-build-worker-trace.mjs")
const requireFromRoot = createRequire(path.join(ROOT, "package.json"))
const NEXT_DIR = path.dirname(requireFromRoot.resolve("next/package.json"))
const INSTALLED_VERSION: string = JSON.parse(readFileSync(path.join(NEXT_DIR, "package.json"), "utf8")).version
const LAUNCHER = "dist/build/webpack-build/index.js"
const WORKER = "dist/build/webpack-build/impl.js"
const TRACE = "dist/trace/trace.js"
const PLUGIN = "dist/build/webpack/plugins/next-trace-entrypoints-plugin.js"
const BUNDLE = "dist/compiled/webpack/bundle5.js"
const COLLECT = "dist/build/collect-build-traces.js"
const COPIED = [LAUNCHER, WORKER, TRACE, PLUGIN, BUNDLE, COLLECT]

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex")
const installedBefore = Object.fromEntries(COPIED.map((file) => [file, sha256(path.join(NEXT_DIR, file))]))

const scratch = mkdtempSync(path.join(tmpdir(), "next-build-worker-trace-"))
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
  // The installed Next is shared by every worktree on the box: it must leave
  // this file exactly as it found it.
  for (const file of COPIED) expect(sha256(path.join(NEXT_DIR, file)), file).toBe(installedBefore[file])
})

let projects = 0
function project(options: { version?: string; edit?: Partial<Record<string, (source: string) => string>> } = {}) {
  const root = path.join(scratch, `project-${++projects}`)
  const next = path.join(root, "node_modules", "next")
  mkdirSync(next, { recursive: true })
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "probe", private: true }))
  writeFileSync(path.join(next, "package.json"), JSON.stringify({ name: "next", version: options.version ?? INSTALLED_VERSION }))
  for (const file of COPIED) {
    mkdirSync(path.dirname(path.join(next, file)), { recursive: true })
    cpSync(path.join(NEXT_DIR, file), path.join(next, file))
    const edit = options.edit?.[file]
    if (edit) writeFileSync(path.join(next, file), edit(readFileSync(path.join(next, file), "utf8")))
  }
  return {
    root,
    file: (file: string) => path.join(next, file),
    read: (file: string) => readFileSync(path.join(next, file), "utf8"),
  }
}

// Outside GitHub Actions unless a case sets it: the flag, not the CI runner
// these tests may happen to run on, is what lets the script touch a copy.
const LOCAL_ENV: NodeJS.ProcessEnv = { ...process.env }
delete LOCAL_ENV.GITHUB_ACTIONS
function patch(root: string, cwd = ROOT, options: { flags?: string[]; env?: Record<string, string | undefined> } = {}) {
  const flags = options.flags ?? ["--allow-local"]
  const args = cwd === root ? [SCRIPT, ...flags] : [SCRIPT, ...flags, root]
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", env: { ...LOCAL_ENV, ...options.env } as NodeJS.ProcessEnv })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}

const count = (text: string, needle: string) => text.split(needle).length - 1

describe("patch-next-build-worker-trace", () => {
  it("is written for the Next this repository installs", () => {
    expect(INSTALLED_VERSION).toMatch(/^16\.4\.\d+$/)
  })

  it("still takes the 16.2 of an older main commit a release may resume", () => {
    const copy = project({ version: "16.2.11" })
    const run = patch(copy.root)
    expect(run.status, run.out).toBe(0)
    expect(copy.read(LAUNCHER)).toContain("shouldSaveTraceEvents: false")
  })

  it("finds the installed Next unpatched — the patch runs only in CI build jobs", () => {
    expect(
      readFileSync(path.join(NEXT_DIR, LAUNCHER), "utf8"),
      "node_modules/next was patched in place; reinstall it (npm ci) — the patch belongs to CI build jobs only",
    ).not.toContain("leaddrive: scripts/ci/patch-next-build-worker-trace.mjs")
  })

  it("turns off saving trace events in the worker launch, on exactly one line", () => {
    const copy = project()
    const original = copy.read(LAUNCHER)
    const others = [TRACE, COLLECT].map((file) => sha256(copy.file(file)))

    const run = patch(copy.root)
    expect(run.status, run.out).toBe(0)
    expect(run.out).toContain("patched")
    expect(run.out).toContain(`next ${INSTALLED_VERSION}`)

    const patched = copy.read(LAUNCHER)
    const before = original.split("\n")
    const after = patched.split("\n")
    expect(after).toHaveLength(before.length)
    const changed = after.flatMap((line, index) => (line === before[index] ? [] : [[before[index], line]]))
    expect(changed).toEqual([
      [
        "                shouldSaveTraceEvents: true",
        "                shouldSaveTraceEvents: false /* leaddrive: scripts/ci/patch-next-build-worker-trace.mjs */",
      ],
    ])
    // The changed line is the one inside the worker launch's traceState.
    const launch = patched.slice(patched.indexOf("await worker.workerMain({"), patched.indexOf("recordTraceEvents)(curResult.debugTraceEvents)"))
    expect(launch).toContain("shouldSaveTraceEvents: false")
    expect(count(patched, "shouldSaveTraceEvents: true")).toBe(0)
    // Read, never written.
    expect([TRACE, COLLECT].map((file) => sha256(copy.file(file)))).toEqual(others)
  })

  it("says «already patched» on a second run and changes nothing", () => {
    const copy = project()
    expect(patch(copy.root).status).toBe(0)
    const once = COPIED.map((file) => sha256(copy.file(file)))

    const again = patch(copy.root)
    expect(again.status, again.out).toBe(0)
    expect(again.out).toContain("already patched")
    expect(COPIED.map((file) => sha256(copy.file(file)))).toEqual(once)
  })

  it("resolves Next from the current directory by default, not from its own checkout", () => {
    const copy = project()
    const run = patch(copy.root, copy.root)
    expect(run.status, run.out).toBe(0)
    expect(run.out).toContain(copy.file(LAUNCHER))
    expect(copy.read(LAUNCHER)).toContain("shouldSaveTraceEvents: false")
  })

  it.each([undefined, "false", "1"])("refuses outside GitHub Actions (GITHUB_ACTIONS=%s) without --allow-local and changes nothing", (value) => {
    const copy = project()
    const before = sha256(copy.file(LAUNCHER))
    const run = patch(copy.root, ROOT, { flags: [], env: value === undefined ? {} : { GITHUB_ACTIONS: value } })
    expect(run.status, run.out).toBe(1)
    expect(run.out).toContain("::error::")
    expect(run.out).toContain("outside GitHub Actions")
    expect(run.out).toContain("--allow-local")
    expect(sha256(copy.file(LAUNCHER))).toBe(before)
  })

  it("runs in GitHub Actions without the flag", () => {
    const copy = project()
    const run = patch(copy.root, ROOT, { flags: [], env: { GITHUB_ACTIONS: "true" } })
    expect(run.status, run.out).toBe(0)
    expect(copy.read(LAUNCHER)).toContain("shouldSaveTraceEvents: false")
  })

  it("refuses an unknown option or a second project root and changes nothing", () => {
    const copy = project()
    const before = sha256(copy.file(LAUNCHER))
    for (const flags of [["--allow-locale"], ["--allow-local", copy.root]]) {
      const run = patch(copy.root, ROOT, { flags })
      expect(run.status, run.out).toBe(1)
      expect(run.out).toContain("usage:")
    }
    expect(sha256(copy.file(LAUNCHER))).toBe(before)
  })

  it.each(["16.3.0", "16.1.7", "17.0.0", "15.5.4"])("refuses Next %s and changes nothing", (version) => {
    const copy = project({ version })
    const before = sha256(copy.file(LAUNCHER))
    const run = patch(copy.root)
    expect(run.status).toBe(1)
    expect(run.out).toContain(`installed next is ${version}`)
    expect(run.out).toContain("::error::")
    expect(sha256(copy.file(LAUNCHER))).toBe(before)
  })

  it.each([
    ["the line is gone", (source: string) => source.replace("shouldSaveTraceEvents: true", "shouldSaveTraceEvents: process.env.TRACE === '1'"), /found 0 unpatched and 0 patched/],
    [
      "the line occurs twice",
      (source: string) => {
        const at = source.indexOf("                defaultParentSpanId: nextBuildSpan")
        const block = source.slice(at, source.indexOf("}", at) + 1)
        return source.replace(block, `${block},\n${block}`)
      },
      /found 2 unpatched and 0 patched/,
    ],
  ])("refuses when %s and changes nothing", (_label, edit, message) => {
    const copy = project({ edit: { [LAUNCHER]: edit } })
    const before = sha256(copy.file(LAUNCHER))
    const run = patch(copy.root)
    expect(run.status).toBe(1)
    expect(run.out).toMatch(message)
    expect(sha256(copy.file(LAUNCHER))).toBe(before)
  })

  it.each([
    [WORKER, "debugTraceEvents: (0, _trace.getTraceEvents)()", "debugTraceEvents: collectTraceEvents()", /no longer returns getTraceEvents/],
    [WORKER, "(0, _trace.initializeTraceState)(workerData.traceState);", "(0, _trace.initializeTraceState)(workerData.trace);", /no longer takes its trace state/],
    [TRACE, "shouldSaveTraceEvents = state.shouldSaveTraceEvents;", "shouldSaveTraceEvents = true;", /no longer reads shouldSaveTraceEvents/],
    [WORKER, "result.buildTraceContext.entriesTrace.depModArray = depModArray;", "keep(depModArray);", /no longer put together the way this patch knows/],
    [COLLECT, "const startTime = Date.now();", "const startTime = Date.now(); read(buildTraceContext.entriesTrace.depModArray);", /reads entriesTrace\.depModArray/],
  ])("refuses when %s no longer works the way the patch assumes", (file, from, to, message) => {
    const copy = project({ edit: { [file]: (source: string) => source.replace(from, to) } })
    const before = sha256(copy.file(LAUNCHER))
    const run = patch(copy.root)
    expect(run.status).toBe(1)
    expect(run.out).toMatch(message)
    expect(sha256(copy.file(LAUNCHER))).toBe(before)
  })

  it("refuses when there is no Next to patch", () => {
    const root = path.join(scratch, "no-next")
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, "package.json"), "{}")
    const run = patch(root)
    expect(run.status).toBe(1)
    expect(run.out).toContain("cannot resolve next")
  })

  it("with the value the patched launcher passes, the installed trace module keeps no spans to send", () => {
    const copy = project()
    expect(patch(copy.root).status).toBe(0)
    const passed = copy.read(LAUNCHER).match(/shouldSaveTraceEvents: (true|false)\b/)?.[1]
    expect(passed).toBe("false")

    const trace = requireFromRoot(path.join(NEXT_DIR, TRACE))
    const kept = (shouldSaveTraceEvents: boolean) => {
      trace.clearTraceEvents()
      trace.initializeTraceState({ lastId: 0, defaultParentSpanId: undefined, shouldSaveTraceEvents })
      const span = trace.trace("build-module", undefined, { name: "next-app-loader?page=%2Fapi%2Fprobe" })
      span.traceChild("add-entry").stop()
      span.stop()
      return trace.getTraceEvents().length
    }
    try {
      // The comparison can say «different»: the original value keeps both spans.
      expect(kept(true)).toBe(2)
      expect(kept(passed === "true")).toBe(0)
    } finally {
      trace.clearTraceEvents()
      trace.initializeTraceState({ lastId: 0, defaultParentSpanId: undefined, shouldSaveTraceEvents: undefined })
    }
  })
})

describe("what the worker answers", () => {
  /** The end of workerMain, from the compiler's result to what goes over IPC. */
  const ending = (source: string) => {
    const from = source.indexOf("    const { entriesTrace, chunksTrace } = result.buildTraceContext ?? {};"), to = source.indexOf("\n}\n", from)
    expect(from).toBeGreaterThan(0)
    return new Function("result", "workerData", "console", `return (async () => {
      const _buildcontext = { NextBuildContext: { nextBuildSpan: { stop() {} } } }, telemetry = { async flush() {} }, _cpuprofile = { async saveCpuProfile() {} }, _trace = { getTraceEvents: () => [] };
      ${source.slice(from, to)}
    })()`) as (result: object, workerData: object, console: { log: (line: string) => void }) => Promise<Record<string, unknown>>
  }
  // Each route is a module of its own there, named by the request that lists all of them.
  const routes = Array.from({ length: 200 }, (_, i) => `/api/r${i}`), request = (route: string) => `next-app-loader?page=${route}&all=${routes.join(",")}!`
  const result = () => ({
    duration: 7, pluginState: { a: 1 }, telemetryState: { usages: [] },
    buildTraceContext: {
      entriesTrace: { action: { input: routes }, appDir: "/app", depModArray: routes.map(request), entryNameMap: Object.fromEntries(routes.map((route) => [`/app${route}/route.ts`, route])), outputPath: "/out" },
      chunksTrace: { action: { input: ["/out/a.js"] }, entryNameFilesMap: { "app/a": ["/out/a.js"] } },
    },
  })
  const answers = async (source: string, given: object) => { const lines: string[] = []; return { answer: await ending(source)(given, { compilerName: "server" }, { log: (line) => lines.push(line) }), lines } }

  it("goes without the list of every module, which nothing reads, and is otherwise the same", async () => {
    const copy = project()
    const before = (await answers(copy.read(WORKER), result())).answer
    expect(patch(copy.root).status).toBe(0)
    const { answer, lines } = await answers(copy.read(WORKER), result())
    const { depModArray, ...entriesTrace } = (before.buildTraceContext as ReturnType<typeof result>["buildTraceContext"]).entriesTrace
    expect(depModArray).toHaveLength(routes.length)
    expect(answer).toEqual({ ...before, buildTraceContext: { ...(before.buildTraceContext as object), entriesTrace } })
    // That list was nearly all of the message, and the log of the build says how long it is now.
    expect(JSON.stringify(answer).length * 10).toBeLessThan(JSON.stringify(before).length)
    expect(lines).toEqual([`  server compiler: its result is ${JSON.stringify(answer).length} characters of 536870888`])
  })

  it("is an error with a name when it does not fit, not a build that waits for ever", async () => {
    const copy = project()
    expect(patch(copy.root).status).toBe(0)
    const tooLong = { ...result(), pluginState: { toJSON() { throw new RangeError("Invalid string length") } } }
    await expect(answers(copy.read(WORKER), tooLong)).rejects.toThrow(/server compiler does not fit into one string \(Invalid string length\)/)
  })
})

// A module of the copy, loaded as if it stood in the installed Next: its own requires resolve there.
function load(copy: { read: (file: string) => string }, file: string) {
  const filename = path.join(NEXT_DIR, file)
  const loaded = new Module(filename) as Module & { _compile: (source: string, filename: string) => void; paths: string[] }
  loaded.filename = filename
  loaded.paths = (Module as unknown as { _nodeModulePaths: (from: string) => string[] })._nodeModulePaths(path.dirname(filename))
  loaded._compile(copy.read(file), filename)
  return loaded.exports
}
type Reasons = Map<string, { type: string[]; parents: Set<string> }>
type FilesMap = Map<string, Map<string, { ignored: boolean }>>
const plain = (map: FilesMap) => Object.fromEntries([...map].map(([parent, files]) => [parent, [...files].map(([file, mark]) => [file, mark.ignored])]))

describe("the lists of files each route reaches", () => {
  // Three hundred modules that import one another at random, cycles included; every tenth is a route.
  let seed = 7
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  const files = new Set(Array.from({ length: 300 }, (_, i) => `src/m${i}.ts`))
  const reasons: Reasons = new Map([...files].map((file, i) => [file, i % 10 === 0 && i % 20 === 0 ? { type: ["initial"], parents: new Set() } : { type: i % 7 ? ["dependency"] : ["dependency", "asset"], parents: new Set(Array.from({ length: 1 + random(4) }, () => `src/m${random(300)}.ts`)) }]))
  const routes = new Set([...files].filter((_, i) => i % 10 === 0))
  const ignore = (file: string) => Number(file.replace(/\D/g, "")) % 3 === 0

  it("are the same for the routes, and are not collected for anybody else", () => {
    const copy = project()
    const before = load(copy, PLUGIN).getFilesMapFromReasons(files, reasons, ignore) as FilesMap
    expect(patch(copy.root).status).toBe(0)
    const patched = load(copy, PLUGIN).getFilesMapFromReasons
    const after = patched(files, reasons, ignore, routes) as FilesMap
    expect(before.size).toBeGreaterThan(after.size)
    expect([...after.keys()].every((parent) => routes.has(parent))).toBe(true)
    expect(plain(after)).toEqual(Object.fromEntries(Object.entries(plain(before)).filter(([parent]) => routes.has(parent))))
    // collect-build-traces.js calls without the last argument: it gets what it always got.
    expect(plain(patched(files, reasons, ignore))).toEqual(plain(before))
    expect(plain(patched(files, reasons))).toEqual(plain(load(project(), PLUGIN).getFilesMapFromReasons(files, reasons)))
  })

  it("share one mark instead of writing it for every route", () => {
    const copy = project()
    expect(patch(copy.root).status).toBe(0)
    const lists = load(copy, PLUGIN).getFilesMapFromReasons(files, reasons, ignore, routes) as FilesMap
    expect(new Set([...lists.values()].flatMap((list) => [...list.values()])).size).toBe(2)
  })
})

describe("the name of a variable in a joined module", () => {
  // findNewName as it stands in the bundle, with the two constants and the helper it closes over.
  const findNewName = (bundle: string) => {
    const from = bundle.indexOf("function findNewName(v,I,P,q){"), to = bundle.indexOf("const addScopeSymbols=", from)
    expect(from).toBeGreaterThan(0)
    return new Function(`const $="DEFAULT",L="NAMESPACE",R={toIdentifier:(v)=>v.replace(/^([^a-zA-Z$_])/,"_$1").replace(/[^a-zA-Z0-9$]+/g,"_")};${bundle.slice(from, to)};return findNewName`)() as (name: string, used: Set<string>, alsoUsed: Set<string> | null, request: string) => string
  }
  const LOADER = "./node_modules/next/dist/build/webpack/loaders/next-app-loader/index.js"
  const route = (length: number) => `${LOADER}?page=%2Fapi%2Fa%2Froute&${"allNormalizedAppPaths=%2Fapi%2Fa&".repeat(length / 33)}isGlobalNotFoundEnabled=!`

  it("is not the route's whole query, and is still unlike every name in use", () => {
    const copy = project()
    const before = findNewName(copy.read(BUNDLE))
    expect(patch(copy.root).status).toBe(0)
    const after = findNewName(copy.read(BUNDLE))
    // What the installed webpack does with the request of a route among a few thousand.
    expect(before("namespaceObject", new Set(), null, route(100_000)).length).toBeGreaterThan(90_000)
    expect(after("namespaceObject", new Set(), null, route(100_000))).toBe("next_app_loader_namespaceObject")
    expect(after("namespaceObject", new Set(["next_app_loader_namespaceObject"]), new Set(["loaders_next_app_loader_namespaceObject"]), route(100_000))).toBe("webpack_loaders_next_app_loader_namespaceObject")
  })

  it("is what it was for every request of an ordinary length", () => {
    const copy = project()
    const before = findNewName(copy.read(BUNDLE))
    expect(patch(copy.root).status).toBe(0)
    const after = findNewName(copy.read(BUNDLE))
    for (const request of ["./src/lib/x.ts", "./src/lib/deals/index.ts + 12 modules", "./src/app/api/a/route.ts?x=1", route(700), `./${"a/".repeat(700)}b.ts`]) {
      for (const [name, used] of [["DEFAULT", new Set<string>()], ["NAMESPACE", new Set(["x_namespaceObject"])], ["handler", new Set(["x_handler", "lib_x_handler", "src_lib_x_handler"])]] as const) {
        expect(after(name, used, null, request), `${name} of ${request.slice(0, 60)}`).toBe(before(name, used, null, request))
      }
    }
  })
})

describe("a Next whose compiler does not look as expected", () => {
  it.each([
    [PLUGIN, (source: string) => source.replace("const ignored = Boolean(", "const ignored = !!("), "next-trace-entrypoints-plugin.js is left as it is"],
    [BUNDLE, (source: string) => source.replace("function findNewName(v,I,P,q){let K=v;", "function findNewName(v,I,P,q){var K=v;"), "bundle5.js is left as it is"],
  ])("keeps %s untouched with a warning, and the rest of the patch still applies", (file, edit, message) => {
    const copy = project({ edit: { [file]: edit } })
    const before = sha256(copy.file(file))
    const run = patch(copy.root)
    expect(run.status, run.out).toBe(0)
    expect(run.out).toContain("::warning::")
    expect(run.out).toContain(message)
    expect(sha256(copy.file(file))).toBe(before)
    expect(copy.read(LAUNCHER)).toContain("shouldSaveTraceEvents: false")
  })
})
