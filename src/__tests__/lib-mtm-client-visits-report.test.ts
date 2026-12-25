import { describe, expect, it } from "vitest"
import {
  buildClientVisits, clientKey, foldClientText, normMonthOf, readClientVisitsFilters, LONG_VISIT_MINUTES,
  type ClientFacts, type ClientVisitFact, type ClientVisitsFilters,
} from "@/lib/mtm/client-visits-report-model"
import { LONG_VISIT_MINUTES as FIELD_LONG_VISIT_MINUTES } from "@/lib/mtm/field-reports"

const NOW = new Date("2026-11-30T12:00:00Z")
const filters = (over: Partial<ClientVisitsFilters> = {}): ClientVisitsFilters => ({ categories: [], district: null, specialty: null, q: null, withoutVisits: false, sort: "attention", ...over })
const visit = (id: string, contactId: string | null, agentId: string, day: number, over: Partial<ClientVisitFact> = {}): ClientVisitFact => ({
  id, checkInAt: new Date(Date.UTC(2026, 10, day, 8)), status: "CHECKED_OUT", duration: 20, agentId, agentName: agentId, customerId: "clinic", customerName: "Klinika",
  contactId, zone: "in", distanceMeters: 10, joint: [], ...over,
})
const client = (kind: "contact" | "customer", id: string, over: Partial<ClientFacts> = {}): [string, ClientFacts] =>
  [clientKey(kind, id), { kind, id, name: id, specialty: null, category: "B", district: null, place: null, ...over }]

function build(visits: ClientVisitFact[], over: Partial<Parameters<typeof buildClientVisits>[0]> = {}) {
  return buildClientVisits({
    visits,
    clients: new Map([client("contact", "aysel", { category: "VIP" }), client("contact", "rauf", { category: "A" }), client("contact", "tural", { category: "VIP" }), client("customer", "clinic")]),
    unvisited: new Map(), lastVisit: new Map(), norms: new Map(), filters: filters(), now: NOW, timezone: "Asia/Baku", ...over,
  })
}

describe("«Müştəri üzrə vizitlər»: the arithmetic of a row", () => {
  it("leaves the same visits out of the average as the field reports do", () => {
    expect(LONG_VISIT_MINUTES).toBe(FIELD_LONG_VISIT_MINUTES)
  })

  it("counts each agent, keeps open and forgotten visits out of the average, and the zone over measured visits only", () => {
    const { rows, summary } = build([
      visit("1", "aysel", "elnur", 1),
      visit("2", "aysel", "elnur", 3, { duration: 600, zone: "out" }),
      visit("3", "aysel", "nigar", 2, { status: "CHECKED_IN", duration: null, zone: "unknown", joint: ["Rəşad"] }),
      visit("4", null, "elnur", 4),
    ])
    const aysel = rows.find((row) => row.key === "contact:aysel")!
    expect(aysel.agents).toEqual([{ id: "elnur", name: "elnur", visits: 2 }, { id: "nigar", name: "nigar", visits: 1 }])
    expect(aysel.avgMinutes).toBe(20)
    expect([aysel.inZone, aysel.measured, aysel.joint]).toEqual([1, 2, 1])
    expect(aysel.lines[0].id).toBe("2")
    expect(aysel.lines.find((line) => line.id === "3")).toMatchObject({ open: true, duration: null })
    expect(aysel.daysSince).toBe(27)
    expect(summary).toMatchObject({ clients: 2, visits: 4, perClient: 2, inZoneShare: 67, joint: 1 })
  })

  it("puts nobody-came first, the most important class first, only when asked", () => {
    const unvisited = new Map([["contact:rauf", ["Elnur"]], ["contact:tural", ["Elnur", "Aynur"]]])
    expect(build([visit("1", "aysel", "elnur", 1)], { unvisited }).rows.map((row) => row.key)).toEqual(["contact:aysel"])
    const shown = build([visit("1", "aysel", "elnur", 1)], { unvisited, filters: filters({ withoutVisits: true }) })
    expect(shown.rows.map((row) => row.key)).toEqual(["contact:tural", "contact:rauf", "contact:aysel"])
    expect(shown.rows[0].responsible).toEqual(["Aynur", "Elnur"])
    expect(shown.summary.notVisited).toBe(2)
  })

  it("filters by the client's category, district, specialty and name", () => {
    const clients = new Map([client("contact", "aysel", { category: "VIP", district: "Yasamal", specialty: "Kardioloq", name: "Aysel Məmmədova" }), client("contact", "rauf", { category: "A" })])
    const visits = [visit("1", "aysel", "elnur", 1), visit("2", "rauf", "elnur", 1)]
    const keys = (over: Partial<ClientVisitsFilters>) => build(visits, { clients, filters: filters(over) }).rows.map((row) => row.key)
    expect(keys({ categories: ["VIP"] })).toEqual(["contact:aysel"])
    expect(keys({ district: "Yasamal" })).toEqual(["contact:aysel"])
    expect(keys({ specialty: "Kardioloq" })).toEqual(["contact:aysel"])
    expect(keys({ q: "MEMMEDOVA" })).toEqual(["contact:aysel"])
    expect(build(visits, { clients }).options).toEqual({ districts: ["Yasamal"], specialties: ["Kardioloq"], categories: ["VIP", "A"] })
  })
})

describe("the report's query and its norm month", () => {
  it("reads only known categories and sorts", () => {
    const read = readClientVisitsFilters(new URLSearchParams("category=VIP,A,Z&sort=evil&withoutVisits=1&district=%20Yasamal%20"))
    expect(read).toMatchObject({ categories: ["VIP", "A"], sort: "attention", withoutVisits: true, district: "Yasamal" })
  })

  it("shows a norm only for one calendar month", () => {
    expect(normMonthOf({ fromKey: "2026-11-01", toKey: "2026-11-30" }, "2026-12-25")).toBe("2026-11")
    expect(normMonthOf({ fromKey: "2026-12-01", toKey: "2026-12-25" }, "2026-12-25")).toBe("2026-12")
    expect(normMonthOf({ fromKey: "2026-12-01", toKey: "2026-12-20" }, "2026-12-25")).toBeNull()
    expect(normMonthOf({ fromKey: "2026-11-02", toKey: "2026-11-30" }, "2026-12-25")).toBeNull()
    expect(normMonthOf({ fromKey: "2026-11-01", toKey: "2026-12-01" }, "2026-12-25")).toBeNull()
  })

  it("finds Azerbaijani names typed without their letters", () => {
    expect(foldClientText("Məmmədova Şəhla İlqar")).toBe(foldClientText("memmedova sehla ilqar"))
  })
})
