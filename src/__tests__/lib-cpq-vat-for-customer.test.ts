import { describe, expect, it } from "vitest"
import { DEFAULT_VAT_PCT, vatForCustomer } from "@/lib/cpq/editor"
import { quoteCustomerRows } from "@/lib/cpq/quote-customer"

/**
 * The VAT a quote starts with for its customer (owner 2026-12-13: «физ лицо не платит 18%, у него это число
 * меняется»): a company — 18 % on top, a private person — none, a deal — its company's, and with no company the quote
 * stays as it is.
 */
describe("vatForCustomer", () => {
  it("a company pays VAT on top", () => {
    expect(vatForCustomer({ kind: "company", companyId: "c1" })).toBe(String(DEFAULT_VAT_PCT))
  })
  it("a person of a company is the company: VAT on top", () => {
    expect(vatForCustomer({ kind: "person", companyId: "c1" })).toBe("18")
  })
  it("a private person, with no company of their own, pays none", () => {
    expect(vatForCustomer({ kind: "person", companyId: null })).toBe("")
  })
  it("a deal of a company is that company's", () => {
    expect(vatForCustomer({ kind: "deal", companyId: "c1" })).toBe("18")
  })
  it("a deal without a company, or nobody chosen, changes nothing", () => {
    expect(vatForCustomer({ kind: "deal", companyId: null })).toBeNull()
    expect(vatForCustomer(null)).toBeNull()
  })
  it("reads the choices the customer field really offers", () => {
    const rows = quoteCustomerRows({
      companies: [{ id: "c1", name: "Acme" }],
      people: [{ id: "p1", fullName: "Leyla", company: null }, { id: "p2", fullName: "Murad", company: { id: "c1", name: "Acme" } }],
      deals: [],
    }).flatMap((group) => group.rows)
    expect(Object.fromEntries(rows.map((row) => [row.id, vatForCustomer(row)]))).toEqual({ c1: "18", p1: "", p2: "18" })
  })
})
