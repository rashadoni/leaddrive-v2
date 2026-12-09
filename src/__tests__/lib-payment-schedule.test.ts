/**
 * A price protocol in sections and its payment schedule (owner 2026-12-02, mock «Договор после
 * подписи», «Давай»): what a schedule may be, how the one-time part is shared out to the cent,
 * where each share stands, when the monthly invoice is due, and what the protocol's signed text
 * says. The parties and sums are invented.
 */
import { describe, it, expect } from "vitest"
import {
  azOrdinal,
  hasSections,
  addMonths,
  monthDue,
  monthDueAt,
  monthLabel,
  monthsOwed,
  nextBillingDate,
  paymentTermsText,
  protocolLayout,
  scheduleProblem,
  sectionOf,
  sectionTotals,
  stageAmounts,
  stageInvoiceable,
  stageState,
  type StageInput,
} from "@/lib/clm/payment-schedule"
import { documentSigningText, type DocumentFacts, type DocumentLine } from "@/lib/clm/contract-documents"
import { generateContractDocumentPdf } from "@/lib/clm/contract-document-pdf"

const at = (iso: string) => new Date(iso)

/** A service contract like the owner's sample: set-up and integration once, support every month. */
const lines: DocumentLine[] = [
  { productId: null, name: "Sistemin quraşdırılması", unit: "xidmət", quantity: 1, unitPrice: 4800, section: "one_time" },
  { productId: null, name: "İnteqrasiya", unit: "xidmət", quantity: 1, unitPrice: 2200, section: "one_time" },
  { productId: null, name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, section: "monthly" },
]

const stages: StageInput[] = [
  { percent: 50, trigger: "signed", eventText: null },
  { percent: 30, trigger: "event", eventText: "İnteqrasiya başa çatdıqda" },
  { percent: 20, trigger: "act", eventText: null },
]

describe("sections", () => {
  it("a line without a section is one-time — every protocol before sections reads as before", () => {
    expect(sectionOf({ section: null })).toBe("one_time")
    expect(sectionOf({})).toBe("one_time")
    expect(hasSections([{ section: null }, {}])).toBe(false)
    expect(hasSections(lines)).toBe(true)
  })

  it("each section has its own totals with VAT", () => {
    // without a discount the gross is the subtotal and nothing is taken off
    expect(sectionTotals(lines, 0.18)).toEqual({
      one_time: { gross: 7000, discount: 0, discountPct: 0, subtotal: 7000, vatAmount: 1260, totalAmount: 8260 },
      monthly: { gross: 970, discount: 0, discountPct: 0, subtotal: 970, vatAmount: 174.6, totalAmount: 1144.6 },
    })
  })

  it("a section's discount comes off its sum before VAT, and only its own (owner 2026-12-08)", () => {
    expect(sectionTotals(lines, 0.18, { one_time: 10, monthly: 0 })).toEqual({
      one_time: { gross: 7000, discount: 700, discountPct: 10, subtotal: 6300, vatAmount: 1134, totalAmount: 7434 },
      monthly: { gross: 970, discount: 0, discountPct: 0, subtotal: 970, vatAmount: 174.6, totalAmount: 1144.6 },
    })
  })
})

describe("what a schedule may be", () => {
  it("no schedule is fine; a schedule of 50/30/20 with the event named is fine", () => {
    expect(scheduleProblem([], lines)).toBeNull()
    expect(scheduleProblem(stages, lines)).toBeNull()
  })

  it("shares add up to exactly 100 %", () => {
    expect(scheduleProblem(stages.slice(0, 2), lines)).toBe("STAGES_SUM")
    expect(scheduleProblem([...stages, { percent: 0.01, trigger: "signed", eventText: null }], lines)).toBe("STAGES_SUM")
    expect(scheduleProblem([{ percent: 33.33, trigger: "signed", eventText: null }, { percent: 33.33, trigger: "signed", eventText: null }, { percent: 33.34, trigger: "act", eventText: null }], lines)).toBeNull()
  })

  it("a share is above 0, at most 100, in hundredths", () => {
    expect(scheduleProblem([{ percent: 0, trigger: "signed", eventText: null }, { percent: 100, trigger: "act", eventText: null }], lines)).toBe("STAGE_PERCENT")
    expect(scheduleProblem([{ percent: 33.333, trigger: "signed", eventText: null }, { percent: 66.667, trigger: "act", eventText: null }], lines)).toBe("STAGE_PERCENT")
    expect(scheduleProblem([{ percent: 120, trigger: "signed", eventText: null }], lines)).toBe("STAGE_PERCENT")
  })

  it("a share «after an event» names the event", () => {
    expect(scheduleProblem([{ percent: 100, trigger: "event", eventText: "  " }], lines)).toBe("STAGE_EVENT")
  })

  it("at most six shares", () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ percent: i === 6 ? 16 : 14, trigger: "signed" as const, eventText: null }))
    expect(scheduleProblem(seven, lines)).toBe("TOO_MANY_STAGES")
  })

  it("a schedule shares out the one-time part — without one-time lines there is nothing to share", () => {
    expect(scheduleProblem([{ percent: 100, trigger: "signed", eventText: null }], lines.filter((l) => l.section === "monthly"))).toBe("NO_ONE_TIME_LINES")
  })
})

describe("shares of the one-time part", () => {
  it("50/30/20 of 8 260,00", () => {
    expect(stageAmounts(sectionTotals(lines, 0.18).one_time, [50, 30, 20])).toEqual([
      { subtotal: 3500, vatAmount: 630, totalAmount: 4130 },
      { subtotal: 2100, vatAmount: 378, totalAmount: 2478 },
      { subtotal: 1400, vatAmount: 252, totalAmount: 1652 },
    ])
  })

  it("thirds of an odd sum add up to it to the cent: the last share takes what is left", () => {
    const part = { subtotal: 1000.01, vatAmount: 180, totalAmount: 1180.01 }
    const shares = stageAmounts(part, [33.33, 33.33, 33.34])
    const cents = (key: "subtotal" | "vatAmount" | "totalAmount") => shares.reduce((sum, s) => sum + Math.round(s[key] * 100), 0)
    expect(cents("subtotal")).toBe(100001)
    expect(cents("vatAmount")).toBe(18000)
    expect(cents("totalAmount")).toBe(118001)
    expect(shares[0]).toEqual({ subtotal: 333.3, vatAmount: 59.99, totalAmount: 393.29 })
    expect(shares[2]).toEqual({ subtotal: 333.41, vatAmount: 60.02, totalAmount: 393.43 })
  })
})

describe("where a share stands", () => {
  const signed = { protocolSigned: true, signedAct: false }

  it("nothing is invoiced before the protocol is signed", () => {
    expect(stageState({ trigger: "signed", invoice: null }, { protocolSigned: false, signedAct: false })).toBe("needs_signature")
  })

  it("an advance is ready at signing, an event share waits for the event, an act share for a signed act", () => {
    expect(stageState({ trigger: "signed", invoice: null }, signed)).toBe("ready")
    expect(stageState({ trigger: "event", invoice: null }, signed)).toBe("event")
    expect(stageState({ trigger: "act", invoice: null }, signed)).toBe("needs_act")
    expect(stageState({ trigger: "act", invoice: null }, { protocolSigned: true, signedAct: true })).toBe("ready")
  })

  it("an invoice holds the share; a cancelled or refunded one frees it again", () => {
    expect(stageState({ trigger: "signed", invoice: { status: "draft" } }, signed)).toBe("invoiced")
    expect(stageState({ trigger: "signed", invoice: { status: "sent" } }, signed)).toBe("invoiced")
    expect(stageState({ trigger: "signed", invoice: { status: "paid" } }, signed)).toBe("paid")
    expect(stageState({ trigger: "signed", invoice: { status: "cancelled" } }, signed)).toBe("ready")
    expect(stageState({ trigger: "act", invoice: { status: "refunded" } }, signed)).toBe("needs_act")
  })

  it("only a ready share or one whose event happened is invoiced", () => {
    expect(["paid", "invoiced", "ready", "event", "needs_signature", "needs_act"].filter((s) => stageInvoiceable(s as never))).toEqual(["ready", "event"])
  })
})

describe("the monthly invoice", () => {
  it("is due on the protocol's day, once a month", () => {
    expect(monthDue(at("2026-12-04T10:00:00Z"), 5, null)).toBeNull()
    expect(monthDue(at("2026-12-05T00:10:00Z"), 5, null)).toBe("2026-12")
    expect(monthDue(at("2026-12-20T00:10:00Z"), 5, "2026-11")).toBe("2026-12")
    expect(monthDue(at("2026-12-20T00:10:00Z"), 5, "2026-12")).toBeNull()
    expect(monthDue(at("2027-01-05T06:00:00Z"), 5, "2026-12")).toBe("2027-01")
  })

  // Owner 2026-12-07: a month the job missed is invoiced after, as a draft, the way subscription billing backdates.
  it("owes every month of the term it has not invoiced — the ones it missed too — oldest first", () => {
    const owed = (now: string, billingDay: number, billedMonth: string | null, firstDay: string, lastDay: string | null = null) =>
      monthsOwed({ now: at(now), billingDay, billedMonth, firstDay: at(firstDay), lastDay: lastDay ? at(lastDay) : null })
    // signed in September for a term from July: July, August and September at once
    expect(owed("2027-09-20T09:00:00Z", 5, null, "2027-07-01T00:00:00Z")).toEqual(["2027-07", "2027-08", "2027-09"])
    // before September's day: July and August only
    expect(owed("2027-09-04T09:00:00Z", 5, null, "2027-07-01T00:00:00Z")).toEqual(["2027-07", "2027-08"])
    // after the last taken month only — a month a person cancelled is behind it and stays theirs
    expect(owed("2027-09-20T09:00:00Z", 5, "2027-08", "2027-07-01T00:00:00Z")).toEqual(["2027-09"])
    expect(owed("2027-09-20T09:00:00Z", 5, "2027-09", "2027-07-01T00:00:00Z")).toEqual([])
    // a free trial marks its months taken: nothing until the month after
    expect(owed("2027-01-21T09:00:00Z", 21, "2026-12", "2026-12-07T00:00:00Z")).toEqual(["2027-01"])
    // a contract that starts after its day in that month is invoiced for it on its first day, as before
    expect(owed("2027-03-14T09:00:00Z", 1, null, "2027-03-15T00:00:00Z")).toEqual([])
    expect(owed("2027-03-15T09:00:00Z", 1, null, "2027-03-15T00:00:00Z")).toEqual(["2027-03"])
    // not past the contract's last day: a month whose day falls after it is not owed
    expect(owed("2028-01-01T03:00:00Z", 1, "2027-10", "2027-01-01T00:00:00Z", "2027-12-31T00:00:00Z")).toEqual(["2027-11", "2027-12"])
    expect(owed("2027-12-20T03:00:00Z", 25, "2027-11", "2027-01-01T00:00:00Z", "2027-12-20T00:00:00Z")).toEqual([])
    // a year back at most
    expect(owed("2027-08-01T03:00:00Z", 1, null, "2025-01-01T00:00:00Z")).toEqual([
      "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08",
    ])
  })

  it("counts months across the year and names each month's day", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01")
    expect(addMonths("2027-01", -2)).toBe("2026-11")
    expect(monthDueAt("2027-02", 5, at("2026-06-01T00:00:00Z")).toISOString().slice(0, 10)).toBe("2027-02-05")
    expect(monthDueAt("2027-02", 5, at("2027-02-17T00:00:00Z")).toISOString().slice(0, 10)).toBe("2027-02-17")
  })

  it("the screen names the next day", () => {
    expect(nextBillingDate(at("2026-12-02T10:00:00Z"), 5, null).toISOString().slice(0, 10)).toBe("2026-12-05")
    expect(nextBillingDate(at("2026-12-20T10:00:00Z"), 5, "2026-12").toISOString().slice(0, 10)).toBe("2027-01-05")
    // Due and not made yet: the job makes it today.
    expect(nextBillingDate(at("2026-12-20T10:00:00Z"), 5, "2026-11").toISOString().slice(0, 10)).toBe("2026-12-20")
    expect(monthLabel("2026-12")).toBe("12.2026")
  })
})

describe("the protocol's words", () => {
  it("Azerbaijani ordinals", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 16, 19, 20, 25, 28, 30].map(azOrdinal)).toEqual([
      "1-ci", "2-ci", "3-cü", "4-cü", "5-ci", "6-cı", "7-ci", "8-ci", "9-cu", "10-cu", "13-cü", "16-cı", "19-cu", "20-ci", "25-ci", "28-ci", "30-cu",
    ])
  })

  it("a protocol without sections or schedule is laid out as before", () => {
    const plain = lines.map((l) => ({ ...l, section: null }))
    expect(protocolLayout(plain, 0.18, { stages: [], billingDay: null, paymentDays: 10 }, "AZN", "az")).toBeNull()
  })

  it("the payment order names each share with its sum and when it is paid, then the monthly day", () => {
    const terms = { stages, billingDay: 5, paymentDays: 10 }
    expect(paymentTermsText(lines, 0.18, terms, "AZN", "ru")).toEqual([
      "Порядок оплаты разовых услуг: 50 % (4 130,00 AZN) — после подписания протокола; 30 % (2 478,00 AZN) — после события: İnteqrasiya başa çatdıqda; 20 % (1 652,00 AZN) — после подписания акта приёма-передачи.",
      "Счёт за ежемесячные услуги выставляется каждый месяц 5-го числа и оплачивается в течение 10 дней.",
    ])
    expect(paymentTermsText(lines, 0.18, terms, "AZN", "az")[1]).toBe("Aylıq xidmətlər üzrə hesab hər ayın 5-ci günü təqdim edilir və 10 gün ərzində ödənilir.")
    // No monthly lines — no monthly sentence, whatever the day.
    expect(paymentTermsText(lines.filter((l) => l.section === "one_time"), 0.18, terms, "AZN", "en")).toHaveLength(1)
  })

  it("the signed text: sections under titles with their own totals, numbered on, the order before the closing", () => {
    const facts: DocumentFacts = {
      kind: "price_protocol",
      number: 1,
      documentDate: at("2026-12-02T00:00:00Z"),
      validFrom: null,
      validTo: null,
      contractNumber: "XS/2026-0042",
      contractDate: at("2026-11-20T00:00:00Z"),
      contractTitle: "Xidmət müqaviləsi",
      our: { name: "Nümunə MMC", director: "A. Əliyev" },
      counterparty: { name: "Kaspi Logistika MMC", director: "F. Qəhrəmanov" },
      invoiceNumber: null,
      vatRate: 0.18,
    }
    const layout = protocolLayout(lines, 0.18, { stages, billingDay: 5, paymentDays: 10 }, "AZN", "ru")!
    expect(layout.groups.map((g) => [g.title, g.lines.length])).toEqual([["Разовые услуги", 2], ["Ежемесячные услуги", 1]])
    const text = documentSigningText(facts, lines, "AZN", "ru", layout)
    expect(text).toContain("Разовые услуги\n1. Sistemin quraşdırılması")
    expect(text).toContain("Ежемесячные услуги\n3. Texniki dəstək")
    expect(text).toContain("Итого разово: 8 260,00 AZN")
    expect(text).toContain("Итого в месяц: 1 144,60 AZN")
    expect(text.indexOf("Порядок оплаты разовых услуг")).toBeGreaterThan(text.indexOf("Итого в месяц"))
    // The protocol's total of both sections is not written: a monthly sum and a one-time sum are not one figure.
    expect(text).not.toContain("9 404,60")
    // The same text without a layout is the protocol as it was.
    expect(documentSigningText(facts, lines, "AZN", "ru")).toContain("9 404,60")
  })

  it("the PDF lays the sections out too", () => {
    const facts = {
      kind: "price_protocol" as const,
      number: 1,
      documentDate: at("2026-12-02T00:00:00Z"),
      validFrom: null,
      validTo: null,
      contractNumber: "XS/2026-0042",
      contractDate: at("2026-11-20T00:00:00Z"),
      contractTitle: "Xidmət müqaviləsi",
      our: { name: "Nümunə MMC", director: null },
      counterparty: { name: "Kaspi Logistika MMC", director: null },
      invoiceNumber: null,
      vatRate: 0.18,
    }
    const layout = protocolLayout(lines, 0.18, { stages, billingDay: 5, paymentDays: 10 }, "AZN", "az")
    const plain = generateContractDocumentPdf({ facts, lines, currency: "AZN", lang: "az" })
    const laid = generateContractDocumentPdf({ facts, lines, currency: "AZN", lang: "az", layout })
    expect(Buffer.from(laid.slice(0, 5)).toString()).toBe("%PDF-")
    expect(laid.byteLength).toBeGreaterThan(plain.byteLength)
  })
})
