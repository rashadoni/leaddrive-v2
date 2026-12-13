/**
 * A cell of a customer's spreadsheet as a value of the organisation's own field
 * (src/lib/imports/own-fields.ts, owner 2026-12-13): read the way people write in Excel.
 */
import { describe, expect, it } from "vitest"
import { importOwnFields, rowOwnFields } from "@/lib/imports/own-fields"
import { suggestMapping } from "@/lib/imports/entities"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"

const field = (fieldName: string, fieldType: string, extra: Partial<OwnFieldDef> = {}) =>
  ({ id: fieldName, fieldName, fieldLabel: fieldName, fieldType, options: [], isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0, ...extra }) as OwnFieldDef

const read = (def: OwnFieldDef, text: string) => {
  const row = rowOwnFields(importOwnFields([def], true), { [`own:${def.fieldName}`]: text })
  return row.ok ? row.values[def.fieldName] : "refused"
}

describe("a cell of a spreadsheet as an own field's value", () => {
  it.each([
    ["1 200,50", 1200.5], ["1\u00a0200", 1200], ["1,200.50", 1200.5], ["-3,5", -3.5], ["0", 0], ["çox", "refused"], ["12 m²", "refused"],
  ])("number «%s» → %s", (text, value) => expect(read(field("n", "number"), text)).toBe(value))

  it.each([
    ["05.03.2027", "2027-03-05"], ["5/3/2027", "2027-03-05"], ["2027-03-05", "2027-03-05"], ["31.02.2027", "refused"], ["mart", "refused"],
  ])("date «%s» → %s", (text, value) => expect(read(field("d", "date"), text)).toBe(value))

  it.each([["Bəli", true], ["HƏ", true], ["нет", false], ["1", true], ["xeyr", false], ["bəlkə", "refused"]])(
    "yes/no «%s» → %s", (text, value) => expect(read(field("b", "boolean"), text)).toBe(value))

  it.each([["MƏNZİL", "Mənzil"], [" ofis ", "Ofis"], ["Anbar", "refused"]])(
    "a choice «%s» → %s", (text, value) => expect(read(field("s", "select", { options: ["Mənzil", "Ofis"] }), text)).toBe(value))

  it("an empty cell says nothing, and a required field does not stop the row", () => {
    expect(rowOwnFields(importOwnFields([field("r", "text", { isRequired: true })], false), {})).toEqual({ ok: true, values: {} })
  })

  it("the organisation's own name of a column comes before a synonym; a locked field is an administrator's", () => {
    const defs = [field("area", "number", { fieldLabel: "Sahə" }), field("limit", "number", { fieldLabel: "Limit", adminOnly: true })]
    expect(suggestMapping(["Ad", "Sahə", "Limit"], "companies", importOwnFields(defs, false))).toEqual(["name", "own:area", null])
    expect(suggestMapping(["Ad", "Sahə", "Limit"], "companies", importOwnFields(defs, true))).toEqual(["name", "own:area", "own:limit"])
    expect(suggestMapping(["Ad", "Sahə"], "companies")).toEqual(["name", "industry"])
  })
})
