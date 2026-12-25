/** «Tapıntılar»: which shelf a finding stands on, and that a figure and the list it opens are one count. */
import { describe, expect, it } from "vitest"
import { calmFindings, countShelves, findingShelf, findName, FINDING_SHELVES, firstDay, matchFindings, shelfRows, type FindingFact } from "@/lib/social/findings/model"

const state = (over: Partial<Parameters<typeof findingShelf>[0]> = {}) => ({ own: false, status: "new", ticketOpen: null, taskOpen: null, leadOpen: null, legalOpen: false, ...over })
const at = (iso: string) => new Date(iso)
const fact = (id: string, over: Partial<FindingFact> = {}): FindingFact => ({ id, own: false, brands: ["b1"], place: "youtube", tone: "neu", at: at("2026-12-20T10:00:00Z"), createdAt: at("2026-12-20T10:00:00Z"), text: `yazı ${id}`, author: "Müəllif", shelf: "new", decision: null, ...over })
const clock = { now: at("2026-12-21T21:30:00Z"), zone: "Asia/Baku" } // 22 December, 01:30 in Baku

describe("where a finding stands", () => {
  it("given to somebody — in progress until they finish, then reviewed by itself", () => {
    expect(findingShelf(state({ status: "converted_to_task", taskOpen: true }))).toEqual({ shelf: "work", decision: "task" })
    expect(findingShelf(state({ status: "converted_to_task", taskOpen: false }))).toEqual({ shelf: "done", decision: "task" })
    expect(findingShelf(state({ status: "converted_to_ticket" }))).toEqual({ shelf: "done", decision: "seen" })
  })
  it("the legal desk is above everything, the brand's own post is nobody's finding", () => {
    expect(findingShelf(state({ legalOpen: true, taskOpen: true })).shelf).toBe("legal")
    expect(findingShelf(state({ own: true, status: "replied" }))).toEqual({ shelf: "own", decision: null })
  })
  it("says what was decided", () => {
    expect(["new", "reviewed", "replied", "ignored"].map((status) => findingShelf(state({ status })).decision)).toEqual([null, "seen", "replied", "not_ours"])
  })
})

describe("what is asked for", () => {
  const facts = [
    fact("calm-new", { at: at("2026-12-21T20:10:00Z") }), // already the 22nd in Baku
    fact("bad-old", { tone: "bad", at: at("2026-12-18T10:00:00Z") }),
    fact("bad-task", { tone: "bad", shelf: "work", decision: "task", brands: ["b2"] }),
    fact("not-ours", { shelf: "done", decision: "not_ours" }),
    fact("own", { own: true, shelf: "own" }),
  ]
  it("a figure is the number of rows it opens, on every shelf and under every filter", () => {
    for (const ask of [{}, { brand: "b2" }, { tone: "bad" as const }, { days: 1 }, { q: "YAZI bad" }, { place: "web" }]) {
      const matched = matchFindings(facts, ask, clock)
      const counts = countShelves(matched)
      for (const shelf of FINDING_SHELVES) expect(shelfRows(matched, shelf)).toHaveLength(counts[shelf])
    }
    expect(countShelves(facts)).toEqual({ new: 2, work: 1, legal: 0, done: 1, any: 3, own: 1 })
  })
  it("puts the undecided unhappy first, whatever their day", () => {
    expect(shelfRows(facts, "new").map((one) => one.id)).toEqual(["bad-old", "calm-new"])
  })
  it("counts days by the organization's clock", () => {
    expect(firstDay(1, clock.now, clock.zone)).toBe("2026-12-22")
    expect(matchFindings(facts, { days: 1 }, clock).map((one) => one.id)).toEqual(["calm-new"])
    expect(matchFindings(facts, { day: "2026-12-22" }, clock).map((one) => one.id)).toEqual(["calm-new"])
  })
  it("«all seen» never takes an unhappy one, nor one that came after the page was read", () => {
    expect(calmFindings(facts).map((one) => one.id)).toEqual(["calm-new"])
    expect(calmFindings([fact("late", { createdAt: at("2026-12-21T12:00:00Z") })], at("2026-12-21T11:00:00Z"))).toEqual([])
  })
  it("finds a name by any spelling of its letters and marks the very place", () => {
    const text = "Dünən ƏNGƏL ÇAY aldım"
    const [from, length] = findName(text, ["engel cay"])!
    expect(text.slice(from, from + length)).toBe("ƏNGƏL ÇAY")
    expect(findName(text, ["", "başqa"])).toBeNull()
  })
})
