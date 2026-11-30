/**
 * «Does the new build bring a migration?» — asked of the deploy's own function.
 *
 * A release without a migration skips the migration quiet window: there is
 * nothing to migrate, so there is nothing to wait for. That is what the script
 * has said since the window existed. It did not do it. The lookup was
 *
 *   printf '%s\n' "$applied" | grep -qxF -- "$m" || pending
 *
 * under `set -o pipefail`. grep -q leaves at its first match; printf, still
 * writing the rest of a 28 KB list, dies of SIGPIPE; pipefail makes that death
 * the pipeline's status. An applied migration read as pending — a different
 * one on every run, always an old one near the top of the list, where grep
 * leaves earliest. Three production deploys in a row on 2026-11-30 «found»
 * 20260319130000_add_reset_token, 20260422020000_whatsapp_multitenant and
 * 20260525210000_d8_promo_float_to_decimal, months after each was applied;
 * of the twelve deploy logs read back for 29–30 November, all twelve named
 * one, eleven different names between them.
 *
 * So every deploy waited for the window, and the one behind run 46452276158
 * waited five minutes for a lease a dead process had left, for a migration it
 * did not carry, and lost its release.
 *
 * A string test cannot see this: the old line reads correctly. The function is
 * lifted out of scripts/server-deploy.sh and RUN, in bash, with the script's
 * own `set -euo pipefail`, against a tarball that ships every migration of
 * this repository. Only `psql` is stood in for — by the list it would return.
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const deployScript = readFileSync(join(process.cwd(), "scripts/server-deploy.sh"), "utf8")

/** The function as the deploy runs it, from its first line to its closing brace. */
const precheck = (() => {
  const start = deployScript.indexOf("new_build_has_pending_migrations() {")
  const end = deployScript.indexOf("\n}\n", start)
  if (start < 0 || end < 0) throw new Error("deploy script no longer defines new_build_has_pending_migrations")
  return deployScript.slice(start, end + 3)
})()

/** Every migration this repository ships, in the order the build lists them. */
const shipped = readdirSync(join(process.cwd(), "prisma/migrations"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

let scratch = ""

/** A build artifact that ships `names`, laid out as the workflow packs it. */
function tarball(label: string, names: string[]): string {
  const root = join(scratch, `${label}-tree`)
  for (const name of names) {
    mkdirSync(join(root, "prisma/migrations", name), { recursive: true })
    writeFileSync(join(root, "prisma/migrations", name, "migration.sql"), "-- shipped\n")
  }
  mkdirSync(join(root, "prisma/migrations"), { recursive: true })
  writeFileSync(join(root, "prisma/migrations/migration_lock.toml"), 'provider = "postgresql"\n')
  writeFileSync(join(root, "server.js"), "// standalone\n")
  const tar = join(scratch, `${label}.tar.gz`)
  const packed = spawnSync("tar", ["-czf", tar, "-C", root, "."], { encoding: "utf8" })
  if (packed.status !== 0) throw new Error(`tar failed: ${packed.stderr}`)
  return tar
}

interface Verdict {
  /** One entry per run: true — the deploy must wait for the quiet window. */
  waits: boolean[]
  log: string
}

/**
 * Run the deploy's function `runs` times. `applied` is what
 * `SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL`
 * returns; null means the query fails.
 */
function ask(tar: string, applied: string[] | null, runs = 1): Verdict {
  const appliedFile = join(scratch, `applied-${Math.random().toString(36).slice(2)}.txt`)
  if (applied) writeFileSync(appliedFile, applied.length ? `${applied.join("\n")}\n` : "")
  const harness = [
    "set -euo pipefail",
    'log() { printf "LOG %s\\n" "$*"; }',
    // The one query the function makes. psql -At prints one name per line.
    'psql() { [ -f "$APPLIED_FILE" ] || return 2; cat "$APPLIED_FILE"; }',
    precheck,
    'for _ in $(seq 1 "$RUNS"); do',
    "  if new_build_has_pending_migrations; then echo VERDICT wait; else echo VERDICT skip; fi",
    "done",
  ].join("\n")
  const result = spawnSync("bash", ["-c", harness], {
    encoding: "utf8",
    timeout: 120_000,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      DEPLOY_TAR: tar,
      MIGRATION_DATABASE_URL: "postgresql://stand-in",
      APPLIED_FILE: appliedFile,
      RUNS: String(runs),
    },
  })
  if (result.status !== 0) throw new Error(`harness failed (${result.status}): ${result.stderr || result.stdout}`)
  const lines = result.stdout.split("\n")
  return {
    waits: lines.filter((line) => line.startsWith("VERDICT ")).map((line) => line === "VERDICT wait"),
    log: lines.filter((line) => line.startsWith("LOG ")).join("\n"),
  }
}

describe("deploy: does the new build bring a migration", () => {
  let everything = ""

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), "deploy-pending-migrations-"))
    everything = tarball("everything", shipped)
  })

  afterAll(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true })
  })

  it("ships enough migrations for the list to outgrow one pipe write", () => {
    // What made the old lookup lose: with a short list it never did.
    expect(shipped.length).toBeGreaterThan(600)
    expect(shipped.join("\n").length).toBeGreaterThan(16_000)
  })

  it("says «none» every time when every shipped migration is applied", () => {
    // The release that was lost carried no migration. On the old lookup this
    // answered «wait» in most runs on the dev box (22 of 30), each time naming
    // another applied migration; twenty-five runs make a single lucky pass
    // meaningless.
    const verdict = ask(everything, shipped, 25)
    expect(verdict.waits).toHaveLength(25)
    expect(
      verdict.waits.filter(Boolean).length,
      `an applied migration was read as pending:\n${verdict.log}`,
    ).toBe(0)
    expect(verdict.log).toContain("all shipped migration(s) already applied — skipping quiet window")
    expect(verdict.log).not.toContain("pending migration in new build")
  })

  it("is not thrown by rows the build does not ship", () => {
    // Production's table also holds names no current build carries.
    const applied = ["00000000000000_squashed_baseline", ...shipped, "20991231235959_applied_by_a_newer_build"]
    expect(ask(everything, applied, 5).waits).toEqual([false, false, false, false, false])
  })

  it("names the migration the build really brings, wherever it sorts", () => {
    const newest = shipped[shipped.length - 1]
    const middle = shipped[Math.floor(shipped.length / 2)]
    for (const missing of [newest, middle, shipped[1]]) {
      const verdict = ask(
        everything,
        shipped.filter((name) => name !== missing),
        3,
      )
      expect(verdict.waits, `${missing} is not applied`).toEqual([true, true, true])
      expect(verdict.log).toContain(`pending migration in new build: ${missing}`)
    }
  })

  it("matches whole names, never a prefix of an applied one", () => {
    // 20260319130000_add_reset is not applied just because
    // 20260319130000_add_reset_token is.
    const tar = tarball("prefix", ["20260319071325_init", "20260319130000_add_reset"])
    const verdict = ask(tar, ["20260319071325_init", "20260319130000_add_reset_token"])
    expect(verdict.waits).toEqual([true])
    expect(verdict.log).toContain("pending migration in new build: 20260319130000_add_reset")
  })

  it("waits when nothing has been applied yet", () => {
    const verdict = ask(everything, [])
    expect(verdict.waits).toEqual([true])
    expect(verdict.log).toContain(`pending migration in new build: ${shipped[0]}`)
  })

  it("waits when it cannot tell", () => {
    // Conservative on every doubt, exactly as before: an unreadable table or a
    // missing artifact is not «nothing to migrate».
    const unreadable = ask(everything, null)
    expect(unreadable.waits).toEqual([true])
    expect(unreadable.log).toContain("cannot read _prisma_migrations — will wait for quiet window")

    const missing = ask(join(scratch, "no-such-artifact.tar.gz"), shipped)
    expect(missing.waits).toEqual([true])
    expect(missing.log).toContain("not found — will wait for quiet window")
  })

  it("skips the window for a build that ships no migrations at all", () => {
    const verdict = ask(tarball("bare", []), shipped)
    expect(verdict.waits).toEqual([false])
    expect(verdict.log).toContain("new build ships no migrations")
  })

  it("counts only migrations that finished, and looks nothing up through a pipe", () => {
    // A migration that started and did not finish is still to be applied.
    expect(precheck).toContain("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL")
    // The shape that lost: any command piped into an early-exiting grep under
    // pipefail. Comments may describe it; code may not use it.
    const code = precheck
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n")
    expect(code).not.toMatch(/\|\s*grep\s+-[a-zA-Z]*q/)
  })
})
