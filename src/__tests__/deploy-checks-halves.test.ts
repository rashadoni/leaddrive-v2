/**
 * The deploy's quality gates run in two halves side by side.
 *
 * On 2026-12-07 the single «Quality & security gates» job took 34, 43, 51 and
 * 57 minutes on green code, and run 47773460022 was cancelled at its 60-minute
 * cap with the unit suite still running: five deploys in a row were skipped
 * and nothing reached production. The job was split the way static-checks
 * was on 2026-11-27 — every database gate in `checks-db`, the suites that need
 * no database in `checks-unit` — and `checks` became a summary that is green
 * only when both halves are. `deploy` still waits for `checks`.
 *
 * Since 2026-12-25 the database half is three jobs (checks-db, checks-db-2,
 * checks-db-3), here and in pr-checks.yml: one job took 31 min in a deploy and
 * 35–51 on a pull request. Only the first runs the event-platform migrations,
 * so a gate in the other two must create a database of its own.
 *
 * What a split can quietly get wrong, and these tests hold:
 * - a half that is skipped, cancelled or red must stop the deploy;
 * - each half checks out and runs the target's code, so each must pass the
 *   same admission before it does, and drop the checkout credential;
 * - recovery runs none of them, exactly as it ran no checks before;
 * - a database gate must not land in the half that has no Postgres;
 * - the cap stays 60 (raising it is the owner's call, CLAUDE.md «CI и деньги»).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Read as text, as the other workflow tests do (see
// ci-static-checks-skipped-on-main.test.ts for why not through js-yaml).
const workflow = readFileSync(join(process.cwd(), ".github/workflows/deploy.yml"), "utf8")

function jobBlock(jobName: string, text = workflow): string {
  const lines = text.split("\n")
  const start = lines.findIndex((line) => line === `  ${jobName}:`)
  expect(start, `no job "${jobName}"`).toBeGreaterThan(-1)
  const end = lines.findIndex((line, i) => i > start && /^ {2}\S/.test(line))
  return lines.slice(start, end === -1 ? lines.length : end).join("\n")
}

function stepNames(block: string): string[] {
  return [...block.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1].trim())
}

function jobIf(block: string): string {
  return block.match(/^ {4}if: (.+)$/m)?.[1].trim() ?? ""
}

function jobNeeds(block: string): string[] {
  const line = block.match(/^ {4}needs: \[(.+)\]$/m)?.[1] ?? ""
  return line.split(",").map((name) => name.trim()).filter(Boolean)
}

const DB_PARTS = ["checks-db", "checks-db-2", "checks-db-3"] as const
const HALVES = [...DB_PARTS, "checks-unit"] as const
const halves = HALVES.map((name) => ({ name, block: jobBlock(name) }))
const summary = jobBlock("checks")
const build = jobBlock("build")

// The admission steps, in order, that must stand before any repository code.
const ADMISSION = [
  "Checkout code",
  "Validate workflow-dispatch deployment mode",
  "Authorize manually dispatched normal target",
  "Authorize recovery-bootstrap target",
  "Remove checkout credential before repository code",
]

describe("deploy.yml quality gates side by side", () => {
  it("lets deploy start only after the summary, and the summary only on two successes", () => {
    const deploy = jobBlock("deploy")
    expect(jobNeeds(deploy)).toEqual(["checks", "build"])
    expect(jobIf(deploy)).toContain("needs.checks.result == 'success'")

    expect(jobNeeds(summary)).toEqual(["dispatch_input_preflight", "resume_build_admission", ...HALVES])
    expect(stepNames(summary)).toEqual(["Every part passed"])
    expect(summary).toContain("DB_RESULT: ${{ needs.checks-db.result }}")
    expect(summary).toContain("DB2_RESULT: ${{ needs.checks-db-2.result }}")
    expect(summary).toContain("DB3_RESULT: ${{ needs.checks-db-3.result }}")
    expect(summary).toContain("UNIT_RESULT: ${{ needs.checks-unit.result }}")
    expect(summary).toContain('if [ "$DB_RESULT" != success ] || [ "$DB2_RESULT" != success ] || [ "$DB3_RESULT" != success ] || [ "$UNIT_RESULT" != success ]; then')
    // The summary keeps the name a release run is checked by.
    expect(summary).toMatch(/^ {4}name: Quality & security gates$/m)
    expect(readFileSync(join(process.cwd(), "scripts/event-platform/inventory-admission.mjs"), "utf8")).toContain(
      "'Quality & security gates'",
    )
  })

  it("runs the halves and the summary under the guard the single job had, always() included", () => {
    // always(): on a push both `needs` are skipped, and a job whose needs were
    // skipped is skipped too unless its condition says otherwise. The rest is
    // the build's own guard — recovery runs no gates, a refused admission runs
    // none of the target's code.
    const guard = jobIf(build)
    // The last clause: a push waits for the release train (release-train.test.ts).
    expect(guard.endsWith("&& (github.event_name != 'push' || github.run_attempt > 1 || contains(github.event.head_commit.message, '[urgent]')) }}")).toBe(true)
    expect(guard.startsWith("${{ always() && !(github.event_name == 'workflow_dispatch' && inputs.recovery_sha != '')")).toBe(
      true,
    )
    for (const { name, block } of halves) {
      expect(jobIf(block), name).toBe(guard)
      expect(jobNeeds(block), name).toEqual(["dispatch_input_preflight", "resume_build_admission"])
    }
    expect(jobIf(summary)).toBe(guard)
  })

  it("admits the target and drops the checkout credential in each half before running its code", () => {
    for (const { name, block } of halves) {
      expect(stepNames(block).slice(0, ADMISSION.length), name).toEqual(ADMISSION)
      expect(block, name).toContain("ref: ${{ env.DEPLOY_TARGET_SHA }}")
    }
  })

  it("keeps every database gate in the half that has the database", () => {
    const databases = halves.slice(0, DB_PARTS.length).map((half) => half.block)
    const unit = halves[DB_PARTS.length].block
    for (const db of databases) expect(db).toMatch(/^ {4}services:\n {6}event-platform-postgres:$/m)
    expect(unit).not.toMatch(/^ {4}services:/m)
    // A step that points a test at Postgres in checks-unit would fail to
    // connect, or — for a test that skips without its database — prove nothing.
    expect(unit).not.toMatch(/_DATABASE_URL:/)
    expect(unit).not.toContain("127.0.0.1:5432")
    expect(databases.flatMap(stepNames).filter((step) => step.endsWith("database gate")).length).toBeGreaterThan(80)
    expect(stepNames(unit)).toEqual([
      ...ADMISSION,
      "Setup Node.js",
      "Cache node_modules",
      "Install dependencies",
      "Cache generated Prisma client",
      "Generate Prisma client",
      "Run security gates",
      "Run MTM + auth + i18n tests",
      "Run Gemini-only browser voice regression gate",
      "Unit tests vs baseline (BLOCKING)",
    ])
  })

  it("gives no gate step to two halves, so the split dropped nothing and doubled nothing", () => {
    const setup = new Set([
      ...ADMISSION,
      "Setup Node.js",
      "Cache node_modules",
      "Install dependencies",
      "Cache generated Prisma client",
      "Generate Prisma client",
    ])
    setup.add("Resolve the per-job Postgres port")
    const steps = halves.flatMap((half) => stepNames(half.block).filter((step) => !setup.has(step)))
    expect(steps.filter((step, i) => steps.indexOf(step) !== i)).toEqual([])
  })

  it("lets only the first database part use the shared migrated database", () => {
    // checks-db-2 and checks-db-3 start on an empty event_platform_test: a gate
    // there that reads it instead of creating its own database would fail, or
    // pass for the wrong reason. Such a gate belongs in the first part.
    const prChecks = readFileSync(join(process.cwd(), ".github/workflows/pr-checks.yml"), "utf8")
    for (const [text, prefix] of [[workflow, "checks-db"], [prChecks, "static-checks-db"]] as const) {
      expect(jobBlock(prefix, text)).toContain("node scripts/ci/test-event-platform-migrations.mjs")
      for (const part of [2, 3]) {
        const steps = jobBlock(`${prefix}-${part}`, text).split(/^(?= {6}- name: )/m).slice(1)
        const gates = steps.filter((step) => /_DATABASE_URL:/.test(step))
        expect(gates.length, `${prefix}-${part}`).toBeGreaterThan(30)
        for (const gate of gates) {
          const files = gate.match(/(?:src\/__tests__|scripts)\/[\w./-]+\.test\.(?:ts|mjs)/g) ?? []
          expect(files.length, gate).toBeGreaterThan(0)
          for (const file of files) {
            expect(readFileSync(join(process.cwd(), file), "utf8"), file).toContain("CREATE DATABASE")
          }
        }
      }
    }
  })

  it("keeps each half's cap at 60 minutes", () => {
    for (const { name, block } of halves) {
      expect(block.match(/^ {4}timeout-minutes: (\d+)$/m)?.[1], name).toBe("60")
    }
    expect(summary.match(/^ {4}timeout-minutes: (\d+)$/m)?.[1]).toBe("5")
  })
})
