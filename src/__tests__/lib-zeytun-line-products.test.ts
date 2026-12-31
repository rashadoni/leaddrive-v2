import { describe, expect, it } from "vitest"

import { lineProducts, type LineProductSources } from "@/lib/voice-agent/pharmacy/zeytun-line-products"

// Owner's call bc4985f9 (TS-1017, 2026-12-13): eight products looked up and found, an order of eight wordings saved,
// «(yoxlanılır)» on every line and a total of 0.00. The names are 1C's own (snapshot 2026-11-29).
const item = (externalId: string, name: string, nameAz: string | null = null) => ({ externalId, name, nameAz })
const NOSPA = item("nospa-amp", "Но-шпа 2мл   40 мг № 25 (Ампулы) (Sanofi Aventis) (Венгрия)", "No-şpa 2ml 40 mq № 25( drotaverin) (Ampula)")
const NOSPA_TAB = item("nospa-tab", "Но-шпа 40 мг № 24 (Таблетки) (Sanofi Aventis) (Венгрия)", "No-şpa 40 mq № 24 (Həb)")
const GEL50 = item("ketonal-gel-50", "Кетонал 2,5%  50 гр (Гель) (LEK) (Словения)", "Ketonal 50 qr (KETOPROFEN)")
const GEL100 = item("ketonal-gel-100", "Кетонал 2,5%  100 гр (Гель) (LEK) (Словения)", "Ketonal 100 qr (KETOPROFEN)")
const AMP = item("ketonal-amp", "Кетонал 100 мг/ 2 мл № 10 (Ампулы) (LEK) (Словения)", "Ketonal 100 mq/2 ml № 10 (Ampula)")
const NUROFEN = item("nurofen-tab", "Нурофен 200 мг № 10 (Таблетки) (Reckitt) (Англия)")
const NUROFEN_SYRUP = item("nurofen-syrup", "Нурофен 100 мг/5 мл 150 мл (Суспензия) (Reckitt) (Англия)")
const SMEKTA = item("smekta", "Смекта 3 гр № 10 (Саше) (Beaufour Ipsen Pharma) (Франция)")
const ASPIRIN = item("aspirin", "Аспирин 0,5 гр № 10 (Таблетки) (Bayer) (Германия)"), KARDIO = item("aspirin-kardio", "Аспирин кардио  100 мг № 28 (Таблетки) (Bayer) (Германия)")
const ALL = [NOSPA, NOSPA_TAB, GEL50, GEL100, AMP, NUROFEN_SYRUP, NUROFEN, SMEKTA, ASPIRIN, KARDIO]

const line = (spoken: string, externalId?: string) => ({ spoken, quantity: 3, unit: "qutu", ...(externalId ? { externalId } : {}) })
/** The catalog answers with everything it has, as a careless search would: what is taken is the rule's, not the order's. */
const sources = (over: Partial<LineProductSources> = {}): LineProductSources => ({ lookups: [], read: null, search: () => ALL, sold: () => true, usual: [], ...over })
const ids = (lines: ReturnType<typeof line>[], over?: Partial<LineProductSources>) => lineProducts(lines, sources(over)).lines.map((row) => row.externalId ?? null)

describe("a line of the order that names a sold product carries it", () => {
  it("finds the product by its name and form, whichever alphabet 1C writes it in", () => {
    expect(ids([line("No-şpa ampula 10 qutu"), line("Ketonal ampula 5 qutu"), line("Smekta 10 qutu"), line("Aspirin kardio 4 qutu")]))
      .toEqual(["nospa-amp", "ketonal-amp", "smekta", "aspirin-kardio"])
  })

  it("keeps the product the voice model gave, and never gives one product to two lines", () => {
    const given = [line("Ketonal gel", "ketonal-gel-100"), line("Ketonal gel 2 tüb")]
    expect(ids(given)).toEqual(["ketonal-gel-100", "ketonal-gel-50"])
    expect(lineProducts([given[0]], sources()).filled).toBe(0)
  })

  it("takes the form and strength from the call's own lookup when the saved line lost them", () => {
    // Said: «Nurofen üç qutu, tablet olsun, iki yüz»; looked up so; saved as «Nurofen 3 qutu».
    expect(ids([line("Nurofen 3 qutu")], { lookups: [{ query: "Nurofen 200 mg tablet", candidates: [NUROFEN_SYRUP, NUROFEN] }], usual: [["nurofen-syrup"]] }))
      .toEqual(["nurofen-tab"])
  })

  it("chooses among equal variants what this pharmacy buys, then what pharmacies buy most", () => {
    const gel = [line("Ketonal gel 2 qutu")]
    expect(ids(gel, { usual: [["ketonal-gel-100"], ["ketonal-gel-50"]] })).toEqual(["ketonal-gel-100"])
    expect(ids(gel, { usual: [["smekta"], ["ketonal-amp", "ketonal-gel-50", "ketonal-gel-100"]] })).toEqual(["ketonal-gel-50"])
  })

  it("takes what the second reader settled from the conversation, unless the name is on the list twice", () => {
    const read = [{ name: "Ketonal gel", externalId: "ketonal-gel-100" }]
    expect(ids([line("Ketonal gel 2 qutu")], { read, usual: [["ketonal-gel-50"]] })).toEqual(["ketonal-gel-100"])
    expect(ids([line("Ketonal gel"), line("Ketonal ampula")], { read, usual: [["ketonal-gel-50"]] })).toEqual(["ketonal-gel-50", "ketonal-amp"])
  })

  it("fills in nothing where our own voice service asked for the variant and got no answer (stand, 2026-12-31)", () => {
    // «flukonazol 50 — 10» was given another strength than the pharmacy asked for, though the caller had chosen none.
    const read = [{ name: "Smekta", externalId: "smekta" }]
    expect(ids([line("Smekta 10 qutu — dəqiqləşdirin"), line("Ketonal ampula 5 qutu")], { read })).toEqual([null, "ketonal-amp"])
  })

  it("leaves in words a name, a form or a strength the catalog does not sell — never another product in its place", () => {
    expect(ids([line("Ferson 5 qutu"), line("Nurofen poroşok 3 qutu"), line("Ketonal 999 mq 1 qutu"), line("süpozitoriya 2 dənə"), line("10 qutu")]))
      .toEqual([null, null, null, null, null])
    expect(ids([line("Smekta 10 qutu")], { sold: (id) => id !== "smekta" })).toEqual([null])
  })
})
