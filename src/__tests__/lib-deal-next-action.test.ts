/**
 * «Növbəti addım» on the deal (owner 2026-12-15): the one thing the deal waits for, and only what the person may do.
 */
import { describe, expect, it } from "vitest"
import { dealNextAction } from "@/lib/deals/deal-next-action"
import { featureStillNew, NEW_FEATURES, NEW_FOR_DAYS } from "@/lib/new-features"

const ALL = { quotes: true, contracts: true, invoices: true }
const NONE = { quotes: false, contracts: false, invoices: false }
const invoice = (over: Partial<{ id: string; status: string; balanceDue: number }> = {}) => ({
  id: "inv-1", invoiceNumber: "INV-1", status: "sent", totalAmount: 100, paidAmount: 0, balanceDue: 100, currency: "AZN", ...over,
})
const quote = (status: string) => ({ id: "q-1", quoteNumber: "KP-1", status })

describe("dealNextAction", () => {
  it("walks an open deal from no offer to the contract and the invoice", () => {
    const base = { kind: "open" as const, invoices: [], contracts: 0, may: ALL }
    expect(dealNextAction({ ...base, quote: null })).toEqual({ kind: "createQuote", reason: "none" })
    expect(dealNextAction({ ...base, quote: quote("draft") })?.kind).toBe("sendQuote")
    expect(dealNextAction({ ...base, quote: quote("sent") })?.kind).toBe("askAnswer")
    expect(dealNextAction({ ...base, quote: quote("viewed") })?.kind).toBe("askAnswer")
    expect(dealNextAction({ ...base, quote: quote("rejected") })).toEqual({ kind: "createQuote", reason: "refused" })
    expect(dealNextAction({ ...base, quote: quote("accepted") })?.kind).toBe("createContract")
    expect(dealNextAction({ ...base, quote: quote("accepted"), contracts: 1 })).toEqual({ kind: "createInvoice", after: "agreed" })
    expect(dealNextAction({ ...base, quote: quote("accepted"), contracts: 1, invoices: [invoice()] })?.kind).toBe("recordPayment")
    expect(dealNextAction({ ...base, quote: quote("accepted"), contracts: 1, invoices: [invoice({ balanceDue: 0, status: "paid" })] })).toBeNull()
  })

  it("says nothing it cannot know or the person cannot do", () => {
    expect(dealNextAction({ kind: "open", quote: undefined, invoices: [], contracts: 0, may: ALL })).toBeNull()
    expect(dealNextAction({ kind: "open", quote: null, invoices: [], contracts: 0, may: NONE })).toBeNull()
    expect(dealNextAction({ kind: "open", quote: quote("draft"), invoices: [], contracts: 0, may: NONE })).toBeNull()
    // Unread contracts: not «make one».
    expect(dealNextAction({ kind: "open", quote: quote("accepted"), invoices: [], contracts: null, may: ALL })).toEqual({ kind: "createInvoice", after: "agreed" })
    expect(dealNextAction({ kind: "lost", quote: null, invoices: [invoice()], contracts: 0, may: ALL })).toBeNull()
  })

  it("a won deal asks for the invoice, then the payment; a draft invoice is not owed", () => {
    const base = { kind: "won" as const, quote: undefined, contracts: null, may: ALL }
    expect(dealNextAction({ ...base, invoices: [] })).toEqual({ kind: "createInvoice", after: "won" })
    expect(dealNextAction({ ...base, invoices: [invoice({ status: "draft" })] })).toEqual({ kind: "createInvoice", after: "won" })
    expect(dealNextAction({ ...base, invoices: [invoice({ id: "inv-9" })] })).toMatchObject({ kind: "recordPayment", invoice: { id: "inv-9" } })
    expect(dealNextAction({ ...base, invoices: [invoice()], may: NONE })).toBeNull()
  })
})

describe("«Yeni» lasts two weeks from the day a feature shipped", () => {
  it("counts the day it shipped as the first and is gone after the last", () => {
    const shipped = new Date(`${NEW_FEATURES["deal.documents"]}T00:00:00Z`)
    expect(featureStillNew("deal.documents", shipped)).toBe(true)
    expect(featureStillNew("deal.documents", new Date(shipped.getTime() + (NEW_FOR_DAYS * 86_400_000) - 1))).toBe(true)
    expect(featureStillNew("deal.documents", new Date(shipped.getTime() + NEW_FOR_DAYS * 86_400_000))).toBe(false)
    expect(featureStillNew("deal.documents", new Date(shipped.getTime() - 1))).toBe(false)
  })
  it("every date in the list is a real day", () => {
    for (const day of Object.values(NEW_FEATURES)) expect(Number.isNaN(Date.parse(`${day}T00:00:00Z`)), day).toBe(false)
  })
})
