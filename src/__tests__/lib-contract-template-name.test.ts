/**
 * One name, one template (src/lib/clm/template-name.ts). Owner 2026-12-08, on «Yeni müqavilə» showing three
 * «Xidmət müqaviləsi»: «это же путает… завтра представь 50 дублей».
 */
import { describe, expect, it } from "vitest"
import { STARTER_NAMES } from "@/lib/clm/starter-templates"
import { doubledNames, templateNameClash, templateNameKey } from "@/lib/clm/template-name"

describe("what two template names are compared by", () => {
  it("case, quotes, spaces and Azerbaijani letters are no difference, nor is a copy's number in brackets", () => {
    const key = templateNameKey("Xidmət müqaviləsi")
    for (const name of ["XİDMƏT MÜQAVİLƏSİ", "XIDMET MUQAVILESI", "  «Xidmət   müqaviləsi»  ", "“Xidmət müqaviləsi”.", "Xidmət müqaviləsi (2)", "Xidmət müqaviləsi(12)"]) {
      expect(templateNameKey(name), name).toBe(key)
    }
  })

  it("words, numbers and a year are a difference", () => {
    const key = templateNameKey("Xidmət müqaviləsi")
    for (const name of ["Xidmət müqaviləsi — IT", "Xidmət müqaviləsi 2", "Xidmət müqaviləsi (2027)", "Xidmət"]) {
      expect(templateNameKey(name), name).not.toBe(key)
    }
    expect(templateNameKey("Договор поставки")).toBe(templateNameKey("ДОГОВОР  ПОСТАВКИ"))
    expect(templateNameKey("Договор поставки")).not.toBe(templateNameKey("Договор хранения"))
  })

  it("a name of signs alone has no letters to compare, and clashes with nothing", () => {
    expect(templateNameKey("— (3)")).toBe("")
    expect(templateNameClash("—", [{ id: "a", name: "—" }], STARTER_NAMES)).toBeNull()
  })
})

describe("the template that already bears a name", () => {
  const own = [
    { id: "w", name: "Xidmət müqaviləsi", starterKey: "service" },
    { id: "c", name: "Mebel müqaviləsi", isActive: false },
  ]

  it("another template of the organization — hidden ones too", () => {
    expect(templateNameClash("MEBEL MÜQAVİLƏSİ (2)", own, STARTER_NAMES)).toEqual({ kind: "own", id: "c", name: "Mebel müqaviləsi", hidden: true, starterKey: null })
    expect(templateNameClash("Mebel müqaviləsi", own, STARTER_NAMES, { self: "c" })).toBeNull()
  })

  it("a ready-made template under any of its names, until the organization puts its own wording in its place", () => {
    expect(templateNameClash("Договор аренды", [], STARTER_NAMES)).toEqual({ kind: "ready", key: "lease", name: "Договор аренды" })
    expect(templateNameClash("Lease agreement", [], STARTER_NAMES)).toMatchObject({ kind: "ready", key: "lease" })
    // the wording of it is saved under the ready-made template's name: it takes that template's place
    expect(templateNameClash("İcarə müqaviləsi", [], STARTER_NAMES, { starterKey: "lease" })).toBeNull()
    // the service agreement has the organization's wording: its name is that template's now
    expect(templateNameClash("Договор оказания услуг", own, STARTER_NAMES)).toBeNull()
    expect(templateNameClash("Xidmət müqaviləsi", own, STARTER_NAMES)).toMatchObject({ kind: "own", id: "w" })
    // the wording itself keeps its name
    expect(templateNameClash("Xidmət müqaviləsi", own, STARTER_NAMES, { self: "w", starterKey: "service" })).toBeNull()
  })

  it("a wording of one ready-made template under the name of another is refused", () => {
    expect(templateNameClash("Alğı-satqı müqaviləsi", [], STARTER_NAMES, { starterKey: "lease" })).toMatchObject({ kind: "ready", key: "sale" })
  })

  it("every ready-made template is known by its text's name and its title in each language", () => {
    const lease = STARTER_NAMES.find((item) => item.key === "lease")
    expect(lease?.names).toEqual(expect.arrayContaining(["İcarə müqaviləsi", "Договор аренды", "Lease agreement"]))
  })
})

describe("the doubles the library marks", () => {
  it("the owner's three: the wording, a copy under its name and a numbered copy", () => {
    const rows = [
      { rowId: "w", name: "Xidmət müqaviləsi", storedName: "Xidmət müqaviləsi" },
      { rowId: "c1", name: "Xidmət müqaviləsi" },
      { rowId: "c2", name: "Xidmət müqaviləsi (2)" },
      { rowId: "starter:sale", name: "Alğı-satqı müqaviləsi" },
    ]
    expect(doubledNames(rows)).toEqual([{ name: "Xidmət müqaviləsi", rowIds: ["w", "c1", "c2"] }])
  })

  it("a ready-made row reading in the person's language is still its text's name", () => {
    const rows = [
      { rowId: "starter:service", name: "Договор оказания услуг", storedName: "Xidmət müqaviləsi" },
      { rowId: "c1", name: "Xidmət müqaviləsi" },
      { rowId: "c2", name: "Договор оказания услуг" },
    ]
    // one double, not two: the ready-made row joins its copy under either name
    expect(doubledNames(rows)).toEqual([{ name: "Договор оказания услуг", rowIds: ["starter:service", "c1", "c2"] }])
  })

  it("two doubles stay two, each under its first row's name", () => {
    const rows = [
      { rowId: "a", name: "Mebel" },
      { rowId: "b", name: "İcarə" },
      { rowId: "c", name: "MEBEL (2)" },
      { rowId: "d", name: "icare" },
    ]
    expect(doubledNames(rows)).toEqual([{ name: "Mebel", rowIds: ["a", "c"] }, { name: "İcarə", rowIds: ["b", "d"] }])
  })

  it("no doubles, nothing marked", () => {
    expect(doubledNames([{ rowId: "a", name: "A" }, { rowId: "b", name: "B", storedName: "B" }])).toEqual([])
  })
})
