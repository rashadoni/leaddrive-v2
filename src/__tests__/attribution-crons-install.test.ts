/**
 * Campaign attribution is computed on a schedule, by the installer every deploy
 * runs.
 *
 * Why this exists: «Модели атрибуции» left the menu on 2026-12-05 with the note
 * «считается само» (owner, mockup «Маркетинг»), and until then nothing computed
 * them on its own — /api/cron/attribution-drain and /api/cron/attribution-recompute
 * were in no installer, so «Результаты» showed attributed revenue only after
 * someone pressed «Пересчитать» on a page that is no longer in the menu.
 *
 * The real installer runs against a stand-in `crontab`, so the test asserts what
 * ends up scheduled rather than what the script contains. How busy each minute
 * may be is cron-trigger-spread.test.ts's.
 */
import { execFileSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { runnableCronLines } from "./helpers/installed-cron"

const DRAIN = "/api/cron/attribution-drain"
const SWEEP = "/api/cron/attribution-recompute"

const EXPECTED: Record<string, string> = {
  // Quarter-hour: every five-minute phase already has a minute with fifteen starts.
  [DRAIN]: "10-59/15 * * * *",
  // 23:55 on the server's Central European clock — about 03:00 in Baku.
  [SWEEP]: "55 23 * * *",
}

function installCrontab(initialCrontab: string) {
  const root = mkdtempSync(join(tmpdir(), "leaddrive-attribution-cron-"))
  const bin = join(root, "bin")
  const scripts = join(root, "scripts")
  const state = join(root, "crontab")
  try {
    mkdirSync(bin)
    mkdirSync(scripts)
    writeFileSync(state, initialCrontab)
    writeFileSync(
      join(bin, "crontab"),
      `#!/bin/sh\nset -eu\nif [ "\${1:-}" = "-l" ]; then\n  cat "$CRONTAB_STATE"\nelse\n  cp "$1" "$CRONTAB_STATE"\nfi\n`,
    )
    chmodSync(join(bin, "crontab"), 0o755)
    writeFileSync(join(bin, "flock"), "#!/bin/sh\nexit 0\n")
    chmodSync(join(bin, "flock"), 0o755)
    for (const script of ["cron-trigger.sh", "cron-dispatch.sh"]) {
      writeFileSync(join(scripts, script), "#!/bin/sh\nexit 0\n")
      chmodSync(join(scripts, script), 0o755)
    }
    execFileSync("bash", [join(process.cwd(), "scripts/install-resilience-crons.sh")], {
      env: { ...process.env, CRONTAB_STATE: state, LOG: join(root, "cron.log"), PATH: `${bin}:${process.env.PATH ?? ""}`, SCRIPTS: scripts },
      stdio: "pipe",
    })
    return readFileSync(state, "utf8")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function scheduleOf(crontab: string) {
  return Object.fromEntries(
    Object.keys(EXPECTED).map((endpoint) => [
      endpoint,
      runnableCronLines(crontab)
        .filter((line) => line.includes(`cron-trigger.sh ${endpoint} `))
        .map((line) => line.trim().split(/\s+/).slice(0, 5).join(" "))
        .join(" + "),
    ]),
  )
}

describe("campaign attribution schedules on the production host", () => {
  it("schedules the drain and the nightly sweep exactly once, through cron-trigger.sh (the jobs process)", () => {
    expect(scheduleOf(installCrontab(""))).toEqual(EXPECTED)
  })

  it("keeps exactly one of each after the installer runs again", () => {
    expect(scheduleOf(installCrontab(installCrontab("")))).toEqual(EXPECTED)
  })

  it("replaces a hand-made line, the standalone scripts' included — they post to the web process", () => {
    const installed = installCrontab([
      "* * * * * /usr/local/lib/leaddrive-v2/ops/current/cron-scripts/cron-attribution-drain.sh >> /var/log/leaddrive-attribution-drain.log 2>&1",
      "30 2 * * * /usr/local/lib/leaddrive-v2/ops/current/cron-scripts/cron-attribution-recompute.sh >> /var/log/leaddrive-attribution-cron.log 2>&1",
      "*/5 * * * * /opt/old/cron-trigger.sh /api/cron/attribution-drain >> /var/log/old.log 2>&1",
      "15 2 * * * /usr/local/bin/unrelated-backup",
      "",
    ].join("\n"))

    expect(installed).not.toContain("cron-attribution-drain.sh")
    expect(installed).not.toContain("cron-attribution-recompute.sh")
    expect(installed).not.toContain("/opt/old/cron-trigger.sh")
    expect(installed).toContain("15 2 * * * /usr/local/bin/unrelated-backup")
    expect(scheduleOf(installed)).toEqual(EXPECTED)
  })

  it("calls endpoints that exist, answer the trigger's POST and share one lease", () => {
    for (const endpoint of Object.keys(EXPECTED)) {
      const route = readFileSync(join(process.cwd(), `src/app${endpoint}/route.ts`), "utf8")
      expect([endpoint, route.includes("export async function POST("), route.includes("requireCronAuth(req)"), route.includes("name: ATTRIBUTION_JOB_LEASE")])
        .toEqual([endpoint, true, true, true])
    }
  })
})
