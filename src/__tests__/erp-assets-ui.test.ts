// @vitest-environment jsdom
/**
 * The screens of «Оборудование» (ERP card 047h; the owner's drawing docs/mockups/erp-equipment): what stands in the books, taking a thing in, its card, the wear of a month,
 * taking it off. The company, its things and sums are invented; the scene is what the real functions answered (how they count is proved in erp-assets-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (to: string) => { nav.pushed.push(to) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/assets", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))

import SCENE from "./fixtures/erp-assets.json"
import { AssetPage } from "@/components/erp/asset-card"
import { AssetLeavePage } from "@/components/erp/asset-leave"
import { AssetMonthPage } from "@/components/erp/asset-month"
import { AssetNewPage } from "@/components/erp/asset-new"
import { AssetsPage } from "@/components/erp/assets-home"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { accessibleNavItems, isMenuEntry } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
type Call = { method: string; url: string; body: unknown }
type Reply = { status?: number; body: unknown }
let calls: Call[] = []
let own: (call: Call) => Reply | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown): Reply => ({ body: { success: true, data } })
const CARDS: Record<string, unknown> = { van: SCENE.van, oven: SCENE.oven, mill: SCENE.mill, old: SCENE.old, printer: SCENE.printer }
/** The company of the scene: a coffee roaster. */
const books = (call: Call): Reply | null => {
  const url = new URL(call.url, "http://localhost"), path = url.pathname.replace("/api/v1/accounting", "")
  if (call.method !== "GET") return null
  if (path === "/assets") return ok(SCENE.home)
  if (path === "/assets/choice") return ok({ ...SCENE.choice, offers: SCENE.choice.offers.filter((one) => one.name.toLowerCase().includes((url.searchParams.get("search") ?? "").toLowerCase())) })
  if (path === "/assets/month") return ok(url.searchParams.get("month") === "2026-11" ? SCENE.november : SCENE.december)
  if (path === "/assets/sheet") return ok(SCENE.sheet)
  if (path === "/movements") return ok({ movements: SCENE.wear })
  const card = CARDS[path.split("/")[2]]
  return card ? ok(card) : null
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []; own = () => null; nav.query = ""; nav.pushed = []; onError.mockReset()
  window.history.replaceState(null, "", "/accounting/assets")
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } }
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = own(call) ?? books(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); expect(onError).not.toHaveBeenCalled() })

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
const open = async (page: ReactNode, locale = "az") => {
  await act(async () => root.render(createElement(Provider, { locale, timeZone: "Asia/Baku", messages: JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")), onError }, page)))
  await settle()
}
const one = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (one(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string) => { expect(one(id), id).not.toBeNull(); await act(async () => one(id)!.click()); await settle() }
const write = async (id: string, value: string) => {
  const field = one(id) as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle()
}
const sent = () => calls.filter((call) => call.method !== "GET").map((call) => [call.method, new URL(call.url, "http://localhost").pathname.replace("/api/v1/accounting", ""), call.body])

describe("«Оборудование»", () => {
  it("u2-B-650: says what everything is worth, what each thing cost, what of it is worn and what is left", async () => {
    await open(createElement(AssetsPage))
    expect(text("assets-title")).toBe("Əsas vəsaitləriniz 65 376 ₼ dəyərindədir")
    expect([text("assets-cost"), text("assets-worn"), text("assets-next")]).toEqual(["Alınıb108 600 ₼", "Köhnəlib43 224 ₼", "2026 dekabrda xərcə gedir1 889,11 ₼Hara gedir?"])
    expect([...one("assets-cards")!.querySelectorAll("a[data-testid]")].map((card) => card.getAttribute("href"))).toEqual(["van", "oven", "mill", "laptops", "racks"].map((id) => `/accounting/assets/${id}`))
    expect(text("asset-van")).toBe("Çatdırılma maşınıSatış · ildə 30%qalıb 43 359 ₼köhnəlib 31 641 ₼"); expect(text("asset-laptops")).toContain("Noutbuk · 3 ədəd")
    // What waits on the warehouse is counted without the van given for sale; what has left the books stands apart.
    expect(text("assets-waiting")).toContain("Anbarda 2 avadanlıq uçota alınmağı gözləyir"); expect(text("assets-gone")).toContain("Satışa verilib, 15 oktyabr")
  })
  it("u2-B-650: «Cədvəl» is the sheet of a period with its totals and the Excel file; another month asks anew", async () => {
    await open(createElement(AssetsPage), "ru"); await press("look-sheet")
    expect(text("report-title")).toBe("Ведомость амортизации основных средств")
    const total = [...container.querySelectorAll('[data-row="total"] td')].map((cell) => (cell.textContent ?? "").replace(/\s/g, " "))
    expect(total).toEqual(["Итого", "124 100,00", "36 329,50", "87 770,50", "5 400,00", "20 823,73", "20 900,00", "13 928,80", "108 600,00", "43 224,43", "65 375,57"])
    expect(one("assets-file")!.getAttribute("href")).toBe("/api/v1/accounting/assets/sheet/export?organization=kofe")
    const month = one("assets-from")!.querySelector("select") ?? (one("assets-from") as HTMLSelectElement)
    await act(async () => { month.value = [...month.options].find((option) => option.textContent === "Март")!.value; month.dispatchEvent(new Event("change", { bubbles: true })) }); await settle()
    expect(calls.at(-1)!.url).toContain("from=2026-03&to=2026-12"); expect(one("assets-file")!.getAttribute("href")).toContain("from=2026-03&to=2026-12")
  })
  it("a new company is told what this is for and offered one press; who only looks is offered nothing", async () => {
    own = (call) => (call.url.includes("/assets") ? ok(SCENE.empty) : null); await open(createElement(AssetsPage), "ru")
    expect(text("assets-empty")).toContain("Оборудования пока нет"); expect(container.querySelectorAll('[data-testid="asset-new"]')).toHaveLength(1); expect(one("assets-cards")).toBeNull()
    await act(async () => root.unmount()); root = createRoot(container)
    own = (call) => (call.url.includes("/assets") ? ok({ ...SCENE.home, mayWrite: false }) : null); await open(createElement(AssetsPage), "ru")
    expect(one("asset-new")).toBeNull(); expect(one("assets-waiting")).toBeNull(); expect(one("asset-van")).not.toBeNull()
  })
})

describe("«Поставить на учёт»", () => {
  it("u2-B-641 u2-B-645: a thing from the warehouse — what it is is guessed by its name, how it will wear is drawn by the count of the books", async () => {
    own = (call) => (call.method === "POST" ? { status: 201, body: { success: true, data: { ids: ["new"] } } } : null)
    await open(createElement(AssetNewPage))
    expect(one("asset-save")).toBeNull()
    await press("asset-offer-item-pack")
    expect([(one("asset-name") as HTMLInputElement).value, one("asset-kind-machine")!.getAttribute("aria-pressed")]).toEqual(["Qablaşdırma dəzgahı", "true"])
    expect(text("asset-plan-month")).toBe("Ayda 53,33 ₼, 2026 dekabrdan"); expect(text("year-2027")).toBe("2 517 ₼2027")
    expect(text("asset-save")).toBe("Uçota al: 3 200 ₼")
    await press("asset-place-office"); await press("asset-save")
    const [[method, path, body]] = sent()
    expect([method, path]).toEqual(["POST", "/assets"])
    expect(body).toMatchObject({ source: "warehouse", legalEntityId: "kofe", itemId: "item-pack", warehouseId: "main", name: "Qablaşdırma dəzgahı", kind: "machine", quantity: 1, apart: false, date: SCENE.choice.today, method: "balance", percent: "20", place: "office" })
    // The account goes along only when it is not the one of the place.
    expect(body).not.toHaveProperty("costAccount"); expect(nav.pushed).toEqual(["/accounting/assets/new"])
  })
  it("u2-B-642 u2-B-643: several of one thing, a card for each; the accountant's own account", async () => {
    own = (call) => (call.method === "POST" ? { status: 201, body: { success: true, data: { ids: ["a", "b"] } } } : null)
    await open(createElement(AssetNewPage), "ru"); await press("asset-offer-item-label")
    expect(one("asset-kind-computer")!.getAttribute("aria-pressed")).toBe("true"); expect(one("asset-place-office")!.getAttribute("aria-pressed")).toBe("true")
    await press("asset-count-more"); await press("asset-count-more"); expect(text("asset-count")).toBe("2"); expect(text("asset-save")).toBe("Поставить на учёт: 900 ₼")
    await press("asset-apart"); await press("asset-accountant"); await press("asset-method-linear")
    const account = one("asset-account") as HTMLSelectElement
    await act(async () => { account.value = "731.04"; account.dispatchEvent(new Event("change", { bubbles: true })) })
    await press("asset-save")
    expect(sent()[0][2]).toMatchObject({ quantity: 2, apart: true, method: "linear", costAccount: "731.04" }); expect(nav.pushed).toEqual(["/accounting/assets"])
  })
  it("u2-B-647: what was there before is written with its price and wear; a mistake is said at its field and nothing is sent", async () => {
    await open(createElement(AssetNewPage), "ru"); await press("asset-source-owned")
    expect(text("asset-opening-day")).toContain("31 декабря 2024"); expect(one("asset-date")).toBeNull()
    await write("asset-name", "Станок для помола"); await write("asset-cost", "6 000"); await write("asset-worn", "7000"); await press("asset-save")
    expect(text("asset-owned")).toContain("Износ не может быть больше цены покупки."); expect(sent()).toEqual([])
    await write("asset-worn", "1 200,50"); own = (call) => (call.method === "POST" ? { status: 201, body: { success: true, data: { ids: ["new"] } } } : null)
    await press("asset-save")
    expect(sent()[0][2]).toMatchObject({ source: "owned", name: "Станок для помола", kind: "machine", cost: "6000.00", worn: "1200.50" }); expect(sent()[0][2]).not.toHaveProperty("date")
  })
  it("u2-B-641: a day the cost of goods was not counted on is refused in words, with the day it is counted from", async () => {
    own = (call) => (call.method === "POST" ? { status: 409, body: { code: "ASSET_COST_NOT_KEPT", from: "2024-01-01" } } : null)
    await open(createElement(AssetNewPage), "ru"); await press("asset-offer-item-pack"); await press("asset-save")
    expect(text("asset-failed")).toContain("Себестоимость товаров программа считает с 1 января 2024"); expect(nav.pushed).toEqual([])
  })
})

describe("the card of a thing", () => {
  it("shows its years, what happened to it and what the next month takes", async () => {
    await open(createElement(AssetPage, { id: "van" }), "ru")
    expect([text("asset-title"), text("asset-wear"), text("asset-next")]).toEqual(["Çatdırılma maşını", "осталось 43 359,37 ₼износ 31 640,63 ₼", "За декабрь 2026 1 445,31 ₼ уйдёт в расходы на продажу. Весь месяц"])
    expect([...container.querySelectorAll('[data-testid^="event-"]')].map((row) => (row.textContent ?? "").replace(/\s+/g, " ").slice(1))).toEqual([
      "Куплена у «Nümunə Texnika MMC» и поставлена на учёт15 января 2025 · B100-00000175 000,00 ₼", "Продажи, 25 % в годизнашивается с февраля 2025", "Износ за 2025 год11 месяцев−17 187,50 ₼", "Теперь: Продажи, 30 % в годс июля 2026", "Износ за 2026 год11 месяцев−14 453,13 ₼",
    ])
    expect(text("asset-accounts")).toBe("Счета: 111.04, износ 112.01.4, расход 711.04"); expect(one("asset-back")).toBeNull(); expect(one("asset-sums")).toBeNull()
  })
  it("u2-B-646: another place and percent from a month on; the sums of what was there before", async () => {
    own = (call) => (call.method === "PATCH" ? ok(SCENE.mill) : null)
    await open(createElement(AssetPage, { id: "mill" }), "ru"); await press("asset-terms"); await press("asset-place-office"); await press("percent-more"); await press("terms-from-2027-01"); await press("asset-terms-form-save")
    expect(sent()).toEqual([["PATCH", "/assets/mill", { action: "terms", from: "2027-01", method: "balance", percent: "21", place: "office", itemGroupId: "" }]])
    expect(one("asset-terms-form")).toBeNull()
    await press("asset-sums"); expect([(one("sums-cost") as HTMLInputElement).value, (one("sums-worn") as HTMLInputElement).value]).toEqual(["6000,00", "1200,00"])
    await write("sums-worn", "1500"); await press("asset-sums-form-save"); expect(sent()[1][2]).toEqual({ action: "sums", cost: "6000,00", worn: "1500" })
  })
  it("u2-B-649: given for sale, it leads to its sale and may be brought back; its years end there", async () => {
    own = (call) => (call.method === "DELETE" ? { status: 409, body: { code: "ASSET_SOLD" } } : null)
    await open(createElement(AssetPage, { id: "old" }), "ru")
    expect(text("asset-gone")).toContain("Вернулась на склад за 6 531,20 ₼, осталось записать продажу"); expect(one("asset-sale")!.getAttribute("href")).toMatch(/^\/warehouse\/sales\//)
    expect([one("year-2026"), one("year-2027"), one("asset-leave"), one("asset-next")].map((it) => it !== null)).toEqual([true, false, false, false])
    await press("asset-return"); expect(text("asset-failed")).toBe("Продажа уже проведена. Сначала отмените её.")
  })
})

describe("«Списать или продать»", () => {
  it("u2-B-648 u2-B-649: says what changes before it is done, by the day that was chosen", async () => {
    own = (call) => (call.method === "POST" ? { status: 201, body: { success: true, data: SCENE.mill } } : null)
    await open(createElement(AssetLeavePage, { id: "mill" }), "ru")
    expect(text("leave-loss")).toBe("Уйдёт в расход3 072,00 ₼то, что не успело износиться")
    await write("leave-date", "2026-11-20"); expect(text("leave-loss")).toContain("3 136,00 ₼")
    await press("leave-sold"); expect(one("leave-loss")).toBeNull(); expect(text("leave-stock")).toContain("3 136,00 ₼"); expect(text("leave-save")).toBe("Перейти к продаже")
    await press("leave-lost"); await write("leave-comment", "не нашли"); await press("leave-save")
    expect(sent()).toEqual([["POST", "/assets/mill/leave", expect.objectContaining({ reason: "lost", date: "2026-11-20", comment: "не нашли" })]]); expect(sent()[0][2]).not.toHaveProperty("warehouseId"); expect(nav.pushed).toEqual(["/accounting/assets/mill"])
  })
})

describe("the wear of a month", () => {
  it("u2-B-643 u2-B-644: whose expense it is, each thing by itself; the closing of the month writes it", async () => {
    nav.query = "month=2026-12"; await open(createElement(AssetMonthPage))
    expect([text("asset-month-title"), text("asset-month-state"), text("asset-month-total")]).toEqual(["2026 dekabrın köhnəlməsi", "Ay bağlananda bu, özü yazılır.", "1 889,11 ₼"])
    expect(["making", "sales", "office"].map((place) => text(`asset-month-${place}`))).toEqual(["Məhsulun mayasına309,00 ₼Qəhvə qovurma sobası, Üyüdən dəzgah", "Satış xərcinə1 490,11 ₼Çatdırılma maşını, Anbar rəfləri", "Ofis xərcinə90,00 ₼Noutbuk"])
    expect(text("asset-month-close")).toBe("2026 dekabrı bağla"); expect(one("asset-month-close")!.getAttribute("href")).toBe("/accounting/month?month=2026-12&organization=kofe")
    await press("asset-month-back"); expect(text("asset-month-written")).toContain("Uçota yazılıb"); expect(one("asset-month-close")).toBeNull()
  })
  it("u2-B-644: what the closing wrote is told in words, a line a thing", async () => {
    nav.query = "document=wear"; await open(createElement(DocumentEntriesPage), "ru")
    expect(container.textContent!.replace(/\s/g, " ")).toContain("Износ за месяц1 889,11 ₼часть цены покупки ушла в расход")
    expect(container.textContent).toContain("Износ оборудования")
  })
})

it("the page stands in the menu of «Mühasibat» alone", () => {
  const entries = (modules: Record<string, boolean>) => accessibleNavItems({ role: "admin", modules, plan: "enterprise", addons: [], hiddenModules: [] } as unknown as Parameters<typeof accessibleNavItems>[0]).filter(isMenuEntry).map((item) => item.href)
  expect(entries({ accounting: true })).toContain("/accounting/assets"); expect(entries({ warehouse: true })).not.toContain("/accounting/assets")
})
