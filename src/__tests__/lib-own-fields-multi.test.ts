/**
 * «Several values» of an organisation's own field (owner 2026-12-15, on the deal form of Fanumsec: «я тут
 * не могу выбрать ещё один продукт»). One rule answers the server, the form, the list's filters, groups and
 * sorting, the import and the quote that fills the deal — so each is checked here through the real function.
 */
import { describe, expect, it } from "vitest"
import {
  applyOwnFieldPatch,
  coerceOwnFieldValue,
  isEmptyOwnValue,
  normalizeOwnValue,
  ownFieldDefaults,
  ownTypeChangeRefusal,
  readOwnFieldValues,
  sameOwnValue,
  splitOwnChoices,
  unfilledOwnFields,
  type OwnFieldDef,
} from "@/lib/custom-fields/own-fields"
import { carriedOwnFields } from "@/lib/custom-fields/own-fields-store"
import { filtersWhere, groupableBy, ownGroupKeys } from "@/lib/list-filters"
import { sortByValue } from "@/lib/list-own-sort"
import { importOwnFields, rowOwnFields } from "@/lib/imports/own-fields"
import { ownProductValues } from "@/lib/cpq/deal-from-quote"
import { ownFieldNameText } from "@/lib/deals/deal-naming"

const def = (fieldName: string, fieldType: string, extra: Partial<OwnFieldDef> = {}): OwnFieldDef => ({
  id: `f-${fieldName}`, fieldName, fieldLabel: fieldName.toUpperCase(), fieldType, options: [],
  isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0, ...extra,
})
const PRODUCTS = def("product", "multiselect", { options: ["Visitor Analytics", "CRM", "Kassa"] })

describe("a value of several", () => {
  it("is the chosen options in the field's order, whatever order they came in", () => {
    expect(coerceOwnFieldValue(PRODUCTS, ["Kassa", " Visitor Analytics ", "Kassa"])).toEqual({ ok: true, value: ["Visitor Analytics", "Kassa"] })
    // One text is one choice — what a form sent while the field was a one-choice list.
    expect(coerceOwnFieldValue(PRODUCTS, "CRM")).toEqual({ ok: true, value: ["CRM"] })
    expect(coerceOwnFieldValue(PRODUCTS, [])).toEqual({ ok: true, value: null })
    expect(coerceOwnFieldValue(PRODUCTS, ["  "])).toEqual({ ok: true, value: null })
  })

  it("refuses what is not an option, and anything that is not text", () => {
    expect(coerceOwnFieldValue(PRODUCTS, ["CRM", "ERP"])).toEqual({ ok: false, reason: "NOT_AN_OPTION" })
    expect(coerceOwnFieldValue(PRODUCTS, [1])).toEqual({ ok: false, reason: "NOT_AN_OPTION" })
    expect(coerceOwnFieldValue(PRODUCTS, { a: 1 })).toEqual({ ok: false, reason: "NOT_AN_OPTION" })
  })

  it("is empty when nothing is chosen", () => {
    expect(isEmptyOwnValue([])).toBe(true)
    expect(isEmptyOwnValue([""])).toBe(true)
    expect(isEmptyOwnValue(["CRM"])).toBe(false)
  })
})

describe("what is stored reads in the field's type today", () => {
  it("a text saved as one choice reads as one chosen option; a one-item list back as one choice", () => {
    expect(normalizeOwnValue(PRODUCTS, "Visitor Analytics")).toEqual(["Visitor Analytics"])
    expect(normalizeOwnValue(PRODUCTS, ["CRM", 3, "CRM"])).toEqual(["CRM"])
    expect(normalizeOwnValue(PRODUCTS, null)).toBeNull()
    const single = def("product", "select", { options: ["CRM"] })
    expect(normalizeOwnValue(single, ["CRM"])).toBe("CRM")
    // Two values cannot be one choice: the server keeps the type from going back while a record holds two.
    expect(normalizeOwnValue(single, ["CRM", "Kassa"])).toBeNull()
    expect(readOwnFieldValues([PRODUCTS], { product: "CRM" })).toEqual({ product: ["CRM"] })
    expect(unfilledOwnFields([def("product", "multiselect", { isRequired: true })], { product: [] }).required).toHaveLength(1)
  })

  it("the same choices sent back are not a change — the form saving every field moves nothing", () => {
    const back = applyOwnFieldPatch({ defs: [PRODUCTS], existing: { product: "Visitor Analytics" }, patch: { product: ["Visitor Analytics"] }, mayChangeLocked: false })
    expect(back).toEqual({ ok: true, set: {}, remove: [], changes: [] })
    const added = applyOwnFieldPatch({ defs: [PRODUCTS], existing: { product: "Visitor Analytics" }, patch: { product: ["CRM", "Visitor Analytics"] }, mayChangeLocked: false })
    expect(added).toMatchObject({ ok: true, set: { product: ["Visitor Analytics", "CRM"] }, changes: [{ from: ["Visitor Analytics"], to: ["Visitor Analytics", "CRM"] }] })
    expect(sameOwnValue(["A", "B"], ["B", "A"])).toBe(false)
  })

  it("an option removed since may stay on the record, never be chosen anew", () => {
    const existing = { product: ["Old box", "CRM"] }
    expect(applyOwnFieldPatch({ defs: [PRODUCTS], existing, patch: { product: ["CRM", "Old box", "Kassa"] }, mayChangeLocked: false }))
      .toMatchObject({ ok: true, set: { product: ["CRM", "Kassa", "Old box"] } })
    expect(applyOwnFieldPatch({ defs: [PRODUCTS], existing: {}, patch: { product: ["Old box"] }, mayChangeLocked: false }))
      .toMatchObject({ ok: false, problem: { code: "INVALID_VALUE", reason: "NOT_AN_OPTION" } })
    // The same holds for a one-choice list: a deal holding a removed option still saves.
    const single = def("kind", "select", { options: ["A"] })
    expect(applyOwnFieldPatch({ defs: [single], existing: { kind: "Gone" }, patch: { kind: "Gone" }, mayChangeLocked: false }))
      .toEqual({ ok: true, set: {}, remove: [], changes: [] })
  })

  it("a locked field sent back untouched is not an attempt to change it", () => {
    const locked = { ...PRODUCTS, adminOnly: true }
    expect(applyOwnFieldPatch({ defs: [locked], existing: { product: ["CRM"] }, patch: { product: ["CRM"] }, mayChangeLocked: false }).ok).toBe(true)
    expect(applyOwnFieldPatch({ defs: [locked], existing: { product: ["CRM"] }, patch: { product: ["CRM", "Kassa"] }, mayChangeLocked: false }))
      .toMatchObject({ ok: false, problem: { code: "FIELD_LOCKED" } })
  })

  it("a default is typed between commas", () => {
    expect(splitOwnChoices("CRM, Kassa; Visitor Analytics", [])).toEqual(["CRM", "Kassa", "Visitor Analytics"])
    expect(ownFieldDefaults([{ ...PRODUCTS, defaultValue: "Kassa, CRM" }])).toEqual({ product: ["CRM", "Kassa"] })
    expect(ownFieldDefaults([{ ...PRODUCTS, defaultValue: "Kassa, ERP" }])).toEqual({})
  })
})

describe("Settings may change a field's type only where no value is lost", () => {
  it.each([
    ["deal", "select", "multiselect", 0, null],
    ["deal", "multiselect", "select", 0, null],
    ["deal", "multiselect", "select", 2, "SEVERAL_VALUES_HELD"],
    ["deal", "text", "multiselect", 0, "TYPE_CHANGE_NOT_ALLOWED"],
    ["deal", "multiselect", "text", 0, "TYPE_CHANGE_NOT_ALLOWED"],
    ["deal", "text", "number", 0, null],
    ["task", "select", "multiselect", 0, "MULTI_NOT_FOR_ENTITY"],
    ["lead", null, "multiselect", 0, null],
  ] as const)("%s: %s → %s (%i held) — %s", (entityType, from, to, held, refusal) => {
    expect(ownTypeChangeRefusal({ entityType, from, to, heldMoreThanOne: held })).toBe(refusal)
  })
})

describe("a list of records by a field of several values", () => {
  const AnyNull = Symbol("AnyNull")
  const where = (values: string[]) => filtersWhere({}, { "own:product": { values } }, [PRODUCTS], () => true, AnyNull)

  it("is filtered by any value a record holds, also one saved as text", () => {
    expect(where(["CRM"])).toEqual([{ OR: [
      { customFields: { path: ["product"], array_contains: ["CRM"] } },
      { customFields: { path: ["product"], equals: "CRM" } },
    ] }])
    // «Not set» includes a record whose list was emptied.
    expect(JSON.stringify(where([""]))).toContain('"equals":[]')
    expect(groupableBy({}, "own:product", [PRODUCTS])).toBe(true)
    // A one-choice list finds the one-item list it held while it was «several».
    const single = def("product", "select", { options: ["CRM"] })
    expect(filtersWhere({}, { "own:product": { values: ["CRM"] } }, [single], () => true, AnyNull)).toEqual(where(["CRM"]))
  })

  it("puts a record in the group of each value it holds", () => {
    expect(ownGroupKeys(["CRM", "Kassa"])).toEqual(["CRM", "Kassa"])
    expect(ownGroupKeys([])).toEqual([""])
    expect(ownGroupKeys("CRM")).toEqual(["CRM"])
  })

  it("sorts by the options held, in the field's order, empty last", () => {
    const rows = [
      { id: "a", name: "A", value: ["Kassa"] },
      { id: "b", name: "B", value: ["Visitor Analytics", "Kassa"] },
      { id: "c", name: "C", value: "Visitor Analytics" },
      { id: "d", name: "D", value: [] },
      { id: "e", name: "E", value: ["CRM"] },
    ]
    expect(sortByValue(rows, PRODUCTS, "asc", "az")).toEqual(["c", "b", "e", "a", "d"])
    expect(sortByValue(rows, PRODUCTS, "desc", "az")).toEqual(["a", "e", "b", "c", "d"])
  })
})

describe("where else the values come from and go to", () => {
  it("a spreadsheet's cell is several options between commas, in any case", () => {
    const fields = importOwnFields([PRODUCTS], false)
    expect(rowOwnFields(fields, { "own:product": "crm; visitor analytics" })).toEqual({ ok: true, values: { product: ["Visitor Analytics", "CRM"] } })
    expect(rowOwnFields(fields, { "own:product": "CRM, ERP" })).toEqual({ ok: false, key: "own:product" })
  })

  it("a quote adds every product of it the field has an option for, beside what it held", () => {
    const lines = [
      { name: "CRM", quantity: 1, unitPrice: 100, discountPct: 0 },
      { name: "kassa", quantity: 1, unitPrice: 50, discountPct: 0 },
    ] as unknown as Parameters<typeof ownProductValues>[2]
    expect(ownProductValues([PRODUCTS], { product: "Visitor Analytics" }, lines)).toEqual({ product: ["Visitor Analytics", "CRM", "Kassa"] })
    expect(ownProductValues([PRODUCTS], { product: ["CRM", "Kassa"] }, lines)).toEqual({})
  })

  it("a deal's name made of it lists the values", () => {
    expect(ownFieldNameText({ fieldType: "multiselect", fieldLabel: "P" }, ["CRM", "Kassa"])).toBe("CRM, Kassa")
    expect(ownFieldNameText({ fieldType: "multiselect", fieldLabel: "P" }, [])).toBeNull()
  })

  it("a lead's one-choice list carries into a deal's field of several, and back when it is one", async () => {
    const fieldsOf = { lead: [def("product", "select", { options: ["CRM", "Kassa"] })], deal: [PRODUCTS] } as Record<string, OwnFieldDef[]>
    const db = { customField: { findMany: async ({ where }: { where: { entityType: string } }) => fieldsOf[where.entityType] ?? [] } }
    expect(await carriedOwnFields(db as never, "org", { from: "lead", to: "deal", values: { product: "CRM" }, role: "sales" }))
      .toEqual({ product: ["CRM"] })
    fieldsOf.lead = [PRODUCTS]
    fieldsOf.deal = [def("product", "select", { options: ["CRM", "Kassa"] })]
    expect(await carriedOwnFields(db as never, "org", { from: "lead", to: "deal", values: { product: ["Kassa"] }, role: "sales" }))
      .toEqual({ product: "Kassa" })
    // Two values do not fit one choice: they stay on the lead, and the conversion is not refused.
    expect(await carriedOwnFields(db as never, "org", { from: "lead", to: "deal", values: { product: ["CRM", "Kassa"] }, role: "sales" }))
      .toEqual({})
  })
})
