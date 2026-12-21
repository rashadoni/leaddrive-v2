import { describe, expect, it } from "vitest"
import { STARTER_TEMPLATES, starterCard } from "@/lib/clm/starter-templates"
import {
  freeTemplateSlug,
  hiddenStartersOf,
  libraryRows,
  starterOffered,
  withStarterHidden,
  type LibraryStarter,
  type LibraryTemplate,
} from "@/lib/clm/template-library"

/**
 * The template library as one list (owner 2026-12-05, mock «Договоры: четыре экрана»): which rows the page draws
 * from the ready-made templates and the organization's own, and which of them a manager is offered.
 */
const starter = (key: string, over: Partial<LibraryStarter> = {}): LibraryStarter => {
  const source = STARTER_TEMPLATES.find((s) => s.key === key)!
  const card = starterCard(source, "ru")
  return { key, name: card.name, description: card.description, textName: source.name, textDescription: source.descriptions[source.lang], defaultContractType: card.defaultContractType, clauseCount: card.clauseCount, hidden: false, ...over }
}
const template = (id: string, over: Partial<LibraryTemplate> = {}): LibraryTemplate => ({
  id, name: id, description: null, version: 1, clauseCount: 3, defaultContractType: "service_agreement", isActive: true, starterKey: null, ...over,
})
const KEYS = STARTER_TEMPLATES.map((s) => s.key)
const FIRST = KEYS[0]
const SECOND = KEYS[1]

describe("the library's rows", () => {
  it("an organization that touched nothing has every ready-made template, in its usual order", () => {
    const rows = libraryRows(KEYS.map((key) => starter(key)), [])
    expect(rows.map((row) => row.rowId)).toEqual(KEYS.map((key) => `starter:${key}`))
    expect(rows.every((row) => row.kind === "ready" && row.templateId === null && !row.hidden && row.version === null)).toBe(true)
  })

  it("the organization's own wording stands where the ready-made template stood, and there is no second row", () => {
    const rows = libraryRows(KEYS.map((key) => starter(key)), [template("t-own"), template("t-mine", { starterKey: SECOND, version: 4, clauseCount: 9 })])
    expect(rows.map((row) => row.rowId)).toEqual([`starter:${FIRST}`, "t-mine", ...KEYS.slice(2).map((key) => `starter:${key}`), "t-own"])
    expect(rows[1]).toMatchObject({ kind: "mine", starterKey: SECOND, templateId: "t-mine", version: 4, clauseCount: 9 })
    expect(rows.at(-1)).toMatchObject({ kind: "own", starterKey: null, templateId: "t-own" })
  })

  it("left as the ready-made template named it, the organization's wording reads in the person's language; renamed — as renamed", () => {
    const source = STARTER_TEMPLATES.find((s) => s.key === FIRST)!
    const untouched = libraryRows([starter(FIRST)], [template("t", { starterKey: FIRST, name: source.name, description: source.descriptions[source.lang] })])[0]
    expect(untouched.name).toBe(source.titles.ru)
    expect(untouched.description).toBe(source.descriptions.ru)
    const renamed = libraryRows([starter(FIRST)], [template("t", { starterKey: FIRST, name: "Müştəri xidməti 2027", description: "Bizim mətn" })])[0]
    expect(renamed).toMatchObject({ name: "Müştəri xidməti 2027", description: "Bizim mətn" })
  })

  it("a ready-made template is hidden by the settings, a row of the organization's own by `isActive` — and the setting means nothing once there is a wording", () => {
    const rows = libraryRows(
      [starter(FIRST, { hidden: true }), starter(SECOND, { hidden: true })],
      [template("t-mine", { starterKey: SECOND }), template("t-own", { isActive: false })],
    )
    expect(rows.map((row) => [row.rowId, row.hidden])).toEqual([[`starter:${FIRST}`, true], ["t-mine", false], ["t-own", true]])
  })

  it("a wording of a ready-made template the code no longer has is a template of the organization's own", () => {
    const rows = libraryRows([starter(FIRST)], [template("t-old", { starterKey: "retired-template" })])
    expect(rows.map((row) => [row.rowId, row.kind])).toEqual([[`starter:${FIRST}`, "ready"], ["t-old", "own"]])
  })
})

describe("what a manager is offered", () => {
  it("a ready-made template is offered unless the organization hid it or has its own wording of it", () => {
    const state = { hidden: new Set(["lease"]), replaced: new Set(["nda"]) }
    expect(starterOffered("sale", state)).toBe(true)
    expect(starterOffered("lease", state)).toBe(false)
    expect(starterOffered("nda", state)).toBe(false)
  })
})

describe("the hidden ready-made templates in the organization's settings", () => {
  it("reads only a list of keys, whatever else the settings hold", () => {
    expect(hiddenStartersOf(null)).toEqual([])
    expect(hiddenStartersOf({ contracts: { hiddenStarters: "lease" } })).toEqual([])
    expect(hiddenStartersOf({ contracts: { hiddenStarters: ["lease", 7, "", "lease", "nda", "x".repeat(41)] } })).toEqual(["lease", "nda"])
  })

  it("hides and shows one template and leaves every other setting as it was", () => {
    const settings = { invoice: { voen: "1400000123" }, contracts: { simpleView: false, hiddenStarters: ["lease"] } }
    const hidden = withStarterHidden(settings, "nda", true)
    expect(hidden).toEqual({ invoice: { voen: "1400000123" }, contracts: { simpleView: false, hiddenStarters: ["lease", "nda"] } })
    expect(withStarterHidden(hidden, "nda", true)).toEqual(hidden)
    expect(withStarterHidden(hidden, "lease", false)).toEqual({ invoice: { voen: "1400000123" }, contracts: { simpleView: false, hiddenStarters: ["nda"] } })
    expect(withStarterHidden(null, "sale", true)).toEqual({ contracts: { hiddenStarters: ["sale"] } })
    // the settings given are not changed
    expect(settings.contracts.hiddenStarters).toEqual(["lease"])
  })
})

describe("the slug of a new wording", () => {
  it("is the ready-made template's key, or the next free one after a copy taken earlier", () => {
    expect(freeTemplateSlug("lease", new Set())).toBe("lease")
    expect(freeTemplateSlug("lease", new Set(["lease", "lease-2"]))).toBe("lease-3")
  })
})
