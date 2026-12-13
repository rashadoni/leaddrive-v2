/**
 * A module's check starts from the module's own files (owner, 2026-12-13: «выкатка … по полдня»). `messages/*.json`
 * and `schema.prisma` in the path filters started a dozen unrelated browser checks on every pull request, all 20
 * places of the account were taken and a merge waited 2.5–3.5 hours to go live. The whole set runs on main at night.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { NIGHTLY, verdict } from "../../scripts/ci/nightly-module-checks.mjs"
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
    expect(pullRequestPaths(read("loyalty-e2e.yml"))).toContain("src/lib/loyalty/**")
    const found = files.flatMap((file) =>
      pullRequestPaths(read(file))
        .filter((path) => shared.paths.includes(path) && !shared.exceptions[file]?.[path])
        .map((path) => `${file}: ${path}`),
    )
    expect(found).toEqual([])
  })

  it("every browser or database check of a module also runs at night", () => {
    const modules = files.filter((file) => pullRequestPaths(read(file)).length > 0 && /playwright install/.test(read(file)))
    expect(modules.length).toBeGreaterThan(10)
    expect(modules.filter((file) => !(file in NIGHTLY))).toEqual([])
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
