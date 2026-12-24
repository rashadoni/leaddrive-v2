/**
 * Owner, 2026-12-22: «новую замени везде где старая абсолютно, чтоб не было даже следа». The Haiku
 * before 5.5 is gone from the code: a new call copied from an old example must not bring it back.
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

/** Written so that this file does not name it either. */
const PREVIOUS = new RegExp(["haiku[- ]4", "[-.]5"].join(""), "i")

describe("the previous Haiku", () => {
  it("is named nowhere in the code, the scripts and the documents", () => {
    const files = execFileSync("git", ["ls-files", "src", "scripts", "services", "docs", "deliverables", "messages", "CLAUDE.md", "prisma/schema.prisma"], { encoding: "utf8", maxBuffer: 1 << 26 })
      .split("\n")
      .filter((file) => /\.(tsx?|mjs|cjs|js|py|json|md|sh|prisma)$/.test(file))
      // Not the tests: a stand-in answer there names a model nobody calls, and a branch cut before this
      // guard would turn main red with it (2026-12-22, the deploy of this very change waited on that).
      .filter((file) => !file.startsWith("src/__tests__/"))
    expect(files.length).toBeGreaterThan(1000)
    const left = files.filter((file) => {
      try { return PREVIOUS.test(readFileSync(file, "utf8")) } catch { return false }
    })
    expect(left).toEqual([])
  })

  // 2026-12-22: a second request added beside a converted one sent `temperature: 0` with the agent's
  // model; Haiku 5.5 answers that with a 400, and the customer's reply would have been lost.
  it("a file that calls the agent's model builds every request with modelRequest", () => {
    const files = execFileSync("git", ["grep", "-l", "modelRequest(", "--", "src/app", "src/lib"], { encoding: "utf8" })
      .split("\n")
      .filter((file) => file && file !== "src/lib/ai/agent-model.ts")
    expect(files.length).toBeGreaterThan(8)
    expect(files.filter((file) => /^(?!\s*(\/\/|\*)).*\bmax_tokens:/m.test(readFileSync(file, "utf8")))).toEqual([])
  })
})
