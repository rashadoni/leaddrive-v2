// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const viewer = { role: "admin" }
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: viewer }, status: "authenticated" }) }))

import { ProductCombobox, type CatalogProduct } from "@/components/cpq/product-combobox"

/**
 * The product list of a quote and a deal on the screen (owner 2026-12-22: «список продуктов тебе не кажется
 * хаотичным?»; mock-up docs/mockups/product-picker — «Давай»). The list he looked at showed eight of nineteen
 * products by the alphabet, cut the names of three AI packages to the same words and mixed what is paid
 * monthly, once and by the customer's wish.
 *
 * The real component in jsdom with the real Azerbaijani texts; only the catalog (`fetch`) is ours. A catalog
 * shaped like his, under invented names and prices.
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const o = az.productOffer as {
  block: Record<"month" | "year" | "once", string>
  picker: Record<"all" | "optionalShort" | "inTotal" | "rest", string>
  quickCreate: Record<"notFound" | "createNamed", string>
  blockOptional: string
  notInTotal: string
  onRequest: string
}

const item = (id: string, name: string, price: number, rest: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id, name, price, sku: null, productType: "service", currency: "AZN", priceMode: "fixed", isActive: true, ...rest,
})
const month = { billingPeriod: "month" } as const
const option = { ...month, unit: "paket", optionalInQuote: true } as const

const CATALOG: CatalogProduct[] = [
  item("onec", "1C inteqrasiyası", 300, { billingPeriod: "once", unit: "filial", optionalInQuote: true }),
  item("move", "Bitrix24-dən məlumatların köçürülməsi", 0, { billingPeriod: "once", unit: "xidmət", priceMode: "on_request", optionalInQuote: true }),
  item("booking", "Görüşlərin qeydiyyatı (WhatsApp və Instagram üzərindən, mesajla təsdiq)", 120, { ...month, unit: "100 qeydiyyat" }),
  item("old", "Köhnə CRM", 0, { sku: "SD-001" }),
  item("crm", "Nümunə CRM", 45, { ...month, unit: "istifadəçi" }),
  item("meta", "Meta inteqrasiyası", 200, { billingPeriod: "once", unit: "istifadəçi" }),
  item("omni", "Omni-Channel", 35, { ...month, unit: "platforma" }),
  item("ai1", "Süni intellekt: yazışmalara cavab — 1 000 müraciət", 90, option),
  item("ai3", "Süni intellekt: yazışmalara cavab — 3 000 müraciət", 240, option),
  item("ai5", "Süni intellekt: yazışmalara cavab — 5 000 müraciət", 360, option),
  item("review", "Süni intellekt: zənglərin təhlili", 40, option),
  item("call1", "Süni intellekt: zənglərə cavab — 1 000 dəqiqə", 150, option),
  item("call3", "Süni intellekt: zənglərə cavab — 3 000 dəqiqə", 420, option),
  item("call03", "Süni intellekt: zənglərə cavab — 300 dəqiqə", 50, option),
  item("pbx", "Virtual ATS serveri", 70, { ...month, unit: "server", optionalInQuote: true }),
  item("va", "Visitor Analytics", 110, { ...month, unit: "filial" }),
  item("setup", "Visitor Analytics: implementasiya", 130, { billingPeriod: "once", unit: "filial", optionalInQuote: true }),
  item("wa1", "WhatsApp: cavab mesajı", 0.04, { ...month, unit: "mesaj", optionalInQuote: true }),
  item("wa2", "WhatsApp: reklam mesajı", 0.12, { ...month, unit: "mesaj", optionalInQuote: true }),
]

let container: HTMLDivElement
let root: Root
let catalog: CatalogProduct[] = []
let picked: CatalogProduct[] = []

function Harness({ optionalApart, inFlow }: { optionalApart: boolean; inFlow: boolean }) {
  const [value, setValue] = useState("")
  return createElement(ProductCombobox, { value, onNameChange: setValue, onSelect: (p: CatalogProduct) => picked.push(p), currency: "AZN", placeholder: "axtar", optionalApart, inFlow })
}

const tidy = (text: string | null | undefined) => (text ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim()
const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const input = () => container.querySelector<HTMLInputElement>("input")!
const options = () => [...container.querySelectorAll<HTMLElement>("[data-product-option]")]
/** The texts of an element's own parts, as a person reads them one after another. */
const words = (el: Element | null | undefined) => [...(el?.children ?? [])].map((child) => tidy(child.textContent)).filter(Boolean).join(" ")
const groups = () => [...container.querySelectorAll<HTMLElement>('[data-testid^="product-group-"]')].map(words)
const blockButton = (id: string) => byTestId(`product-block-${id}`)!
async function settle() { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function open(optionalApart = true, inFlow = false) {
  const intl = { locale: "az", timeZone: "Asia/Baku", messages: az } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(Harness, { optionalApart, inFlow }))))
  await act(async () => input().focus())
  await settle()
}
async function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(input(), value); input().dispatchEvent(new Event("input", { bubbles: true })) })
  await settle()
}
async function press(element: Element | null | undefined) {
  expect(element, "the control is on the page").toBeTruthy()
  await act(async () => { (element as HTMLElement).click() })
  await settle()
}
const priceIn = (el: Element) => tidy(el.querySelector('[data-testid="product-option-price"]')?.textContent)
/** What a row says: a product's name and price, or a package button's full name. */
const said = (el: HTMLElement) => el.getAttribute("aria-label") ?? `${tidy(el.querySelector(".block")?.textContent)} ${priceIn(el)}`

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  catalog = CATALOG
  picked = []
  viewer.role = "admin"
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: catalog }), { status: 200 })))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the product list of a quote", () => {
  it("shows every product on sale — all nineteen, not the first eight by the alphabet", async () => {
    await open()
    expect(options()).toHaveLength(19)
    const names = options().map(said).join(" | ")
    for (const product of CATALOG) expect(names, product.name).toContain(product.name)
    expect(byTestId("product-picker-rest")).toBeNull()
  })

  it("stands in the quote's own blocks, each saying whether its lines enter the total", async () => {
    await open()
    expect(groups()).toEqual([
      `${o.block.month} ${o.picker.inTotal}`,
      `${o.block.once} ${o.picker.inTotal}`,
      `${o.blockOptional} ${o.notInTotal}`,
    ])
    // The buttons above name the blocks the catalog has, with how many products each holds.
    expect(words(blockButton("all"))).toBe(`${o.picker.all} 19`)
    expect(words(blockButton("month"))).toBe(`${o.block.month} 4`)
    expect(words(blockButton("once"))).toBe(`${o.block.once} 2`)
    expect(words(blockButton("optional"))).toBe(`${o.picker.optionalShort} 13`)
    // Nothing in this catalog is paid every year, so there is no button for it.
    expect(byTestId("product-block-year")).toBeNull()
  })

  it("a block's button leaves that block alone, and «all» brings the rest back", async () => {
    await open()
    await press(blockButton("month"))
    expect(blockButton("month").getAttribute("aria-pressed")).toBe("true")
    expect(groups()).toEqual([`${o.block.month} ${o.picker.inTotal}`])
    expect(options().map(said)).toEqual([
      "Görüşlərin qeydiyyatı (WhatsApp və Instagram üzərindən, mesajla təsdiq) 120 AZN / 100 qeydiyyat ayda",
      "Nümunə CRM 45 AZN / istifadəçi ayda",
      "Omni-Channel 35 AZN / platforma ayda",
      "Visitor Analytics 110 AZN / filial ayda",
    ])
    await press(blockButton("all"))
    expect(options()).toHaveLength(19)
  })

  it("packages of one product stand in one row, cheapest first, and each button picks its own product", async () => {
    await open()
    const families = [...container.querySelectorAll<HTMLElement>('[data-testid="product-family"]')]
    expect(families.map((family) => [...family.querySelectorAll("button")].map(words))).toEqual([
      ["1 000 müraciət 90 AZN", "3 000 müraciət 240 AZN", "5 000 müraciət 360 AZN"],
      // The catalog gives «300» after «3 000» by the alphabet; the row goes by price.
      ["300 dəqiqə 50 AZN", "1 000 dəqiqə 150 AZN", "3 000 dəqiqə 420 AZN"],
    ])
    expect(words(families[0].firstElementChild)).toBe("Süni intellekt: yazışmalara cavab / paket ayda")
    await press(families[1].querySelectorAll("button")[0])
    expect(picked.map((p) => p.id)).toEqual(["call03"])
    // Picking closes the list.
    expect(byTestId("product-picker")).toBeNull()
  })

  it("a long name is written whole — nothing in a row is cut to one line", async () => {
    await open()
    const long = options().find((el) => said(el).startsWith("Görüşlərin qeydiyyatı"))!
    expect(tidy(long.textContent)).toContain("Görüşlərin qeydiyyatı (WhatsApp və Instagram üzərindən, mesajla təsdiq)")
    for (const el of [...byTestId("product-picker")!.querySelectorAll<HTMLElement>("ul *")]) {
      expect(el.getAttribute("class") ?? "", tidy(el.textContent)).not.toMatch(/(^|\s)truncate(\s|$)/)
    }
  })

  it("among the options a line paid once says so; «by agreement» has no sum", async () => {
    await open()
    const priceOf = (name: string) => priceIn(options().find((el) => tidy(el.textContent).startsWith(name))!)
    const once = String(o.block.once).toLocaleLowerCase("az")
    expect(priceOf("1C inteqrasiyası")).toBe(`300 AZN / filial · ${once}`)
    expect(priceOf("Virtual ATS serveri")).toBe("70 AZN / server ayda")
    expect(priceOf("Bitrix24-dən məlumatların köçürülməsi")).toBe(o.onRequest)
    // In its own block «once» is not repeated.
    expect(priceOf("Meta inteqrasiyası")).toBe("200 AZN / istifadəçi")
    expect(priceOf("Köhnə CRM")).toBe("0 AZN")
  })

  it("typing «suni» finds «Süni» — the catalog is read once and searched in the page", async () => {
    await open()
    await type("suni")
    expect(options().map(said)).toHaveLength(7)
    expect(groups()).toEqual([`${o.blockOptional} ${o.notInTotal}`])
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Süni", "Süni", "Süni"])
    // A block the typed text emptied keeps its button, with a zero.
    expect(words(blockButton("month"))).toBe(`${o.block.month} 0`)
    expect(words(blockButton("optional"))).toBe(`${o.picker.optionalShort} 7`)
    const calls = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
    expect(calls.map((call) => String(call[0]))).toEqual(["/api/v1/products"])

    await type("sd-001")
    // By the article too.
    expect(options().map(said)).toEqual(["Köhnə CRM 0 AZN"])
    expect(tidy(options()[0].textContent)).toContain("SD-001")
  })

  it("a name nobody has is told so, with the way to make it", async () => {
    await open()
    await type("Route and Field")
    expect(options()).toHaveLength(0)
    expect(tidy(byTestId("product-picker")!.textContent)).toContain(String(o.quickCreate.notFound).replace("{name}", "Route and Field"))
    expect(tidy(byTestId("product-create")!.textContent)).toBe(String(o.quickCreate.createNamed).replace("{name}", "Route and Field"))
  })

  it("lies over the page, and stands in the page's flow where its place asks for that", async () => {
    // jsdom lays nothing out, so this holds the one thing the layout turns on. Why it matters: a deal's section
    // is `overflow-hidden`, and the list lying over it was cut to three rows of nineteen on a live deal.
    const overThePage = () => /(^|\s)absolute(\s|$)/.test(byTestId("product-picker")!.className)
    await open(true)
    expect(overThePage()).toBe(true)
    act(() => root.unmount())
    root = createRoot(container)
    await open(false, true)
    expect(overThePage()).toBe(false)
    expect(options()).toHaveLength(19)
  })
})

describe("the same list in a deal", () => {
  it("has no block of options: an option stands with what is paid the same way, and nothing speaks of the total", async () => {
    await open(false)
    expect(groups()).toEqual([o.block.month, o.block.once])
    expect(byTestId("product-block-optional")).toBeNull()
    expect(words(blockButton("month"))).toBe(`${o.block.month} 14`)
    expect(words(blockButton("once"))).toBe(`${o.block.once} 5`)
    expect(options()).toHaveLength(19)
  })
})

describe("a catalog of one kind, and a long one", () => {
  it("draws no block buttons when every product is paid the same way", async () => {
    catalog = [item("a", "Abunə A", 10, month), item("b", "Abunə B", 20, month)]
    await open()
    expect(container.querySelector('[data-testid^="product-block-"]')).toBeNull()
    expect(groups()).toEqual([`${o.block.month} ${o.picker.inTotal}`])
    expect(options()).toHaveLength(2)
  })

  it("past sixty products it says how many more there are and asks to type the name", async () => {
    catalog = Array.from({ length: 75 }, (_, i) => item(`p${i}`, `Məhsul ${i + 1}`, i + 1, month))
    await open()
    expect(options()).toHaveLength(60)
    expect(tidy(byTestId("product-picker-rest")!.textContent)).toBe(String(o.picker.rest).replace("{count}", "15"))
    await type("Məhsul 7")
    // «Məhsul 7» and «Məhsul 70»…«Məhsul 75».
    expect(options()).toHaveLength(7)
    expect(byTestId("product-picker-rest")).toBeNull()
  })
})
