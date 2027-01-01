/**
 * A merge waits for its turn to ship (owner, 2027-01-01: about ten deploys a day, an urgent one at once). What can go
 * wrong quietly: a merge that waits for ever, a deploy started over a running one, a red release started again and again.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { nextRelease } from "../../scripts/ci/release-train.mjs"

const now = Date.parse("2027-01-02T12:00:00Z")
const run = (id: number, more = {}) => ({ id, status: "completed", conclusion: "skipped", run_attempt: 1, head_sha: "a".repeat(40), created_at: "2027-01-02T10:00:00Z", ...more })

describe("the release train", () => {
  it("starts the newest waiting merge, not the one that has waited longest", () => {
    expect(nextRelease([run(3), run(2), run(1, { conclusion: "success", run_attempt: 2 })], { now }).start?.id).toBe(3)
  })

  it("does not start over a deploy that is still going", () => {
    expect(nextRelease([run(3), run(2, { status: "in_progress", conclusion: null, run_attempt: 2 })], { now }).start).toBeNull()
    expect(nextRelease([run(3, { status: "queued", conclusion: null })], { now }).start).toBeNull()
  })

  it("leaves alone what has had its turn, shipped or failed", () => {
    for (const conclusion of ["success", "failure", "cancelled", "skipped"]) expect(nextRelease([run(3, { conclusion, run_attempt: 2 }), run(2)], { now }).start).toBeNull()
    expect(nextRelease([run(3, { conclusion: "success" }), run(2)], { now }).start).toBeNull()
    expect(nextRelease([], { now }).start).toBeNull()
  })

  it("starts for an absent dev box only what has waited five hours", () => {
    expect(nextRelease([run(3)], { now, heldHours: 5 }).start).toBeNull()
    expect(nextRelease([run(3, { created_at: "2027-01-02T06:30:00Z" })], { now, heldHours: 5 }).start?.id).toBe(3)
  })
})

describe("deploy.yml", () => {
  const deploy = readFileSync(".github/workflows/deploy.yml", "utf8")

  it("holds every job of a push until its second attempt, unless it is urgent", () => {
    const held = "(github.event_name != 'push' || github.run_attempt > 1 || contains(github.event.head_commit.message, '[urgent]'))"
    for (const name of ["checks-db", "checks-db-2", "checks-db-3", "checks-unit", "checks", "build"]) {
      const job = deploy.slice(deploy.indexOf(`\n  ${name}:\n`))
      expect(job.match(/^ {4}if: (.+)$/m)?.[1], name).toContain(held)
    }
    // The deploy itself needs both, so a held run reaches nothing.
    const ship = deploy.slice(deploy.indexOf("\n  deploy:\n"))
    expect(ship.match(/^ {4}if: (.+)$/m)?.[1]).toContain("needs.checks.result == 'success' && needs.build.result == 'success'")
  })

  it("still files a run for every merge: that run is what the train starts", () => {
    expect(deploy).toMatch(/^ {2}push:\n {4}branches: \[main\]$/m)
  })

  it("has ten turns a day on the dev box", () => {
    expect(readFileSync("ops/ci/ld-release-train.timer", "utf8").match(/^OnCalendar=/gm)).toHaveLength(10)
  })
})
