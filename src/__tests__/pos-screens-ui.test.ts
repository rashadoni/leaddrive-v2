// @vitest-environment jsdom
// «Kassa» on the screen (owner 2026-12-22, mockup docs/mockups/trial-and-pos — «Давай»): the till — open the shift,
// goods, the receipt, payment, the issued receipt and a return by it — and the shift page with its count and close.
// Real components and the real words of the three languages; the server is a stand-in that answers what the routes
// answer (pos-postgres.test.ts holds the routes themselves).
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"

const state = vi.hoisted(() => ({ locale: "az" as "az" | "ru" | "en" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const all = {
    az: (await import("../../messages/az.json")).default,
    ru: (await import("../../messages/ru.json")).default,
    en: (await import("../../messages/en.json")).default,
  }
  return {
    ...actual,
    useLocale: () => state.locale,
    useTranslations: (namespace: string) => actual.createTranslator({ locale: state.locale, messages: all[state.locale] as never, namespace: namespace as never }),
  }
})
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}))

import { PosTill } from "@/components/pos/till"
import { PosShift } from "@/components/pos/shift-view"

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const ok = (data: unknown, status = 200) => () => json({ success: true, data }, status)
const refuse = (code: string, status: number, extra: Record<string, unknown> = {}) => () => json({ success: false, code, ...extra }, status)
let sent: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = []
/** What the stand-in server answers next, by path (the query is looked at by the answer itself). */
let answers: Record<string, (url: string) => Response> = {}

const CONTEXT = { currency: "AZN", vatPct: 18, company: { name: "«Nümunə Mağaza» MMC", voen: "1234567890", address: "Bakı ş., Nümunə küç. 1" } }
const SHIFT = { id: "shift-12", number: 12, currency: "AZN", openedById: "u-1", openedByName: "Aysel", openedAt: "2026-12-22T05:02:00.000Z", openingCash: 200, closedAt: null, closedByName: null, expectedCash: null, countedCash: null, closeNote: null }
const till = (over: Record<string, unknown> = {}) => ({ context: CONTEXT, shift: SHIFT, figures: null, cashier: "Aysel", maySell: true, answersForDesk: false, loyalty: false, ...over })
const item = (id: string, name: string, price: number, barcodes: string[] = []) => ({ id, name, price, unit: null, sku: null, barcodes })
const GOODS = [
  item("paper", "Ofis kağızı A4", 8.5, ["4760000000017"]), item("coffee", "Qəhvə 250 q", 12.9, ["4760000000024"]),
  item("notebook", "Dəftər A5", 2.4, ["4760000000031"]), item("cartridge", "Printer kartrici", 38),
]
const receipt = (over: Record<string, unknown> = {}) => ({
  id: "sale-38", number: 38, kind: "sale", refundOfId: null, refundOfNumber: null, shiftId: "shift-12", shiftNumber: 12,
  lines: [
    { productId: "paper", name: "Ofis kağızı A4", unit: null, price: 8.5, quantity: 2, total: 17 },
    { productId: "coffee", name: "Qəhvə 250 q", unit: null, price: 12.9, quantity: 1, total: 12.9 },
  ],
  currency: "AZN", total: 29.9, vatPct: 18, vatAmount: 4.56, cashAmount: 29.9, cardAmount: 0, cashGiven: 50, change: 20.1,
  contactId: null, customerName: null, pointsEarned: null, reason: null, cashierId: "u-1", cashierName: "Aysel", createdAt: "2026-12-22T10:36:00.000Z", returned: 0, ...over,
})

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  state.locale = "az"
  sent = []
  answers = { "/api/v1/pos/till": ok(till()), "/api/v1/pos/catalog": ok({ items: GOODS, total: GOODS.length, sellable: GOODS.length }) }
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null })
    const answer = answers[url.split("?")[0]]
    if (!answer) throw new Error(`unexpected request ${method} ${url}`)
    return answer(url)
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

const settle = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(node: ReactNode) {
  await act(async () => { root.render(node) })
  await settle()
  await settle()
}
const by = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const text = (testId: string) => by(testId)?.textContent ?? null
const click = async (target: string | HTMLElement) => { await act(async () => { (typeof target === "string" ? by(target)! : target).click() }); await settle() }
async function type(testId: string, value: string) {
  const element = by(testId) as HTMLInputElement | HTMLTextAreaElement
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const posts = (path: string) => sent.filter((one) => one.method === "POST" && one.url === path).map((one) => one.body!)
/** A scanner types fast and ends with Enter; the page reads it wherever the cursor is. */
async function scan(code: string) {
  let at = 1000 + performance.now()
  await act(async () => {
    for (const character of [...code, "Enter"]) {
      at += 8
      const event = new KeyboardEvent("keydown", { key: character, code: character === "Enter" ? "Enter" : /\d/.test(character) ? `Digit${character}` : `Key${character.toUpperCase()}`, bubbles: true, cancelable: true })
      Object.defineProperty(event, "timeStamp", { value: at })
      window.dispatchEvent(event)
    }
  })
  await settle()
}
/** The screen as it stands, for the eye (scratch only: `POS_DUMP_DIR`). */
function snap(name: string) {
  const dir = process.env.POS_DUMP_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, `${state.locale}-${name}.html`), container.innerHTML)
}

describe("the till", () => {
  it("asks to open the shift first, and says in words when the amount is not an amount", async () => {
    answers["/api/v1/pos/till"] = ok(till({ shift: null }))
    await show(createElement(PosTill))
    expect(by("pos-open-shift")!.textContent).toContain("Növbəni açın")
    expect(by("pos-till")).toBeNull()
    snap("open-shift")
    answers["/api/v1/pos/shift"] = refuse("BAD_AMOUNT", 400)
    await type("pos-opening-cash", "iki yüz")
    await click("pos-open-button")
    expect(text("pos-opening-problem")).toBe("Məbləği rəqəmlə yazın, məsələn 200 və ya 200,50.")
    // Typing again takes the message away; a real amount opens the till.
    await type("pos-opening-cash", "200")
    expect(by("pos-opening-problem")).toBeNull()
    answers["/api/v1/pos/shift"] = ok({ shift: SHIFT, already: false }, 201)
    await click("pos-open-button")
    expect(posts("/api/v1/pos/shift").at(-1)).toEqual({ openingCash: "200" })
    expect(text("pos-shift-chip")).toBe("Növbə 12 · Aysel")
    expect(by("pos-goods")!.querySelectorAll("button")).toHaveLength(4)
  })

  it("tells a person who may only look that a cashier sells", async () => {
    answers["/api/v1/pos/till"] = ok(till({ shift: null, maySell: false }))
    await show(createElement(PosTill))
    expect(by("pos-open-shift")!.textContent).toContain("Sizə kassada yalnız baxmaq icazəsi verilib")
    expect(by("pos-open-button")).toBeNull()
  })

  it("puts a pressed product on the receipt and counts it as the server will", async () => {
    await show(createElement(PosTill))
    expect(text("pos-cart-empty")).toContain("Mala basın")
    expect((by("pos-pay") as HTMLButtonElement).disabled).toBe(true)
    snap("till-empty")
    await click("pos-item-paper")
    await click("pos-item-paper")
    await click("pos-item-coffee")
    await click("pos-item-notebook")
    await click("pos-more-notebook")
    await click("pos-more-notebook")
    await click("pos-item-cartridge")
    expect(text("pos-total")).toBe("75,10 ₼")
    expect(text("pos-vat")).toBe("11,46 ₼")
    expect(by("pos-cart")!.textContent).toContain("Mal sayı: 7")
    expect(by("pos-line-notebook")!.textContent).toContain("2,40 ₼ × 3")
    expect(text("pos-pay")).toBe("Ödəniş al · 75,10 ₼")
    snap("till-cart")
    // Less of a line, down to none: the line leaves the receipt.
    await click("pos-less-cartridge")
    expect(by("pos-line-cartridge")).toBeNull()
    expect(text("pos-total")).toBe("37,10 ₼")
    await click("pos-clear")
    expect(by("pos-lines")).toBeNull()
  })

  it("reads a scanner wherever the cursor is, and offers to give an unknown barcode to a product", async () => {
    await show(createElement(PosTill))
    await scan("4760000000024")
    expect(by("pos-line-coffee")!.textContent).toContain("Qəhvə 250 q")
    // A code no loaded product carries is asked of the server; unknown there too — it may be given to a product.
    answers["/api/v1/pos/catalog"] = (url) => (url.includes("barcode=") ? refuse("UNKNOWN_BARCODE", 404)() : ok({ items: GOODS, total: 4, sellable: 4 })())
    await scan("4760000000055")
    expect(sent.some((one) => one.url === "/api/v1/pos/catalog?barcode=4760000000055")).toBe(true)
    expect(text("pos-bind")).toContain("İndi malın üstünə basın — 4760000000055 barkodu ona bağlanacaq.")
    snap("till-bind")
    answers["/api/v1/pos/barcodes"] = ok({ item: item("cartridge", "Printer kartrici", 38, ["4760000000055"]) })
    await click("pos-item-cartridge")
    expect(posts("/api/v1/pos/barcodes")).toEqual([{ productId: "cartridge", code: "4760000000055" }])
    expect(text("pos-notice")).toBe("Barkod «Printer kartrici» malına bağlandı.")
    expect(by("pos-line-cartridge")).not.toBeNull()
    // From now on the same scan is that product, with no question to the server.
    const before = sent.length
    await scan("4760000000055")
    expect(sent.length).toBe(before)
    expect(by("pos-line-cartridge")!.textContent).toContain("38,00 ₼ × 2")
  })

  it("says whose barcode it is when another product already has it", async () => {
    await show(createElement(PosTill))
    answers["/api/v1/pos/catalog"] = (url) => (url.includes("barcode=") ? refuse("UNKNOWN_BARCODE", 404)() : ok({ items: GOODS, total: 4, sellable: 4 })())
    await scan("4760000000099")
    answers["/api/v1/pos/barcodes"] = refuse("BARCODE_TAKEN", 409, { productName: "Çay 100 q" })
    await click("pos-item-cartridge")
    expect(text("pos-notice")).toBe("Bu barkod artıq «Çay 100 q» malındadır.")
    expect(by("pos-line-cartridge")).toBeNull()
  })

  it("takes cash with change, the card, and a split — and sends products and quantities, never amounts", async () => {
    await show(createElement(PosTill))
    await click("pos-item-paper")
    await click("pos-item-paper")
    await click("pos-item-coffee")
    await click("pos-pay")
    expect(by("pos-payment")!.textContent).toContain("Necə ödəyir?")
    expect(by("pos-change")).toBeNull()
    // The notes a cashier is likely handed for 29,90.
    expect([...by("pos-payment")!.querySelectorAll("[data-testid^='pos-given-']")].map((button) => button.textContent)).toEqual(["Dəqiq məbləğ", "30,00 ₼", "40,00 ₼", "50,00 ₼"])
    await click("pos-given-5000")
    expect(text("pos-change")).toBe("20,10 ₼")
    snap("till-pay-cash")
    // Less than the total is said in words, and nothing is sent.
    await type("pos-given", "20")
    await click("pos-issue")
    expect(text("pos-payment-problem")).toBe("Verilən pul çatmır.")
    expect(posts("/api/v1/pos/sales")).toEqual([])
    // A split: the card's part, the rest in cash.
    await click("pos-method-split")
    await type("pos-card-part", "10")
    expect(text("pos-cash-part")).toBe("Nağd hissə: 19,90 ₼")
    snap("till-pay-split")
    await click("pos-method-card")
    expect(by("pos-given")).toBeNull()
    snap("till-pay-card")
    await click("pos-method-cash")
    await click("pos-given-5000")

    answers["/api/v1/pos/sales"] = ok({ receipt: receipt(), repeated: false, points: null }, 201)
    await click("pos-issue")
    const body = posts("/api/v1/pos/sales")[0]
    expect(body).toMatchObject({ lines: [{ productId: "paper", quantity: 2 }, { productId: "coffee", quantity: 1 }], payment: { method: "cash", cashGiven: "50", cardPart: null }, contactId: null })
    expect(String(body.requestKey)).toMatch(/^s-[0-9a-f-]{36}$/)
    expect(JSON.stringify(body)).not.toMatch(/price|total/)

    // The receipt: recorded, not fiscal, and what can be done with it.
    expect(text("pos-done-title")).toBe("Satış yazıldı")
    expect(by("pos-done")!.textContent).toContain("Çek № 38")
    expect(by("pos-not-fiscal")!.textContent).toContain("Bu çek fiskal deyil")
    expect(text("pos-paper-not-fiscal")).toBe("FİSKAL DEYİL")
    const paper = by("pos-paper")!.textContent!
    for (const piece of ["«Nümunə Mağaza» MMC", "VÖEN 1234567890", "Satış çeki № 38 · Növbə 12", "Ofis kağızı A4 × 2", "CƏMİ", "29,90 ₼", "o cümlədən ƏDV 18%", "4,56 ₼", "Nağd", "50,00 ₼", "Qalıq", "20,10 ₼", "Aysel"]) expect(paper, piece).toContain(piece)
    const whatsapp = by("pos-whatsapp") as HTMLAnchorElement
    expect(whatsapp.href.startsWith("https://wa.me/?text=")).toBe(true)
    expect(decodeURIComponent(whatsapp.href.split("text=")[1])).toContain("Satış çeki № 38 · Növbə 12")
    expect(by("pos-points")).toBeNull()
    snap("done")
    // «Yeni satış» is an empty receipt with a key of its own.
    await click("pos-new-sale")
    expect(text("pos-cart-empty")).toContain("Mala basın")
    await click("pos-item-coffee")
    await click("pos-pay")
    await click("pos-issue")
    expect(posts("/api/v1/pos/sales")[1].requestKey).not.toBe(body.requestKey)
  })

  it("keeps the same key while the cart stands, so a retry is the same receipt", async () => {
    await show(createElement(PosTill))
    await click("pos-item-coffee")
    await click("pos-pay")
    answers["/api/v1/pos/sales"] = () => json({ error: "boom" }, 500)
    await click("pos-issue")
    expect(text("pos-payment-problem")).toBe("Satış yazılmadı. Yenidən cəhd edin.")
    answers["/api/v1/pos/sales"] = ok({ receipt: receipt({ lines: [{ productId: "coffee", name: "Qəhvə 250 q", unit: null, price: 12.9, quantity: 1, total: 12.9 }], total: 12.9, cashAmount: 12.9, cashGiven: 12.9, change: 0, vatAmount: 1.97 }), repeated: false, points: null }, 201)
    await click("pos-issue")
    const keys = posts("/api/v1/pos/sales").map((body) => body.requestKey)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
  })

  it("takes a product that is no longer sold off the receipt, and sends the cashier back to open a closed shift", async () => {
    await show(createElement(PosTill))
    await click("pos-item-coffee")
    await click("pos-item-paper")
    await click("pos-pay")
    answers["/api/v1/pos/sales"] = refuse("CART_UNKNOWN_PRODUCT", 409, { productId: "coffee" })
    await click("pos-issue")
    expect(by("pos-line-coffee")).toBeNull()
    expect(text("pos-notice")).toBe("Mallardan biri artıq satışda deyil — çek yeniləndi, yenidən yoxlayın.")
    await click("pos-pay")
    answers["/api/v1/pos/sales"] = refuse("NO_OPEN_SHIFT", 409)
    await click("pos-issue")
    expect(by("pos-open-shift")!.textContent).toContain("Növbə bağlıdır — əvvəlcə növbəni açın.")
  })

  it("adds a customer where the company has loyalty, and says what the sale earned", async () => {
    answers["/api/v1/pos/till"] = ok(till({ loyalty: true }))
    await show(createElement(PosTill))
    expect(text("pos-customer")).toContain("Müştəri əlavə etsəniz, bu satışa görə xal yazılacaq.")
    await click("pos-customer-add")
    answers["/api/v1/loyalty-accounts/resolve"] = () => json({ error: "not found" }, 404)
    await type("pos-customer-query", "0500000009")
    await click("pos-customer-find")
    expect(text("pos-customer-problem")).toBe("Müştəri tapılmadı.")
    answers["/api/v1/loyalty-accounts/resolve"] = () => json({ member: { contactId: "contact-leyla", name: "Leyla Həsənova", points: 240, phone: "+994 50 000 00 01" } })
    await type("pos-customer-query", "0500000001")
    await click("pos-customer-find")
    expect(text("pos-customer")).toContain("Leyla Həsənova· 240 xal")
    snap("till-customer")
    await click("pos-item-cartridge")
    await click("pos-pay")
    await click("pos-method-card")
    answers["/api/v1/pos/sales"] = ok({ receipt: receipt({ contactId: "contact-leyla", customerName: "Leyla Həsənova", pointsEarned: 38, total: 38, cashAmount: 0, cardAmount: 38, cashGiven: null, change: 0 }), repeated: false, points: { earned: 38, balance: 278 } }, 201)
    await click("pos-issue")
    expect(posts("/api/v1/pos/sales")[0]).toMatchObject({ contactId: "contact-leyla", payment: { method: "card", cashGiven: null } })
    expect(text("pos-points")).toBe("Leyla Həsənova: 38 xal yazıldıBalans: 278 xal.")
    // The receipt goes to the customer's own WhatsApp number.
    expect((by("pos-whatsapp") as HTMLAnchorElement).href.startsWith("https://wa.me/994500000001?text=")).toBe(true)
    snap("done-points")
  })

  it("takes a return by the receipt: the reason is asked for, the rest is counted by the server", async () => {
    await show(createElement(PosTill))
    await click("pos-item-paper")
    await click("pos-pay")
    answers["/api/v1/pos/sales"] = ok({ receipt: receipt(), repeated: false, points: null }, 201)
    await click("pos-issue")
    await click("pos-refund-open")
    expect(by("pos-refund")).not.toBeNull()
    expect(text("pos-refund-confirm")).toBe("Qaytar · 29,90 ₼")
    snap("refund")
    await click("pos-refund-confirm")
    expect(text("pos-refund-problem")).toBe("Səbəbi yazın.")
    expect(posts("/api/v1/pos/sales/sale-38/refund")).toEqual([])
    // Only the coffee comes back: the button says what that is.
    await click("pos-refund-line-paper")
    expect(text("pos-refund-confirm")).toBe("Qaytar · 12,90 ₼")
    await type("pos-refund-reason", "Qəhvə köhnədir")
    answers["/api/v1/pos/sales/sale-38/refund"] = refuse("NOT_YOUR_SHIFT", 403)
    await click("pos-refund-confirm")
    expect(text("pos-refund-problem")).toBe("Bu çek başqa növbənindir — qaytarmanı menecer edir.")
    answers["/api/v1/pos/sales/sale-38/refund"] = ok({
      receipt: receipt({ id: "sale-39", number: 39, kind: "refund", refundOfId: "sale-38", refundOfNumber: 38, lines: [{ productId: "coffee", name: "Qəhvə 250 q", unit: null, price: 12.9, quantity: 1, total: 12.9 }], total: 12.9, cashAmount: 12.9, cashGiven: null, change: 0, vatAmount: 1.97, reason: "Qəhvə köhnədir" }),
      repeated: false, points: null,
    }, 201)
    await click("pos-refund-confirm")
    const sentReturns = posts("/api/v1/pos/sales/sale-38/refund")
    expect(sentReturns).toHaveLength(2)
    // The same dialog, the same key: a retry after a refusal is the same return.
    expect(sentReturns[0].requestKey).toBe(sentReturns[1].requestKey)
    expect(sentReturns[1]).toMatchObject({ reason: "Qəhvə köhnədir", lines: [{ productId: "coffee", quantity: 1 }] })
    expect(text("pos-done-title")).toBe("Qaytarma yazıldı")
    expect(by("pos-paper")!.textContent).toContain("Qaytarma çeki № 39 · Növbə 12")
    expect(by("pos-paper")!.textContent).toContain("№ 38 çeki üzrə")
    expect(by("pos-refund-open")).toBeNull()
    snap("done-refund")
  })

  it("says there is nothing to sell when the catalog has no goods for the till", async () => {
    answers["/api/v1/pos/catalog"] = ok({ items: [], total: 0, sellable: 0 })
    await show(createElement(PosTill))
    expect(by("pos-empty")!.textContent).toContain("Kassada satılacaq mal yoxdur")
    expect(by("pos-empty")!.querySelector("a")!.getAttribute("href")).toBe("/products/new")
    snap("till-no-goods")
  })

  it("speaks Russian and English with the same screen", async () => {
    state.locale = "ru"
    await show(createElement(PosTill))
    await click("pos-item-paper")
    expect(text("pos-pay")).toBe("Принять оплату · 8,50 ₼")
    expect(by("pos-cart")!.textContent).toContain("Товаров: 1")
    snap("till-cart")
    await act(async () => { root.unmount() })
    root = createRoot(container)
    state.locale = "en"
    await show(createElement(PosTill))
    // Thirty of the dearest thing: thousands are grouped the English way.
    for (let press = 0; press < 30; press += 1) await click("pos-item-cartridge")
    expect(text("pos-pay")).toBe("Take payment · 1,140.00 ₼")
  })
})

describe("the shift page", () => {
  const FIGURES = { receipts: 37, returns: 1, sales: 1842.6, cash: 1120, card: 722.6, cashReceipts: 23, cardReceipts: 14, cashReturns: 24, cardReturns: 0, expectedCash: 1296 }
  const pastRow = (number: number, over: Record<string, unknown> = {}) => ({ ...SHIFT, id: `shift-${number}`, number, figures: FIGURES, ...over })
  beforeEach(() => {
    answers["/api/v1/pos/shift"] = ok({ shift: SHIFT, figures: FIGURES, receipts: [receipt(), receipt({ id: "sale-37", number: 37, returned: 29.9 }), receipt({ id: "sale-36", number: 36, kind: "refund", refundOfId: "sale-30", refundOfNumber: 30, total: 24, cashAmount: 24, cashGiven: null, change: 0 })] })
    answers["/api/v1/pos/shifts"] = ok({ shifts: [pastRow(12), pastRow(11, { openedByName: "Rauf", closedAt: "2026-12-21T15:00:00.000Z", expectedCash: 900, countedCash: 895 })], everybody: true })
  })

  it("says what the drawer should hold and shows the difference as the cashier counts", async () => {
    await show(createElement(PosShift))
    expect(text("pos-shift-title")).toBe("Növbə № 12")
    expect(text("pos-shift-receipts")).toBe("37")
    expect(text("pos-shift-sales")).toBe("1 842,60 ₼")
    expect(text("pos-shift-cash")).toBe("1 120,00 ₼")
    expect(text("pos-shift-card")).toBe("722,60 ₼")
    expect(text("pos-shift-expected")).toBe("1 296,00 ₼")
    expect(by("pos-difference")).toBeNull()
    snap("shift-open")
    await type("pos-counted", "1296")
    expect(text("pos-difference")).toBe("fərq yoxdur")
    await type("pos-counted", "1 290,50")
    expect(text("pos-difference")).toBe("çatışmır: 5,50 ₼")
    await type("pos-counted", "1300")
    expect(text("pos-difference")).toBe("artıqdır: 4,00 ₼")
    snap("shift-count")
    // The e-kassa is said to be absent, with what a real fiscal receipt needs.
    expect(by("pos-ekassa")!.textContent).toContain("E-kassa hələ qoşulmayıb")
    expect(by("pos-ekassa")!.querySelectorAll("li")).toHaveLength(3)
    // The last shifts: a difference is shown where the count and the drawer parted.
    expect(by("pos-history-11")!.textContent).toContain("Rauf")
    expect(by("pos-history-11")!.textContent).toContain("− 5,00 ₼")
    expect(by("pos-history-12")!.textContent).toContain("açıqdır")
  })

  it("closes the shift with the count and the note, whatever the difference", async () => {
    await show(createElement(PosShift))
    await type("pos-counted", "çox")
    await click("pos-close")
    expect(text("pos-close-problem")).toBe("Sayılan pulu rəqəmlə yazın.")
    expect(posts("/api/v1/pos/shift/close")).toEqual([])
    await type("pos-counted", "1290,50")
    await type("pos-close-note", "5,50 çatışmır")
    const closedShift = { ...SHIFT, closedAt: "2026-12-22T15:05:00.000Z", closedByName: "Aysel", expectedCash: 1296, countedCash: 1290.5, closeNote: "5,50 çatışmır" }
    answers["/api/v1/pos/shift/close"] = ok({ shift: closedShift, figures: FIGURES })
    answers["/api/v1/pos/shift"] = ok({ shift: closedShift, figures: FIGURES, receipts: [] })
    await click("pos-close")
    expect(posts("/api/v1/pos/shift/close")).toEqual([{ countedCash: "1290,50", note: "5,50 çatışmır" }])
    expect(text("pos-shift-title")).toBe("Növbə № 12 bağlandı")
    expect(text("pos-closed-text")).toBe("Sayılan pul: 1 290,50 ₼. Olmalı idi: 1 296,00 ₼. 5,50 çatışmır")
    expect(by("pos-close")).toBeNull()
    snap("shift-closed")
  })

  it("opens a receipt of the shift and returns it; a receipt returned whole offers no return", async () => {
    await show(createElement(PosShift))
    expect(by("pos-receipt-37")!.textContent).toContain("qaytarılıb: 29,90 ₼")
    expect(by("pos-receipt-refund-37")).toBeNull()
    expect(by("pos-receipt-refund-36")).toBeNull()
    expect(by("pos-receipt-36")!.textContent).toContain("Qaytarma")
    await click("pos-receipt-open-38")
    expect(by("pos-paper")!.textContent).toContain("Satış çeki № 38 · Növbə 12")
    snap("shift-receipt")
    await click("pos-receipt-refund-38")
    await type("pos-refund-reason", "Müştəri qaytardı")
    answers["/api/v1/pos/sales/sale-38/refund"] = ok({ receipt: receipt({ id: "sale-39", number: 39, kind: "refund", refundOfId: "sale-38", refundOfNumber: 38 }), repeated: false, points: "taken_back" }, 201)
    await click("pos-refund-confirm")
    // Everything left is asked for by saying nothing: the server works out what is left.
    expect(posts("/api/v1/pos/sales/sale-38/refund")[0]).not.toHaveProperty("lines")
    expect(text("pos-receipts-said")).toBe("Çeki qaytar — № 38: 29,90 ₼ · Bu satışın xalları geri alındı.")
  })

  it("leads to the till when no shift is open", async () => {
    answers["/api/v1/pos/shift"] = ok({ shift: null })
    answers["/api/v1/pos/shifts"] = ok({ shifts: [], everybody: false })
    await show(createElement(PosShift))
    expect(by("pos-shift-none")!.textContent).toContain("Açıq növbəniz yoxdur")
    expect(by("pos-shift-none")!.querySelector("a")!.getAttribute("href")).toBe("/pos")
    expect(by("pos-history")!.textContent).toContain("Hələ növbə yoxdur.")
    snap("shift-none")
  })
})
