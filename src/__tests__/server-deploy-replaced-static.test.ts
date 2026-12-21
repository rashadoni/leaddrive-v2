/**
 * A deploy must not take away the scripts of the build it replaces.
 *
 * nginx serves /_next/static/ straight off disk, from
 * /opt/leaddrive-v2/.next/standalone/.next/static (nginx/wildcard.leaddrivecrm.org.conf).
 * Until 2026-12-07 the deploy's Step 2 removed that tree and unpacked the new
 * build into it while the old web process went on serving pages for another
 * 30 seconds to 8 minutes. 2026-12-07 10:50:36: a Zeytun employee opened
 * /boards in that window (deploy bfe0f19: unpacked 10:50:18, old process
 * stopped 10:50:47), the old process sent its HTML, and nginx answered 404 for
 * its webpack runtime, main-app and a shared chunk — a page without a script.
 * Afterwards, every tab opened before the deploy had lost each file it had not
 * loaded yet: «Xəta baş verdi», ChunkLoadError in error.log (13:01:32, chunk
 * 77325.1c1d9779c05d62d9.js of the replaced build, 404 since).
 *
 * The deploy's own functions are lifted out of scripts/server-deploy.sh and
 * RUN in bash with its `set -euo pipefail`, over artifacts packed the way the
 * workflow packs them. «nginx» here is what the alias does: open the path
 * under .next/standalone/.next/static, following links.
 */
import { spawnSync } from "node:child_process"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

const deployScript = readFileSync(join(process.cwd(), "scripts/server-deploy.sh"), "utf8")

function lift(name: string): string {
  const start = deployScript.indexOf(`\n${name}() {`)
  const end = deployScript.indexOf("\n}\n", start)
  if (start < 0 || end < 0) throw new Error(`deploy script no longer defines ${name}`)
  return deployScript.slice(start + 1, end + 3)
}

function setting(name: string): string {
  const line = new RegExp(`^${name}=.*$`, "m").exec(deployScript)
  if (!line) throw new Error(`deploy script no longer sets ${name}`)
  return line[0]
}

const deployCode = [
  setting("STATIC_HISTORY_DIR"),
  setting("STATIC_HISTORY_KEEP_DAYS"),
  setting("STATIC_HISTORY_STATUS"),
  lift("safe_remove_tree"),
  lift("keep_replaced_static"),
  lift("replace_standalone_from_artifact"),
].join("\n")

/** Step 2 as it stood until 2026-12-07 — what lost the files. */
const STEP_2_BEFORE = `STANDALONE_REPLACED=true
safe_remove_tree "$APP_DIR/.next/standalone"
mkdir -p "$APP_DIR/.next/standalone"
tar --no-same-owner -xzf "$DEPLOY_TAR" -C "$APP_DIR/.next/standalone"`

type Build = { sha: string; files: Record<string, string> }

/** Two consecutive builds share most chunks (same content, same name) and differ in a few. */
function build(label: string, sha: string, extra: Record<string, string> = {}): Build {
  return {
    sha,
    files: {
      "chunks/4bd1b696-7281820e82fc5615.js": "react-dom",
      [`chunks/webpack-${label}0000000000000.js`]: `runtime ${label}`,
      [`chunks/main-app-${label}000000000000.js`]: `main-app ${label}`,
      [`chunks/77325.${label}00000000000000.js`]: `lazy chunk ${label}`,
      [`chunks/app/(dashboard)/boards/page-${label}00000000000.js`]: `boards ${label}`,
      [`css/${label}000000000000000.css`]: `css ${label}`,
      [`build-${label}/_buildManifest.js`]: `manifest ${label}`,
      ...extra,
    },
  }
}

const A = build("a", "a".repeat(40))
const B = build("b", "b".repeat(40))
const C = build("c", "c".repeat(40))
const D = build("d", "d".repeat(40))

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function host() {
  const root = mkdtempSync(join(tmpdir(), "replaced-static-"))
  dirs.push(root)
  const app = join(root, "opt-leaddrive-v2")
  mkdirSync(join(app, ".next"), { recursive: true })
  return { root, app }
}

/** The artifact as the workflow packs it: from inside standalone, with .deploy-sha. */
function artifact(root: string, b: Build): string {
  const tree = join(root, `tree-${b.sha.slice(0, 1)}`)
  rmSync(tree, { recursive: true, force: true })
  for (const [path, body] of Object.entries(b.files)) {
    mkdirSync(dirname(join(tree, ".next/static", path)), { recursive: true })
    writeFileSync(join(tree, ".next/static", path), body)
  }
  writeFileSync(join(tree, "server.js"), `// ${b.sha}\n`)
  writeFileSync(join(tree, ".deploy-sha"), `${b.sha}\n`)
  const tar = join(root, `${b.sha.slice(0, 1)}.tar.gz`)
  const packed = spawnSync("tar", ["-czf", tar, "-C", tree, "."], { encoding: "utf8" })
  if (packed.status !== 0) throw new Error(`tar failed: ${packed.stderr}`)
  return tar
}

interface Run { status: number | null; out: string; replaced: string; kept: string; liveDuringUnpack: string[] }

/**
 * Step 2's replacement, run by bash. `tar` is wrapped to note what nginx served
 * from the live tree at the moment the new build had been unpacked.
 */
function deploy(root: string, app: string, b: Build, opts: { step2?: string; tarball?: string; watch?: string[] } = {}): Run {
  const tar = opts.tarball ?? artifact(root, b)
  const watch = (opts.watch ?? []).map((path) => `"$APP_DIR/.next/standalone/.next/static/${path}"`).join(" ")
  const out = spawnSync("bash", ["-c", [
    "set -euo pipefail",
    `log() { echo "LOG $*"; }`,
    `APP_DIR="${app}"`,
    `DEPLOY_TAR="${tar}"`,
    `ARTIFACT_DEPLOY_SHA="${b.sha}"`,
    "STANDALONE_REPLACED=false",
    `tar() { command tar "$@" || return; local f; for f in ${watch}; do if [ -f "$f" ]; then echo "LIVE served $f"; else echo "LIVE missing $f"; fi; done; }`,
    deployCode,
    'trap \'echo "REPLACED $STANDALONE_REPLACED"\' EXIT',
    opts.step2 ?? "replace_standalone_from_artifact",
    'echo "KEPT $STATIC_HISTORY_STATUS"',
  ].join("\n")], { encoding: "utf8" })
  const text = (out.stdout ?? "") + (out.stderr ?? "")
  return {
    status: out.status,
    out: text,
    replaced: /^REPLACED (\S+)$/m.exec(text)?.[1] ?? "",
    kept: /^KEPT (\S+)$/m.exec(text)?.[1] ?? "",
    liveDuringUnpack: [...text.matchAll(/^LIVE (served|missing) /gm)].map((m) => m[1]),
  }
}

/** What nginx answers for /_next/static/<path>: the file's bytes, or null (404). */
function served(app: string, path: string): string | null {
  const file = join(app, ".next/standalone/.next/static", path)
  try {
    return readFileSync(file, "utf8")
  } catch {
    return null
  }
}

function every(app: string, b: Build): Record<string, string | null> {
  return Object.fromEntries(Object.keys(b.files).map((path) => [path, served(app, path)]))
}

const hasBash = spawnSync("bash", ["--version"]).status === 0

describe.skipIf(!hasBash)("a deploy keeps serving the static files of the build it replaces", () => {
  it("reproduces the loss: Step 2 as it was took the replaced build's chunk away", () => {
    const { root, app } = host()
    expect(deploy(root, app, A, { step2: STEP_2_BEFORE }).status).toBe(0)
    expect(deploy(root, app, B, { step2: STEP_2_BEFORE }).status).toBe(0)
    // The tab opened on A asks for the lazy chunk it had not loaded yet.
    expect(served(app, "chunks/77325.a00000000000000.js")).toBeNull()
    expect(served(app, "chunks/webpack-a0000000000000.js")).toBeNull()
  })

  it("a tab opened on the live build gets every file of it after the deploy, and the new build its own", () => {
    const { root, app } = host()
    // Production today: the live tree was laid down by the old Step 2, no history yet.
    expect(deploy(root, app, A, { step2: STEP_2_BEFORE }).status).toBe(0)

    const run = deploy(root, app, B)
    expect(run.status, run.out).toBe(0)
    expect(every(app, A)).toEqual(A.files)
    expect(every(app, B)).toEqual(B.files)
    expect(run.kept).toBe("builds=1,links=6")

    // Two deploys later, a tab still on A gets its chunk.
    expect(deploy(root, app, C).status).toBe(0)
    expect(deploy(root, app, D).status).toBe(0)
    expect(every(app, A)).toEqual(A.files)
    expect(every(app, B)).toEqual(B.files)
    expect(every(app, C)).toEqual(C.files)
    expect(every(app, D)).toEqual(D.files)
  })

  it("the old process's pages find their scripts while the new build is unpacked", () => {
    const { root, app } = host()
    expect(deploy(root, app, A).status).toBe(0)
    const scripts = ["chunks/webpack-a0000000000000.js", "chunks/main-app-a000000000000.js", "chunks/77325.a00000000000000.js"]

    const before = deploy(root, app, B, { step2: STEP_2_BEFORE, watch: scripts })
    expect(before.liveDuringUnpack).toEqual(["missing", "missing", "missing"])

    const { root: root2, app: app2 } = host()
    expect(deploy(root2, app2, A).status).toBe(0)
    const now = deploy(root2, app2, B, { watch: scripts })
    expect(now.status, now.out).toBe(0)
    expect(now.liveDuringUnpack).toEqual(["served", "served", "served"])
  })

  it("an unpacking that fails leaves the live build serving and asks for no restore", () => {
    const { root, app } = host()
    expect(deploy(root, app, A).status).toBe(0)
    const broken = join(root, "broken.tar.gz")
    const whole = readFileSync(artifact(root, B))
    writeFileSync(broken, whole.subarray(0, Math.floor(whole.length / 2)))

    const run = deploy(root, app, B, { tarball: broken })
    expect(run.status).not.toBe(0)
    expect(run.replaced).toBe("false")
    expect(every(app, A)).toEqual(A.files)
    expect(readFileSync(join(app, ".next/standalone/.deploy-sha"), "utf8").trim()).toBe(A.sha)
  })

  it("the replaced builds' files are links, so the backup's cp -a does not copy them", () => {
    const { root, app } = host()
    expect(deploy(root, app, A).status).toBe(0)
    expect(deploy(root, app, B).status).toBe(0)
    const static_ = join(app, ".next/standalone/.next/static")
    expect(lstatSync(join(static_, "chunks/77325.a00000000000000.js")).isSymbolicLink()).toBe(true)
    // What the two builds share is the new build's own file.
    expect(lstatSync(join(static_, "chunks/4bd1b696-7281820e82fc5615.js")).isFile()).toBe(true)
    expect(lstatSync(join(static_, "chunks/77325.b00000000000000.js")).isFile()).toBe(true)

    const backup = join(root, "backup-standalone")
    const copied = spawnSync("cp", ["-a", "--", join(app, ".next/standalone"), backup])
    expect(copied.status).toBe(0)
    expect(lstatSync(join(backup, ".next/static/chunks/77325.a00000000000000.js")).isSymbolicLink()).toBe(true)
    // The deploy's own count is this build's files only.
    expect(deployScript).toContain(`JS_COUNT=$(find "$APP_DIR/.next/standalone/.next/static" -type f -name '*.js' | wc -l)`)
  })

  it("lets go of a build replaced more than three days ago, and leaves no dangling link", () => {
    const { root, app } = host()
    for (const b of [A, B, C]) expect(deploy(root, app, b).status).toBe(0)
    expect(deployScript).toMatch(/^STATIC_HISTORY_KEEP_DAYS=3$/m)

    const history = join(app, "static-history")
    const now = Math.floor(Date.now() / 1000)
    writeFileSync(join(history, `${A.sha}.replaced`), `${now - 3 * 86400 - 3600}\n`)
    writeFileSync(join(history, `${B.sha}.replaced`), `${now - 3 * 86400 + 3600}\n`)

    expect(deploy(root, app, D).status).toBe(0)
    expect(served(app, "chunks/77325.a00000000000000.js")).toBeNull()
    expect(existsSync(join(app, ".next/standalone/.next/static/chunks/77325.a00000000000000.js"))).toBe(false)
    expect(() => lstatSync(join(app, ".next/standalone/.next/static/chunks/77325.a00000000000000.js"))).toThrow()
    // A file A shared with later builds is theirs and stays.
    expect(served(app, "chunks/4bd1b696-7281820e82fc5615.js")).toBe("react-dom")
    expect(every(app, B)).toEqual(B.files)
    expect(every(app, C)).toEqual(C.files)
    expect(readdirSync(history).sort()).toEqual([B.sha, `${B.sha}.replaced`, C.sha, `${C.sha}.replaced`, D.sha].sort())
  })

  it("redeploying the live build keeps everything and does not mark it replaced", () => {
    const { root, app } = host()
    for (const b of [A, B]) expect(deploy(root, app, b).status).toBe(0)
    const again = deploy(root, app, B)
    expect(again.status, again.out).toBe(0)
    expect(every(app, A)).toEqual(A.files)
    expect(every(app, B)).toEqual(B.files)
    expect(existsSync(join(app, "static-history", `${B.sha}.replaced`))).toBe(false)
    expect(existsSync(join(app, ".next/standalone.incoming"))).toBe(false)
    expect(readdirSync(join(app, ".next"))).toEqual(["standalone"])
  })

  it("a build that was rolled back counts as replaced from the next deploy", () => {
    const { root, app } = host()
    expect(deploy(root, app, A).status).toBe(0)
    const backup = join(root, "backup-standalone")
    expect(spawnSync("cp", ["-a", "--", join(app, ".next/standalone"), backup]).status).toBe(0)
    expect(deploy(root, app, B).status).toBe(0)
    // B failed its health check: the deploy restores A from the backup (restore_standalone_before_pm2).
    rmSync(join(app, ".next/standalone"), { recursive: true })
    expect(spawnSync("cp", ["-a", "--", backup, join(app, ".next/standalone")]).status).toBe(0)

    const run = deploy(root, app, C)
    expect(run.status, run.out).toBe(0)
    expect(every(app, A)).toEqual(A.files)
    expect(every(app, B)).toEqual(B.files)
    expect(every(app, C)).toEqual(C.files)
    const history = join(app, "static-history")
    for (const b of [A, B]) expect(Number(readFileSync(join(history, `${b.sha}.replaced`), "utf8"))).toBeGreaterThan(0)
  })

  it("keeping old files is a courtesy: if it fails, the release still goes out", () => {
    const { root, app } = host()
    expect(deploy(root, app, A).status).toBe(0)
    // Something where the history should be that is not a directory.
    rmSync(join(app, "static-history"), { recursive: true })
    writeFileSync(join(app, "static-history"), "not a directory")
    const run = deploy(root, app, B)
    expect(run.status, run.out).toBe(0)
    expect(run.kept).toBe("failed")
    expect(run.out).toContain("WARNING: the replaced builds' static files were not kept")
    expect(every(app, B)).toEqual(B.files)
  })
})

describe("the deploy calls it where Step 2 replaced the tree", () => {
  it("unpacks through replace_standalone_from_artifact, and the summary says what was kept", () => {
    const step2 = deployScript.slice(deployScript.indexOf("# ── Step 2: Extract new build"), deployScript.indexOf("# ── Step 2b:"))
    expect(step2).toContain("\nreplace_standalone_from_artifact\n")
    expect(step2).not.toMatch(/^safe_remove_tree "\$APP_DIR\/\.next\/standalone"$/m)
    expect(deployScript).toMatch(/log "SUMMARY commit=[^\n]* static-kept=\$STATIC_HISTORY_STATUS"/)
    // An app env file cannot steer it.
    expect(deployScript).toContain("STATIC_HISTORY_DIR|STATIC_HISTORY_KEEP_DAYS|STATIC_HISTORY_STATUS|")
  })
})
