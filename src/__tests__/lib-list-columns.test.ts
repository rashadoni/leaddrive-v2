/**
 * The columns of a list (src/lib/list-columns.ts): what is drawn from a choice, what the chooser
 * can still add, and how a choice is read back from a saved view — whatever the view holds.
 */
import { describe, expect, it } from "vitest"
import {
  LIST_COLUMNS_MAX,
  addColumn,
  addableColumns,
  fieldNameFromLabel,
  isOwnColumn,
  moveColumn,
  ownColumnField,
  ownColumnId,
  readColumns,
  removeColumn,
  sameColumns,
  visibleColumns,
  type ListColumnCatalog,
} from "@/lib/list-columns"

const catalog: ListColumnCatalog = {
  standard: ["company", "value", "stage", "owner", "createdAt"],
  defaults: ["company", "value", "stage"],
  ownFields: ["project_type", "units"],
}

describe("which columns a list draws", () => {
  it("nobody chose — the list's default, as before there was a choice", () => {
    expect(visibleColumns(catalog, null)).toEqual(["company", "value", "stage"])
  })

  it("a choice is drawn in its own order, own fields among the standard columns", () => {
    expect(visibleColumns(catalog, ["own:units", "stage", "company"])).toEqual(["own:units", "stage", "company"])
    // Every column removed: the name alone is still a list.
    expect(visibleColumns(catalog, [])).toEqual([])
  })

  it("a column whose field is gone, or is hidden from this reader, drops out without touching the rest", () => {
    expect(visibleColumns(catalog, ["company", "own:retired", "own:units", "margin"])).toEqual(["company", "own:units"])
    const hiddenFromRole = { ...catalog, ownFields: [] }
    expect(visibleColumns(hiddenFromRole, ["own:units", "stage"])).toEqual(["stage"])
  })
})

describe("what the chooser offers", () => {
  it("everything not shown: standard columns first, then own fields, each in catalog order", () => {
    expect(addableColumns(catalog, null)).toEqual({ standard: ["owner", "createdAt"], own: ["own:project_type", "own:units"] })
    expect(addableColumns(catalog, ["owner", "own:units"])).toEqual({ standard: ["company", "value", "stage", "createdAt"], own: ["own:project_type"] })
  })

  it("adds to the end, once, and never past the limit", () => {
    expect(addColumn(["company"], "owner")).toEqual(["company", "owner"])
    expect(addColumn(["company", "owner"], "owner")).toEqual(["company", "owner"])
    const full = Array.from({ length: LIST_COLUMNS_MAX }, (_, n) => `c${n}`)
    expect(addColumn(full, "owner")).toEqual(full)
  })

  it("removes one column and moves one place at a time; at the edge nothing moves", () => {
    const columns = ["company", "value", "stage"]
    expect(removeColumn(columns, "value")).toEqual(["company", "stage"])
    expect(moveColumn(columns, "stage", -1)).toEqual(["company", "stage", "value"])
    expect(moveColumn(columns, "company", 1)).toEqual(["value", "company", "stage"])
    expect(moveColumn(columns, "company", -1)).toEqual(columns)
    expect(moveColumn(columns, "stage", 1)).toEqual(columns)
    expect(moveColumn(columns, "absent", 1)).toEqual(columns)
    // The list handed in is never changed in place: React state holds it.
    expect(columns).toEqual(["company", "value", "stage"])
  })

  it("the same columns in another order are another choice", () => {
    expect(sameColumns(["a", "b"], ["a", "b"])).toBe(true)
    expect(sameColumns(["a", "b"], ["b", "a"])).toBe(false)
    expect(sameColumns(["a"], ["a", "b"])).toBe(false)
  })
})

describe("a choice read back from a saved view", () => {
  it("a view saved before columns could be chosen holds none — «not chosen», not «no columns»", () => {
    expect(readColumns(undefined)).toBeNull()
    expect(readColumns(null)).toBeNull()
    expect(readColumns("company,value")).toBeNull()
    expect(readColumns({ 0: "company" })).toBeNull()
  })

  it("keeps ids, once each, in order; drops what is not an id", () => {
    expect(readColumns(["company", 7, "", "own:units", "company", null, { id: "x" }])).toEqual(["company", "own:units"])
    expect(readColumns([])).toEqual([])
    expect(readColumns(Array.from({ length: 40 }, (_, n) => `c${n}`))).toHaveLength(LIST_COLUMNS_MAX)
    expect(readColumns(["x".repeat(251), "ok"])).toEqual(["ok"])
  })

  it("an own field's column is its field name behind a prefix", () => {
    expect(ownColumnId("project_type")).toBe("own:project_type")
    expect(isOwnColumn("own:project_type")).toBe(true)
    expect(isOwnColumn("owner")).toBe(false)
    expect(ownColumnField("own:project_type")).toBe("project_type")
    expect(ownColumnField("owner")).toBeNull()
  })
})

describe("a field name made from what the person typed", () => {
  it("spells Russian and Azerbaijani labels in Latin letters", () => {
    expect(fieldNameFromLabel("Тип проекта")).toBe("tip_proekta")
    expect(fieldNameFromLabel("Срок поставки, дней")).toBe("srok_postavki_dney")
    expect(fieldNameFromLabel("Çatdırılma müddəti")).toBe("chatdirilma_muddeti")
    expect(fieldNameFromLabel("İş növü")).toBe("ish_novu")
    expect(fieldNameFromLabel("Delivery term (days)")).toBe("delivery_term_days")
    expect(fieldNameFromLabel("Café №2")).toBe("cafe_no2")
  })

  it("a label with no letter left still gets a name, and a taken name gets the next free one", () => {
    expect(fieldNameFromLabel("— ! ?")).toBe("field")
    expect(fieldNameFromLabel("Тип проекта", ["tip_proekta"])).toBe("tip_proekta_2")
    expect(fieldNameFromLabel("Тип проекта", ["tip_proekta", "tip_proekta_2"])).toBe("tip_proekta_3")
    expect(fieldNameFromLabel("x".repeat(200))).toHaveLength(60)
  })
})
