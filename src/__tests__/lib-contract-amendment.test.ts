/**
 * An amendment to a signed contract (owner 2026-12-02, mock «Договор после подписи», screen «Доп. соглашение»,
 * «Давай»): what its lines change against the protocol, when it may go for signature, and the words it is signed
 * in. The parties, the contract and the sums are invented.
 */
import { describe, it, expect } from "vitest"
import {
  CHANGE_KIND_VALUES,
  amendmentParagraphs,
  amendmentProblem,
  changeKindValue,
  changeKindsOf,
  lineChanges,
  scheduleInChain,
  type AmendmentLine,
  type AmendmentText,
  type BaseLine,
} from "@/lib/clm/contract-amendment"
import { documentSigningText, documentWords, type DocumentFacts } from "@/lib/clm/contract-documents"
import { generateContractDocumentPdf } from "@/lib/clm/contract-document-pdf"

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

/** A service protocol: set-up once, support every month. */
const base: BaseLine[] = [
  { id: "l1", name: "Sistemin quraşdırılması", unit: "xidmət", quantity: 1, unitPrice: 4800, section: "one_time" },
  { id: "l2", name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, section: "monthly" },
  { id: "l3", name: "Hesabat modulu", unit: "ay", quantity: 1, unitPrice: 150, section: "monthly" },
]

const fromBase = (line: BaseLine): AmendmentLine => ({ name: line.name, unit: line.unit, quantity: line.quantity, unitPrice: line.unitPrice, section: line.section, baseLineId: line.id })

describe("what the lines change", () => {
  it("lines copied from the protocol change nothing", () => {
    expect(lineChanges(base, base.map(fromBase))).toEqual([])
  })

  it("a new price is a change, a line pointing nowhere is added, a protocol line nothing points at is removed — removed last", () => {
    const next: AmendmentLine[] = [
      { ...fromBase(base[0]) },
      { ...fromBase(base[1]), unitPrice: 1120 },
      { name: "Mobil tətbiq", unit: "ay", quantity: 1, unitPrice: 200, section: "monthly", baseLineId: null },
    ]
    const changes = lineChanges(base, next)
    expect(changes.map((c) => c.kind)).toEqual(["changed", "added", "removed"])
    expect(changes[0]).toMatchObject({ before: { unitPrice: 970 }, after: { unitPrice: 1120 } })
    expect(changes[2]).toMatchObject({ before: { name: "Hesabat modulu" } })
  })

  it("two lines pointing at one protocol line — the second is a new line, not a second change of the same one", () => {
    const next = [fromBase(base[0]), fromBase(base[1]), fromBase(base[1]), fromBase(base[2])]
    expect(lineChanges(base, next).map((c) => c.kind)).toEqual(["added"])
  })

  it("a renamed line, another unit or section, a price differing in the fifth decimal — all are changes; trailing spaces are not", () => {
    expect(lineChanges(base, [fromBase(base[0]), { ...fromBase(base[1]), name: "Texniki dəstək  " }, fromBase(base[2])])).toEqual([])
    for (const tweak of [{ name: "Dəstək" }, { unit: "saat" }, { section: "one_time" as const }, { unitPrice: 970.001 }, { quantity: 2 }]) {
      expect(lineChanges(base, [fromBase(base[0]), { ...fromBase(base[1]), ...tweak }, fromBase(base[2])]).map((c) => c.kind)).toEqual(["changed"])
    }
  })
})

describe("several changes in one amendment (owner 2026-12-20)", () => {
  it("are stored in one spelling — lines, term, text in that order — and read back in it", () => {
    expect(changeKindValue(["text", "lines"])).toBe("lines,text")
    expect(changeKindValue(["term", "lines", "text", "term"])).toBe("lines,term,text")
    expect(changeKindValue([])).toBe("text")
    expect(changeKindsOf("term,text")).toEqual(["term", "text"])
    expect(changeKindsOf("lines")).toEqual(["lines"])
    // an amendment written before kept one kind; nothing readable is a clause, as an amendment always was
    expect(changeKindsOf(null)).toEqual(["text"])
    expect(changeKindsOf("price")).toEqual(["text"])
    expect(changeKindsOf(["text", "lines"])).toEqual(["lines", "text"])
  })

  it("every set of one to three changes has exactly one spelling, the one the DB CHECK lists", () => {
    expect([...CHANGE_KIND_VALUES].sort()).toEqual(["lines", "lines,term", "lines,term,text", "lines,text", "term", "term,text", "text"])
    for (const value of CHANGE_KIND_VALUES) expect(changeKindValue(changeKindsOf(value))).toBe(value)
  })
})

describe("when an amendment may go for signature", () => {
  const empty = { validFrom: null, hasBase: false, changes: [], newEndDate: null, contractStart: null, contractEnd: null, clauseText: null }

  it("lines: needs the protocol, the day and at least one change", () => {
    expect(amendmentProblem({ ...empty, changeKind: "lines" })).toBe("NO_BASE_PROTOCOL")
    expect(amendmentProblem({ ...empty, changeKind: "lines", hasBase: true })).toBe("EFFECTIVE_REQUIRED")
    expect(amendmentProblem({ ...empty, changeKind: "lines", hasBase: true, validFrom: d("2027-01-01") })).toBe("NO_CHANGE")
    const changes = lineChanges(base, [fromBase(base[0]), { ...fromBase(base[1]), unitPrice: 1120 }, fromBase(base[2])])
    expect(amendmentProblem({ ...empty, changeKind: "lines", hasBase: true, validFrom: d("2027-01-01"), changes })).toBeNull()
  })

  it("term: a new last day after the start and not the current one", () => {
    const term = { ...empty, changeKind: "term" as const, contractStart: d("2026-10-03"), contractEnd: d("2027-10-02") }
    expect(amendmentProblem(term)).toBe("END_DATE_REQUIRED")
    expect(amendmentProblem({ ...term, newEndDate: d("2026-10-03") })).toBe("END_DATE_BEFORE_START")
    expect(amendmentProblem({ ...term, newEndDate: d("2027-10-02") })).toBe("NO_CHANGE")
    expect(amendmentProblem({ ...term, newEndDate: d("2028-10-02") })).toBeNull()
    // an earlier day is a change too: the parties may shorten the term
    expect(amendmentProblem({ ...term, newEndDate: d("2027-03-31") })).toBeNull()
  })

  it("several changes: each is asked in turn — the prices, then the term, then the clause", () => {
    const changes = lineChanges(base, [fromBase(base[0]), { ...fromBase(base[1]), unitPrice: 1120 }, fromBase(base[2])])
    const all = { ...empty, changeKind: ["text", "term", "lines"] as const, contractStart: d("2026-10-03"), contractEnd: d("2027-10-02") }
    expect(amendmentProblem(all)).toBe("NO_BASE_PROTOCOL")
    const lines = { ...all, hasBase: true, validFrom: d("2027-01-01"), changes }
    expect(amendmentProblem(lines)).toBe("END_DATE_REQUIRED")
    expect(amendmentProblem({ ...lines, newEndDate: d("2028-10-02") })).toBe("CLAUSE_REQUIRED")
    expect(amendmentProblem({ ...lines, newEndDate: d("2028-10-02"), clauseText: "5.2. Ödəniş 10 iş günü ərzində edilir." })).toBeNull()
    // a stored spelling reads the same
    expect(amendmentProblem({ ...lines, changeKind: "lines,term", newEndDate: d("2028-10-02") })).toBeNull()
  })

  it("text: a clause, not blank and not longer than 4000 characters", () => {
    expect(amendmentProblem({ ...empty, changeKind: "text", clauseText: "   " })).toBe("CLAUSE_REQUIRED")
    expect(amendmentProblem({ ...empty, changeKind: "text", clauseText: "x".repeat(4001) })).toBe("CLAUSE_TOO_LONG")
    expect(amendmentProblem({ ...empty, changeKind: "text", clauseText: " 5.2. Ödəniş 10 iş günü ərzində edilir. " })).toBeNull()
  })
})

describe("a schedule up the chain", () => {
  it("a protocol made by an amendment has no schedule of its own — its base's schedule still holds", () => {
    const chain = [
      { id: "p1", stages: 3, madeFrom: null },
      { id: "p2", stages: 0, madeFrom: "p1" },
      { id: "p3", stages: 0, madeFrom: "p2" },
      { id: "q1", stages: 0, madeFrom: null },
    ]
    expect(scheduleInChain(chain, "p3")).toBe(true)
    expect(scheduleInChain(chain, "q1")).toBe(false)
    expect(scheduleInChain(chain, "missing")).toBe(false)
    // a loop in bad data ends
    expect(scheduleInChain([{ id: "a", stages: 0, madeFrom: "b" }, { id: "b", stages: 0, madeFrom: "a" }], "a")).toBe(false)
  })
})

const linesText: AmendmentText = {
  changeKind: "lines",
  validFrom: d("2027-01-01"),
  newEndDate: null,
  clauseText: null,
  baseNumber: 1,
  base,
  lines: [fromBase(base[0]), { ...fromBase(base[1]), unitPrice: 1120 }, { name: "Mobil tətbiq", unit: "ay", quantity: 2, unitPrice: 100, section: "monthly", baseLineId: null }],
  vatRate: 0.18,
  currency: "AZN",
}

describe("the amendment's words", () => {
  it("lines: from which day, each change with what it was, the section totals that move, then «the rest stays»", () => {
    const ru = amendmentParagraphs(linesText, "ru")
    expect(ru).toHaveLength(2)
    expect(ru[0]).toBe(
      [
        "1. С 01.01.2027 строки протокола согласования цен № 1 излагаются в следующей редакции:",
        "— «Texniki dəstək»: 1 ay × 1 120,00 AZN = 1 120,00 AZN (было: 1 ay × 970,00 AZN = 970,00 AZN);",
        "— добавляется: «Mobil tətbiq»: 2 ay × 100,00 AZN = 200,00 AZN;",
        "— исключается: «Hesabat modulu».",
        // the one-time part did not move, so it is not named
        "Итого с НДС 18%, ежемесячные услуги: было 1 321,60 AZN, станет 1 557,60 AZN.",
      ].join("\n"),
    )
    expect(ru[1]).toBe("2. Остальные условия договора остаются без изменений.")
    expect(amendmentParagraphs(linesText, "az")[0]).toContain("01.01.2027 tarixindən 1 nömrəli qiymət razılaşdırma protokolunun")
    expect(amendmentParagraphs(linesText, "az")[1]).toBe("2. Müqavilənin digər şərtləri dəyişməz qalır.")
    expect(amendmentParagraphs(linesText, "en")[0]).toContain("Total incl. VAT 18%, monthly services: was 1 321,60 AZN, becomes 1 557,60 AZN.")
  })

  it("a protocol without sections has one total; a price per unit without a quantity names no amount", () => {
    const flat: BaseLine[] = [{ id: "h", name: "Konsultasiya", unit: "saat", quantity: null, unitPrice: 40 }]
    const text = amendmentParagraphs({ ...linesText, base: flat, lines: [{ ...flat[0], unitPrice: 45, baseLineId: "h" }] }, "en")[0]
    expect(text).toContain("— «Konsultasiya»: 45,00 AZN / saat (was: 40,00 AZN / saat);")
    // no quantity — no amount, no total that moves
    expect(text).not.toContain("Total")
  })

  it("term and text: one paragraph each, then «the rest stays»", () => {
    const term = amendmentParagraphs({ ...linesText, changeKind: "term", newEndDate: d("2028-10-02") }, "ru")
    expect(term).toEqual(["1. Срок действия договора устанавливается до 02.10.2028.", "2. Остальные условия договора остаются без изменений."])
    const clause = amendmentParagraphs({ ...linesText, changeKind: "text", clauseText: "  5.2. Ödəniş 10 iş günü ərzində edilir.  " }, "az")
    expect(clause[0]).toBe("1. 5.2. Ödəniş 10 iş günü ərzində edilir.")
  })

  it("several changes: a numbered paragraph for each, the prices first, then «the rest stays»", () => {
    const all = amendmentParagraphs(
      { ...linesText, changeKind: ["text", "term", "lines"], newEndDate: d("2028-10-02"), clauseText: "5.2. Оплата в течение 10 рабочих дней." },
      "ru",
    )
    expect(all).toHaveLength(4)
    expect(all[0]).toMatch(/^1\. С 01\.01\.2027 строки протокола согласования цен № 1 излагаются в следующей редакции:/)
    expect(all.slice(1)).toEqual([
      "2. Срок действия договора устанавливается до 02.10.2028.",
      "3. 5.2. Оплата в течение 10 рабочих дней.",
      "4. Остальные условия договора остаются без изменений.",
    ])
  })
})

const facts: DocumentFacts = {
  kind: "amendment",
  number: 2,
  documentDate: d("2026-12-15"),
  validFrom: d("2027-01-01"),
  validTo: null,
  contractNumber: "XS/2026-0042",
  contractDate: d("2026-10-03"),
  contractTitle: "Xidmət müqaviləsi",
  our: { name: "Nümunə MMC", director: "A. Məmmədov" },
  counterparty: { name: "Kaspi Logistika MMC", director: null },
  invoiceNumber: null,
  vatRate: 0.18,
}

describe("the text that is signed", () => {
  it("names the agreement, the contract and both sides, and says the paragraphs instead of a table", () => {
    const paragraphs = amendmentParagraphs(linesText, "ru")
    const lines = linesText.lines.map((l) => ({ ...l, productId: l.productId ?? null }))
    const text = documentSigningText(facts, lines, "AZN", "ru", { groups: [], terms: [], paragraphs })
    expect(text).toContain("ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № 2\nк договору № XS/2026-0042 от 03.10.2026")
    expect(text).toContain("«Nümunə MMC» и «Kaspi Logistika MMC» договорились внести в договор № XS/2026-0042")
    expect(text).toContain(paragraphs[0])
    expect(text).toContain("вступает в силу с момента подписания Сторонами")
    // no table: neither numbered lines nor subtotals
    expect(text).not.toMatch(/^1\. Sistemin/m)
    expect(text).not.toContain("Итого без НДС")
    expect(documentWords(facts, "az").title).toBe("ƏLAVƏ RAZILAŞMA № 2")
    expect(documentWords(facts, "en").title).toBe("SUPPLEMENTARY AGREEMENT No. 2")
  })

  it("the PDF prints the paragraphs", () => {
    const paragraphs = amendmentParagraphs(linesText, "az")
    const pdf = generateContractDocumentPdf({ facts, lines: linesText.lines.map((l) => ({ ...l, productId: null })), currency: "AZN", lang: "az", layout: { groups: [], terms: [], paragraphs } })
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-")
    const long = generateContractDocumentPdf({
      facts,
      lines: [],
      currency: "AZN",
      lang: "az",
      layout: { groups: [], terms: [], paragraphs: [`1. ${"Uzun bənd mətni. ".repeat(600)}`, "2. Müqavilənin digər şərtləri dəyişməz qalır."] },
    })
    expect((Buffer.from(long).toString("latin1").match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBeGreaterThan(1)
  })
})
