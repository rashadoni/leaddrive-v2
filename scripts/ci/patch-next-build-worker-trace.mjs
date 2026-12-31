#!/usr/bin/env node
/**
 * Stops Next's webpack build worker from sending its debug trace events back
 * to the parent process. Run it after `npm ci` and before every production
 * `next build` that uses the build worker.
 *
 * Why. next.config.ts turns `experimental.webpackBuildWorker` on for
 * LEADDRIVE_COLD_PRODUCTION_BUILD=1, which is every CI production build. Each
 * compiler (server, edge-server, client) then runs in a jest-worker child and
 * returns its result over child_process IPC, and IPC JSON.stringify's the whole
 * message. V8 cannot make a string longer than 536,870,888 characters.
 * Measured 2026-10-21 in GitHub Actions, server compiler, commit b622b96c8:
 *
 *   debugTraceEvents    349,059,529 chars (20,365 events)
 *   buildTraceContext   186,969,077
 *   pluginState           1,273,938
 *   total               ≈ 537,000,000  > 536,870,888
 *
 * Most of the trace events are build-module (172.8M) and add-entry (172.3M):
 * each span of a next-app-loader module carries the ~100 KB loader query of
 * its route, so every route adds about 300 K characters. Past the limit the
 * worker throws "RangeError: Invalid string length" in writeChannelMessage as
 * an unhandled rejection, the parent never hears back, and the step sits on
 * "Creating an optimized production build" until its timeout (60 minutes in
 * that run). The parent commit, one route fewer, still built.
 *
 * What changes: one literal in node_modules/next/dist/build/webpack-build/index.js.
 * The parent starts each worker with `traceState.shouldSaveTraceEvents: true`;
 * this makes it `false`. The worker then keeps no copy of its spans and
 * returns `debugTraceEvents: []`. In the parent those events only feed
 * `recordTraceEvents`, i.e. the .next/trace debug file; no build output reads
 * them.
 *
 * `buildTraceContext` crossed the same limit by itself on 2026-12-29: at 2,822
 * routes the worker threw the same RangeError six minutes into the build, and
 * the step stood still. Nearly all of it was `entriesTrace.depModArray`, the
 * list of every module the entries reach, where a route is named by its whole
 * next-app-loader request — the ~100 KB query again, and it grows with the
 * number of routes too. Nothing reads that list any more: it was for the
 * removed `turbotrace`; collect-build-traces.js, which writes the standalone
 * bundle's file lists, takes only `chunksTrace`. So the worker leaves it out,
 * says how long its answer is, and an answer that does not fit into one string
 * is an error with a name instead of a build that waits for ever.
 *
 * Two more changes, for the memory the server compiler ends with. Measured
 * 2026-12-24 in GitHub Actions at 2,522 routes: 3.6 GiB of live heap after the
 * modules are built, 11.9 GiB at the end — and the release of 9e376b14c died on
 * the 12 GiB limit. Both are economies, not conditions: where the code does not
 * look as expected it is left alone with a warning.
 *
 *   - 3.2 GiB: webpack names the variables of a joined module after the module's
 *     request (`findNewName`), and a route's request carries its next-app-loader
 *     query — ~100 KB at this many routes, because it lists all of them. So the
 *     name of `namespaceObject` in every route was itself ~100 KB long, written
 *     out at each use. A request longer than 1,000 characters now gives its name
 *     without the query: `next_app_loader_namespaceObject`. webpack still checks
 *     every name against the ones in use, and the minifier renames them anyway.
 *   - 1.3 GiB: for the standalone trace, `TraceEntryPointsPlugin` keeps for every
 *     route the list of every file it reaches, writes each path and each
 *     `{ ignored }` / `{ bundled }` mark anew for every route, and first collects
 *     the same lists for every module though only the routes' are read. A path and
 *     a mark are now written once and shared, and lists are kept for the routes
 *     only; the .nft.json files come out the same.
 *
 * It refuses (exit 1) unless the installed Next is 16.2.x or 16.4.x (deploy.yml may
 * resume an older main commit, and those pin 16.2.11), the line it
 * changes occurs exactly once, and the worker still uses that flag the way
 * described above. A second run says "already patched" and exits 0.
 *
 *   node scripts/ci/patch-next-build-worker-trace.mjs [--allow-local] [project-root]
 *
 * It also refuses outside GitHub Actions (GITHUB_ACTIONS !== "true") unless
 * --allow-local is given: on a development box node_modules/next is often a
 * symlink shared by every worktree, and one manual run would patch all of
 * them. Pass the flag only for a node_modules that belongs to that one
 * project, such as the copies the test builds.
 *
 * The project root defaults to the current directory: Next is resolved from
 * there, not from this script's own checkout, so a workflow can patch a
 * checkout of another commit with this script.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const NAME = "patch-next-build-worker-trace"
const SUPPORTED_VERSION = /^16\.[24]\.\d+$/
const MARKER = "/* leaddrive: scripts/ci/patch-next-build-worker-trace.mjs */"

// The worker launch in webpackBuildWithWorker, exactly as Next 16.2.11 and 16.4.6 ship it.
const NEEDLE = [
  "                defaultParentSpanId: nextBuildSpan == null ? void 0 : nextBuildSpan.getId(),",
  "                shouldSaveTraceEvents: true",
  "            }",
].join("\n")
const PATCHED = [
  "                defaultParentSpanId: nextBuildSpan == null ? void 0 : nextBuildSpan.getId(),",
  `                shouldSaveTraceEvents: false ${MARKER}`,
  "            }",
].join("\n")

// Read, never written: what makes `false` mean "the worker sends nothing".
const PREMISES = [
  [
    "dist/build/webpack-build/impl.js",
    "(0, _trace.initializeTraceState)(workerData.traceState);",
    "the worker no longer takes its trace state from the parent",
  ],
  [
    "dist/build/webpack-build/impl.js",
    "debugTraceEvents: (0, _trace.getTraceEvents)()",
    "the worker no longer returns getTraceEvents() as debugTraceEvents",
  ],
  [
    "dist/build/collect-build-traces.js",
    "entryNameFilesMap } = (buildTraceContext == null ? void 0 : buildTraceContext.chunksTrace) || {}",
    "collect-build-traces no longer takes its lists from chunksTrace",
  ],
  [
    "dist/trace/trace.js",
    "shouldSaveTraceEvents = state.shouldSaveTraceEvents;",
    "initializeTraceState no longer reads shouldSaveTraceEvents",
  ],
  [
    "dist/trace/trace.js",
    "if (shouldSaveTraceEvents) {\n                savedTraceEvents.push(traceEvent);",
    "spans are no longer kept only when shouldSaveTraceEvents is set",
  ],
]

// The end of workerMain in the worker: the list nobody reads is dropped, and the answer is measured.
const WORKER = "dist/build/webpack-build/impl.js"
const ANSWER = [
  [
    "            result.buildTraceContext.entriesTrace.depModArray = depModArray;",
    `            delete result.buildTraceContext.entriesTrace.depModArray; ${MARKER}`,
  ],
  [
    `    return {
        ...result,
        debugTraceEvents: (0, _trace.getTraceEvents)()
    };`,
    `    const answer = {
        ...result,
        debugTraceEvents: (0, _trace.getTraceEvents)()
    };
    let length;
    try {
        length = JSON.stringify(answer).length;
    } catch (error) {
        throw new Error(\`the result of the \${workerData.compilerName} compiler does not fit into one string (\${error.message}): see scripts/ci/patch-next-build-worker-trace.mjs\`);
    }
    console.log(\`  \${workerData.compilerName} compiler: its result is \${length} characters of 536870888\`);
    return answer; ${MARKER}`,
  ],
]
// Whoever reads the list again must get it back.
const LIST_READERS = ["dist/build/collect-build-traces.js", "dist/build/webpack-build/index.js"]

function refuse(message) {
  console.error(`::error::${NAME}: ${message}`)
  console.error(
    `${NAME}: nothing was changed. Without this patch a production build with the webpack ` +
      "build worker dies once the server compiler's result passes V8's 536,870,888-character " +
      "string limit (see the header of scripts/ci/patch-next-build-worker-trace.mjs).",
  )
  process.exit(1)
}

function occurrences(text, needle) {
  let count = 0
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count++
  return count
}

const ALLOW_LOCAL = "--allow-local"
const args = process.argv.slice(2)
const positional = args.filter((arg) => arg !== ALLOW_LOCAL)
if (positional.length > 1 || positional.some((arg) => arg.startsWith("-"))) {
  refuse(`usage: node scripts/ci/patch-next-build-worker-trace.mjs [${ALLOW_LOCAL}] [project-root] (got: ${args.join(" ")})`)
}
if (process.env.GITHUB_ACTIONS !== "true" && !args.includes(ALLOW_LOCAL)) {
  refuse(
    "refusing to patch node_modules outside GitHub Actions (GITHUB_ACTIONS is not \"true\"). " +
      "On a development box node_modules/next may be shared by every worktree, and this would " +
      `change all of their builds. Pass ${ALLOW_LOCAL} only for a node_modules that belongs to this one project.`,
  )
}
const root = path.resolve(positional[0] ?? process.cwd())
let packageJson
try {
  packageJson = createRequire(path.join(root, "package.json")).resolve("next/package.json")
} catch (error) {
  refuse(`cannot resolve next from ${root}: ${error.message}`)
}
const nextDir = path.dirname(packageJson)
const { version } = JSON.parse(readFileSync(packageJson, "utf8"))
if (!SUPPORTED_VERSION.test(String(version))) {
  refuse(
    `installed next is ${version} (${nextDir}); this patch was written for 16.2.x and 16.4.x. ` +
      "Read the new dist/build/webpack-build/index.js and impl.js, check whether the worker " +
      "still returns debugTraceEvents over IPC, and update or retire this script.",
  )
}

for (const [file, text, meaning] of PREMISES) {
  let source
  try {
    source = readFileSync(path.join(nextDir, file), "utf8")
  } catch (error) {
    refuse(`next ${version}: cannot read ${file}: ${error.message}`)
  }
  if (!source.includes(text)) refuse(`next ${version}: ${meaning} (${file})`)
}

for (const file of LIST_READERS) {
  if (readFileSync(path.join(nextDir, file), "utf8").includes("depModArray")) refuse(`next ${version}: ${file} reads entriesTrace.depModArray, which this patch drops`)
}
const workerFile = path.join(nextDir, WORKER)
const workerSource = readFileSync(workerFile, "utf8")
const workerPatched = ANSWER.every(([, after]) => occurrences(workerSource, after) === 1)
if (!workerPatched) {
  for (const [before] of ANSWER) {
    if (occurrences(workerSource, before) !== 1) {
      refuse(`expected «${before.trim().split("\n")[0]}» exactly once in ${workerFile}, found ${occurrences(workerSource, before)}: the worker's answer is no longer put together the way this patch knows`)
    }
  }
}

const target = path.join(nextDir, "dist/build/webpack-build/index.js")
const source = readFileSync(target, "utf8")
const unpatched = occurrences(source, NEEDLE)
const patched = occurrences(source, PATCHED)

if (unpatched === 0 && patched === 1) {
  console.log(`${NAME}: already patched — ${target} (next ${version})`)
} else {
  if (unpatched !== 1 || patched !== 0) {
    refuse(
      `expected the build-worker traceState line exactly once in ${target}, ` +
        `found ${unpatched} unpatched and ${patched} patched`,
    )
  }
  writeFileSync(target, source.replace(NEEDLE, PATCHED))
  console.log(`${NAME}: patched ${target} (next ${version})`)
  console.log("  webpackBuildWithWorker → worker.workerMain({ traceState })")
  console.log("  - shouldSaveTraceEvents: true")
  console.log(`  + shouldSaveTraceEvents: false ${MARKER}`)
  console.log("  The worker now returns debugTraceEvents: [] instead of every span over IPC.")
}
if (workerPatched) {
  console.log(`${NAME}: already patched — ${workerFile}`)
} else {
  writeFileSync(workerFile, ANSWER.reduce((text, [before, after]) => text.replace(before, () => after), workerSource))
  console.log(`${NAME}: patched ${workerFile} — the list of every module stays in the worker, and its answer is measured`)
}
shareTracedFiles()
shortenNames()

/** `findNewName` names a variable after the file of a long request, not after its whole query. */
function shortenNames() {
  const file = "dist/compiled/webpack/bundle5.js"
  const bundle = path.join(nextDir, file)
  const before = "function findNewName(v,I,P,q){let K=v;"
  const after = `function findNewName(v,I,P,q){${MARKER}if(q.length>1e3&&q.includes("?"))q=q.slice(0,q.indexOf("?"));let K=v;`
  const leave = (why) => console.log(`::warning::${NAME}: ${file} is left as it is (${why}): the server compiler will need several GiB more`)
  let text
  try {
    text = readFileSync(bundle, "utf8")
  } catch (error) {
    return leave(error.message)
  }
  if (text.includes(after)) return console.log(`${NAME}: already patched — ${bundle}`)
  if (occurrences(text, before) !== 1) return leave(`findNewName is there ${occurrences(text, before)} times in the form this patch knows, not once`)
  writeFileSync(bundle, text.replace(before, () => after))
  console.log(`${NAME}: patched ${bundle} — a route's variables are named after its file, not after its ~100 KB query`)
}

/** The lists of files each route reaches: one copy of every path and mark, and no lists nobody reads. */
function shareTracedFiles() {
  const file = "dist/build/webpack/plugins/next-trace-entrypoints-plugin.js"
  const plugin = path.join(nextDir, file)
  const leave = (why) => console.log(`::warning::${NAME}: ${file} is left as it is (${why}): the server compiler will need several GiB more`)
  let text
  try {
    text = readFileSync(plugin, "utf8")
  } catch (error) {
    return leave(error.message)
  }
  if (text.includes(MARKER)) return console.log(`${NAME}: already patched — ${plugin}`)
  const CHANGES = [
    // `wanted` — whose lists are read afterwards. collect-build-traces.js calls without it and gets what it always got.
    ["function getFilesMapFromReasons(fileList, reasons, ignoreFn) {", `function getFilesMapFromReasons(fileList, reasons, ignoreFn, wanted) { ${MARKER}`],
    [
      `    function propagateToParents(parents, file, seen = new Set()) {
        for (const parent of parents || []){
            if (!seen.has(parent)) {
                seen.add(parent);
                let parentFiles = parentFilesMap.get(parent);
                if (!parentFiles) {
                    parentFiles = new Map();
                    parentFilesMap.set(parent, parentFiles);
                }
                const ignored = Boolean(ignoreFn == null ? void 0 : ignoreFn(file, parent));
                parentFiles.set(file, {
                    ignored
                });
`,
      `    const marks = [{ ignored: false }, { ignored: true }];
    let marked = null, mark = null;
    function propagateToParents(parents, file, seen = new Set()) {
        for (const parent of parents || []){
            if (!seen.has(parent)) {
                seen.add(parent);
                if (!wanted || wanted.has(parent)) {
                    let parentFiles = parentFilesMap.get(parent);
                    if (!parentFiles) {
                        parentFiles = new Map();
                        parentFilesMap.set(parent, parentFiles);
                    }
                    if (wanted) {
                        // the plugin's ignoreFn reads the file alone, never the parent
                        if (marked !== file) {
                            marked = file;
                            mark = marks[ignoreFn(file) ? 1 : 0];
                        }
                        parentFiles.set(file, mark);
                    } else {
                        parentFiles.set(file, {
                            ignored: Boolean(ignoreFn == null ? void 0 : ignoreFn(file, parent))
                        });
                    }
                }
`,
    ],
    [
      `                await finishModulesSpan.traceChild('collect-traced-files').traceAsyncFn(()=>{
                    const parentFilesMap = getFilesMapFromReasons(fileList, reasons, (file)=>{
`,
      `                await finishModulesSpan.traceChild('collect-traced-files').traceAsyncFn(()=>{
                    const wanted = new Set();
                    for (const entry of entryPaths){
                        wanted.add(_path.default.relative(this.tracingRoot, entry));
                        for (const extraEntry of (additionalEntries.get(entryNameMap.get(entry)) || new Map()).keys()){
                            wanted.add(_path.default.relative(this.tracingRoot, extraEntry));
                        }
                    }
                    const absolute = new Map();
                    const absoluteOf = (dep)=>{
                        let full = absolute.get(dep);
                        if (full === undefined) absolute.set(dep, full = _path.default.join(this.tracingRoot, dep));
                        return full;
                    };
                    const bundledMark = { bundled: true }, looseMark = { bundled: false };
                    const parentFilesMap = getFilesMapFromReasons(fileList, reasons, (file)=>{
`,
    ],
    [
      `                        return !isAsset && Array.isArray(depMod == null ? void 0 : depMod.loaders) && depMod.loaders.length > 0;
                    });
`,
      `                        return !isAsset && Array.isArray(depMod == null ? void 0 : depMod.loaders) && depMod.loaders.length > 0;
                    }, wanted);
`,
    ],
    [
      `                            finalDeps.set(_path.default.join(this.tracingRoot, dep), {
                                bundled: info.ignored
                            });
`,
      `                            finalDeps.set(absoluteOf(dep), info.ignored ? bundledMark : looseMark);
`,
    ],
    [
      `                                    finalDeps.set(_path.default.join(this.tracingRoot, dep), {
                                        bundled: info.ignored
                                    });
`,
      `                                    finalDeps.set(absoluteOf(dep), info.ignored ? bundledMark : looseMark);
`,
    ],
  ]
  for (const [before] of CHANGES) if (occurrences(text, before) !== 1) return leave(`the place «${before.trim().split("\n")[0].slice(0, 80)}» is there ${occurrences(text, before)} times, not once`)
  for (const [before, after] of CHANGES) text = text.replace(before, () => after)
  writeFileSync(plugin, text)
  console.log(`${NAME}: patched ${plugin} — each traced path and mark is kept once, for the routes only`)
}
