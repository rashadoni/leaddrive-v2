// What a movement on the account most likely is (lib/finance/bank-statement/match.ts): a suggestion a person confirms.
import { describe, it, expect } from "vitest"
import { isSure, mentionsNumber, suggestionsFor, type Candidate, type MatchLine } from "@/lib/finance/bank-statement/match"

const line = (over: Partial<MatchLine> = {}): MatchLine => ({
  direction: "in", amount: 1500, currency: "AZN", bookedAt: "2026-12-02", counterpartyName: "Nümunə MMC", counterpartyTaxId: "1234567890",
  counterpartyAccount: null, purpose: "INV-2026-00012 üzrə ödəniş", ...over,
})
const invoice = (over: Partial<Candidate> = {}): Candidate => ({
  kind: "invoice", id: "i-12", number: "INV-2026-00012", party: "«Nümunə» MMC", partyTaxId: "1234567890", partyAccount: null, amount: 1500, currency: "AZN", day: null, ...over,
})

describe("a number in the bank's words", () => {
  it("is a whole number, and a short one only after a word for a document", () => {
    expect(mentionsNumber("Ödəniş INV-2026-00012 üzrə", "INV-2026-00012")).toBe(true)
    expect(mentionsNumber("Ödəniş INV-2026-000123", "INV-2026-00012")).toBe(false)
    expect(mentionsNumber("Hesab №15 üzrə", "15")).toBe(true)
    expect(mentionsNumber("Оплата по счету 15 от 01.12", "15")).toBe(true)
    expect(mentionsNumber("15 qutu dərman", "15")).toBe(false)
    expect(mentionsNumber("Hesab 150 üzrə", "15")).toBe(false)
  })
})

describe("suggestions", () => {
  it("is sure of an invoice named by number, VÖEN and the sum", () => {
    const found = suggestionsFor(line(), [invoice(), invoice({ id: "i-13", number: "INV-2026-00013", amount: 1500, partyTaxId: "9999999999", party: "Başqa MMC" })])
    expect(found[0]).toEqual({ kind: "invoice", id: "i-12", score: 140, reasons: ["number", "taxId", "amount", "name"] })
    expect(found).toHaveLength(1)
    expect(isSure(found)).toBe(true)
  })

  it("offers part of what is owed, but never more than is owed", () => {
    expect(suggestionsFor(line({ amount: 500 }), [invoice()])[0]?.reasons).toEqual(["number", "taxId", "name"])
    expect(suggestionsFor(line({ amount: 1600 }), [invoice()])).toEqual([])
  })

  it("does not offer a document on the sum alone, nor across currencies or directions", () => {
    expect(suggestionsFor(line({ purpose: "Satış", counterpartyName: null, counterpartyTaxId: null }), [invoice({ party: null, partyTaxId: null })])).toEqual([])
    expect(suggestionsFor(line({ currency: "USD" }), [invoice()])).toEqual([])
    expect(suggestionsFor(line({ direction: "out" }), [invoice()])).toEqual([])
  })

  it("finds a payment already recorded instead of offering to record it twice", () => {
    const recorded: Candidate = { kind: "invoicePayment", id: "p-1", number: "INV-2026-00012", party: "Nümunə MMC", partyTaxId: "1234567890", partyAccount: null, amount: 1500, currency: "AZN", day: "2026-12-01" }
    const found = suggestionsFor(line(), [recorded])
    expect(found[0]).toMatchObject({ kind: "invoicePayment", reasons: ["number", "taxId", "amount", "name"] })
    // A week away it is another payment; another sum, too.
    expect(suggestionsFor(line({ bookedAt: "2026-12-20" }), [recorded])).toEqual([])
    expect(suggestionsFor(line({ amount: 1499 }), [recorded])).toEqual([])
  })

  it("an approved order of the same sum and party is what left the account", () => {
    const order: Candidate = { kind: "order", id: "o-1", number: "PO-2026-007", party: "Azercell Telekom MMC", partyTaxId: null, partyAccount: "AZ77AIIB33070019440100111111", amount: 497.5, currency: "AZN", day: null }
    const found = suggestionsFor(line({ direction: "out", amount: 497.5, counterpartyName: "AZERCELL TELEKOM", counterpartyTaxId: null, counterpartyAccount: "AZ77 AIIB 3307 0019 4401 0011 1111", purpose: "Rabitə xidməti" }), [order])
    expect(found[0]).toMatchObject({ kind: "order", score: 90, reasons: ["account", "amount", "name"] })
    expect(isSure(found)).toBe(true)
  })

  it("a bill an approved order pays is the order's: the bank naming the bill and its VÖEN carries the order out", () => {
    const bill: Candidate = { kind: "bill", id: "b-om", number: "OM-2412", party: "Ofis Mebel MMC", partyTaxId: "1800556610", partyAccount: null, amount: 2400, currency: "AZN", day: null }
    const order: Candidate = { kind: "order", id: "o-1", number: "ÖT-001", party: "Ofis Mebel MMC", partyTaxId: "1800556610", partyAccount: null, amount: 2400, currency: "AZN", day: null, billId: "b-om", billNumber: "OM-2412" }
    const paid = line({ direction: "out", amount: 2400, counterpartyName: "Ofis Mebel MMC", counterpartyTaxId: "1800556610", counterpartyAccount: null, purpose: "OM-2412 hesabı üzrə ofis mebeli" })
    const found = suggestionsFor(paid, [bill, order])
    expect(found.map((one) => one.kind)).toEqual(["order"])
    expect(found[0]).toMatchObject({ id: "o-1", reasons: ["number", "taxId", "amount", "name"] })
    expect(isSure(found)).toBe(true)
    // Without an approved order the bill is what was paid.
    expect(suggestionsFor(paid, [bill])[0]).toMatchObject({ kind: "bill", id: "b-om" })
  })

  it("is not sure when two documents fit as well", () => {
    const found = suggestionsFor(line({ purpose: "Ödəniş", counterpartyTaxId: "1234567890" }), [invoice(), invoice({ id: "i-14", number: "INV-2026-00014" })])
    expect(found.map((one) => one.score)).toEqual([90, 90])
    expect(isSure(found)).toBe(false)
  })
})
