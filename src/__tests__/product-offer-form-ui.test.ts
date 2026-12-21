// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", organizationId: "org-1" } }, status: "authenticated" }) }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

import { ProductForm, type ProductFormProduct } from "@/components/products/product-form"
import { TooltipProvider } from "@/components/ui/tooltip"
import { resetOrgDefaultCurrencyCache } from "@/lib/use-org-default-currency"

/**
 * The product form (owner 2026-12-05, mockup «Продукты и КП с подпиской» — «Давай»). He could not write down
 * what he sells: a camera subscription whose price depends on how many cameras, a one-time setup, and a 1C
 * integration «by agreement». Real React in jsdom with the real Russian texts; the server is `fetch`.
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const o = ru.productOffer as Record<string, any>

let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, any> }> = []
let saveAnswer: { status: number; body: unknown } = { status: 201, body: { success: true, data: { id: "p-new" } } }
const saved = vi.fn()

const tidy = (text: string | null | undefined) => (text ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim()
const text = () => tidy(container.textContent)
const button = (label: string) => [...container.querySelectorAll("button")].find((b) => tidy(b.textContent) === label || tidy(b.textContent).startsWith(label))
const byLabel = (label: string) => container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
async function click(target: string | Element) {
  const element = typeof target === "string" ? button(target) : target
  if (!element) throw new Error(`no button «${String(target)}» in: ${text().slice(0, 400)}`)
  await act(async () => { (element as HTMLElement).click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
async function render(product?: ProductFormProduct) {
  const intl = { locale: "ru", timeZone: "Asia/Baku", messages: ru } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl,
    createElement(TooltipProvider, null, createElement(ProductForm, { product, onSaved: saved, onCancel: () => undefined })))))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const saveButton = () => button(ru.products.createProduct) ?? button(ru.products.saveChanges)!
const preview = () => tidy(container.querySelector(`[aria-label="${o.previewTitle}"]`)?.textContent)

beforeEach(() => {
  resetOrgDefaultCurrencyCache()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  saved.mockReset()
  toast.error.mockReset()
  saveAnswer = { status: 201, body: { success: true, data: { id: "p-new" } } }
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes("/organization/default-currency")) return new Response(JSON.stringify({ data: { defaultCurrency: "AZN" } }), { status: 200 })
    sent.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : {} })
    return new Response(JSON.stringify(saveAnswer.body), { status: saveAnswer.status })
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("a new product", () => {
  it("is not saved until it says how the customer pays — and says so", async () => {
    await render()
    await type(container.querySelector<HTMLInputElement>("#product-name")!, "Visitor Analytics")
    expect(saveButton().disabled).toBe(true)
    expect(text()).toContain(o.problem.BILLING_REQUIRED)

    await click(o.billing.month)
    expect(saveButton().disabled).toBe(false)
    expect(text()).not.toContain(o.problem.BILLING_REQUIRED)
    // The old two selects are gone.
    expect(container.querySelectorAll("select option[value='consulting'], select option[value='hardware']")).toHaveLength(0)
  })

  it("a subscription per camera whose price depends on the quantity: the preview counts it, the server gets the steps", async () => {
    await render()
    await type(container.querySelector<HTMLInputElement>("#product-name")!, "Visitor Analytics")
    await click(o.billing.month)
    await click("камера")
    await click(o.mode.tiered)
    await type(byLabel(o.tierPriceLabel.replace("{n}", "1")), "25")
    await click(o.tierAdd)
    expect(byLabel(o.tierFromLabel.replace("{n}", "2")).value).toBe("6")
    await type(byLabel(o.tierPriceLabel.replace("{n}", "2")), "20")
    await click(o.tierAdd)
    expect(byLabel(o.tierFromLabel.replace("{n}", "3")).value).toBe("21")
    await type(byLabel(o.tierPriceLabel.replace("{n}", "3")), "15")

    // One camera — the first step.
    expect(preview()).toContain(o.block.month)
    expect(preview()).toContain("25 AZN / камера в месяц")
    // Eight cameras — all eight at the «from 6» price.
    const more = container.querySelector<HTMLButtonElement>(`[aria-label="${o.qtyMore}"]`)!
    for (let i = 0; i < 7; i += 1) await click(more)
    expect(preview()).toContain("8 × камера")
    expect(preview()).toContain("20 AZN / камера в месяц")
    expect(preview()).toContain("160 AZN")
    expect(preview()).toContain("1–5")
    expect(preview()).toContain("6–20")
    expect(preview()).toContain("от 21")

    await click(saveButton())
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ url: "/api/v1/products", method: "POST" })
    expect(sent[0].body).toMatchObject({
      name: "Visitor Analytics",
      billingPeriod: "month",
      unit: "камера",
      priceMode: "tiered",
      price: 25,
      priceTiers: [{ from: 1, price: 25 }, { from: 6, price: 20 }, { from: 21, price: 15 }],
      optionalInQuote: false,
      currency: "AZN",
    })
    // The type is the server's to derive from «how it is paid».
    expect(sent[0].body).not.toHaveProperty("productType")
    expect(saved).toHaveBeenCalledWith({ id: "p-new" })
  })

  it("steps that cannot be priced by keep the form from saving, in words", async () => {
    await render()
    await type(container.querySelector<HTMLInputElement>("#product-name")!, "Подписка")
    await click(o.billing.month)
    await click(o.mode.tiered)
    expect(text()).toContain(o.problem.TIER_INVALID)
    await type(byLabel(o.tierPriceLabel.replace("{n}", "1")), "25")
    await click(o.tierAdd)
    await type(byLabel(o.tierFromLabel.replace("{n}", "2")), "1")
    await type(byLabel(o.tierPriceLabel.replace("{n}", "2")), "20")
    expect(text()).toContain(o.problem.TIER_FROM_REPEATED)
    expect(saveButton().disabled).toBe(true)
    expect(sent).toHaveLength(0)
  })

  it("«by agreement» has no price, stands as an option and is sent that way", async () => {
    await render()
    await type(container.querySelector<HTMLInputElement>("#product-name")!, "Интеграция с 1С")
    await click(o.billing.once)
    await click(o.mode.on_request)
    expect(text()).toContain(o.onRequestExplain)
    // The option tick is not a choice here.
    expect(container.querySelector("#product-optional")).toBeNull()
    expect(preview()).toContain(o.blockOptional)
    expect(preview()).toContain(o.notInTotal)
    expect(preview()).toContain(o.onRequest)

    await click(saveButton())
    expect(sent[0].body).toMatchObject({ priceMode: "on_request", price: 0, priceTiers: null, optionalInQuote: true, billingPeriod: "once" })
  })

  it("one price, paid once per branch", async () => {
    await render()
    await type(container.querySelector<HTMLInputElement>("#product-name")!, "Установка и настройка")
    await click(o.billing.once)
    await click("филиал")
    await type(byLabel(o.priceTitle.replace("{currency}", "AZN")), "150")
    expect(preview()).toContain(o.block.once)
    expect(preview()).toContain("150 AZN / филиал")
    await click(saveButton())
    expect(sent[0].body).toMatchObject({ billingPeriod: "once", unit: "филиал", priceMode: "fixed", price: 150, priceTiers: null })
  })

  it("says the server's reason in words when it refuses", async () => {
    saveAnswer = { status: 400, body: { error: "TIER_FIRST_FROM" } }
    await render()
    await type(container.querySelector<HTMLInputElement>("#product-name")!, "Подписка")
    await click(o.billing.month)
    await click(saveButton())
    expect(toast.error).toHaveBeenCalledWith(o.problem.TIER_FIRST_FROM)
    expect(saved).not.toHaveBeenCalled()
  })
})

describe("a product saved before the question", () => {
  const old: ProductFormProduct = { id: "p1", name: "CRM", description: null, category: "service", price: 500, currency: "AZN", isActive: true, features: [], tags: [] }

  it("may be saved as it was, and says what «not chosen» means", async () => {
    await render(old)
    expect(text()).toContain(o.billingUnsetNote)
    expect(saveButton().disabled).toBe(false)
    await click(saveButton())
    expect(sent[0]).toMatchObject({ url: "/api/v1/products/p1", method: "PUT" })
    expect(sent[0].body).toMatchObject({ billingPeriod: null, priceMode: "fixed", price: 500, category: "service" })
  })

  it("opens a stepped product with its steps", async () => {
    await render({ ...old, billingPeriod: "month", unit: "камера", priceMode: "tiered", priceTiers: [{ from: 1, price: 25 }, { from: 6, price: 20 }] })
    expect(byLabel(o.tierFromLabel.replace("{n}", "2")).value).toBe("6")
    expect(byLabel(o.tierPriceLabel.replace("{n}", "2")).value).toBe("20")
    expect(preview()).toContain("25 AZN / камера в месяц")
  })
})
