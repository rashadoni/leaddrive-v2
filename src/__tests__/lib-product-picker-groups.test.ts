/**
 * How the product list of a quote and a deal is laid out (src/lib/products/picker-groups.ts).
 *
 * The catalog below is shaped like the one the owner looked at on 2026-12-22 — nineteen products of
 * which the list showed the first eight by the alphabet, with three AI packages cut to the same words —
 * under invented names and prices. Every case asks what a manager would see: which block a product stands in,
 * that packages of one product stand together cheapest first, that nothing on sale is left out.
 */
import { describe, expect, it } from "vitest"
import {
  foldForSearch,
  highlightRange,
  matchesPickerQuery,
  packageOf,
  pickerGroupOf,
  pickerLayout,
  type PickerProduct,
  type PickerRow,
} from "@/lib/products/picker-groups"

const product = (id: string, name: string, price: number, rest: Partial<PickerProduct> = {}): PickerProduct => ({
  id, name, price, currency: "AZN", priceMode: "fixed", ...rest,
})

const CATALOG: PickerProduct[] = [
  product("crm", "Nümunə CRM", 45, { billingPeriod: "month", unit: "istifadəçi" }),
  product("omni", "Omni-Channel", 35, { billingPeriod: "month", unit: "platforma" }),
  product("va", "Visitor Analytics", 110, { billingPeriod: "month", unit: "filial" }),
  product("support", "Dəstək müqaviləsi", 1200, { billingPeriod: "year", unit: "müqavilə" }),
  product("meta", "Meta inteqrasiyası", 200, { billingPeriod: "once", unit: "istifadəçi" }),
  product("old", "Köhnə məhsul", 0, { sku: "SD-001" }),
  product("ai5", "Süni intellekt: yazışmalara cavab — 5 000 müraciət", 360, { billingPeriod: "month", unit: "paket", optionalInQuote: true }),
  product("ai1", "Süni intellekt: yazışmalara cavab — 1 000 müraciət", 90, { billingPeriod: "month", unit: "paket", optionalInQuote: true }),
  product("ai3", "Süni intellekt: yazışmalara cavab — 3 000 müraciət", 240, { billingPeriod: "month", unit: "paket", optionalInQuote: true }),
  product("call3", "Süni intellekt: zənglərə cavab — 3 000 dəqiqə", 420, { billingPeriod: "month", unit: "paket", optionalInQuote: true }),
  product("call03", "Süni intellekt: zənglərə cavab — 300 dəqiqə", 50, { billingPeriod: "month", unit: "paket", optionalInQuote: true }),
  product("call1", "Süni intellekt: zənglərə cavab — 1 000 dəqiqə", 150, { billingPeriod: "month", unit: "paket", optionalInQuote: true }),
  product("review", "Süni intellekt: zənglərin təhlili", 40, { billingPeriod: "month", unit: "paket", optionalInQuote: true }),
  product("wa", "WhatsApp: cavab mesajı", 0.04, { billingPeriod: "month", unit: "mesaj", optionalInQuote: true }),
  product("setup", "Visitor Analytics: implementasiya", 130, { billingPeriod: "once", unit: "filial", optionalInQuote: true }),
  product("onec", "1C inteqrasiyası", 300, { billingPeriod: "once", unit: "filial", optionalInQuote: true }),
  product("move", "Məlumatların köçürülməsi", 0, { billingPeriod: "once", unit: "xidmət", priceMode: "on_request" }),
]

const rowTitle = (row: PickerRow<PickerProduct>) => (row.kind === "family" ? `${row.name} [${row.products.map((p) => p.id).join(", ")}]` : row.product.name)
const laidOut = (products: PickerProduct[], optionalApart = true, limit?: number) => pickerLayout(products, { optionalApart, locale: "az", limit })
const byId = (products: PickerProduct[], optionalApart = true) =>
  Object.fromEntries(laidOut(products, optionalApart).groups.map((group) => [group.id, group.rows.map(rowTitle)]))

describe("the block a product stands in", () => {
  it("is the block its quote line lands in: how it is paid, and options apart", () => {
    expect(pickerGroupOf(CATALOG[0], true)).toBe("month")
    expect(pickerGroupOf(product("y", "Y", 1, { billingPeriod: "year" }), true)).toBe("year")
    expect(pickerGroupOf(product("o", "O", 1, { billingPeriod: "once" }), true)).toBe("once")
    // A product made before «how it is paid» existed goes into a quote as a one-time line.
    expect(pickerGroupOf(product("u", "U", 1), true)).toBe("once")
    expect(pickerGroupOf(product("x", "X", 1, { billingPeriod: "month", optionalInQuote: true }), true)).toBe("optional")
    // «By agreement» has no price, so its line is always an option.
    expect(pickerGroupOf(product("r", "R", 0, { billingPeriod: "month", priceMode: "on_request" }), true)).toBe("optional")
  })

  it("a deal has no block of options: there an option goes by how it is paid", () => {
    expect(pickerGroupOf(product("x", "X", 1, { billingPeriod: "month", optionalInQuote: true }), false)).toBe("month")
    expect(pickerGroupOf(product("r", "R", 0, { billingPeriod: "once", priceMode: "on_request" }), false)).toBe("once")
  })
})

describe("the whole catalog laid out", () => {
  it("every product on sale is in the list, in the quote's own blocks and their order", () => {
    const layout = laidOut(CATALOG)
    expect(layout.groups.map((group) => [group.id, group.count])).toEqual([["month", 3], ["year", 1], ["once", 2], ["optional", 11]])
    expect(layout.total).toBe(17)
    expect(layout.shown).toBe(17)
    const drawn = layout.groups.flatMap((group) => group.rows.flatMap((row) => (row.kind === "family" ? row.products : [row.product])))
    expect(new Set(drawn.map((p) => p.id))).toEqual(new Set(CATALOG.map((p) => p.id)))
  })

  it("packages of one product are one row, cheapest first — whatever order the catalog gave them", () => {
    expect(byId(CATALOG).optional).toEqual([
      "Süni intellekt: yazışmalara cavab [ai1, ai3, ai5]",
      "Süni intellekt: zənglərə cavab [call03, call1, call3]",
      "Süni intellekt: zənglərin təhlili",
      "WhatsApp: cavab mesajı",
      // What is paid once stands after what is paid every month.
      "1C inteqrasiyası",
      "Məlumatların köçürülməsi",
      "Visitor Analytics: implementasiya",
    ])
  })

  it("a block's own rows go by name, numbers as numbers", () => {
    expect(byId(CATALOG).month).toEqual(["Nümunə CRM", "Omni-Channel", "Visitor Analytics"])
    expect(byId([product("b", "Paket 10", 1, { billingPeriod: "month" }), product("a", "Paket 2", 1, { billingPeriod: "month" })]).month).toEqual(["Paket 2", "Paket 10"])
  })

  it("in a deal the options stand with the rest, by how they are paid", () => {
    const layout = laidOut(CATALOG, false)
    expect(layout.groups.map((group) => [group.id, group.count])).toEqual([["month", 11], ["year", 1], ["once", 5]])
    expect(byId(CATALOG, false).month).toContain("Süni intellekt: yazışmalara cavab [ai1, ai3, ai5]")
  })
})

describe("what counts as packages of one product", () => {
  const month = { billingPeriod: "month", unit: "paket" } as const

  it("the name before the long dash, shared by at least two products of the block", () => {
    expect(packageOf("Paket — 1 000 mesaj")).toEqual({ family: "Paket", label: "1 000 mesaj" })
    expect(packageOf("Omni-Channel")).toBeNull()
    expect(packageOf(" — yalnız tire")).toBeNull()
    // One product with a dash in its name is a row like any other.
    expect(byId([product("a", "Analitika — abunə", 20, month)]).month).toEqual(["Analitika — abunə"])
  })

  it("not products priced in different ways: another unit, period, currency, price by quantity or by agreement", () => {
    const two = (second: Partial<PickerProduct>) =>
      byId([product("a", "Paket — kiçik", 10, month), product("b", "Paket — böyük", 20, { ...month, ...second })]).month
    expect(two({})).toEqual(["Paket [a, b]"])
    expect(two({ unit: "ədəd" })).toEqual(["Paket — böyük", "Paket — kiçik"])
    expect(two({ currency: "USD" })).toEqual(["Paket — böyük", "Paket — kiçik"])
    expect(two({ priceMode: "tiered", priceTiers: [{ from: 1, price: 20 }, { from: 5, price: 15 }] })).toEqual(["Paket — böyük", "Paket — kiçik"])
    // Paid once and paid monthly are different blocks, so they never meet in a row.
    expect(byId([product("a", "Paket — kiçik", 10, month), product("b", "Paket — quraşdırma", 20, { billingPeriod: "once", unit: "paket" })]))
      .toEqual({ month: ["Paket — kiçik"], once: ["Paket — quraşdırma"] })
  })
})

describe("a catalog longer than the list draws", () => {
  const many = Array.from({ length: 130 }, (_, i) => product(`p${i}`, `Məhsul ${i + 1}`, i + 1, { billingPeriod: i % 2 ? "month" : "once" }))

  it("draws the first sixty and says how many are left to find by typing", () => {
    const layout = laidOut(many)
    expect(layout.total).toBe(130)
    expect(layout.shown).toBe(60)
    // The blocks' counts are of everything found, not of what was drawn.
    expect(layout.groups.map((group) => [group.id, group.count, group.rows.length])).toEqual([["month", 65, 60], ["once", 65, 0]])
  })

  it("a family the limit cuts keeps its name", () => {
    const layout = laidOut([product("a", "Paket — 1", 1, { billingPeriod: "month" }), product("b", "Paket — 2", 2, { billingPeriod: "month" }), product("c", "Paket — 3", 3, { billingPeriod: "month" })], true, 2)
    expect(layout.groups[0].rows.map(rowTitle)).toEqual(["Paket [a, b]"])
    expect(layout.shown).toBe(2)
  })
})

describe("typing finds a product", () => {
  it("without Azerbaijani letters and whatever the case: «suni» is «Süni», «ISTIFADECI» is «İstifadəçi»", () => {
    expect(foldForSearch("Süni İntellekt ŞƏKİ ÇAĞRI")).toBe("suni intellekt seki cagri")
    expect(matchesPickerQuery({ name: "Süni intellekt: zənglərin təhlili" }, "suni")).toBe(true)
    expect(matchesPickerQuery({ name: "İstifadəçi lisenziyası" }, "ISTIFADECI")).toBe(true)
    expect(matchesPickerQuery({ name: "Omni-Channel" }, "  ")).toBe(true)
    expect(matchesPickerQuery({ name: "Omni-Channel" }, "crm")).toBe(false)
  })

  it("by its article too", () => {
    expect(matchesPickerQuery({ name: "Köhnə məhsul", sku: "SD-001" }, "sd-0")).toBe(true)
    expect(matchesPickerQuery({ name: "Köhnə məhsul", sku: null }, "sd-0")).toBe(false)
  })

  it("and the typed text is marked where it stands in the name as written", () => {
    const marked = (text: string, query: string) => { const range = highlightRange(text, query); return range ? text.slice(range[0], range[1]) : null }
    expect(marked("Süni intellekt", "suni")).toBe("Süni")
    expect(marked("Zənglərə cavab", "cavab")).toBe("cavab")
    // «İ» lower-cases into two characters; the mark still covers the letters of the name itself.
    expect(marked("Yeni İstifadəçi paketi", "istifadeci")).toBe("İstifadəçi")
    expect(marked("Omni-Channel", "crm")).toBeNull()
    expect(marked("Omni-Channel", "")).toBeNull()
  })
})
