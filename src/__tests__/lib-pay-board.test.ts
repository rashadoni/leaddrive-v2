/** The rules of «Biz ödəyirik» (src/lib/finance/pay/board.ts, owner 2026-12-27): where a payment stands, whose consent it needs and until which day the money lasts. */
import { describe, expect, it } from "vitest"
import {
  bucketOf, consentState, duesOf, foldText, groupOf, groupOrder, lateBy, matches, moneyAhead, needsConsent, readKey, readPayApproval, sortRows, suppliersOf, type PayRow,
} from "@/lib/finance/pay/board"
import { billReadRefusal } from "@/lib/finance/bill-read-file"
import { financeNoticePath } from "@/lib/finance/notice-paths"
import { monthlyDay, nextMonthlyDay, withoutMonth } from "@/lib/finance/pay/monthly"

const day = (text: string) => new Date(`${text}T00:00:00.000Z`)
/** A Wednesday. */
const TODAY = day("2026-12-30")
const row = (key: string, over: Partial<PayRow> = {}): PayRow => ({
  key: `bill-${key}`, kind: "bill", number: key.toUpperCase(), title: "Xidmət", party: { companyId: `c-${key}`, name: `Şirkət ${key}`, phone: null }, currency: "AZN", total: 100, paid: 0, balance: 100, dueDate: null, day: "2026-12-01",
  source: "hand", group: "later", late: null, bucket: 3, consent: { state: "none", by: null, at: null, reason: null }, own: false, payment: null, books: null, ...over,
})

describe("the week and the group", () => {
  it.each([
    ["2026-12-29", 1, 0, "late"], ["2026-12-30", 0, 1, "week"], ["2027-01-03", -4, 1, "week"], ["2027-01-04", -5, 2, "later"], ["2027-01-10", -11, 2, "later"], ["2027-01-11", -12, 3, "later"],
  ])("due %s: %i days, bucket %i, %s", (due, late, bucket, group) => {
    expect(lateBy(day(due), TODAY)).toBe(late)
    expect(bucketOf(late, TODAY)).toBe(bucket)
    expect(groupOf({ kind: "bill", status: "pending", balance: 10, consent: "none", bucket: bucketOf(late, TODAY) })).toBe(group)
  })

  it("on a Sunday the week is that day alone, and a payment with no day waits for money", () => {
    expect(bucketOf(-1, day("2027-01-03"))).toBe(2)
    expect(bucketOf(0, day("2027-01-03"))).toBe(1)
    expect(bucketOf(null, TODAY)).toBe(3)
  })

  it("the state goes before the day: a draft, a refusal and a consent asked are not «overdue»", () => {
    const at = (over: Partial<Parameters<typeof groupOf>[0]>) => groupOf({ kind: "bill", status: "overdue", balance: 10, consent: "none", bucket: 0, ...over })
    expect([at({}), at({ status: "draft" }), at({ consent: "asked" }), at({ consent: "refused" }), at({ status: "cancelled" }), at({ status: "paid", balance: 0 }), at({ kind: "eqaime" })]).toEqual(["late", "new", "ask", "no", "off", "paid", "new"])
    expect([at({ kind: "order", status: "approved", bucket: 1 }), at({ kind: "order", status: "executed" }), at({ kind: "order", status: "rejected" }), at({ kind: "order", status: "pending_approval", consent: "asked" })]).toEqual(["week", "paid", "no", "ask"])
  })

  it("who agrees reads what waits for them first, who pays — what burns", () => {
    expect(groupOrder(true)[0]).toBe("ask")
    expect(groupOrder(false)[0]).toBe("late")
    expect([...groupOrder(true)].sort()).toEqual([...groupOrder(false)].sort())
  })
})

describe("the consent", () => {
  it("is needed from the sum the company chose; another currency cannot be held against it", () => {
    expect([999.99, 1000, 5000].map((total) => needsConsent({ total, currency: "AZN" }, 1000, "AZN"))).toEqual([false, true, true])
    expect(needsConsent({ total: 5, currency: "USD" }, 1000, "AZN")).toBe(true)
    expect(needsConsent({ total: 0.01, currency: "AZN" }, 0, "AZN")).toBe(true)
    expect(needsConsent({ total: 1e9, currency: "USD" }, null, "AZN")).toBe(false)
  })

  it("nothing chosen, or something that is not a sum, is no rule", () => {
    expect([undefined, null, {}, { payApproval: { from: "1000" } }, { payApproval: { from: -1 } }, { payApproval: { from: null } }].map(readPayApproval)).toEqual([null, null, null, null, null, null])
    expect([{ payApproval: { from: 0 } }, { payApproval: { from: 1000 } }].map(readPayApproval)).toEqual([0, 1000])
  })

  it("an answer stands whatever the rule becomes, and an order of the old kind still asks", () => {
    const bill = { total: 5000, currency: "AZN", approvedAt: null, refusedAt: null }
    expect(consentState(bill, 1000, "AZN")).toBe("asked")
    expect(consentState({ ...bill, approvedAt: TODAY }, 1000, "AZN")).toBe("given")
    expect(consentState({ ...bill, refusedAt: TODAY }, null, "AZN")).toBe("refused")
    expect(consentState({ ...bill, orderPending: true }, null, "AZN")).toBe("asked")
    expect(consentState(bill, null, "AZN")).toBe("none")
  })
})

describe("the money", () => {
  const rows = [
    row("late", { group: "late", bucket: 0, late: 3, dueDate: "2026-12-27", balance: 1416 }),
    row("ask", { group: "ask", bucket: 1, late: 0, dueDate: "2026-12-30", balance: 5900 }),
    row("rent", { group: "week", bucket: 1, late: -2, dueDate: "2027-01-01", balance: 2400 }),
    row("later", { group: "later", bucket: 3, late: -13, dueDate: "2027-01-12", balance: 4800 }),
    row("usd", { group: "later", bucket: 2, late: -7, dueDate: "2027-01-06", balance: 320, currency: "USD" }),
    row("paid", { group: "paid", balance: 0 }), row("no", { group: "no", balance: 3540 }), row("new", { group: "new", balance: 236.5 }),
  ]

  it("what is owed is each currency by itself; a refused, a paid and an unread one are not in it", () => {
    expect(duesOf(rows, "AZN")).toEqual([
      { currency: "AZN", total: 14516, count: 4, late: 1416, lateCount: 1, buckets: [1416, 8300, 0, 4800] },
      { currency: "USD", total: 320, count: 1, late: 0, lateCount: 0, buckets: [0, 0, 320, 0] },
    ])
    expect(duesOf(rows, "USD").map((due) => due.currency)).toEqual(["USD", "AZN"])
  })

  const account = (amount: number | null, over = {}) => ({ id: "a", name: "Hesab", currency: "AZN", amount, on: amount === null ? null : "2026-12-26", ...over })
  it("names the day the money ends and what is missing for all of it", () => {
    expect(moneyAhead([account(10_000)], rows, "AZN")).toEqual({ cash: 10_000, on: "2026-12-26", unknown: [], left: -4516, shortOn: "2027-01-12" })
    expect(moneyAhead([account(20_000), account(500, { id: "b", currency: "USD" })], rows, "AZN")).toMatchObject({ cash: 20_000, left: 5484, shortOn: null })
    expect(moneyAhead([account(1000)], rows, "AZN")).toMatchObject({ shortOn: "now" })
  })

  it("with no statement nothing is said about the money: a zero would be a lie", () => {
    expect(moneyAhead([account(null)], rows, "AZN")).toEqual({ cash: null, on: null, unknown: ["Hesab"], left: null, shortOn: null })
    expect(moneyAhead([account(100), account(null, { id: "k", name: "Kassa" })], rows, "AZN")).toMatchObject({ cash: 100, unknown: ["Kassa"] })
  })

  it("the suppliers: the most pressing first, sums of two currencies apart", () => {
    const one = suppliersOf([...rows, row("usd2", { party: { companyId: "c-late", name: "Şirkət late", phone: null }, group: "week", bucket: 1, late: -1, dueDate: "2026-12-31", currency: "USD", balance: 10 })])
    expect(one[0]).toMatchObject({ key: "c-late", late: 3, sums: [{ currency: "AZN", amount: 1416 }, { currency: "USD", amount: 10 }] })
    expect(one.map((supplier) => supplier.key)).not.toContain("c-paid")
  })

  it("the nearest day first; of the paid — the latest", () => {
    expect(sortRows(rows.filter((one) => one.group !== "paid")).map((one) => one.key)[0]).toBe("bill-late")
    expect(sortRows([row("a", { group: "paid", payment: { at: "2026-12-02", confirmed: true } }), row("b", { group: "paid", payment: { at: "2026-12-20", confirmed: false } })]).map((one) => one.key)).toEqual(["bill-b", "bill-a"])
  })
})

describe("what is typed and what is in the address", () => {
  it("a keyboard without Azerbaijani letters finds «Rəngli Çap»", () => {
    const cap = row("cap", { party: { companyId: null, name: "«Rəngli Çap» MMC", phone: null }, number: "RÇ-0912", title: "Kataloq çapı" })
    expect([matches(cap, "rengli"), matches(cap, "RC-09"), matches(cap, "cap kataloq"), matches(cap, "bulaq")]).toEqual([true, true, true, false])
    expect(foldText("ĞÜŞÖÇIƏ")).toBe("gusocie")
  })

  it("reads its own addresses only", () => {
    expect(readKey("bill-cm1")).toEqual({ kind: "bill", id: "cm1" })
    expect(["bill-", "invoice-1", "bill-a/b", ""].map(readKey)).toEqual([null, null, null, null])
    expect([financeNoticePath("bill", "b1"), financeNoticePath("payment_order", "p1"), financeNoticePath("bill"), financeNoticePath("finance", "x"), financeNoticePath("deal", "d")]).toEqual(["/finance/pay/bill-b1", "/finance/pay/order-p1", "/finance/pay", "/finance/pay", null])
  })

  it("a file is refused before it leaves the computer", () => {
    expect([billReadRefusal({ name: "a.pdf", size: 10 }), billReadRefusal({ name: "a.docx", size: 10 }), billReadRefusal({ name: "a.jpg", size: 0 }), billReadRefusal({ name: "a.jpg", size: 6 * 1024 * 1024 }), billReadRefusal({ name: "a.pdf", size: 6 * 1024 * 1024 }), billReadRefusal({ name: "a.pdf", size: 10 * 1024 * 1024 })])
      .toEqual([null, "FILE_TYPE", "FILE_EMPTY", "IMAGE_TOO_BIG", null, "FILE_TOO_BIG"])
  })
})

describe("every month", () => {
  const iso = (date: Date) => date.toISOString().slice(0, 10)
  it("a short month takes its last day and the next one has its own again", () => {
    expect([iso(monthlyDay(2027, 1, 31)), iso(monthlyDay(2028, 1, 30)), iso(monthlyDay(2026, 12, 5))]).toEqual(["2027-02-28", "2028-02-29", "2027-01-05"])
    expect(iso(nextMonthlyDay(31, day("2027-01-31")))).toBe("2027-02-28")
    expect(iso(nextMonthlyDay(31, day("2027-02-28")))).toBe("2027-03-31")
    expect(iso(nextMonthlyDay(1, day("2026-12-31")))).toBe("2027-01-01")
  })

  it("the month of the first bill is not carried into the others", () => {
    expect(["Ofis kirayəsi, yanvar", "Интернет, декабрь 2026", "Rent — January", "Mayak xidməti", "Yanvar"].map(withoutMonth)).toEqual(["Ofis kirayəsi", "Интернет", "Rent", "Mayak xidməti", "Yanvar"])
  })
})
