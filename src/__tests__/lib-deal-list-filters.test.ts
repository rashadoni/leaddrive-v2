import { describe, expect, it } from "vitest"
import {
  columnFilterKind, columnFiltersWhere, groupFilter, groupableColumn, monthKey, ownGroupKey, readColumnFilters,
} from "@/lib/deals/list-filters"

const OWN = [
  { fieldName: "region", fieldType: "select" },
  { fieldName: "vip", fieldType: "boolean" },
  { fieldName: "budget", fieldType: "number" },
  { fieldName: "delivery", fieldType: "date" },
  { fieldName: "partner", fieldType: "text" },
]
const ANY_NULL = { anyNull: true }

describe("filters by column of the deals list (src/lib/deals/list-filters.ts)", () => {
  it("each column filters by its kind; only choices and the close month group", () => {
    expect(["stage", "owner", "company", "value", "expectedClose", "meddpicc", "code"].map((c) => columnFilterKind(c, OWN)))
      .toEqual(["values", "values", "values", "number", "date", null, null])
    expect(["own:region", "own:vip", "own:budget", "own:delivery", "own:partner", "own:gone"].map((c) => columnFilterKind(c, OWN)))
      .toEqual(["values", "values", "number", "date", "text", null])
    expect(["owner", "expectedClose", "own:region", "own:vip", "value", "own:partner"].map((c) => groupableColumn(c, OWN)))
      .toEqual([true, true, true, true, false, false])
  })

  it("reads only well-formed filters, from a view's JSON or the query's text", () => {
    expect(readColumnFilters(JSON.stringify({
      owner: { values: ["u-1", "", "u-1", 5] },
      value: { min: "5000", max: "abc" },
      expectedClose: { min: "2026-12-01" },
      "own:partner": { contains: "  smart " },
      company: { empty: true },
      stage: { values: [] },
      junk: "x",
    }))).toEqual({
      owner: { values: ["u-1", ""] },
      value: { min: "5000" },
      expectedClose: { min: "2026-12-01" },
      "own:partner": { contains: "smart" },
      company: { empty: true },
    })
    expect(readColumnFilters("{not json")).toEqual({})
    expect(readColumnFilters(["x"])).toEqual({})
  })

  it("a group is a filter on its column: a value, a month, or «not set»", () => {
    expect(groupFilter("owner", "u-1")).toEqual({ values: ["u-1"] })
    expect(groupFilter("owner", "")).toEqual({ empty: true })
    expect(groupFilter("expectedClose", "2027-02")).toEqual({ min: "2027-02-01", max: "2027-02-28" })
    expect(groupFilter("expectedClose", "2028-02")).toEqual({ min: "2028-02-01", max: "2028-02-29" })
    expect(monthKey("2026-12-31T23:30:00.000Z")).toBe("2026-12")
    expect(monthKey(null)).toBe("")
    expect([true, false, null, " Bakı ", 3].map(ownGroupKey)).toEqual(["true", "", "", "Bakı", "3"])
  })

  it("builds the where: a date to the end of its day; a hidden column filters nothing", () => {
    const visible = (field: string) => field !== "valueAmount"
    const where = columnFiltersWhere({
      owner: { values: ["u-1", ""] },
      value: { min: "100" },
      expectedClose: { min: "2026-12-01", max: "2026-12-31" },
      "own:vip": { values: ["true"] },
      "own:budget": { min: "10", max: "20" },
    }, OWN, visible, ANY_NULL)
    expect(where).toEqual([
      { OR: [{ assignedTo: { in: ["u-1"] } }, { assignedTo: null }] },
      { expectedClose: { gte: new Date("2026-12-01T00:00:00.000Z"), lt: new Date("2027-01-01T00:00:00.000Z") } },
      { customFields: { path: ["vip"], equals: true } },
      { AND: [{ customFields: { path: ["budget"], gte: 10 } }, { customFields: { path: ["budget"], lte: 20 } }] },
    ])
    expect(columnFiltersWhere({ "own:region": { empty: true } }, OWN, () => true, ANY_NULL)).toEqual([
      { OR: [{ customFields: { path: ["region"], equals: ANY_NULL } }, { customFields: { path: ["region"], equals: "" } }] },
    ])
    expect(columnFiltersWhere({ "own:region": { values: ["Bakı"] } }, OWN, (f) => f !== "customFields", ANY_NULL)).toEqual([])
  })
})
