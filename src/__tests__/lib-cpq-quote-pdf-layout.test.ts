/**
 * The quote PDF as the customer reads it (`src/lib/cpq/quote-pdf.ts`), checked
 * on the real PDF bytes: the words and their positions are decoded from the
 * content streams jsPDF writes, not from the calls the renderer makes.
 *
 * Found 2026-11-18 on KP-2026-014 v2 (demo, BOOO.AZ): an Azerbaijani
 * organization's offer said «QUOTE / FROM / FOR / Subtotal / DRAFT», and the
 * quantity and price columns, fixed 20 mm apart, printed «24 180.00 AZN» —
 * one number to the reader.
 */
import { describe, it, expect } from "vitest"
import { inflateSync } from "node:zlib"
import { jsPDF } from "jspdf"
import { generateQuotePdf, layoutQuoteTable, quotePdfLanguage, QUOTE_COLUMN_GAP, QUOTE_PAGE_BOTTOM, QUOTE_ROW_SPLITS_ABOVE, type QuotePdfInput } from "@/lib/cpq/quote-pdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"

/** `page` counts from 1: jsPDF writes one content stream a page, in the pages' order. */
interface Run { text: string; x: number; y: number; size: number; bold: boolean; page: number }

const PT_PER_MM = 72 / 25.4

/** Every text run of the PDF with its position (pt) and font size. */
function pdfRuns(bytes: Uint8Array): Run[] {
  const source = Buffer.from(bytes).toString("latin1")
  const streams: string[] = []
  const objects = new Map<string, string>()
  for (const match of source.matchAll(/(\d+) 0 obj\b([\s\S]*?)endobj/g)) {
    const body = match[2]
    objects.set(match[1], body)
    const start = body.indexOf("stream\n")
    if (start < 0) continue
    const end = body.lastIndexOf("\nendstream")
    const buffer = Buffer.from(body.slice(start + 7, end), "latin1")
    streams.push(/\/FlateDecode/.test(body.slice(0, start)) ? inflateSync(buffer).toString("latin1") : buffer.toString("latin1"))
  }
  const map = new Map<string, string>()
  for (const stream of streams.filter((value) => value.includes("beginbfchar"))) {
    for (const block of stream.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const pair of block[1].matchAll(/<([a-f\d]+)>\s*<([a-f\d]+)>/gi)) {
        map.set(pair[1].toLowerCase(), pair[2].match(/.{4}/g)!.map((unit) => String.fromCharCode(parseInt(unit, 16))).join(""))
      }
    }
  }
  // Both weights are written as /BaseFont /DejaVuSans; `registerUnicodeFont`
  // adds regular first and bold second, and jsPDF numbers resources in that
  // order — so the later DejaVuSans resource is the bold one.
  const dejaVu = [...source.matchAll(/\/(F(\d+)) (\d+) 0 R/g)]
    .filter((ref) => /\/BaseFont \/DejaVuSans\b/.test(objects.get(ref[3]) ?? ""))
    .sort((a, b) => Number(a[2]) - Number(b[2]))
  const boldFonts = new Set(dejaVu.length >= 2 ? [dejaVu[dejaVu.length - 1][1]] : [])
  const decode = (hex: string) => (hex.match(/.{4}/g) ?? []).map((unit) => map.get(unit.toLowerCase()) ?? "?").join("")
  const runs: Run[] = []
  let page = 0
  for (const stream of streams) {
    const before = runs.length
    for (const block of stream.matchAll(/BT([\s\S]*?)ET/g)) {
      let size = 0
      let bold = false
      let leading = 0
      let x = 0
      let y = 0
      for (const op of block[1].matchAll(/\/(F\d+) ([\d.]+) Tf|([\d.]+) TL|(-?[\d.]+) (-?[\d.]+) Td|T\*|<([a-f\d]+)>\s*Tj/gi)) {
        if (op[1]) { bold = boldFonts.has(op[1]); size = Number(op[2]) }
        else if (op[3]) leading = Number(op[3])
        else if (op[4]) { x += Number(op[4]); y += Number(op[5]) }
        else if (op[0] === "T*") y -= leading
        else if (op[6]) runs.push({ text: decode(op[6]), x, y, size, bold, page: page + 1 })
      }
    }
    if (runs.length > before) page += 1
  }
  return runs
}

const measureDoc = new jsPDF({ unit: "mm", format: "a4" })
const MEASURE_FONT = registerUnicodeFont(measureDoc)
/** Width in pt, in the weight the run is printed in. */
function widthPt(run: Run): number {
  measureDoc.setFont(MEASURE_FONT, run.bold ? "bold" : "normal")
  measureDoc.setFontSize(run.size)
  return measureDoc.getTextWidth(run.text) * PT_PER_MM
}

/** Pairs of runs on one baseline whose boxes come closer than `minGapMm`. */
function crowded(runs: Run[], minGapMm: number): string[] {
  const rows = new Map<number, Run[]>()
  for (const run of runs) {
    const key = Math.round(run.y * 2)
    rows.set(key, [...(rows.get(key) ?? []), run])
  }
  const problems: string[] = []
  for (const row of rows.values()) {
    const sorted = [...row].sort((a, b) => a.x - b.x)
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = (sorted[i].x - (sorted[i - 1].x + widthPt(sorted[i - 1]))) / PT_PER_MM
      if (gap < minGapMm) problems.push(`«${sorted[i - 1].text}» → «${sorted[i].text}»: ${gap.toFixed(1)} mm`)
    }
  }
  return problems
}

function quote(overrides: Partial<QuotePdfInput["quote"]> = {}): QuotePdfInput["quote"] {
  return {
    quoteNumber: "KP-2026-014",
    version: 2,
    status: "draft",
    validUntil: new Date("2026-11-30T00:00:00Z"),
    currency: "AZN",
    subtotal: "4320",
    discountAmount: "0",
    discountPct: null,
    totalAmount: "4320",
    notes: null,
    customerName: "Azər Mebel MMC",
    createdAt: new Date("2026-11-18T00:00:00Z"),
    sentAt: null,
    acceptedAt: null,
    deal: null,
    lineItems: [
      { productName: "Ofis stulu", description: null, quantity: "24", unitPrice: "180", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "4320", sortOrder: 0 },
    ],
    ...overrides,
  }
}

const organization = { name: "BOOO.AZ", logo: null, branding: null }

function render(lang: string | null, q = quote()) {
  return pdfRuns(generateQuotePdf({ lang, quote: q, organization }))
}

describe("quote PDF language", () => {
  it("Azerbaijani: every label in Azerbaijani, none of the English ones left", () => {
    const runs = render("az")
    const texts = runs.map((r) => r.text)
    // The decoder tells the weights apart (the gap checks below rely on it).
    expect(runs.find((r) => r.text === "CƏMİ")?.bold).toBe(true)
    expect(runs.find((r) => r.text === "Ofis stulu")?.bold).toBe(true)
    expect(runs.find((r) => r.text === "24")?.bold).toBe(false)
    for (const word of ["KOMMERSİYA TƏKLİFİ", "TƏKLİF EDƏN", "MÜŞTƏRİ", "Mal / xidmət", "Miqdar", "Qiymət, AZN", "Məbləğ, AZN", "Ara cəm", "CƏMİ"]) {
      expect(texts).toContain(word)
    }
    expect(texts.some((t) => t.startsWith("Tarix: 18.11.2026"))).toBe(true)
    expect(texts.some((t) => t.startsWith("Etibarlılıq müddəti: 30.11.2026"))).toBe(true)
    expect(texts.some((t) => t.includes("versiya 2"))).toBe(true)
    const english = /\b(QUOTE|FROM|FOR|ITEM|QTY|PRICE|DISC|TOTAL|Subtotal|DRAFT|Issued|Valid until|Generated)\b/
    expect(texts.filter((t) => english.test(t))).toEqual([])
  })

  it("Russian and English speak their own words", () => {
    const ru = render("ru").map((r) => r.text)
    for (const word of ["КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ", "Товар / услуга", "Кол-во", "Цена, AZN", "Подытог", "ИТОГО"]) expect(ru).toContain(word)
    const en = render("en").map((r) => r.text)
    for (const word of ["QUOTE", "FROM", "FOR", "Qty", "Price, AZN", "Subtotal", "TOTAL"]) expect(en).toContain(word)
  })

  // Owner 2026-12-05: a draft is the copy the manager sends — «ЧЕРНОВИК» on it made it unsendable.
  it("draft, sent and viewed print no status; a decided quote says how it was decided", () => {
    for (const status of ["draft", "sent", "viewed"]) {
      const texts = render("ru", quote({ status })).map((r) => r.text)
      for (const word of ["ЧЕРНОВИК", "ОТПРАВЛЕНО", "ПРОСМОТРЕНО"]) expect(texts, status).not.toContain(word)
    }
    expect(render("az", quote({ status: "accepted" })).map((r) => r.text)).toContain("QƏBUL EDİLİB")
  })

  it("the seller's requisites and the manager stand under its name", () => {
    const settings = { invoice: { companyName: "Fanum MMC", companyVoen: "1234567890", companyAddress: "Bakı, Nizami küç. 10", companyPhone: "+994 12 555 00 00", companyEmail: "info@fanum.az" } }
    const runs = pdfRuns(generateQuotePdf({ lang: "az", quote: quote({ creator: { name: "Rəşad", email: "r@fanum.az" } }), organization: { ...organization, settings } }))
    const texts = runs.map((r) => r.text)
    for (const line of ["Fanum MMC", "VÖEN 1234567890", "Bakı, Nizami küç. 10", "+994 12 555 00 00 · info@fanum.az", "Menecer: Rəşad, r@fanum.az"]) expect(texts, line).toContain(line)
    expect(texts).not.toContain("BOOO.AZ")
    expect(crowded(runs, 2.5)).toEqual([])
  })

  it("the deal line of the buyer is in the PDF's language", () => {
    const texts = render("az", quote({ customerName: null, deal: { name: "Ofis mebeli", company: { name: "Azər Mebel" } } })).map((r) => r.text)
    expect(texts).toContain("Sövdələşmə: Ofis mebeli")
  })

  it("language: ?lang, then the organization's customer language, then the CRM's own, then az", () => {
    expect(quotePdfLanguage({ query: "en", organizationSettings: { language: "ru" }, uiLocale: "az" })).toBe("en")
    expect(quotePdfLanguage({ query: "xx", organizationSettings: { language: "ru" }, uiLocale: "az" })).toBe("ru")
    expect(quotePdfLanguage({ organizationSettings: { locale: "en" }, uiLocale: "az" })).toBe("en")
    expect(quotePdfLanguage({ organizationSettings: {}, uiLocale: "ru" })).toBe("ru")
    expect(quotePdfLanguage({ organizationSettings: null })).toBe("az")
  })
})

describe("quote PDF table", () => {
  it("quantity and price are separate numbers, the currency only in the header", () => {
    const runs = render("az")
    const texts = runs.map((r) => r.text)
    expect(texts).toContain("24")
    expect(texts).toContain("180,00")
    expect(texts).not.toContain("180,00 AZN")
    // A number grouped by spaces is one number («4 320,00»); two numbers never share a text run.
    const grouped = /^-?\d{1,3}( \d{3})+(,\d+)?( AZN)?$/
    expect(texts.filter((t) => /\d\s+\d/.test(t) && !grouped.test(t) && !/\d{2}\.\d{2}\.\d{4}/.test(t) && !t.includes("/"))).toEqual([])
    const qty = runs.find((r) => r.text === "24")!
    const price = runs.find((r) => r.text === "180,00")!
    expect((price.x - (qty.x + widthPt(qty))) / PT_PER_MM).toBeGreaterThanOrEqual(QUOTE_COLUMN_GAP - 1)
  })

  it("long numbers, a discount column and long names: nothing on a line comes closer than 2.5 mm", () => {
    const lineItems = [
      { productName: "Ofis stulu", description: null, quantity: "24", unitPrice: "180", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "4320", sortOrder: 0 },
      {
        productName: "Konfrans zalı üçün dəri üzlüklü, hündürlüyü tənzimlənən, beş təkərli ergonomik rəhbər kreslosu (qara, İtaliya istehsalı)",
        description: "Çatdırılma və quraşdırma qiymətə daxildir; zəmanət 36 ay, servis Bakı daxilində pulsuzdur.",
        quantity: "125000.5",
        unitPrice: "9876543.21",
        lineDiscountAmount: "1234567.89",
        lineDiscountPct: null,
        lineTotal: "1234567890123.45",
        sortOrder: 1,
      },
    ]
    const runs = render("ru", quote({ lineItems, subtotal: "1234567890123.45", totalAmount: "1234567890123.45" }))
    const texts = runs.map((r) => r.text)
    expect(texts).toContain("Скидка, AZN")
    expect(texts).toContain("125 000,5")
    expect(texts).toContain("9 876 543,21")
    expect(crowded(runs, 2.5)).toEqual([])
    // The long name wrapped instead of running under the numbers.
    expect(runs.filter((r) => r.text.startsWith("Konfrans") || r.text.includes("kreslosu")).length).toBeGreaterThanOrEqual(1)
    const qty = runs.find((r) => r.text === "125 000,5")!
    for (const run of runs.filter((r) => /Konfrans|ergonomik|kreslosu|İtaliya|istehsalı/.test(r.text))) {
      expect((run.x + widthPt(run)) / PT_PER_MM).toBeLessThan(qty.x / PT_PER_MM)
    }
    // Every text stays on the page.
    for (const run of runs) expect((run.x + widthPt(run)) / PT_PER_MM, run.text).toBeLessThanOrEqual(210 - 10)
  })

  it("every language and every quote of the example: no crowded line anywhere", () => {
    for (const lang of ["az", "ru", "en"]) expect(crowded(render(lang), 2.5), lang).toEqual([])
  })

  it("layout: each numeric column fits its widest value, neighbours keep the gap, the item column gets the rest", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" })
    const font = registerUnicodeFont(doc)
    const values = ["999,999,999.99", "1.00"]
    const layout = layoutQuoteTable(doc, font, {
      left: 14,
      right: 196,
      rowCount: 2,
      noHeader: "№",
      columns: [
        { key: "qty", header: "Miqdar", values: ["1,000,000", "2"] },
        { key: "price", header: "Qiymət, AZN", values },
        { key: "discount", header: "Endirim, AZN", values },
        { key: "total", header: "Məbləğ, AZN", values, boldValues: true },
      ],
    })
    expect(layout.item.width).toBeGreaterThanOrEqual(55)
    for (let i = 1; i < layout.columns.length; i += 1) {
      const leftEdge = layout.columns[i].right - layout.columns[i].width
      expect(leftEdge - layout.columns[i - 1].right).toBeGreaterThanOrEqual(QUOTE_COLUMN_GAP - 1e-9)
    }
    expect(layout.columns[0].right - layout.columns[0].width - (layout.item.left + layout.item.width)).toBeGreaterThanOrEqual(QUOTE_COLUMN_GAP - 1e-9)
    doc.setFont(font, "bold")
    doc.setFontSize(layout.fontSize)
    expect(layout.columns[3].width).toBeGreaterThanOrEqual(doc.getTextWidth("999,999,999.99") - 1e-9)
  })
})

/**
 * The quote the owner could not write (2026-12-05): 8 cameras a month at a price that depends on
 * how many there are, one setup, 1C «by agreement». Until that day the PDF had one table and one
 * «TOTAL», so 160 a month and 150 once read as 310.
 */
describe("quote PDF in blocks", () => {
  const CAMERA = [{ from: 1, price: 25 }, { from: 6, price: 20 }, { from: 21, price: 15 }]
  const offer = (overrides: Partial<QuotePdfInput["quote"]> = {}) =>
    quote({
      subtotal: "310",
      totalAmount: "2442.60",
      vatPct: "18",
      termMonths: 12,
      trialDays: 14,
      lineItems: [
        { productName: "Quraşdırma və sazlama", description: null, quantity: "1", unitPrice: "150", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "150", sortOrder: 0, billingPeriod: "once", unit: "filial" },
        { productName: "Visitor Analytics", description: "Mövcud kameralarda işləyir.", quantity: "8", unitPrice: "20", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "160", sortOrder: 1, billingPeriod: "month", unit: "kamera", priceTiers: CAMERA },
        { productName: "1C inteqrasiyası", description: null, quantity: "1", unitPrice: "0", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "0", sortOrder: 2, billingPeriod: "once", optional: true, priceOnRequest: true },
      ],
      ...overrides,
    })

  it("the sum over the term is printed only on a quote the seller ticked it on (2026-12-11)", () => {
    const shown = render("ru", offer({ showTermTotal: true })).map((r) => r.text)
    expect(shown).toContain("За 12 мес.")
    expect(shown).toContain("2 442,60 AZN")
  })

  it("prints each way of paying as its own block with its own total, and never the sum of the two", () => {
    const runs = render("ru", offer())
    const texts = runs.map((r) => r.text)
    for (const word of ["Каждый месяц", "Один раз", "По вашему желанию", "в итог не входит", "по договорённости", "Итого в месяц", "Итого один раз", "НДС 18%"]) {
      expect(texts, word).toContain(word)
    }
    // 160 + 18 % and 150 + 18 %, side by side; 12 months of one plus the other once.
    expect(texts).toContain("188,80 AZN")
    expect(texts).toContain("177,00 AZN")
    // No sum over the term (owner 2026-12-11: «годовая сумма пугает»).
    expect(texts.filter((t) => /2 442,60|За 12 мес\.|12 ay üçün/.test(t))).toEqual([])
    // 310 (= 160 + 150) and its VAT-ed 365.80 are sums nobody pays.
    expect(texts.filter((t) => /\b310,00\b|365,80/.test(t))).toEqual([])
    expect(texts).not.toContain("ИТОГО")
    // The monthly block stands above the one-time one, whatever order the lines were saved in.
    // The same words label the sums at the top; the blocks' own titles are the larger ones.
    const monthly = runs.find((r) => r.text === "Каждый месяц" && r.size > 12)!
    const once = runs.find((r) => r.text === "Один раз" && r.size === monthly.size)!
    const optional = runs.find((r) => r.text === "По вашему желанию")!
    expect(monthly.y).toBeGreaterThan(once.y)
    expect(once.y).toBeGreaterThan(optional.y)
  })

  it("says whether VAT is charged: added on top for a company, not charged for a private person (owner 2026-12-09, 2026-12-13)", () => {
    const words = (lang: string, q: QuotePdfInput["quote"]) => render(lang, q).map((r) => r.text).join(" ")
    const onTop = words("ru", offer())
    expect(onTop).toContain("Цены указаны без НДС. НДС 18% начислен отдельной строкой и входит в итог.")
    expect(onTop).not.toContain("НДС не начисляется.")
    expect(words("az", offer())).toContain("Qiymətlər ƏDV-siz göstərilib. ƏDV 18% ayrıca sətirdə hesablanıb və cəmə daxildir.")
    const inside = words("ru", offer({ vatPct: "0" }))
    expect(inside).toContain("НДС не начисляется.")
    expect(inside).not.toContain("без НДС")
    expect(words("az", offer({ vatPct: null }))).toContain("ƏDV tətbiq edilmir.")
    expect(words("en", offer({ vatPct: "0" }))).toContain("VAT is not charged.")
  })

  it("names the unit in a column of its own and prints the price scale under a stepped line", () => {
    const runs = render("az", offer())
    const texts = runs.map((r) => r.text)
    expect(texts).toContain("Vahid")
    // The unit and the quantity of one line stand on one baseline, the unit to the left.
    const unit = runs.find((r) => r.text === "kamera")!
    const qty = runs.find((r) => r.text === "8" && Math.abs(r.y - unit.y) < 0.5)!
    expect(unit.x + widthPt(unit)).toBeLessThan(qty.x)
    expect(texts).toContain("filial")
    // The scale wraps where the item column ends; read together it is whole.
    const scaleStart = texts.findIndex((t) => t.startsWith("Miqdara görə qiymət:"))
    expect(texts.slice(scaleStart, scaleStart + 3).join(" ")).toContain("Miqdara görə qiymət: 1-5: 25,00; 6-20: 20,00; 21+: 15,00")
    expect(texts).toContain("İlk 14 gün pulsuzdur.")
    expect(texts).toContain("razılaşma ilə")
    // The line by agreement has no price to print: no «0,00» anywhere in the document.
    expect(texts.filter((t) => t === "0,00")).toEqual([])
  })

  it("shows a block's discount before its VAT", () => {
    const texts = render("en", offer({ monthlyDiscountPct: "10" })).map((r) => r.text)
    expect(texts).toContain("Discount (10.00%)")
    expect(texts).toContain("-16.00 AZN")
    // (160 − 16) × 1.18
    expect(texts).toContain("169.92 AZN")
  })

  it("the optional block's discount lowers each option's amount, says so under the options, and moves no total (2026-12-07)", () => {
    const options = offer({
      optionalDiscountPct: "10",
      lineItems: [
        ...offer().lineItems,
        { productName: "1C inteqrasiyası (filial)", description: null, quantity: "1", unitPrice: "250", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "250", sortOrder: 3, billingPeriod: "once", unit: "filial", optional: true },
        { productName: "İmplementasiya Visitor analytics", description: null, quantity: "30", unitPrice: "150", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "4500", sortOrder: 4, billingPeriod: "once", unit: "filial", optional: true },
      ],
    })
    const runs = render("az", options)
    const texts = runs.map((r) => r.text)
    // quantity × price − discount = amount on each option's row: 250 − 25 = 225; 4 500 − 450 = 4 050.
    expect(texts).toContain("Endirim, AZN")
    for (const value of ["25,00", "225,00", "450,00", "4 050,00"]) expect(texts, value).toContain(value)
    expect(texts).not.toContain("4 500,00")
    expect(texts).toContain("Endirim 10.00% — məbləğlərdə nəzərə alınıb")
    // The blocks that are paid are as they were.
    expect(texts).toContain("188,80 AZN")
    expect(texts).toContain("177,00 AZN")
    // No sum over the term (owner 2026-12-11: «годовая сумма пугает»).
    expect(texts.filter((t) => /2 442,60|За 12 мес\.|12 ay üçün/.test(t))).toEqual([])
    // «By agreement» has no price, and gets no discount: nothing but its words on its row.
    const byAgreement = runs.find((r) => r.text === "razılaşma ilə")!
    expect(runs.filter((r) => Math.abs(r.y - byAgreement.y) < 0.5).map((r) => r.text)).toEqual(["1", "1C inteqrasiyası", "razılaşma ilə"])
    for (const lang of ["az", "ru", "en"]) {
      const all = render(lang, options)
      expect(crowded(all, 2), lang).toEqual([])
      for (const run of all) expect((run.x + widthPt(run)) / PT_PER_MM, `${lang}: ${run.text}`).toBeLessThanOrEqual(210 - 10)
    }
  })

  it("does not multiply by a term the quote does not name", () => {
    const texts = render("ru", offer({ termMonths: null })).map((r) => r.text)
    expect(texts.filter((t) => t.startsWith("За "))).toEqual([])
    expect(texts).toContain("188,80 AZN")
  })

  it("in every language nothing on a line is crowded and nothing leaves the page", () => {
    for (const lang of ["az", "ru", "en"]) {
      const runs = render(lang, offer({ monthlyDiscountPct: "10", discountAmount: "25" }))
      expect(crowded(runs, 2), lang).toEqual([])
      for (const run of runs) expect((run.x + widthPt(run)) / PT_PER_MM, `${lang}: ${run.text}`).toBeLessThanOrEqual(210 - 10)
    }
  })

  it("a quote of one-time lines only prints as it always did: one table, one total", () => {
    const runs = render("ru", quote({ discountPct: "10", discountAmount: "0" }))
    const texts = runs.map((r) => r.text)
    expect(texts).toContain("ИТОГО")
    expect(texts).toContain("Подытог")
    expect(texts).toContain("3 888,00 AZN")
    expect(texts).not.toContain("Один раз")
    // No line names a unit — no column for it.
    expect(texts).not.toContain("Ед.")
  })
})

/**
 * Owner 2026-12-21, on KP-2026-006: «что за ужасное оформление… чтоб таких косяков не было с переходом
 * страниц». Page 1 ended with the title «İstəyinizə görə» and its table header with no row under them,
 * the description stood in a narrow strip beside an empty half of the page, and the note had the third
 * page to itself.
 */
describe("quote PDF: the look and the page breaks", () => {
  const mm = (run: Run) => 297 - run.y / PT_PER_MM
  const bullets = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `• ${prefix}-${String(i + 1).padStart(2, "0")} modul`).join("\n")
  const option = (k: number) => ({
    productName: `Seçim ${k}`,
    description: bullets(`S${k}`, 4),
    quantity: "1",
    unitPrice: String(50 * k),
    lineDiscountAmount: "0",
    lineDiscountPct: null,
    lineTotal: String(50 * k),
    sortOrder: k,
    billingPeriod: "month",
    unit: "paket",
    optional: true,
  })
  /** The owner's quote in shape: one monthly line with a long list under it, options, a note. */
  const proposal = (listed: number, overrides: Partial<QuotePdfInput["quote"]> = {}) =>
    quote({
      version: 1,
      subtotal: "400",
      totalAmount: "4800",
      notes: "Birinci qeyd sətri.\nİkinci qeyd sətri.\nÜçüncü qeyd sətri.",
      lineItems: [
        { productName: "LeadDrive CRM", description: listed > 0 ? bullets("M", listed) : null, quantity: "5", unitPrice: "80", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "400", sortOrder: 0, billingPeriod: "month", unit: "istifadəçi" },
        ...[1, 2, 3, 4, 5, 6].map(option),
      ],
      ...overrides,
    })
  const isFooter = (run: Run) => mm(run) > QUOTE_PAGE_BOTTOM + 5

  it("what the customer pays stands at the top, above the first table; the term's sum is not there unless asked", () => {
    const runs = render("az", proposal(6))
    const price = runs.find((r) => r.text === "400,00 AZN" && r.size >= 14)!
    const firstHeader = runs.find((r) => r.text === "Mal / xidmət")!
    expect(price.page).toBe(1)
    expect(price.y).toBeGreaterThan(firstHeader.y)
    // Beside the one sum: what it does not say by itself.
    const vat = runs.find((r) => r.text === "ƏDV tətbiq edilmir.")!
    expect(Math.abs(mm(vat) - mm(price))).toBeLessThan(10)
    expect(vat.x).toBeGreaterThan(price.x + widthPt(price))
    expect(runs.map((r) => r.text).filter((t) => /4 800,00|12 ay üçün/.test(t))).toEqual([])
  })

  it("a description runs the width of the table, a bullet's second line hangs under its words", () => {
    const long = "• Omni-Channel: WhatsApp, Instagram, Facebook Messenger və Telegram mesajları bir pəncərədə toplanır. Hər yazışmanın cavabdehi olur, cavabsız qalan mesajlar görünür."
    const runs = render("az", proposal(0, { lineItems: [{ ...proposal(0).lineItems[0], description: `Bir sistemdə hər şey.\n${long}` }] }))
    const amountHeader = runs.find((r) => r.text === "Məbləğ, AZN")!
    const unitHeader = runs.find((r) => r.text === "Vahid")!
    const first = runs.find((r) => r.text.startsWith("Omni-Channel"))!
    const second = runs.find((r) => r.page === first.page && r.x === first.x && r.y < first.y && r.y > first.y - 12)!
    // Past the item column, under the numbers' columns — and still inside the table.
    expect(first.x + widthPt(first)).toBeGreaterThan(unitHeader.x)
    expect(first.x + widthPt(first)).toBeLessThanOrEqual(amountHeader.x + widthPt(amountHeader) + 0.5)
    const bullet = runs.find((r) => r.text === "•" && Math.abs(r.y - first.y) < 0.5)!
    expect(bullet.x).toBeLessThan(first.x)
    expect(second.text.length).toBeGreaterThan(3)
    expect(runs.filter((r) => r.text === "•")).toHaveLength(1)
    // The paragraph before the list starts where the bullet does.
    expect(runs.find((r) => r.text === "Bir sistemdə hər şey.")!.x).toBeCloseTo(bullet.x, 1)
  })

  it("a line without a discount leaves its discount cell empty", () => {
    const lineItems = [
      { productName: "Endirimli", description: null, quantity: "1", unitPrice: "100", lineDiscountAmount: "10", lineDiscountPct: null, lineTotal: "90", sortOrder: 0 },
      { productName: "Endirimsiz", description: null, quantity: "1", unitPrice: "200", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "200", sortOrder: 1 },
    ]
    const runs = render("az", quote({ lineItems, subtotal: "290", totalAmount: "290" }))
    const plainRow = runs.find((r) => r.text === "Endirimsiz")!
    expect(runs.filter((r) => Math.abs(r.y - plainRow.y) < 0.5).map((r) => r.text)).toEqual(["2", "Endirimsiz", "1", "200,00", "200,00"])
    expect(runs.map((r) => r.text)).toContain("10,00")
    expect(runs.map((r) => r.text)).not.toContain("0,00")
  })

  // The first row's list grows a line at a time, so every edge of every page passes under every
  // part of the document: a title, a header, a row, a total, the note.
  it("nothing is left alone at a page's edge, whatever the length of the text", () => {
    const seen = { pages: new Set<number>(), splitRows: 0, movedTotals: 0 }
    for (let listed = 0; listed <= 75; listed += 1) {
      const runs = render("az", proposal(listed))
      const at = `listed ${listed}`
      const body = runs.filter((r) => !isFooter(r))
      seen.pages.add(Math.max(...runs.map((r) => r.page)))
      // Nothing of the document stands in the footer's room, and nothing leaves the page.
      for (const run of body) expect(mm(run), `${at}: «${run.text}»`).toBeLessThanOrEqual(QUOTE_PAGE_BOTTOM + 0.5)
      for (const run of runs) expect((run.x + widthPt(run)) / PT_PER_MM, `${at}: «${run.text}»`).toBeLessThanOrEqual(210 - 10)
      const under = (run: Run) => body.filter((r) => r.page === run.page && r.y < run.y - 1)
      const over = (run: Run) => body.filter((r) => r.page === run.page && r.y > run.y + 1)

      // A table header always has a row, or the rest of one, under it.
      const headers = body.filter((r) => r.text === "Mal / xidmət")
      for (const header of headers) {
        const below = under(header)
        expect(below.length, `${at}: header alone on page ${header.page}`).toBeGreaterThan(0)
        expect(below.some((r) => /^(LeadDrive CRM|Seçim \d)/.test(r.text)), `${at}: no row under the header on page ${header.page}`).toBe(true)
      }
      // A block's title has its table right under it.
      for (const title of body.filter((r) => r.size > 12 && (r.text === "Hər ay" || r.text === "İstəyinizə görə"))) {
        const header = headers.find((r) => r.page === title.page && r.y < title.y)
        expect(header, `${at}: «${title.text}» without its table`).toBeTruthy()
        expect((title.y - header!.y) / PT_PER_MM, `${at}: «${title.text}»`).toBeLessThan(12)
      }
      // The block's total stays with the end of its last row.
      const total = body.find((r) => r.text === "Aylıq cəmi")!
      const listEnd = body.filter((r) => /^M-\d\d modul$/.test(r.text)).at(-1) ?? body.find((r) => r.text === "LeadDrive CRM")!
      expect(total.page, `${at}: the total left its row`).toBe(listEnd.page)
      expect(total.y).toBeLessThan(listEnd.y)

      // A short row is whole on one page.
      for (const k of [1, 2, 3, 4, 5, 6]) {
        const parts = body.filter((r) => r.text === `Seçim ${k}` || r.text.startsWith(`S${k}-`))
        expect(parts).toHaveLength(5)
        expect(new Set(parts.map((r) => r.page)).size, `${at}: «Seçim ${k}» cut in two`).toBe(1)
      }
      // The long row, when it goes on over the page: at least two lines on each side, and the next page says whose they are.
      const list = body.filter((r) => /^M-\d\d modul$/.test(r.text))
      expect(list).toHaveLength(listed)
      const listPages = [...new Set(list.map((r) => r.page))]
      if (listPages.length > 1) {
        seen.splitRows += 1
        expect(listed * 3.4, at).toBeGreaterThan(QUOTE_ROW_SPLITS_ABOVE - 10)
        for (const page of listPages) expect(list.filter((r) => r.page === page).length, `${at}: page ${page}`).toBeGreaterThanOrEqual(2)
        const head = body.find((r) => r.text === "LeadDrive CRM")!
        expect(list.filter((r) => r.page === head.page).length, at).toBeGreaterThanOrEqual(3)
        for (const page of listPages.slice(1)) {
          expect(body.some((r) => r.page === page && r.text === "LeadDrive CRM (davamı)"), `${at}: page ${page}`).toBe(true)
        }
      }
      if (total.page !== body.find((r) => r.text === "LeadDrive CRM")!.page) seen.movedTotals += 1

      // The note: its title with its text, never one line alone.
      const label = body.find((r) => r.text === "QEYD")!
      const noteLines = body.filter((r) => /qeyd sətri\.$/.test(r.text))
      expect(noteLines).toHaveLength(3)
      expect(noteLines.filter((r) => r.page === label.page && r.y < label.y).length, `${at}: the note's title alone`).toBeGreaterThanOrEqual(2)
      for (const page of new Set(noteLines.map((r) => r.page))) {
        expect(noteLines.filter((r) => r.page === page).length, `${at}: one line of the note alone`).toBeGreaterThanOrEqual(2)
      }
      // Every page but the first opens with a table header or the note — not with a total or a stray line.
      for (const page of new Set(body.map((r) => r.page))) {
        if (page === 1) continue
        const top = body.filter((r) => r.page === page).sort((a, b) => b.y - a.y)[0]
        expect(["№", "Mal / xidmət", "QEYD", "İstəyinizə görə"].includes(top.text) || /AZN$/.test(top.text) || top.text === "Vahid" || top.text === "Miqdar", `${at}: page ${page} opens with «${top.text}»`).toBe(true)
        expect(over(top)).toHaveLength(0)
      }
    }
    // The sweep did meet what it is for.
    expect(seen.pages.has(2) && seen.pages.has(3)).toBe(true)
    expect(seen.splitRows).toBeGreaterThan(10)
    expect(seen.movedTotals).toBeGreaterThan(3)
  }, 120_000)

  it("the one-time quote keeps its total with its last row too", () => {
    for (let rows = 30; rows <= 44; rows += 1) {
      const lineItems = Array.from({ length: rows }, (_, i) => ({ productName: `Mal ${i + 1}`, description: null, quantity: "1", unitPrice: "10", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "10", sortOrder: i }))
      const runs = render("az", quote({ lineItems, subtotal: String(rows * 10), totalAmount: String(rows * 10), notes: null }))
      const total = runs.find((r) => r.text === "CƏMİ")!
      const last = runs.find((r) => r.text === `Mal ${rows}`)!
      expect(total.page, `rows ${rows}`).toBe(last.page)
      expect(mm(total), `rows ${rows}`).toBeLessThanOrEqual(QUOTE_PAGE_BOTTOM)
    }
  }, 60_000)
})
