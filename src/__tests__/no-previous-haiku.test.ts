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
      .filter((file) => /\.(tsx?|mjs|js|py|json|md|sh|prisma)$/.test(file))
    expect(files.length).toBeGreaterThan(1000)
    const left = files.filter((file) => {
      try { return PREVIOUS.test(readFileSync(file, "utf8")) } catch { return false }
    })
    expect(left).toEqual([])
  })
})
