// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Who is looking: the catalog list offers «put on sale» only to someone who may change the catalog.
const viewer: { role: string; plan?: string; modules?: Record<string, boolean> } = { role: "admin" }
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: viewer }, status: "authenticated" }) }))

import { QuoteBlocksEditor } from "@/components/cpq/quote-blocks-editor"
import { editorLineOf, editorLinesBody, editorTermsBody, editorTermsOf, type EditorLine, type EditorTerms } from "@/lib/cpq/editor"

/**
 * A quote in blocks on the screen (owner 2026-12-05, mockup «Продукты и КП с подпиской» — «Давай»): the offer he
 * sent a customer in a chat — a subscription per camera, a one-time setup, 1C by agreement — as the quote page
 * shows and counts it. Real React in jsdom with the real Russian texts; the catalog is `fetch`.
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const q = ru.quoteBlocks as Record<string, string>
const o = ru.productOffer as Record<string, any>
const CAMERA = [{ from: 1, price: 25 }, { from: 6, price: 20 }, { from: 21, price: 15 }]

const SAVED = [
  { id: "l1", productId: "p1", productName: "Visitor Analytics — подписка", quantity: "8", unitPrice: "20", billingPeriod: "month", unit: "камера", productType: "subscription", priceTiers: CAMERA },
  { id: "l2", productId: "p2", productName: "Установка и настройка", quantity: "1", unitPrice: "150", billingPeriod: "once", unit: "филиал", productType: "service" },
  { id: "l3", productId: "p3", productName: "Интеграция с 1С", quantity: "1", unitPrice: "0", billingPeriod: "once", optional: true, priceOnRequest: true },
]

let container: HTMLDivElement
let root: Root
let state: { lines: EditorLine[]; terms: EditorTerms }
let catalog: unknown[] = []

function Harness({ lines: startLines, terms: startTerms, disabled }: { lines: EditorLine[]; terms: EditorTerms; disabled?: boolean }) {
  const [lines, setLines] = useState(startLines)
  const [terms, setTerms] = useState(startTerms)
  state = { lines, terms }
  return createElement(QuoteBlocksEditor, { lines, onLinesChange: setLines, terms, onTermsChange: setTerms, currency: "AZN", disabled })
}

const tidy = (text: string | null | undefined) => (text ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim()
const section = (label: string) => container.querySelector<HTMLElement>(`section[aria-label="${label}"]`)
const totals = () => tidy(container.querySelector(`aside[aria-label="${q.totalsTitle}"]`)?.textContent)
const buttonIn = (scope: Element, label: string) => [...scope.querySelectorAll("button")].find((b) => tidy(b.textContent) === label || b.getAttribute("aria-label") === label)!
async function click(element: Element) {
  await act(async () => { (element as HTMLElement).click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
async function render(lines = SAVED.map(editorLineOf), terms = editorTermsOf({}), disabled = false) {
  const intl = { locale: "ru", timeZone: "Asia/Baku", messages: ru } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(Harness, { lines, terms, disabled }))))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  catalog = []
  viewer.role = "admin"
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: catalog }), { status: 200 })))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("the quote page in blocks", () => {
  it("puts each line into the block it is paid in, with the block's own total — and never one sum of both", async () => {
    await render()
    const monthly = section(o.block.month)!
    const once = section(o.block.once)!
    const optional = section(q.optionalTitle)!
    expect(tidy(monthly.textContent)).toContain("160,00 AZN / мес")
    expect(monthly.querySelector<HTMLInputElement>(`[aria-label="${q.lineName}"]`)!.value).toBe("Visitor Analytics — подписка")
    expect(tidy(once.textContent)).toContain("150,00 AZN")
    expect(once.querySelector<HTMLInputElement>(`[aria-label="${q.lineName}"]`)!.value).toBe("Установка и настройка")
    expect(tidy(optional.textContent)).toContain(o.notInTotal)
    expect(tidy(optional.textContent)).toContain(o.onRequest)
    // No yearly lines — no yearly block.
    expect(section(o.block.year)).toBeNull()
    // 310 = 160 + 150 is a sum nobody pays.
    expect(tidy(container.textContent)).not.toContain("310,00")
    // No term chosen: the first twelve months stand for the whole.
    expect(totals()).toContain(q.forFirstYear)
    expect(totals()).toContain("2 070,00 AZN")
  })

  it("the price follows the quantity: the hint says how many more make it cheaper, and the step moves", async () => {
    await render()
    const monthly = section(o.block.month)!
    expect(tidy(monthly.textContent)).toContain("20 AZN / камера в месяц")
    expect(tidy(monthly.textContent)).toContain("Ещё 13 — и цена станет 15 AZN")

    await type(monthly.querySelector<HTMLInputElement>(`[aria-label="${q.qty}"]`)!, "21")
    expect(tidy(section(o.block.month)!.textContent)).toContain("15 AZN / камера в месяц")
    expect(tidy(section(o.block.month)!.textContent)).toContain("315,00 AZN / мес")
    expect(tidy(section(o.block.month)!.textContent)).not.toContain("Ещё")

    await click(buttonIn(section(o.block.month)!, q.qtyLess))
    expect(tidy(section(o.block.month)!.textContent)).toContain("400,00 AZN / мес")
    // What goes to the server is the reached step's price, with the steps themselves.
    expect(editorLinesBody(state.lines)[0]).toMatchObject({ quantity: "20", unitPrice: "20", billingPeriod: "month", unit: "камера", priceTiers: CAMERA })
  })

  it("VAT on top, a term and a trial: the three numbers of the approved mockup", async () => {
    await render()
    await click(container.querySelector("#quote-vat")!)
    expect(tidy(section(o.block.month)!.textContent)).toContain("188,80 AZN / мес")
    expect(tidy(section(o.block.once)!.textContent)).toContain("177,00 AZN")
    await click(buttonIn(container.querySelector("aside")!, "12 мес."))
    expect(totals()).toContain("За 12 мес.")
    expect(totals()).toContain("2 442,60 AZN")
    await click(container.querySelector("#quote-trial")!)
    expect(container.querySelector<HTMLInputElement>(`[aria-label="${q.trialDays}"]`)!.value).toBe("14")

    expect(editorTermsBody(state.terms)).toEqual({
      discountAmount: "0", discountPct: null, monthlyDiscountPct: null, yearlyDiscountPct: null, optionalDiscountPct: null, vatPct: 18, termMonths: 12, trialDays: 14, showTermTotal: false,
    })
    // The sum over the term goes to the customer only when ticked (owner 2026-12-11).
    await click(container.querySelector("#quote-show-term-total")!)
    expect(editorTermsBody(state.terms).showTermTotal).toBe(true)
    // A private person pays no VAT (owner 2026-12-13): the sums go back to the prices themselves.
    await click(container.querySelector("#quote-vat-person")!)
    expect(editorTermsBody(state.terms).vatPct).toBeNull()
    expect(tidy(section(o.block.month)!.textContent)).toContain("160,00 AZN / мес")
    await click(container.querySelector("#quote-vat")!)
    // 24 months: the setup once, the subscription twenty-four times.
    await click(buttonIn(container.querySelector("aside")!, "24 мес."))
    expect(totals()).toContain("4 708,20 AZN")
  })

  it("the optional block has its discount too: the options show their discounted prices, and no total moves (owner 2026-12-07)", async () => {
    // His first quote: 1C integration 250 and Visitor Analytics setup 30 × 150 as options, beside the subscription.
    const lines = [
      ...SAVED.slice(0, 2),
      { id: "o1", productName: "1C inteqrasiyası", quantity: "1", unitPrice: "250", billingPeriod: "once", unit: "filial", optional: true, productType: "service" },
      { id: "o2", productName: "İmplementasiya Visitor analytics", quantity: "30", unitPrice: "150", billingPeriod: "once", unit: "filial", optional: true, productType: "service" },
      SAVED[2],
    ].map(editorLineOf)
    await render(lines)
    const optional = () => section(q.optionalTitle)!
    const row = () => optional().querySelector<HTMLElement>('[data-testid="optional-block-discount"]')!
    expect(tidy(row().textContent)).toContain(q.blockDiscount)
    const before = totals()
    expect(before).toContain("2 070,00 AZN")

    await click(buttonIn(row(), "10%"))
    // Each priced option: the price as written, struck, and the price offered; «by agreement» keeps no price.
    expect([...optional().querySelectorAll('[data-testid="option-full-price"]')].map((el) => tidy(el.textContent))).toEqual(["250,00 AZN", "4 500,00 AZN"])
    expect([...optional().querySelectorAll('[data-testid="option-offered-price"]')].map((el) => tidy(el.textContent))).toEqual(["225,00 AZN", "4 050,00 AZN"])
    expect(tidy(optional().textContent)).toContain(o.onRequest)
    expect(tidy(row().textContent)).toContain(q.optionalDiscountNote)
    // Options are still counted nowhere: the totals and the contract's sum are what they were.
    expect(totals().split(q.wholeDiscount)[0]).toBe(before.split(q.wholeDiscount)[0])
    expect(totals()).toContain("2 070,00 AZN")
    expect(editorTermsBody(state.terms)).toMatchObject({ optionalDiscountPct: 10, monthlyDiscountPct: null, discountAmount: "0", discountPct: null })

    // Its own percent, then «No» clears it.
    await type(row().querySelector<HTMLInputElement>(`[aria-label="${q.discountOwn}"]`)!, "12.5")
    expect([...optional().querySelectorAll('[data-testid="option-offered-price"]')].map((el) => tidy(el.textContent))).toEqual(["218,75 AZN", "3 937,50 AZN"])
    await click(buttonIn(row(), q.discountNone))
    expect(optional().querySelectorAll('[data-testid="option-offered-price"]')).toHaveLength(0)
    expect(editorTermsBody(state.terms)).toMatchObject({ optionalDiscountPct: null })
  })

  it("a saved optional discount opens selected; options only «by agreement» get no discount row", async () => {
    const priced = [{ id: "o1", productName: "1C inteqrasiyası", quantity: "1", unitPrice: "250", optional: true }].map(editorLineOf)
    await render(priced, editorTermsOf({ optionalDiscountPct: "15.00" }))
    const row = section(q.optionalTitle)!.querySelector<HTMLElement>('[data-testid="optional-block-discount"]')!
    expect(buttonIn(row, "15%").className).toContain("crm-choice-selected")
    expect(tidy(section(q.optionalTitle)!.querySelector('[data-testid="option-offered-price"]')!.textContent)).toBe("212,50 AZN")
    act(() => root.unmount())
    root = createRoot(container)

    await render([SAVED[2]].map(editorLineOf))
    expect(section(q.optionalTitle)!.querySelector('[data-testid="optional-block-discount"]')).toBeNull()
  })

  it("a discount is a block's own: ten percent off the subscription leaves the setup as it was", async () => {
    await render()
    await click(buttonIn(section(o.block.month)!, "10%"))
    expect(tidy(section(o.block.month)!.textContent)).toContain("144,00 AZN / мес")
    expect(tidy(section(o.block.month)!.textContent)).toContain("скидка −16,00 AZN")
    expect(tidy(section(o.block.once)!.textContent)).toContain("150,00 AZN")
    expect(editorTermsBody(state.terms)).toMatchObject({ monthlyDiscountPct: 10, discountAmount: "0", discountPct: null })
  })

  it("the own percent keeps what is typed: «50» is typed key by key, and no button lights on its way (owner 2026-12-07)", async () => {
    await render()
    const monthly = () => section(o.block.month)!
    const own = () => monthly().querySelector<HTMLInputElement>(`[aria-label="${q.discountOwn}"]`)!
    // «5» is also a button: the field used to empty itself here and light «5%».
    await type(own(), "5")
    expect(own().value).toBe("5")
    expect(buttonIn(monthly(), "5%").className).not.toContain("crm-choice-selected")
    await type(own(), "50")
    expect(own().value).toBe("50")
    expect(tidy(monthly().textContent)).toContain("80,00 AZN / мес")
    expect(editorTermsBody(state.terms)).toMatchObject({ monthlyDiscountPct: 50 })
    // A comma is a decimal mark, letters are not taken, nothing past 100.
    await type(own(), "12,5x")
    expect(own().value).toBe("12.5")
    await type(own(), "150")
    expect(own().value).toBe("100")
    // A button clears the own field and lights itself.
    await click(buttonIn(monthly(), "10%"))
    expect(own().value).toBe("")
    expect(buttonIn(monthly(), "10%").className).toContain("crm-choice-selected")
  })

  it("one discount for the whole quote goes on every block, the options too; blocks changed one by one show as different", async () => {
    const lines = [...SAVED.slice(0, 2), { id: "o1", productName: "1C inteqrasiyası", quantity: "1", unitPrice: "350", optional: true }, SAVED[2]].map(editorLineOf)
    await render(lines)
    const whole = () => container.querySelector<HTMLElement>('[data-testid="quote-whole-discount"]')!
    expect(tidy(whole().textContent)).toContain(q.wholeDiscount)
    expect(buttonIn(whole(), q.discountNone).className).toContain("crm-choice-selected")

    await type(whole().querySelector<HTMLInputElement>('[data-testid="quote-whole-discount-own"]')!, "50")
    expect(editorTermsBody(state.terms)).toMatchObject({ discountAmount: "0", discountPct: "50", monthlyDiscountPct: 50, yearlyDiscountPct: 50, optionalDiscountPct: 50 })
    expect(tidy(section(o.block.month)!.textContent)).toContain("80,00 AZN / мес")
    expect(tidy(section(o.block.once)!.textContent)).toContain("75,00 AZN")
    expect(tidy(section(q.optionalTitle)!.querySelector('[data-testid="option-offered-price"]')!.textContent)).toBe("175,00 AZN")
    // The struck price stands above the offered one, not beside it: side by side they ran past the block's edge.
    expect(section(q.optionalTitle)!.querySelector('[data-testid="option-full-price"]')!.className).toContain("block")
    // Each block's own field shows the percent the whole row put there.
    expect(section(o.block.month)!.querySelector<HTMLInputElement>(`[aria-label="${q.discountOwn}"]`)!.value).toBe("50")

    // One block changed on its own: the whole row lights nothing and says the blocks differ.
    await click(buttonIn(section(o.block.month)!, "10%"))
    expect([...whole().querySelectorAll("button")].filter((b) => b.className.includes("crm-choice-selected"))).toEqual([])
    expect(tidy(whole().textContent)).toContain(q.wholeDiscountMixed)
    expect(whole().querySelector<HTMLInputElement>('[data-testid="quote-whole-discount-own"]')!.value).toBe("")

    // A button of the whole row puts one percent everywhere again; «No» clears them all.
    await click(buttonIn(whole(), "15%"))
    expect(editorTermsBody(state.terms)).toMatchObject({ discountPct: "15", monthlyDiscountPct: 15, yearlyDiscountPct: 15, optionalDiscountPct: 15 })
    expect(buttonIn(whole(), "15%").className).toContain("crm-choice-selected")
    await click(buttonIn(whole(), q.discountNone))
    expect(editorTermsBody(state.terms)).toMatchObject({ discountAmount: "0", discountPct: null, monthlyDiscountPct: null, yearlyDiscountPct: null, optionalDiscountPct: null })
    // The totals are the plain ones again.
    expect(totals()).toContain("2 070,00 AZN")
  })

  it("a product picked from the catalog goes to its own block with everything it says about selling", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    catalog = [{ id: "p9", name: "Поддержка 24/7", sku: "SUP", productType: "other", price: 300, currency: "AZN", billingPeriod: "year", unit: "договор", priceMode: "fixed", description: "Годовая поддержка" }]
    await render([], editorTermsOf({}))
    expect(tidy(container.textContent)).toContain(q.empty)
    const search = container.querySelector<HTMLInputElement>(`input[placeholder="${q.addPlaceholder}"]`)!
    await act(async () => { search.focus(); await vi.advanceTimersByTimeAsync(400) })
    await act(async () => { await Promise.resolve() })
    const option = [...container.querySelectorAll("li button")].find((b) => tidy(b.textContent).startsWith("Поддержка 24/7"))!
    await click(option)

    expect(tidy(section(o.block.year)!.textContent)).toContain("300,00 AZN / год")
    expect(state.lines[0]).toMatchObject({ productId: "p9", billingPeriod: "year", unit: "договор", productType: "subscription", description: "Годовая поддержка", unitPrice: "300" })
    // A yearly line counts once for the first twelve months.
    expect(totals()).toContain("300,00 AZN")
  })

  it("a product taken off sale is named, not hidden — and put on sale with one press it becomes the line", async () => {
    // Fanumsec 2026-12-06: «Visitor analytics» was created with «Продаётся» unticked and simply was not in the list.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const visitor = { id: "p-va", name: "Visitor analytics", sku: null, productType: "subscription", price: 180, currency: "AZN", billingPeriod: "month", unit: "камера", priceMode: "fixed", isActive: false }
    catalog = [{ id: "p-crm", name: "CRM", sku: "SD-001", productType: "subscription", price: 0, currency: "AZN", priceMode: "fixed", isActive: true }, visitor]
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return new Response(JSON.stringify({ success: true, data: { ...visitor, isActive: true } }), { status: 200 })
      return new Response(JSON.stringify({ success: true, data: catalog }), { status: 200 })
    })
    vi.stubGlobal("fetch", fetchMock)
    await render([], editorTermsOf({}))
    const search = container.querySelector<HTMLInputElement>(`input[placeholder="${q.addPlaceholder}"]`)!
    await act(async () => { search.focus(); await vi.advanceTimersByTimeAsync(400) })
    await act(async () => { await Promise.resolve() })

    // The search asks for the whole catalog, not only what is on sale.
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("active=1")
    const offSale = container.querySelector('[data-testid="product-option-off-sale"]')!
    expect(tidy(offSale.textContent)).toContain("Visitor analytics")
    expect(tidy(offSale.textContent)).toContain(o.notForSale)
    // It is not one of the lines to pick as it is.
    expect([...container.querySelectorAll("li button")].some((b) => tidy(b.textContent).startsWith("Visitor analytics"))).toBe(false)

    await click(buttonIn(offSale, o.putOnSale))
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")!
    expect(put[0]).toBe("/api/v1/products/p-va")
    expect(JSON.parse(String(put[1]!.body))).toEqual({ isActive: true })
    expect(state.lines[0]).toMatchObject({ productId: "p-va", billingPeriod: "month", unitPrice: "180" })
    expect(tidy(section(o.block.month)!.textContent)).toContain("180,00 AZN / мес")
  })

  it("someone who may not change the catalog is told who puts it on sale, and gets no button the server would refuse", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    viewer.role = "sales"
    catalog = [{ id: "p-va", name: "Visitor analytics", sku: null, productType: "subscription", price: 180, currency: "AZN", priceMode: "fixed", isActive: false }]
    await render([], editorTermsOf({}))
    const search = container.querySelector<HTMLInputElement>(`input[placeholder="${q.addPlaceholder}"]`)!
    await act(async () => { search.focus(); await vi.advanceTimersByTimeAsync(400) })
    await act(async () => { await Promise.resolve() })
    const offSale = container.querySelector('[data-testid="product-option-off-sale"]')!
    expect(tidy(offSale.textContent)).toContain(`${o.notForSale} — ${o.notForSaleAskAdmin}`)
    expect(offSale.querySelector("button")).toBeNull()
  })

  it("a line written by hand is paid once and asks its price at once", async () => {
    await render([], editorTermsOf({}))
    await type(container.querySelector<HTMLInputElement>(`input[placeholder="${q.addPlaceholder}"]`)!, "Выезд инженера")
    await click(buttonIn(container, q.addCustom))
    const once = section(o.block.once)!
    expect(once.querySelector<HTMLInputElement>(`[aria-label="${q.lineName}"]`)!.value).toBe("Выезд инженера")
    // Without a price the line is not part of the quote yet.
    expect(editorLinesBody(state.lines)).toEqual([])
    await type(once.querySelector<HTMLInputElement>("input[type='number']")!, "80")
    expect(tidy(section(o.block.once)!.textContent)).toContain("80,00 AZN")
    expect(editorLinesBody(state.lines)).toMatchObject([{ productName: "Выезд инженера", unitPrice: "80", billingPeriod: "once", optional: false }])
  })

  it("a closed quote shows its blocks and offers nothing to change", async () => {
    await render(SAVED.map(editorLineOf), editorTermsOf({ vatPct: "18", termMonths: 12 }), true)
    expect(totals()).toContain("2 442,60 AZN")
    expect(container.querySelector(`input[placeholder="${q.addPlaceholder}"]`)).toBeNull()
    expect(section(o.block.month)!.querySelector<HTMLInputElement>(`[aria-label="${q.qty}"]`)!.disabled).toBe(true)
    expect(buttonIn(section(o.block.month)!, q.removeLine).disabled).toBe(true)
  })
})

// The real price of a discount (owner 2026-12-27, docs/mockups/owner-money): what it asks for in sales, seen by who sees purchase prices.
describe("the price of a discount", () => {
  const note = () => tidy(container.querySelector('[data-testid="discount-cost"]')?.textContent)
  const LINES = [
    { id: "k1", productId: "camera", productName: "Камера", quantity: "20", unitPrice: "250", billingPeriod: "once" },
    { id: "k2", productId: "work", productName: "Монтаж", quantity: "20", unitPrice: "40", billingPeriod: "once" },
  ].map(editorLineOf)
  let asked: string[] = []
  const prices = (of: Record<string, number>) => vi.stubGlobal("fetch", vi.fn(async (url: string) => { if (String(url).includes("/costs?")) asked.push(String(url)); return new Response(JSON.stringify({ success: true, data: String(url).includes("/costs?") ? of : [] }), { status: 200 }) }))
  beforeEach(() => { asked = []; viewer.modules = { procurement: true, sales: true } })
  afterEach(() => { delete viewer.modules })
  const whole = () => container.querySelector('[data-testid="quote-whole-discount"]')!

  it("says how much more has to be sold, and turns red when nothing is left", async () => {
    prices({ camera: 150, work: 24 })
    await render(LINES)
    expect(asked).toEqual(["/api/v1/procurement/products/costs?ids=camera%2Cwork&currency=AZN"])
    expect(note()).toContain("Маржа 40%, прибыль 2 320,00 AZN")
    await click(buttonIn(whole(), "10%"))
    expect(note()).toContain("нужно продать на 33% больше")
    expect(note()).toContain("Скидка стоит 580,00 AZN. Прибыль 1 740,00 AZN вместо 2 320,00 AZN.")
    await type(container.querySelector<HTMLInputElement>('[data-testid="quote-whole-discount-own"]')!, "45")
    expect(note()).toContain("С такой скидкой вы теряете 290,00 AZN")
    expect(asked).toHaveLength(1)
  })

  it("a line without a purchase price is named instead of a guess; none at all — no note", async () => {
    prices({ camera: 150 })
    await render(LINES)
    expect(note()).toContain("нет закупочной цены (Монтаж)")
    prices({})
    await act(async () => root.unmount()); root = createRoot(container)
    await render(LINES)
    expect(note()).toBe("")
  })

  it("a seller neither sees it nor asks for the prices; nor does a company without «Закупки»", async () => {
    prices({ camera: 150, work: 24 })
    viewer.role = "sales"
    await render(LINES)
    viewer.role = "admin"; viewer.modules = { procurement: false }
    await act(async () => root.unmount()); root = createRoot(container)
    await render(LINES)
    expect([note(), asked]).toEqual(["", []])
  })
})
