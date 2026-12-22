// «Kassa» — the money of a cash desk receipt (src/lib/pos/sale.ts, text.ts): the functions the till's screen and the
// server both count with. The routes on a real Postgres are pos-postgres.test.ts; the screens — pos-screens-ui.test.ts.
import { describe, expect, it } from "vitest"
import {
  cashSuggestions, countCart, countReturn, expectedCashCents, lineCents, readBarcode, readMoney, readQuantity, returnSplit, settlePayment, vatInsideCents,
  type PosReceiptLine,
} from "@/lib/pos/sale"
import { posMoney, posQuantity, receiptText } from "@/lib/pos/text"

const item = (id: string, name: string, price: number, unit: string | null = null) => [id, { id, name, price, unit }] as const
const CATALOG = new Map([item("paper", "Ofis kağızı A4", 8.5), item("coffee", "Qəhvə 250 q", 12.9), item("notebook", "Dəftər A5", 2.4), item("cartridge", "Printer kartrici", 38), item("cheese", "Pendir", 14, "kq"), item("free", "Qiymətsiz", 0)])

describe("a quantity and an amount as people type them", () => {
  it("reads a quantity above zero with at most three decimals", () => {
    expect([readQuantity(2), readQuantity("0,25"), readQuantity(" 1.5 "), readQuantity(0.001)]).toEqual([2, 0.25, 1.5, 0.001])
    expect([readQuantity(0), readQuantity(-1), readQuantity(1.2345), readQuantity("iki"), readQuantity(null), readQuantity(10_000), readQuantity(Number.NaN)]).toEqual([null, null, null, null, null, null, null])
  })
  it("reads money with a comma or a point, and nothing else", () => {
    expect([readMoney("100"), readMoney("100,5"), readMoney("1 200.50"), readMoney(0), readMoney("0")]).toEqual([100, 100.5, 1200.5, 0, 0])
    expect([readMoney("1,234"), readMoney("-5"), readMoney("yüz"), readMoney(""), readMoney(-1), readMoney(2_000_000), readMoney(undefined)]).toEqual([null, null, null, null, null, null, null])
  })
  it("takes a barcode as the scanner gives it", () => {
    expect([readBarcode("4760000000017"), readBarcode(" PAPER-A4 "), readBarcode("ab.1_2")]).toEqual(["4760000000017", "PAPER-A4", "ab.1_2"])
    expect([readBarcode("12"), readBarcode("4760 0000"), readBarcode("kağız"), readBarcode(4760000000017), readBarcode("x".repeat(65))]).toEqual([null, null, null, null, null])
  })
})

describe("the cart as a receipt", () => {
  it("counts each line by the catalog's price, with the tax inside", () => {
    const counted = countCart([{ productId: "paper", quantity: 2 }, { productId: "coffee", quantity: 1 }, { productId: "notebook", quantity: 3 }, { productId: "cartridge", quantity: 1 }], CATALOG, 18)
    expect(counted).toMatchObject({ ok: true, cart: { totalCents: 7510, vatCents: 1146, pieces: 7 } })
    if (!counted.ok) return
    expect(counted.cart.lines.map((line) => [line.name, line.quantity, line.total])).toEqual([["Ofis kağızı A4", 2, 17], ["Qəhvə 250 q", 1, 12.9], ["Dəftər A5", 3, 7.2], ["Printer kartrici", 1, 38]])
  })
  it("makes one line of a product named twice, and counts a weighed line as one thing", () => {
    const counted = countCart([{ productId: "notebook", quantity: 1 }, { productId: "cheese", quantity: 0.35 }, { productId: "notebook", quantity: 2 }], CATALOG, 0)
    expect(counted).toMatchObject({ ok: true, cart: { totalCents: 1210, vatCents: 0, pieces: 4 } })
    if (counted.ok) expect(counted.cart.lines.map((line) => [line.productId, line.quantity])).toEqual([["notebook", 3], ["cheese", 0.35]])
    expect(lineCents(1400, 0.35)).toBe(490)
  })
  it("stops the whole receipt at what cannot be sold", () => {
    expect(countCart([], CATALOG, 18)).toEqual({ ok: false, problem: "empty" })
    expect(countCart([{ productId: "ghost", quantity: 1 }], CATALOG, 18)).toEqual({ ok: false, problem: "unknown_product", productId: "ghost" })
    expect(countCart([{ productId: "free", quantity: 1 }], CATALOG, 18)).toEqual({ ok: false, problem: "no_price", productId: "free" })
    expect(countCart([{ productId: "paper", quantity: 0 }], CATALOG, 18)).toEqual({ ok: false, problem: "bad_quantity", productId: "paper" })
    expect(countCart([{ productId: "paper", quantity: 9999 }, { productId: "paper", quantity: 1 }], CATALOG, 18)).toEqual({ ok: false, problem: "bad_quantity", productId: "paper" })
  })
  it("shows the tax as a part of the price, never on top", () => {
    expect([vatInsideCents(11800, 18), vatInsideCents(7510, 18), vatInsideCents(7510, 0), vatInsideCents(100, 18)]).toEqual([1800, 1146, 0, 15])
  })
})

describe("how the total is paid", () => {
  it("gives change from cash, takes the card whole, and splits between the two", () => {
    expect(settlePayment(7510, { method: "cash", cashGiven: "100" })).toEqual({ ok: true, payment: { cashCents: 7510, cardCents: 0, givenCents: 10000, changeCents: 2490 } })
    expect(settlePayment(7510, { method: "cash" })).toEqual({ ok: true, payment: { cashCents: 7510, cardCents: 0, givenCents: 7510, changeCents: 0 } })
    expect(settlePayment(7510, { method: "card", cashGiven: "999" })).toEqual({ ok: true, payment: { cashCents: 0, cardCents: 7510, givenCents: null, changeCents: 0 } })
    expect(settlePayment(5090, { method: "split", cardPart: "30", cashGiven: 25 })).toEqual({ ok: true, payment: { cashCents: 2090, cardCents: 3000, givenCents: 2500, changeCents: 410 } })
  })
  it("refuses what does not make the total", () => {
    expect(settlePayment(7510, { method: "cash", cashGiven: "70" })).toEqual({ ok: false, problem: "cash_short" })
    expect(settlePayment(7510, { method: "cash", cashGiven: "çox" })).toEqual({ ok: false, problem: "bad_amount" })
    expect(settlePayment(7510, { method: "split", cardPart: "75,10" })).toEqual({ ok: false, problem: "split_whole" })
    expect(settlePayment(7510, { method: "split", cardPart: "0" })).toEqual({ ok: false, problem: "split_whole" })
    expect(settlePayment(7510, { method: "split" })).toEqual({ ok: false, problem: "bad_amount" })
    expect(settlePayment(7510, { method: "barter" as never })).toEqual({ ok: false, problem: "bad_method" })
  })
  it("offers the banknotes a cashier is likely handed", () => {
    expect(cashSuggestions(7510)).toEqual([7600, 8000, 10000])
    // A round total is most often paid exactly: the only note above it worth a button is the next big one.
    expect(cashSuggestions(10000)).toEqual([20000])
    expect(cashSuggestions(2090)).toEqual([2100, 2500, 3000])
  })
})

describe("a return by a receipt", () => {
  const SOLD: PosReceiptLine[] = [
    { productId: "paper", name: "Ofis kağızı A4", unit: null, price: 8.5, quantity: 2, total: 17 },
    { productId: "notebook", name: "Dəftər A5", unit: null, price: 2.4, quantity: 3, total: 7.2 },
  ]
  const money = { totalCents: 2420, returnedCents: 0, vatPct: 18 }
  it("counts what comes back by the receipt's own prices", () => {
    expect(countReturn(SOLD, new Map(), [{ productId: "notebook", quantity: 1 }], money)).toMatchObject({ ok: true, totalCents: 240, vatCents: 37, whole: false, lines: [{ productId: "notebook", quantity: 1, total: 2.4 }] })
  })
  it("returns what is left of the money when everything left comes back", () => {
    const rest = countReturn(SOLD, new Map([["notebook", 1]]), [{ productId: "paper", quantity: 2 }, { productId: "notebook", quantity: 2 }], { ...money, returnedCents: 240 })
    expect(rest).toMatchObject({ ok: true, totalCents: 2180, whole: true })
  })
  it("never gives back more than was sold and is left", () => {
    expect(countReturn(SOLD, new Map([["notebook", 2]]), [{ productId: "notebook", quantity: 2 }], money)).toEqual({ ok: false, problem: "more_than_sold", productId: "notebook" })
    expect(countReturn(SOLD, new Map(), [{ productId: "coffee", quantity: 1 }], money)).toEqual({ ok: false, problem: "not_on_receipt", productId: "coffee" })
    expect(countReturn(SOLD, new Map(), [], money)).toEqual({ ok: false, problem: "empty" })
    expect(countReturn(SOLD, new Map(), [{ productId: "paper", quantity: -1 }], money)).toEqual({ ok: false, problem: "bad_quantity", productId: "paper" })
  })
  it("sends the money back the way it came: cash first, then the card", () => {
    expect(returnSplit({ cashCents: 2090, cardCents: 3000 }, { cashCents: 0, cardCents: 0 }, 3800)).toEqual({ cashCents: 2090, cardCents: 1710 })
    expect(returnSplit({ cashCents: 2090, cardCents: 3000 }, { cashCents: 2090, cardCents: 1710 }, 1290)).toEqual({ cashCents: 0, cardCents: 1290 })
    expect(returnSplit({ cashCents: 7510, cardCents: 0 }, { cashCents: 0, cardCents: 0 }, 240)).toEqual({ cashCents: 240, cardCents: 0 })
  })
})

describe("the drawer and the words", () => {
  it("expects what the drawer started with, plus cash taken, minus cash given back", () => {
    expect(expectedCashCents({ openingCents: 20000, cashSalesCents: 11040, cardSalesCents: 3490, cashReturnsCents: 7510, cardReturnsCents: 1000 })).toBe(23530)
  })
  it("writes money the way each language reads it", () => {
    expect([posMoney(1842.6, "AZN", "az"), posMoney(1842.6, "AZN", "ru"), posMoney(1842.6, "AZN", "en"), posMoney(0.6, "AZN", "az"), posMoney(-24, "AZN", "az")]).toEqual(["1 842,60 ₼", "1 842,60 ₼", "1,842.60 ₼", "0,60 ₼", "−24,00 ₼"])
    expect([posQuantity(2, "az"), posQuantity(0.35, "az"), posQuantity(0.35, "en")]).toEqual(["2", "0,35", "0.35"])
  })
  it("writes the receipt as a message, and says it is not fiscal", () => {
    const text = receiptText(
      { number: 38, kind: "sale", shiftNumber: 12, lines: [{ productId: "paper", name: "Ofis kağızı A4", unit: null, price: 8.5, quantity: 2, total: 17 }], currency: "AZN", total: 17, vatPct: 18, vatAmount: 2.59, cashAmount: 17, cardAmount: 0, cashGiven: 20, change: 3, cashierName: "Aysel", createdAt: "2026-12-22T10:36:00.000Z" },
      { name: "«Nümunə Mağaza» MMC", voen: "1234567890", address: "" },
      { sale: "Satış çeki", refund: "Qaytarma çeki", shift: "Növbə", total: "CƏMİ", vat: "o cümlədən ƏDV", cash: "Nağd", card: "Kart", change: "Qalıq", cashier: "Kassir", notFiscal: "FİSKAL DEYİL" },
      "az",
    )
    const rows = text.split("\n")
    expect(rows.slice(0, 2)).toEqual(["«Nümunə Mağaza» MMC", "VÖEN 1234567890"])
    expect(rows).toContain("Satış çeki № 38 · Növbə 12")
    expect(rows).toContain("Ofis kağızı A4 × 2 — 17,00 ₼")
    expect(rows).toContain("CƏMİ: 17,00 ₼")
    expect(rows).toContain("o cümlədən ƏDV 18%: 2,59 ₼")
    expect(rows).toContain("Nağd: 20,00 ₼")
    expect(rows).toContain("Qalıq: 3,00 ₼")
    expect(rows).not.toContain("Kart: 0,00 ₼")
    expect(rows.at(-1)).toBe("FİSKAL DEYİL")
    // A fact the receipt does not have leaves no doubled blank row behind.
    expect(text).not.toMatch(/\n\n\n/)
  })
})
