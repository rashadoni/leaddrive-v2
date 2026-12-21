import { describe, expect, it } from "vitest"
import {
  copyRowProblems,
  freeKey,
  planCopy,
  replaceInKey,
  replaceInName,
  suggestReplacements,
  type CopySourceBoard,
} from "@/lib/tasks/board-copy"

// Zeytun's «Cust-Serv / 2026» as it stands in production (names and keys read 2026-12-03).
const MONTHS = ["YANVAR", "FEVRAL", "MART", "APREL", "MAY", "IYUN", "IYUL", "AVQUST", "SENTYABR", "OKTYABR", "NOYABR", "DEKABR"]
const pad = (n: number) => String(n).padStart(2, "0")
const ZEYTUN: CopySourceBoard[] = [
  { id: "root", name: "Cust-Serv / 2026", key: "CUSTSERV26" },
  ...MONTHS.map((month, i) => ({ id: `m${i + 1}`, name: `${i + 1}. ${month} 26 MX`, key: `MX26${pad(i + 1)}` })),
]
// Every key of that organization today — the copy must avoid all of them.
const ZEYTUN_KEYS = [
  "DIGITAL", "DZEYTUN", "DPHARMA", "DEKSKL", "DNOREVA", "TRADITIONAL", "TZEYTUN", "TPHARMA", "TEKSKL", "TNOREVA",
  "EKSKLUZIV", "CUSTOMERSUPPORT", "MARKETING", ...ZEYTUN.map((board) => board.key),
]

describe("a copy of Zeytun's Cust-Serv / 2026", () => {
  it("suggests the next year, long and short", () => {
    expect(suggestReplacements(ZEYTUN)).toEqual([
      { from: "2026", to: "2027" },
      { from: "26", to: "27" },
    ])
  })

  it("names every board for 2027 and leaves the month numbers alone", () => {
    const plan = planCopy(ZEYTUN, suggestReplacements(ZEYTUN), ZEYTUN_KEYS)
    expect(plan.map((row) => row.name)).toEqual([
      "Cust-Serv / 2027",
      ...MONTHS.map((month, i) => `${i + 1}. ${month} 27 MX`),
    ])
    expect(plan.map((row) => row.key)).toEqual(["CUSTSERV27", ...MONTHS.map((_, i) => `MX27${pad(i + 1)}`)])
    expect(plan.map((row) => row.sourceId)).toEqual(ZEYTUN.map((board) => board.id))
    expect(copyRowProblems(plan, ZEYTUN_KEYS).every((problem) => problem === null)).toBe(true)
  })

  it("never turns «12.» or «1.» into a year", () => {
    expect(replaceInName("12. DEKABR 26 MX", [{ from: "26", to: "27" }, { from: "12", to: "99" }])).toBe("99. DEKABR 27 MX")
    expect(replaceInName("12. DEKABR 26 MX", [{ from: "26", to: "27" }])).toBe("12. DEKABR 27 MX")
    expect(replaceInName("126 and 2026", [{ from: "26", to: "27" }])).toBe("126 and 2026")
  })

  it("a second copy for 2027 finds every 2027 key taken and moves on", () => {
    const taken = [...ZEYTUN_KEYS, "CUSTSERV27", ...MONTHS.map((_, i) => `MX27${pad(i + 1)}`)]
    const plan = planCopy(ZEYTUN, suggestReplacements(ZEYTUN), taken)
    const keys = plan.map((row) => row.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const key of keys) expect(taken).not.toContain(key)
    expect(keys[0]).toBe("CUSTSERV28")
  })
})

describe("any other tenant's naming", () => {
  it("a quarter or a sprint is the person's own pair", () => {
    expect(replaceInName("Sales Q1", [{ from: "Q1", to: "Q2" }])).toBe("Sales Q2")
    expect(replaceInName("SalesQ1 plan", [{ from: "Q1", to: "Q2" }])).toBe("SalesQ1 plan")
    expect(replaceInName("Sprint 5 — backend", [{ from: "Sprint 5", to: "Sprint 6" }])).toBe("Sprint 6 — backend")
    expect(replaceInKey("SPRINT5", [{ from: "Sprint 5", to: "Sprint 6" }])).toBe("SPRINT6")
  })

  it("an academic span stays a span", () => {
    const boards = [{ id: "a", name: "Tədris ili 2026–2027", key: "TEDRIS2627" }]
    const pairs = suggestReplacements(boards)
    expect(replaceInName(boards[0].name, pairs)).toBe("Tədris ili 2027–2028")
    expect(replaceInKey(boards[0].key, pairs)).toBe("TEDRIS2728")
  })

  it("a board with no year is copied under its name with a free key", () => {
    const boards = [{ id: "s", name: "Satış", key: "SALES" }]
    expect(suggestReplacements(boards)).toEqual([])
    expect(planCopy(boards, [], ["SALES"])).toEqual([{ sourceId: "s", name: "Satış", key: "SALES2" }])
  })

  it("the short year is not invented when nothing uses it", () => {
    expect(suggestReplacements([{ id: "x", name: "Budget 2026", key: "BUDGET" }])).toEqual([{ from: "2026", to: "2027" }])
  })

  it("a year glued after the month in a key moves too", () => {
    expect(replaceInKey("MX0126", [{ from: "26", to: "27" }])).toBe("MX0127")
    expect(replaceInKey("SALES2026", [{ from: "2026", to: "2027" }, { from: "26", to: "27" }])).toBe("SALES2027")
  })
})

describe("free keys", () => {
  it("counts a trailing number up, keeping its width", () => {
    const taken = new Set(["MX2701", "MX2702"])
    expect(freeKey("MX2701", (key) => taken.has(key))).toBe("MX2703")
    expect(freeKey("A09", (key) => key === "A09")).toBe("A10")
  })

  it("never grows past sixteen characters", () => {
    const key = freeKey("CUSTOMERSUPPORT1", (key) => key.endsWith("1") || key.endsWith("2"))
    expect(key.length).toBeLessThanOrEqual(16)
    expect(key).toBe("CUSTOMERSUPPORT3")
    const long = freeKey("CUSTOMERSUPPORTX", (key) => key === "CUSTOMERSUPPORTX")
    expect(long).toBe("CUSTOMERSUPPORT2")
  })

  it("names the problem of a row the person typed", () => {
    const rows = [
      { sourceId: "a", name: "", key: "A1" },
      { sourceId: "b", name: "B", key: "b-1" },
      { sourceId: "c", name: "C", key: "SALES" },
      { sourceId: "d", name: "D", key: "SAME" },
      { sourceId: "e", name: "E", key: "same" },
      { sourceId: "f", name: "F", key: "OK7" },
    ]
    expect(copyRowProblems(rows, ["SALES"])).toEqual(["nameEmpty", "keyInvalid", "keyTaken", "keyRepeated", "keyRepeated", null])
  })
})
