/** What a line of the bank's statement is offered as (ERP card 034a; rules D-37b, D-37v): the rules by themselves, without a database. */
import { describe, expect, it } from "vitest"
import { aimOf, linesOfAim, momentOfLine, operationOf, partyOf, samePayments, type BankLine, type OpenInvoice } from "@/lib/erp/statement"

const line = (more: Partial<BankLine> = {}): BankLine => ({ id: "l", bankAccountId: "kb", day: "2026-12-24", direction: "in", amount: "590.00", name: "", taxId: "", account: "", purpose: "", reference: "", ...more })
const PARTIES = [
  { id: "east", name: "«Mağaza Şərq» MMC", voen: "1700000011", account: "" }, { id: "nar", name: "Kafe Nar MMC", voen: "", account: "AZ11NAR" },
  { id: "cafe", name: "Kafe MMC", voen: "", account: "" }, { id: "twin1", name: "Bravo Market", voen: "1700000022", account: "" }, { id: "twin2", name: "Market Bravo MMC", voen: "1700000022", account: "" },
]
const OURS = [{ id: "kb", accountNumber: "AZ00KB", bankName: "Kapital Bank ASC" }, { id: "abb", accountNumber: "AZ00 ABB", bankName: "ABB" }]
const invoice = (id: string, left: string, more: Partial<OpenInvoice> = {}): OpenInvoice => ({ documentId: id, contractId: "c", date: `2026-12-0${id}T10:00:00|NT00-00000${id}`, left, number: `NT00-00000${id}`, incomingNumber: "", ...more })

describe("a line of the bank's statement", () => {
  it("u3-D-37v: the payer is known by the VÖEN, the account, the way he was written before, the whole of his name — and by nothing when two fit", () => {
    const by = (more: Partial<BankLine>, before: Parameters<typeof partyOf>[2] = []) => { const found = partyOf(line(more), PARTIES, before); return found && [found.party.id, found.by] }
    expect([by({ taxId: "1700000011", name: "Kafe Nar" }), by({ account: "az11 nar" }), by({ name: "MAĞAZA ŞƏRQ" }), by({ name: "KAFE NAR MMC" })]).toEqual([["east", "taxId"], ["nar", "account"], ["east", "name"], ["nar", "name"]])
    // The name may stand in what the payment is for; two companies of one VÖEN or of one name are a question.
    expect([by({ purpose: "Mal ucun, Magaza Serq" }), by({ taxId: "1700000022" }), by({ name: "Market Bravo" }), by({ name: "Məmmədov Elvin" })]).toEqual([["east", "name"], null, null, null])
    const before = [{ counterpartyId: "cafe", name: "MEMMEDOV ELVIN", account: "", operation: "customer_payment" as const }]
    expect([by({ name: "Məmmədov Elvin" }, before), by({ name: "Məmmədov Elvin", account: "AZ55" }, before)]).toEqual([["cafe", "before"], null])
  })

  it("u3-D-37v: money to our own account is a transfer, to the bank itself — its fee; the rest is a buyer or a supplier", () => {
    const kind = (more: Partial<BankLine>) => operationOf(line(more), OURS)
    expect(kind({ account: "AZ00ABB", direction: "out" })).toEqual({ operation: "own_transfer", otherBankAccountId: "abb" })
    expect(kind({ account: "AZ00ABB" })).toEqual({ operation: "from_own_account", otherBankAccountId: "abb" })
    expect([kind({ direction: "out", name: "KAPITAL BANK ASC" }), kind({ direction: "out", purpose: "Xidmət haqqı" }), kind({ direction: "out", name: "Kofe MMC", purpose: "komissiya" }), kind({})].map((one) => one.operation)).toEqual(["bank_fee", "bank_fee", "supplier_payment", "customer_payment"])
  })

  it("u3-D-37v: the invoice the bank names goes first, then the only one with this sum; of several a person says which", () => {
    const debts = [invoice("1", "590.00"), invoice("2", "1180.00"), invoice("3", "590.00", { incomingNumber: "MT261200000003" })]
    const aim = (more: Partial<BankLine>) => { const { aim: how, documentIds } = aimOf(line(more), debts); return [how, documentIds] }
    expect([aim({ purpose: "NT00-000002 uzre" }), aim({ purpose: "qaime MT261200000003" }), aim({ purpose: "Hesab-faktura 2" })]).toEqual([["named", ["2"]], ["named", ["3"]], ["named", ["2"]]])
    // A bare number is anything: a day, a contract. It names no invoice.
    expect([aim({ amount: "1180.00", purpose: "muqavile 3" }), aim({}), aim({ amount: "77.00" })]).toEqual([["sum", ["2"]], ["several", ["1", "3"]], ["oldest", []]])
    expect(linesOfAim(line({ amount: "2000.00" }), ["2"], debts, "c")).toEqual([{ contractId: "c", amount: "1180.00", repay: "document", settlementDocumentId: "2" }, { contractId: "c", amount: "820.00", repay: "none", settlementDocumentId: null }])
    expect(linesOfAim(line({ amount: "77.00" }), [], debts, "c")).toEqual([{ contractId: "c", amount: "77.00", repay: "auto", settlementDocumentId: null }])
  })

  it("u3-D-37b: a payment typed by hand is the line of its account, side and sum not further than three days, and only of one line", () => {
    const hand = (id: string, day: string, more: object = {}) => ({ id, bankAccountId: "kb", kind: "bank_in" as const, day, amount: "590.00", ...more })
    const lines = [line({ id: "a" }), line({ id: "b", day: "2026-12-22" })]
    expect([...samePayments(lines, [hand("p", "2026-12-23"), hand("q", "2026-12-24")])].sort()).toEqual([["a", "q"], ["b", "p"]])
    expect([...samePayments(lines, [hand("p", "2026-12-24")])]).toEqual([["a", "p"]])
    expect(samePayments(lines, [hand("far", "2026-12-28"), hand("other", "2026-12-24", { amount: "590.01" }), hand("out", "2026-12-24", { kind: "bank_out" }), hand("abb", "2026-12-24", { bankAccountId: "abb" })]).size).toBe(0)
  })

  it("u3-D-37g: a payment stands at the end of the bank's day, today — at this moment", () => {
    expect([momentOfLine("2026-12-24", "2026-12-25T10:15:00"), momentOfLine("2026-12-25", "2026-12-25T10:15:00")]).toEqual(["2026-12-24T23:59:00", "2026-12-25T10:15:00"])
  })
})
