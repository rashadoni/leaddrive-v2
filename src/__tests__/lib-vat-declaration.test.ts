/**
 * The VAT declaration's arithmetic against the State Tax Service's own examples («Misal») from the 2026 filling rules
 * (docs/module-plans/vat.md), and the cases the rules leave to a person: those must stop the sum from being «ready».
 */
import { describe, expect, it } from "vitest"
import {
  netOfVat, purchaseOffset, vatDeclaration, vatOfNet,
  type VatMonth, type VatPurchase,
} from "@/lib/finance/vat-declaration"

const azn = (manat: number) => Math.round(manat * 100)
const month = (over: Partial<VatMonth> = {}): VatMonth => ({ purchases: [], supplies: [], receipts: [], debtBefore: 0, ...over })
const bought = (over: Partial<VatPurchase> = {}): VatPurchase => ({ id: "p", state: "accepted", vat: azn(180), offsetBefore: 0, vatPaid: 0, ...over })

describe("the examples of the filling rules", () => {
  // The opening debt is ours: the rules give it in a picture.
  it("8.1: 70 000 handed over, 50 000 of it and 10 000 of March's debt received", () => {
    const { lines, ready } = vatDeclaration(month({
      debtBefore: azn(30_000),
      declaredDebtBefore: azn(30_000),
      supplies: [{ id: "april", kind: "goods", net: azn(70_000) }],
      receipts: [
        { id: "april", kind: "goods", net: azn(50_000), for: "debt" },
        { id: "march", kind: "goods", net: azn(10_000), for: "debt" },
      ],
    }))
    expect(ready).toBe(true)
    expect(lines["301"]).toEqual({ supplied: azn(70_000), received: azn(60_000), vat: azn(10_800) })
    // The whole month's supply arises as debt, what was paid for at once included.
    expect(lines["307.1"]).toEqual({ before: azn(30_000), arisen: azn(70_000), settled: azn(60_000), after: azn(40_000) })
  })

  it("11: 1 000 000 paid by bank and 180 000 through the deposit account", () => {
    const { lines } = vatDeclaration(month({ purchases: [bought({ vat: azn(180_000), vatPaid: azn(180_000), netPaid: azn(1_000_000) })] }))
    expect(lines["308"]).toEqual({ paid: azn(1_000_000), vat: azn(180_000) })
    expect(lines["327"].vat).toBe(azn(180_000))
    expect(lines["326"].vat).toBe(0)
  })

  it("23: the customer returns half of a 100 000 sale", () => {
    const { lines } = vatDeclaration(month({
      supplies: [{ id: "s", kind: "goods", net: azn(100_000) }],
      receipts: [{ id: "r", kind: "goods", net: azn(100_000), for: "debt" }],
      saleReductions: [{ id: "back", net: azn(50_000), netPaid: azn(50_000) }],
    }))
    expect(lines["319.1"]).toEqual({ turnover: azn(50_000), paid: azn(50_000), vat: azn(9_000) })
    expect(lines["326"].vat).toBe(azn(9_000))
  })

  it("goods of 2 000 returned in October out of 30 000 set off in July: 360 comes back in October", () => {
    const { lines, purchases } = vatDeclaration(month({
      purchases: [bought({ vat: azn(5_400), offsetBefore: azn(5_400), vatPaid: azn(5_400), returnedVat: azn(360) })],
    }))
    expect(purchases[0]).toMatchObject({ offset: 0, restored: azn(360) })
    expect(lines["324"]).toEqual({ paid: azn(2_000), vat: azn(360) })
    expect(lines["326"].vat).toBe(azn(360))
  })
})

describe("one incoming invoice", () => {
  it("is set off by what was paid, and the rest waits for its month", () => {
    expect(purchaseOffset(bought({ vatPaid: azn(90) }))).toMatchObject({ offset: azn(90), left: azn(90), state: "part" })
    expect(purchaseOffset(bought({ offsetBefore: azn(90), vatPaid: azn(180) }))).toMatchObject({ offset: azn(90), left: 0, state: "full" })
    expect(purchaseOffset(bought())).toMatchObject({ offset: 0, left: azn(180), state: "unpaid" })
  })

  it("needs the price paid by bank too, once that is known", () => {
    expect(purchaseOffset(bought({ vatPaid: azn(180), netPaid: azn(250) }))).toMatchObject({ offset: azn(45), state: "part" })
  })

  it("is not set off twice when it is counted again in a later month", () => {
    expect(purchaseOffset(bought({ offsetBefore: azn(180), vatPaid: azn(180) }))).toMatchObject({ offset: 0, restored: 0, state: "full" })
  })

  it("gives back only what had been set off when it is cancelled, and nothing the second time", () => {
    expect(purchaseOffset(bought({ state: "void", offsetBefore: azn(90), vatPaid: azn(180) }))).toMatchObject({ restored: azn(90), offset: 0, left: 0 })
    expect(purchaseOffset(bought({ state: "void", vatPaid: azn(180) }))).toMatchObject({ restored: 0, offset: 0 })
  })

  it("returned in part before it was all paid, is set off up to what is left of it", () => {
    expect(purchaseOffset(bought({ vatPaid: azn(180), returnedVat: azn(60) }))).toMatchObject({ offset: azn(120), restored: 0, state: "full" })
  })
})

describe("sales", () => {
  it("tax an advance when the money comes, and do not make the later sale a debt", () => {
    const got = vatDeclaration(month({ receipts: [{ id: "a", kind: "services", net: azn(1_000), for: "advance" }] })).lines
    expect(got["301.1.2.7"]).toEqual({ supplied: 0, received: azn(1_000) })
    expect(got["301"].vat).toBe(azn(180))

    const done = vatDeclaration(month({ supplies: [{ id: "s", kind: "services", net: azn(1_500), fromAdvance: azn(1_000) }] })).lines
    expect(done["301.1.2.7"].supplied).toBe(azn(1_000))
    expect(done["301.1.2.6"].supplied).toBe(azn(500))
    expect(done["307.1"].arisen).toBe(azn(500))
    expect(done["301"].vat).toBe(0)
  })

  it("keep the tax office's control sum: received = supplied − debt arisen − advances used + debt settled + advances got", () => {
    const { lines } = vatDeclaration(month({
      debtBefore: azn(5_000),
      supplies: [{ id: "1", kind: "goods", net: 1234567, fromAdvance: 200001 }, { id: "2", kind: "services", net: 98765 }],
      receipts: [
        { id: "1", kind: "goods", net: 700003, for: "debt" }, { id: "2", kind: "services", net: 11111, for: "debt" },
        { id: "3", kind: "services", net: 40007, for: "advance" },
      ],
    }))
    const used = lines["301.1.1.8"].supplied + lines["301.1.2.7"].supplied
    const got = lines["301.1.1.8"].received + lines["301.1.2.7"].received
    expect(lines["301"].received).toBe(lines["301"].supplied - lines["307.1"].arisen - used + lines["307.1"].settled + got)
  })
})

describe("what only a person can say keeps the sum from being ready", () => {
  // The month of the approved mockup (docs/mockups/vat): three questions, then the answers.
  const nets: [number, number, number][] = [ // VAT, set off before, paid
    [223200, 111600, 223200], [69309, 0, 69309], [90000, 0, 90000], [111600, 0, 111600], [26640, 0, 26640],
    [52920, 0, 26460], [13680, 0, 13680], [11529, 0, 11529], [153000, 0, 0], [38700, 0, 0],
  ]
  const october = (answered: boolean): VatMonth => month({
    debtBefore: 1845000,
    declaredDebtBefore: 1845000,
    supplies: [{ id: "all", kind: "services", net: 3690000 }],
    receipts: [
      ...[1400000, 960000, 725000, 518250].map((net, i) => ({ id: `r${i}`, kind: "services" as const, net, for: "debt" as const })),
      { id: "advance", kind: "services", net: 400000, for: "advance" },
      { id: "bank", kind: "services", net: 200000, for: answered ? "advance" : "unexplained" },
    ],
    purchases: [
      ...nets.map(([vat, offsetBefore, vatPaid], i) => bought({ id: `p${i}`, vat, offsetBefore, vatPaid })),
      bought({ id: "link", vat: 54000, vatPaid: answered ? 54000 : 0 }),
      bought({ id: "approve", vat: 18000, vatPaid: 18000, state: answered ? "accepted" : "awaiting" }),
      bought({ id: "cancelled", vat: 9630, vatPaid: 9630, offsetBefore: 9630, state: "void" }),
    ],
    unlinkedPayments: answered ? [] : [{ id: "pay", vat: 54000 }],
  })

  it("leaves the unanswered out and says so", () => {
    const { lines, issues, ready } = vatDeclaration(october(false))
    expect(lines["326"].vat).toBe(269397)
    expect(ready).toBe(false)
    expect(issues).toEqual([
      { level: "question", code: "invoice_awaiting", id: "approve", vat: 18000 },
      { level: "question", code: "payment_unlinked", id: "pay", vat: 54000 },
      { level: "question", code: "receipt_unexplained", id: "bank", vat: 36000 },
    ])
  })

  it("is ready once they are answered", () => {
    const { lines, issues, ready } = vatDeclaration(october(true))
    expect(issues).toEqual([])
    expect(ready).toBe(true)
    expect(lines["301"].vat).toBe(756585)
    expect(lines["308"]).toEqual({ paid: 2960100, vat: 532818 })
    expect(lines["324"].vat).toBe(9630)
    expect(lines["326"].vat).toBe(233397)
    expect(lines["307.1"].after).toBe(1931750)
  })
})

describe("what this version does not calculate", () => {
  const codes = (over: Partial<VatMonth>) => {
    const { issues, ready } = vatDeclaration(month(over))
    expect(ready).toBe(false)
    return issues.map((issue) => `${issue.level}:${issue.code}`)
  }

  it("is named, never passed over", () => {
    expect(codes({ unsupported: ["import"] })).toEqual(["blocker:unsupported"])
    expect(codes({ debtBefore: azn(10), declaredDebtBefore: azn(9) })).toEqual(["blocker:debt_differs_from_declared"])
    expect(codes({ receipts: [{ id: "r", kind: "goods", net: 1, for: "debt" }] })).toEqual(["blocker:debt_negative"])
    expect(codes({ purchases: [bought({ vatPaid: azn(181) })] })).toEqual(["blocker:paid_over_invoice"])
    expect(codes({ saleReductions: [{ id: "x", net: azn(10), netPaid: azn(5) }] })).toEqual(["blocker:return_unpaid"])
    expect(codes({ supplies: [{ id: "s", kind: "goods", net: 5, fromAdvance: 6 }] })).toContain("blocker:advance_over_supply")
  })

  it("sets off no more than the invoice's own VAT even when more was paid", () => {
    expect(purchaseOffset(bought({ vatPaid: azn(500) })).offset).toBe(azn(180))
  })
})

it("rounds to the qəpik and back", () => {
  expect(vatOfNet(64050)).toBe(11529)
  expect(vatOfNet(3)).toBe(1) // 0.54 of a qəpik
  for (const net of [1, 7, 64050, 385050, 99999999]) expect(Math.abs(netOfVat(vatOfNet(net)) - net)).toBeLessThanOrEqual(3)
})
