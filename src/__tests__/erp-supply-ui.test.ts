// @vitest-environment jsdom
/**
 * «Что скоро закончится?» as the storekeeper sees it (ERP card 047c; the owner's pictures docs/mockups/erp-low-stock): the line of days, how much to order, one
 * request to purchasing, the card of an item and the table. The answers are the real store's on a made-up shop of coffee and tea; how they are counted from the
 * books is proved in erp-supply-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "" }))
const router = vi.hoisted(() => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse/supply", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-supply.json"
import { SupplyPage, type SupplyAnswer } from "@/components/erp/supply"
import { SupplyCardPage } from "@/components/erp/supply-card"
import { WarehousePanel } from "@/components/erp/warehouse-panel"
import { supplyOf, type SupplyGroup, type SupplyRules } from "@/lib/erp/supply"
import { accessibleNavItems, isMenuEntry } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
type Reply = { status?: number; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => Reply | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown, status = 200): Reply => ({ status, body: { success: true, data } })
const SHOP = SCENE.shelf as unknown as SupplyAnswer
/** The list as the server gives it: one group, or all of them for the table. */
const shop = (more: Partial<SupplyAnswer> = {}, write?: (call: Call) => Reply) => (call: Call): Reply | null => {
  const url = new URL(call.url, "http://localhost"), group = url.searchParams.get("group") as SupplyGroup | null
  if (call.method === "POST" && url.pathname.endsWith("/supply/ask")) return write?.(call) ?? ok({ request: { id: "r9", number: "PR-0009" } }, 201)
  if (!url.pathname.endsWith("/warehouse/supply")) return null
  const all = more.items ?? SHOP.items
  return ok({ ...SHOP, ...more, items: all.filter((one) => !group || one.group === group) })
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = ""
  window.history.replaceState(null, "", "/warehouse/supply")
  onError.mockReset()
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, procurement: true } }
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 4; turn += 1) await settle(5)
}
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const plain = (id: string) => at(id).textContent!.replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle(5)
}
const buttons = (id: string) => at<HTMLButtonElement>(id).disabled
const asked = () => calls.filter((one) => one.method === "POST").map((one) => one.body)

describe("what runs out soon", () => {
  it("u3-B-605: says first how many items have to be ordered today, and shows them on one line of days with the lorry and the empty shelf", async () => {
    respond = shop()
    await show(createElement(SupplyPage), "ru")
    expect(plain("supply-title")).toBe("3 товара пора заказать сегодня")
    expect(plain("supply-groups")).toBe("3Заказать сегодняиначе полка опустеет2На этой неделевремя есть, не забыть1Уже едетвторой раз не предложим2Хватаетсмотреть не нужно")
    expect([...container.querySelectorAll("[data-testid=supply-word]")].map((one) => one.textContent)).toEqual(["4 дня полка будет пустой", "3 дня полка будет пустой", "заказать надо сегодня"])
    expect(plain("supply-coffee")).toContain("Осталось 14 ədədуходит в день 3,5")
    // The longest road of the list gives every line its length: 10 days of 14; the coffee lasts 4 of them and its lorry comes on the 7th.
    const days = at("supply-coffee").querySelector<HTMLElement>("[data-testid=supply-days]")!
    expect([days.getAttribute("aria-label"), (days.firstElementChild as HTMLElement).style.width, days.querySelectorAll("[data-testid=supply-empty]").length]).toEqual(["Хватит на 4 дн. Новый товар приедет через 7 дн.", `${(4 / 14) * 100}%`, 1])
  })

  it("u3-B-606: the quantity is offered in whole packs, changes by a pack, and what was typed is brought to one", async () => {
    respond = shop()
    await show(createElement(SupplyPage), "az")
    expect([at<HTMLInputElement>("quantity-coffee").value, plain("supply-coffee").includes("10 qutu × 12 · 2 208,00 ₼"), plain("request-sum")]).toEqual(["120", true, "Son qiymətlərlə3 156,00 ₼"])
    await press("more-coffee")
    expect([at<HTMLInputElement>("quantity-coffee").value, plain("request-sum")]).toEqual(["132", "Son qiymətlərlə3 376,80 ₼"])
    await type("quantity-coffee", "100")
    await act(async () => at("quantity-coffee").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })))
    expect(at<HTMLInputElement>("quantity-coffee").value).toBe("108")
    // Letters change nothing; below one pack there is one pack.
    await type("quantity-coffee", "çox")
    await act(async () => at("quantity-coffee").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })))
    expect(at<HTMLInputElement>("quantity-coffee").value).toBe("108")
    for (let turn = 0; turn < 12; turn += 1) await press("less-coffee")
    expect(at<HTMLInputElement>("quantity-coffee").value).toBe("12")
  })

  it("u3-B-607: one request goes to purchasing with every supplier named, and what was taken out stays out", async () => {
    respond = shop()
    await show(createElement(SupplyPage), "az")
    expect([...container.querySelectorAll("[data-testid=request-supplier] > p:first-child > b")].map((one) => one.textContent).sort()).toEqual(["Lənkəran Çay", "Qablaşdırma Evi", "Qafqaz Kofe"])
    await press("take-box")
    expect([at("take-box").getAttribute("aria-checked"), plain("request-sum")]).toEqual(["false", "Son qiymətlərlə2 964,00 ₼"])
    // Another group is looked at and an item of it is added; the choice of the first one is not forgotten.
    await press("supply-group-soon")
    await press("take-choco")
    await press("supply-group-now")
    expect(at("take-box").getAttribute("aria-checked")).toBe("false")
    await press("request-send")
    expect(asked()).toEqual([{ title: "Anbarı doldurmaq", neededBy: "2027-01-01", lines: [
      { itemId: "coffee", quantity: "120.000", note: "Qafqaz Kofe" }, { itemId: "tea", quantity: "360.000", note: "Lənkəran Çay" }, { itemId: "choco", quantity: "180.000", note: "Qafqaz Kofe" },
    ] }])
    expect(plain("supply-sent")).toContain("Sorğu göndərildiPR-0009, 3 məhsul. Təchizat bildiriş aldı.")
    expect(at<HTMLAnchorElement>("sent-open").getAttribute("href")).toBe("/procurement/requests/r9")
    // Back at the list, it is read anew.
    const before = calls.length
    await press("sent-back")
    expect([calls.length > before, find("supply-page") !== null]).toEqual([true, true])
  })

  it("u3-B-607: a refusal is said in words and the request stays whole", async () => {
    respond = shop({}, () => ({ status: 403, body: { code: "PROCUREMENT_OFF" } }))
    await show(createElement(SupplyPage), "ru")
    await press("request-send")
    expect([plain("supply-failed").length > 10, /PROCUREMENT/.test(plain("supply-failed")), plain("request-sum"), buttons("request-send")]).toEqual([true, false, "По последним ценам3 156,00 ₼", false])
  })

  it("u3-B-604: what is on its way says when it comes, and what purchasing has taken in leads to the receipt", async () => {
    const [green] = SHOP.items.filter((one) => one.group === "coming")
    const arrived = { ...green, id: "g2", name: "Göy çay", coming: [{ ...green.coming[0], arrived: true, number: "PO-0014" }] }
    const requested = { ...green, id: "g3", name: "Bitki çayı", coming: [{ ...green.coming[0], kind: "request" as const, number: "PR-0007", day: null }] }
    respond = shop({ items: [...SHOP.items, arrived, requested] })
    await show(createElement(SupplyPage), "ru")
    await press("supply-group-coming")
    expect([plain("supply-green").includes("едет 96 ədəd, приедет 31 декабря"), find("take-green"), plain("supply-g3").includes("в закупках 96 ədəd, заявка PR-0007")]).toEqual([true, null, true])
    expect(at("supply-g2").querySelector<HTMLAnchorElement>("[data-testid=supply-arrived]")!.getAttribute("href")).toBe("/warehouse/receipts/new")
  })

  it("u3-B-609: without «Закупки» the list of a supplier is copied; whoever only reads has neither ticks nor the request; no prices — no sums", async () => {
    const written: string[] = []
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText: async (text: string) => { written.push(text) } }, configurable: true })
    respond = shop({ purchasing: false, mayAsk: false, sums: false, items: SHOP.items.map((one) => ({ ...one, price: "" })) })
    await show(createElement(SupplyPage), "az")
    expect([plain("supply-request").startsWith("Təchizatçı üçün siyahı"), find("request-send"), find("request-sum")]).toEqual([true, null, null])
    const tea = [...container.querySelectorAll<HTMLElement>("[data-testid=request-supplier]")].find((one) => one.textContent!.startsWith("Lənkəran Çay"))!
    await act(async () => tea.querySelector<HTMLButtonElement>("[data-testid=request-copy]")!.click())
    await settle(5)
    expect([written, tea.textContent!.includes("Kopyalandı")]).toEqual([["Qara çay, 100 q — 360 ədəd"], true])
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = shop({ mayWrite: false, mayAsk: false })
    await show(createElement(SupplyPage), "az")
    expect([find("take-coffee"), find("supply-request"), find("quantity-coffee")]).toEqual([null, null, null])
  })

  it("u3-B-601: the table shows the least, the most and what to order of every item", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = shop()
    await show(createElement(SupplyPage), "ru")
    expect([...at("sheet-coffee").children].map((cell) => cell.textContent)).toEqual(["Dənəli kofe, 1 kq, ədəd", "14", "—", "3,5", "4", "7", "30", "25", "130", "120", "Qafqaz Kofe", "Заказать сегодня"])
    expect(container.querySelectorAll("tbody tr")).toHaveLength(SHOP.items.length)
  })
})

describe("the card of an item", () => {
  const coffee = SCENE.coffee
  const page = (write?: (rules: SupplyRules) => Reply) => (call: Call): Reply | null => (call.url.includes("/supply/coffee") ? (call.method === "PUT" ? write?.(call.body as SupplyRules) ?? ok({ ...coffee, card: { ...coffee.card, rules: call.body } }) : ok(coffee)) : null)

  it("u3-B-603, u3-B-608: a longer stock moves the mark to fill up to, and the mark to order at stays", async () => {
    respond = page()
    await show(createElement(SupplyCardPage, { id: "coffee" }), "ru")
    expect([plain("shelf-title"), plain("mark-held"), plain("mark-orderAt"), plain("mark-fillTo"), buttons("supply-save")]).toEqual(["Скажем, когда останется 25 ədəd", "14есть сейчас", "25пора заказать", "130докупаем до", true])
    await press("keep-60")
    // 3,5 a day for the 7 days of the road and the 60 the stock is kept: 234,5, a whole one more.
    expect([plain("mark-orderAt"), plain("mark-fillTo"), at("keep-60").getAttribute("aria-pressed"), supplyOf({ held: "14", used: "98", days: 28, coming: "0", leadDays: 7, keepDays: 60, own: null, pack: "0" })!.most]).toEqual(["25пора заказать", "235докупаем до", "true", "235.000"])
    await press("supply-save")
    expect(calls.filter((one) => one.method === "PUT").map((one) => one.body)).toEqual([{ keepDays: 60, leadDays: null, pack: coffee.card.rules.pack, own: null }])
  })

  it("u3-B-601, u3-B-608: own limits are written by hand, and what cannot be is said at its field without a request", async () => {
    respond = page()
    await show(createElement(SupplyCardPage, { id: "coffee" }), "az")
    await press("own-limits")
    await type("own-least", "200")
    await type("own-most", "100")
    await press("supply-save")
    expect([plain("problem-most"), calls.filter((one) => one.method === "PUT")]).toEqual(["«Sifariş həddi»ndən az olmasın", []])
    await type("own-most", "400")
    await press("supply-save")
    expect(calls.filter((one) => one.method === "PUT").map((one) => (one.body as SupplyRules).own)).toEqual([{ least: "200.000", most: "400.000" }])
  })
})

describe("the way to it", () => {
  it("u1-B-610: the panel says how many items have to be ordered, and the page stands in the menu of the warehouse", async () => {
    respond = (call) => (call.url.includes("/warehouse/summary") ? ok(SCENE.panel) : shop()(call))
    await show(createElement(WarehousePanel), "ru")
    await settle(20)
    expect([plain("waiting-supply"), at("waiting-supply").querySelector("a")!.getAttribute("href")]).toEqual(["3 товара пора заказатьИначе закончится раньше, чем приедетПосмотреть", "/warehouse/supply"])
    const menu = accessibleNavItems({ role: "admin", plan: "enterprise", modules: { warehouse: true }, addons: [] }).filter(isMenuEntry)
    expect(menu.some((one) => one.href === "/warehouse/supply")).toBe(true)
  })
})
