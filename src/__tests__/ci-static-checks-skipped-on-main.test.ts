import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Read as text rather than through a YAML parser: js-yaml is only present
// transitively here, so importing it would make this test die on an unrelated
// dependency bump. The shapes below are all flat enough to read directly.
function workflowText(file: string): string {
  return readFileSync(join(process.cwd(), ".github/workflows", file), "utf8")
}

/** The lines of one job, from its `  <name>:` header to the next job header. */
function jobBlock(text: string, jobName: string): string {
  const lines = text.split("\n")
  const start = lines.findIndex((line) => line === `  ${jobName}:`)
  expect(start, `workflow has no job "${jobName}"`).toBeGreaterThan(-1)
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^ {2}\S/.test(lines[i])) {
      end = i
      break
    }
  }
  return lines.slice(start, end).join("\n")
}

function jobNames(text: string): string[] {
  const jobsAt = text.indexOf("\njobs:\n")
  return [...text.slice(jobsAt).matchAll(/^ {2}([A-Za-z0-9_-]+):$/gm)].map((m) => m[1])
}

function stepNames(block: string): string[] {
  return [...block.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1].trim())
}

/** The `if:` of the job itself — indented four spaces, not inside a step. */
function jobIf(block: string): string {
  return block.match(/^ {4}if: (.+)$/m)?.[1].trim() ?? ""
}

const prChecks = workflowText("pr-checks.yml")
const deploy = workflowText("deploy.yml")
// Since 2026-11-27 the required `static-checks` is a summary job; the gates run
// in its two halves side by side. "static-checks" below means the halves.
const staticChecksSummary = jobBlock(prChecks, "static-checks")
const staticChecksHalves = ["static-checks-db", "static-checks-db-2", "static-checks-db-3", "static-checks-unit"].map((name) => jobBlock(prChecks, name))
const staticChecks = staticChecksHalves.join("\n")
const typecheck = jobBlock(prChecks, "typecheck")
/** Without a status function of its own a job inherits the skip of a job before pr-scope (run 53138695933). */
const SCOPE_ANSWERED = "!cancelled() && needs.pr-scope.result == 'success'"
const PULL_REQUEST_ONLY =
  "github.event_name == 'pull_request' && needs.pr-scope.outputs.draft != 'true' && needs.pr-scope.outputs.code == 'true'"

/**
 * A merge into main triggers pr-checks.yml and deploy.yml on the same commit.
 * Both used to run the same gates, so every merge occupied one of the three
 * shared self-hosted runners for ~14 minutes proving something the deploy was
 * already proving, and other sessions' pull requests queued behind it.
 *
 * static-checks is therefore limited to pull requests. That is only safe while
 * the deploy runs every gate static-checks runs — which is what these tests
 * hold. Add a gate to static-checks alone and this fails, because on a main
 * push that gate would run nowhere.
 */
describe("pr-checks static-checks is redundant on a main push", () => {
  it("runs for ready pull requests and is triggered when a draft becomes ready", () => {
    // С 2026-09-11 к условию добавлен `pr-scope`: static-checks стал
    // обязательной проверкой main, поэтому workflow стартует на каждом PR, а
    // для PR только с документацией джоба пропускается через детектор.
    // Пропуск засчитывается как успех — поэтому сам детектор тоже обязателен
    // (см. scripts/ci/configure-main-protection.sh).
    for (const half of staticChecksHalves) {
      expect(jobIf(half)).toBe(`\${{ ${SCOPE_ANSWERED} && ${PULL_REQUEST_ONLY} }}`)
      expect(half).toMatch(/^ {4}needs: pr-scope$/m)
    }
    expect(prChecks).toMatch(/types:\s*\[[^\]]*ready_for_review[^\]]*\]/)
  })

  it("passes static-checks only when both halves succeeded, and runs no gate in the summary", () => {
    // Same condition as the halves, plus `always()`: without it a failed half
    // would skip the summary, and a skipped required check counts as passed.
    expect(jobIf(staticChecksSummary)).toBe(`\${{ always() && ${PULL_REQUEST_ONLY} }}`)
    expect(staticChecksSummary).toMatch(/^ {4}needs: \[pr-scope, static-checks-db, static-checks-db-2, static-checks-db-3, static-checks-unit\]$/m)
    expect(stepNames(staticChecksSummary)).toEqual(["Every part passed"])
    expect(staticChecksSummary).toContain('if [ "$DB_RESULT" != success ] || [ "$DB2_RESULT" != success ] || [ "$DB3_RESULT" != success ] || [ "$UNIT_RESULT" != success ]; then')
  })

  it("gives every job after another a status function, so a skipped one cannot skip the gates in silence", () => {
    for (const name of jobNames(prChecks).filter((job) => /^ {4}needs:/m.test(jobBlock(prChecks, job)))) {
      expect(jobIf(jobBlock(prChecks, name)), name).toMatch(/!cancelled\(\)|always\(\)/)
    }
  })

  it("lets only pr-scope say that a pull request is a draft", () => {
    // 2026-10-09, #639: пуш в черновик и сразу «ready for review». Прогон по
    // новому коммиту получил в событии `draft: true` и пропустил обе тяжёлые
    // джобы на готовом PR; пропуск GitHub засчитал как успех. Поэтому джобы
    // спрашивают pr-scope, который читает живой PR (поведение —
    // ci-pr-draft-state.test.ts), а событию на слово не верит ни одна.
    // `back-to-draft` is asked by nobody's gate: it makes the draft, it does not skip for one.
    const jobIfs = jobNames(prChecks).filter((name) => name !== "back-to-draft").map((name) => jobIf(jobBlock(prChecks, name)))
    expect(jobIfs.filter((condition) => condition.includes("github.event.pull_request.draft"))).toEqual([])
    expect(jobIf(typecheck)).toBe(
      `\${{ ${SCOPE_ANSWERED} && (github.event_name == 'push' || needs.pr-scope.outputs.draft != 'true') && needs.pr-scope.outputs.code == 'true' }}`,
    )

    const prScope = jobBlock(prChecks, "pr-scope")
    expect(prScope).toContain("draft: ${{ steps.draft.outputs.draft }}")
    expect(prScope).toMatch(/^ {6}- id: draft$[\s\S]*?^ {8}run: bash scripts\/ci\/pr-draft-state\.sh$/m)
    expect(prScope).toMatch(/^ {6}pull-requests: read$/m)
  })

  it("leaves typecheck running on a main push", () => {
    // The one gate the deploy does not perform. Dropping it from push would
    // let a type regression reach production unchecked.
    expect(jobIf(typecheck)).toContain("github.event_name == 'push'")
    expect(jobNames(deploy)).not.toContain("typecheck")
  })

  it("has every one of its gates covered by the deploy", () => {
    // Setup steps are not gates; they prove nothing on their own.
    const setup = new Set([
      "Checkout code",
      "Reset the workspace except the persistent caches",
      "Setup Node.js",
      "Install dependencies",
      "Generate Prisma client",
      "Generate frozen pre-pilot Prisma client",
      "Resolve the per-job Postgres port",
      // Chooses tests for a pull request; the deploy runs them all (ci-related-tests.test.ts).
      "Leave out the tests this change does not reach",
    ])

    const deployStepNames = new Set(
      jobNames(deploy).flatMap((name) => stepNames(jobBlock(deploy, name))),
    )

    const uncovered = stepNames(staticChecks).filter(
      (name) => !setup.has(name) && !deployStepNames.has(name),
    )

    // The PII lint is a named step here and one line of a shell block there,
    // so it is covered by command rather than by step name.
    //
    // The mark check and its report are the one deliberate exception, and they
    // are named here so that the exception is a decision somebody can read.
    // They prove that every "done" mark in scripts/erp is backed by a test that
    // passed in the run of the pull request that set it; on a main push there is
    // no new mark to judge, and a bookkeeping error in that register must not
    // hold up a deploy of somebody else's fix. The rule tests themselves do run
    // in the deploy, all of them: inside "Unit tests vs baseline" they have no
    // database and are skipped, so they stand in checks-db by their own name.
    //
    // The contract search gate is the other one, for a reason of the database:
    // it proves vectors and the `<=>` search on pgvector, and the deploy's
    // Postgres is a plain postgres:16 (a deploy gate that asked for `vector`
    // stopped every deploy until #522). It runs on every pull request that
    // reaches main, which is the only way its code can.
    //
    // The schema headroom is stopped on the pull request that would use it up.
    // The deploy prints the same number inside «Generate Prisma client» and
    // does not judge it: two pull requests that were each fine must not hold up
    // a release together (ci-measure-prisma-dmmf.test.ts holds both places).
    expect(uncovered).toEqual([
      "ERP marks vs test report",
      "Upload ERP test report",
      "Contract search database gate",
      "PII column-wrap lint guard",
      "Prisma schema headroom (BLOCKING)",
    ])
    expect(deploy).toContain("npm run lint:pii-columns")
    // Since 2026-12-07 the deploy's gates run in two halves as well; the full
    // suite is in checks-unit (deploy-checks-halves.test.ts holds the split).
    expect(stepNames(jobBlock(deploy, "checks-unit"))).toContain("Unit tests vs baseline (BLOCKING)")
  })
})
