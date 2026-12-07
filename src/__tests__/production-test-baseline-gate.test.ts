import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const deployWorkflow = readFileSync(
  join(process.cwd(), ".github/workflows/deploy.yml"),
  "utf8",
)

/** The lines of one job, from its `  <name>:` header to the next job header. */
function jobBlock(jobName: string): string {
  const lines = deployWorkflow.split("\n")
  const start = lines.findIndex((line) => line === `  ${jobName}:`)
  expect(start, `deploy.yml has no job "${jobName}"`).toBeGreaterThan(-1)
  const end = lines.findIndex((line, i) => i > start && /^ {2}\S/.test(line))
  return lines.slice(start, end === -1 ? lines.length : end).join("\n")
}

describe("production unit-test baseline gate", () => {
  it("blocks artifact staging when the full-suite baseline changes", () => {
    // The suite runs in checks-unit (2026-12-07); `deploy` waits for the
    // `checks` summary, which is green only when checks-unit succeeded.
    const unitHalf = jobBlock("checks-unit")
    expect(unitHalf).toContain("- name: Unit tests vs baseline (BLOCKING)")
    expect(unitHalf).toContain("run: node scripts/check-test-baseline.mjs")

    const summary = jobBlock("checks")
    expect(summary).toMatch(/^ {4}needs: \[[^\]]*\bchecks-unit\b[^\]]*\]$/m)
    expect(summary).toContain('[ "$UNIT_RESULT" != success ]')

    const deploy = jobBlock("deploy")
    expect(deploy).toMatch(/^ {4}needs: \[checks, build\]$/m)
    expect(deploy).toContain("needs.checks.result == 'success'")
  })
})
