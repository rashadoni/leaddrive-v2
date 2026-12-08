import { describe, expect, it } from "vitest"
import { previousSummary, previousTextOf, readPreviousSummary, readPreviousText, withPreviousSummary } from "@/lib/clm/template-previous"

/**
 * The text a template had before a Word file replaced it (owner 2026-12-08: «видишь риски?» → «Да, делай»; the
 * rules — src/lib/clm/template-previous.ts). What is checked here is the shape that is kept and what leaves the
 * server; that the swap is what happens in the table is contract-template-library-postgres.test.ts.
 */
const ROW = {
  id: "tpl-1",
  name: "Xidmət müqaviləsi",
  description: null,
  clauses: [{ id: "c1", title: "1. Predmet", body: "…" }, { id: "c2", title: "2. Qiymət", body: "…" }],
  variables: [{ name: "contract_number", type: "string", required: false }],
  defaultContractType: "service_agreement",
  defaultDurationMonths: 12,
  version: 4,
}
const AT = new Date("2026-12-08T10:00:00.000Z")

describe("the text kept from before a Word file replaced it", () => {
  it("keeps what a contract is made from, when it stopped being the text and who did that", () => {
    expect(previousTextOf(ROW, "replaced", { id: "u-1", name: " Rəşad " }, AT)).toEqual({
      kind: "replaced",
      name: "Xidmət müqaviləsi",
      description: null,
      clauses: ROW.clauses,
      variables: ROW.variables,
      defaultContractType: "service_agreement",
      defaultDurationMonths: 12,
      version: 4,
      at: "2026-12-08T10:00:00.000Z",
      by: "u-1",
      byName: "Rəşad",
    })
    // an API key has no person behind it: the line then says only when
    expect(previousTextOf(ROW, "restored", { id: "", name: "" }, AT)).toMatchObject({ kind: "restored", by: null, byName: null })
  })

  it("what was written reads back whole; a column that holds nothing a template could be put back from reads as none", () => {
    const kept = previousTextOf(ROW, "replaced", { id: "u-1", name: "Rəşad" }, AT)
    expect(readPreviousText(JSON.parse(JSON.stringify(kept)))).toEqual(kept)
    for (const broken of [null, undefined, "text", [], {}, { ...kept, clauses: [] }, { ...kept, clauses: "x" }, { ...kept, name: " " }, { ...kept, at: "yesterday" }]) {
      expect(readPreviousText(broken)).toBeNull()
    }
    // a damaged detail does not lose the text: it reads with what a template may have
    expect(readPreviousText({ ...kept, kind: "odd", defaultContractType: "", defaultDurationMonths: -3, version: "x", variables: null })).toMatchObject({
      kind: "replaced",
      defaultContractType: "other",
      defaultDurationMonths: null,
      version: 1,
      variables: [],
    })
  })

  it("a row leaves the server with a line about the kept text and never the text", () => {
    const kept = previousTextOf(ROW, "replaced", { id: "u-1", name: "Rəşad" }, AT)
    const out = withPreviousSummary({ ...ROW, clauses: [{ id: "n1", title: "Yeni", body: "…" }], version: 5, previousText: kept })
    expect(out).not.toHaveProperty("previousText")
    expect(out.previous).toEqual({ kind: "replaced", at: "2026-12-08T10:00:00.000Z", byName: "Rəşad", name: "Xidmət müqaviləsi", clauses: 2, version: 4 })
    expect(JSON.stringify(out)).not.toContain("1. Predmet")
    expect(withPreviousSummary({ ...ROW, previousText: null }).previous).toBeNull()
    expect(previousSummary({ junk: true })).toBeNull()
  })

  it("the page reads the line as the server wrote it, and nothing else as one", () => {
    const line = previousSummary(previousTextOf(ROW, "restored", { id: "u-1", name: "Rəşad" }, AT))
    expect(readPreviousSummary(JSON.parse(JSON.stringify(line)))).toEqual(line)
    expect(readPreviousSummary(null)).toBeNull()
    expect(readPreviousSummary({ kind: "replaced" })).toBeNull()
    expect(readPreviousSummary({ at: "2026-12-08T10:00:00.000Z" })).toEqual({ kind: "replaced", at: "2026-12-08T10:00:00.000Z", byName: null, name: "", clauses: 0, version: 1 })
  })
})
