/** How one transfer is divided between documents (lib/finance/bank-statement/split.ts): the sums people see and the server writes. */
import { describe, expect, it } from "vitest"
import type { MatchLine } from "@/lib/finance/bank-statement/match"
import { divide, fits, inOrder, isOwn, restWords, suggestSplit, type SplitDoc } from "@/lib/finance/bank-statement/split"

const line = (over: Partial<MatchLine> = {}): MatchLine => ({ id: "l", direction: "in", amount: 800, currency: "AZN", bookedAt: "2026-12-10", purpose: "Mebel üçün", counterpartyName: "NUMUNE MEBEL MMC", counterpartyTaxId: "2234567890", counterpartyAccount: null, ...over }) as MatchLine
const doc = (id: string, amount: number, due: string | null, over: Partial<SplitDoc> = {}): SplitDoc => ({ kind: "invoice", id, number: `INV-2026-00${id}`, party: "«Nümunə Mebel» MMC", partyTaxId: "2234567890", partyAccount: null, amount, currency: "AZN", day: null, due, ...over })

describe("divide", () => {
  const docs = [doc("102", 500, "2026-11-20"), doc("101", 300, "2026-11-10"), doc("103", 400, null)]

  it("pays the one due earliest first, the last may get only a part, and nothing of the money is lost", () => {
    expect(divide(900, docs)).toEqual({ shares: [{ key: "invoice:101", amount: 300, left: 0 }, { key: "invoice:102", amount: 500, left: 0 }, { key: "invoice:103", amount: 100, left: 300 }], rest: 0 })
    expect(divide(1500, docs).rest).toBe(300)
    expect(divide(200, docs).shares.map((share) => share.amount)).toEqual([200, 0, 0])
  })

  it("counts in whole coins: a thousand transfers come back to the coin", () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const amount = ((seed * 7919) % 100_000) / 100
      const list = Array.from({ length: (seed % 7) + 1 }, (_, index) => doc(`${index}`, (((seed + index) * 104_729) % 40_000 + 1) / 100, index % 2 ? "2026-11-10" : null))
      const { shares, rest } = divide(amount, list)
      expect(Math.round(shares.reduce((sum, share) => sum + share.amount, rest) * 100)).toBe(Math.round(amount * 100))
      expect(shares.every((share) => share.amount >= 0 && share.left >= 0)).toBe(true)
    }
  })

  it("takes a payment written by hand whole and before anything else", () => {
    expect(inOrder([docs[1], doc("7", 250, null, { kind: "invoicePayment", day: "2026-12-09" })])[0].kind).toBe("invoicePayment")
  })
})

describe("what the CRM proposes", () => {
  const first = doc("101", 300, "2026-11-10")
  const second = doc("102", 500, "2026-11-20")
  const third = doc("103", 400, "2026-12-20")

  it("the documents the bank names, whoever they belong to", () => {
    expect(suggestSplit(line({ purpose: "INV-2026-00102, INV-2026-00103", amount: 900, counterpartyTaxId: null, counterpartyName: "Elnur" }), [first, second, third])).toEqual({ on: ["invoice:102", "invoice:103"], why: "numbers" })
  })

  it("the ones that make the very sum, not simply the oldest", () => {
    expect(suggestSplit(line({ amount: 700 }), [first, second, third])).toEqual({ on: ["invoice:101", "invoice:103"], why: "exact" })
  })

  it("from the oldest on when no set makes the sum, and everything when there is money over", () => {
    expect(suggestSplit(line({ amount: 650 }), [first, second, third])).toEqual({ on: ["invoice:101", "invoice:102"], why: "oldest" })
    expect(suggestSplit(line({ amount: 5000 }), [first, second])).toEqual({ on: ["invoice:101", "invoice:102"], why: "over" })
    expect(suggestSplit(line({ amount: 350 }), [first])).toEqual({ on: ["invoice:101"], why: "over" })
  })

  it("nothing for an unknown payer, for one document that takes it all, and for the other side of the money", () => {
    expect(suggestSplit(line({ counterpartyTaxId: null, counterpartyName: "Elnur" }), [first, second])).toBeNull()
    expect(suggestSplit(line({ amount: 100 }), [first, second])).toBeNull()
    expect(suggestSplit(line({ direction: "out" }), [first, second])).toBeNull()
    expect(suggestSplit(line(), [{ ...first, currency: "USD" }, { ...second, currency: "USD" }])).toBeNull()
  })

  it("a payment written by hand belongs only when the sums meet", () => {
    const paid = doc("9", 250, null, { kind: "invoicePayment", day: "2026-12-09" })
    expect(suggestSplit(line({ amount: 550 }), [first, paid])).toEqual({ on: ["invoicePayment:9", "invoice:101"], why: "exact" })
    expect(suggestSplit(line({ amount: 600 }), [first, paid])).toEqual({ on: ["invoice:101"], why: "over" })
    // Written down months away from the transfer it is another payment.
    expect(fits(line(), { ...paid, day: "2026-06-01" })).toBe(false)
  })

  it("does not stop to think over hundreds of open invoices", () => {
    const many = Array.from({ length: 300 }, (_, index) => doc(`${1000 + index}`, 100 + ((index * 37) % 91) + 0.01, "2026-11-10"))
    const started = Date.now()
    expect(suggestSplit(line({ amount: 7777.77 }), many)?.why).toBe("oldest")
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

it("another VÖEN is another company whatever its name; without one — every word of the name", () => {
  expect(isOwn(line({ counterpartyTaxId: "9999999999" }), doc("1", 1, null))).toBe(false)
  expect(isOwn(line({ counterpartyTaxId: null }), doc("1", 1, null, { partyTaxId: null }))).toBe(true)
  expect(isOwn(line({ counterpartyTaxId: null, counterpartyName: "MEBEL MMC" }), doc("1", 1, null, { partyTaxId: null }))).toBe(false)
})

it("what is over is never called an income of a supplier or an expense of a customer", () => {
  expect(restWords("in")).toEqual(["advance", "income", "surplus"])
  expect(restWords("out")).toEqual(["advance", "expense", "surplus"])
})
