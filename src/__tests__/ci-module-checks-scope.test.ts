/**
 * A module's check starts from the module's own files (owner, 2026-12-13: «выкатка … по полдня»). `messages/*.json`
 * and `schema.prisma` in the path filters started a dozen unrelated browser checks on every pull request, all 20
 * places of the account were taken and a merge waited 2.5–3.5 hours to go live. The whole set runs on main at night.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { NIGHTLY, NIGHT_ONLY, nothingToDo, verdict } from "../../scripts/ci/nightly-module-checks.mjs"
import { nightMessage } from "../../scripts/ci/nightly-report.mjs"
import { canNoLongerShip } from "../../scripts/ci/stop-superseded-deploys.mjs"

const DIR = join(process.cwd(), ".github/workflows")
const shared = JSON.parse(readFileSync(join(process.cwd(), "scripts/ci/shared-paths.json"), "utf8")) as {
  paths: string[]
  exceptions: Record<string, Record<string, string>>
}
const read = (file: string) => readFileSync(join(DIR, file), "utf8")

/** The lines of one event under `on:` (js-yaml is only transitive here). */
function eventBlock(text: string, event: string): string[] | null {
  const lines = text.split("\n")
  const start = lines.findIndex((line) => line.startsWith(`  ${event}:`))
  if (start === -1) return null
  const length = lines.slice(start + 1).findIndex((line) => /^ {0,2}\S/.test(line))
  return lines.slice(start, length === -1 ? undefined : start + 1 + length)
}

function pullRequestPaths(text: string): string[] {
  const block = eventBlock(text, "pull_request") ?? []
  const at = block.findIndex((line) => line.trim() === "paths:")
  if (at === -1) return []
  return block.slice(at + 1).map((line) => /^ {6}- ["']?(.+?)["']?\s*$/.exec(line)?.[1]).filter((path): path is string => !!path)
}

const files = readdirSync(DIR).filter((file) => file.endsWith(".yml"))

describe("which checks a pull request starts", () => {
  it("no module check starts from a file every change touches", () => {
    expect(pullRequestPaths(read("identity-crm-auth-e2e.yml"))).toContain("src/lib/identity/**")
    const found = files.flatMap((file) =>
      pullRequestPaths(read(file))
        .filter((path) => shared.paths.includes(path) && !shared.exceptions[file]?.[path])
        .map((path) => `${file}: ${path}`),
    )
    expect(found).toEqual([])
  })

  it("every browser or database check of a module also runs at night", () => {
    const modules = files.filter((file) => pullRequestPaths(read(file)).length > 0 && /playwright install/.test(read(file)))
    expect(modules).toContain("identity-crm-auth-e2e.yml")
    expect(modules.filter((file) => !(file in NIGHTLY))).toEqual([])
  })

  it("a night-only check is in the night's list and does not start on a pull request", () => {
    for (const file of NIGHT_ONLY) {
      expect(Object.keys(NIGHTLY)).toContain(file)
      expect(eventBlock(read(file), "pull_request"), file).toBeNull()
    }
  })

  it("the night can start each of its checks: started by hand, with every input it requires", () => {
    for (const [file, inputs] of Object.entries(NIGHTLY)) {
      const block = eventBlock(read(file), "workflow_dispatch")
      expect(block, `${file} cannot be started by hand`).not.toBeNull()
      const required: string[] = []
      let name = ""
      for (const line of block!) {
        name = /^ {6}([a-z_]+):/.exec(line)?.[1] ?? name
        if (/^\s+required: true/.test(line)) required.push(name)
      }
      expect(Object.keys(inputs).sort(), file).toEqual(required.sort())
    }
  })

  it("a night is green only when every check ran and passed", () => {
    expect(verdict({ a: { conclusion: "success" } }).ok).toBe(true)
    expect(verdict({ a: { conclusion: "success" }, b: { conclusion: "failure", html_url: "u" } }).red).toEqual([{ file: "b", conclusion: "failure", url: "u" }])
    expect(verdict({ a: null }).red).toEqual([{ file: "a", conclusion: "never started", url: null }])
    for (const conclusion of ["cancelled", "timed_out", "skipped"]) expect(verdict({ a: { conclusion } }).ok).toBe(false)
  })
})

describe("when the night runs", () => {
  const HOUR = 60 * 60 * 1000
  const now = Date.parse("2026-12-14T17:00:00Z")
  const fresh = { now, mainChangedAt: now - HOUR, startedByHandAt: null, scheduled: false }

  it("the box's timer starts it, and GitHub's late schedule does not run it a second time by day", () => {
    expect(nothingToDo({ ...fresh, event: "workflow_dispatch", scheduled: true })).toBeNull()
    expect(nothingToDo({ ...fresh, event: "schedule", startedByHandAt: now - 15 * HOUR })).toMatch(/already run/)
  })

  it("GitHub's schedule stands in for a night the box missed", () => {
    expect(nothingToDo({ ...fresh, event: "schedule" })).toBeNull()
    expect(nothingToDo({ ...fresh, event: "schedule", startedByHandAt: now - 40 * HOUR })).toBeNull()
  })

  it("an unchanged main is skipped by the timer, never by a person", () => {
    const quiet = { ...fresh, mainChangedAt: now - 30 * HOUR, event: "workflow_dispatch" }
    expect(nothingToDo({ ...quiet, scheduled: true })).toMatch(/not changed/)
    expect(nothingToDo(quiet)).toBeNull()
  })

  it("the timer starts this workflow with the input the script reads", () => {
    const unit = readFileSync(join(process.cwd(), "ops/ci/ld-nightly-checks.service"), "utf8")
    expect(unit).toContain("workflow run nightly-module-checks.yml --repo rashadoni/leaddrive-v2 --ref main -f scheduled=true")
    expect(read("nightly-module-checks.yml")).toContain("NIGHT_SCHEDULED: ${{ inputs.scheduled }}")
  })
})

describe("stopping a deploy a newer push replaced", () => {
  const build = (status: string, conclusion: string | null) => [
    { name: "Quality & security gates — database", status: "in_progress", conclusion: null },
    { name: "Production build & publish artifact", status, conclusion },
  ]
  const run = { event: "push", status: "in_progress" }

  it("stops only a run whose own build was cancelled", () => {
    expect(canNoLongerShip(run, build("completed", "cancelled"))).toBe(true)
    for (const jobs of [build("queued", null), build("in_progress", null), build("completed", "success"), build("completed", "failure"), []]) {
      expect(canNoLongerShip(run, jobs)).toBe(false)
    }
  })

  it("never touches a finished run or one started by hand", () => {
    expect(canNoLongerShip({ ...run, status: "completed" }, build("completed", "cancelled"))).toBe(false)
    expect(canNoLongerShip({ ...run, event: "workflow_dispatch" }, build("completed", "cancelled"))).toBe(false)
  })

  it("knows the build by the name deploy.yml gives it", () => {
    expect(read("deploy.yml")).toContain("name: Production build & publish artifact")
  })
})

describe("what the morning says about the night", () => {
  const log = (lines: string[]) => lines.map((line) => `2027-01-01T05:00:00.0000000Z ${line}`).join("\n")

  it("names every red check with its run", () => {
    const text = nightMessage({
      run: { status: "completed", conclusion: "failure", html_url: "https://night" },
      log: log(["boards-e2e.yml: success", "##[error]loyalty-e2e.yml: failure https://run/1", "##[error]Process completed with exit code 1."]),
    })
    expect(text).toContain("loyalty-e2e.yml: failure https://run/1")
    expect(text).not.toContain("boards-e2e")
    expect(text).not.toContain("exit code")
  })

  it("is silent after a green night, and speaks when the night is red without names or did not finish", () => {
    expect(nightMessage({ run: { status: "completed", conclusion: "success", html_url: "u" }, log: "" })).toBeNull()
    expect(nightMessage({ run: { status: "completed", conclusion: "failure", html_url: "https://night" }, log: "" })).toContain("https://night")
    expect(nightMessage({ run: { status: "in_progress", conclusion: null, html_url: "https://night" }, log: "" })).toContain("https://night")
    expect(nightMessage({ run: null, log: "" })).toMatch(/не запускал/)
  })
})
