// @vitest-environment jsdom
/**
 * «Во что обошлось каждое изделие?» as the accountant sees it (ERP card 047b; the owner's pictures docs/mockups/erp-production): each product beside its plan and
 * what it is made of, the expenses of the workshop and a new one, the work that is not finished, the third operation of a month and the check before it. The
 * answers are the real store's on a made-up furniture company; what the closing writes is proved in erp-output-cost-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "" }))
const router = vi.hoisted(() => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/month/output", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-output-cost.json"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { MonthClosePage } from "@/components/erp/month-close"
import { OutputCostPage } from "@/components/erp/output-cost"
import type { MonthCheck } from "@/lib/erp/month-checks"
import type { MonthClose } from "@/lib/erp/month-close-store"
import type { OutputView } from "@/lib/erp/output-view-store"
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
const OPEN = SCENE.open.view as unknown as OutputView, UNFINISHED = SCENE.unfinished as unknown as OutputView, CLOSED = SCENE.closed as unknown as OutputView
const MONTH = SCENE.month.month as unknown as MonthClose
/** The page with this view; `write` answers what a person sends. */
const page = (view: OutputView, more: { may?: boolean; write?: (body: Record<string, unknown>) => Reply } = {}) => (call: Call): Reply | null => {
  const path = new URL(call.url, "http://localhost").pathname.replace("/api/v1/accounting", "")
  if (path === "/operations/new") return ok({ accounts: SCENE.accounts })
  if (path !== "/month/output") return null
  return call.method === "POST" ? more.write?.(call.body as Record<string, unknown>) ?? ok({ made: null, view }) : ok({ ...SCENE.open, mayWrite: more.may ?? true, mayClose: more.may ?? true, view })
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = "month=2026-12"
  window.history.replaceState(null, "", "/accounting/month/output")
  onError.mockReset()
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, manufacturing: true } }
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
const sent = () => { const { key, ...rest } = (calls.filter((one) => one.method === "POST").at(-1)?.body ?? {}) as Record<string, unknown>; return { rest, key: String(key ?? "") } }

describe("what each product of the workshop came to", () => {
  it("u2-B-511: a product stands with what one piece came to beside its plan, and what the whole of it is made of", async () => {
    respond = page(OPEN)
    await show(createElement(OutputCostPage), "ru")
    expect([plain("price-komod"), plain("difference-komod"), plain("price-ref"), plain("difference-ref")]).toEqual(["269,37 ₼", "+ 74,37 ₼", "118,02 ₼", "+ 33,02 ₼"])
    // The first one shows what is inside; another is opened by a press.
    expect(plain("calculation-komod")).toBe("Laminat lövhə, 16 mm15 m² × 14,50217,50Kənar lenti, 22 mm36 m × 0,6021,60Siyirmə reyki, 40 sm6 cüt × 6,8040,80Sexin maaşı224,38Sexin işığı34,46За 2 ədəd538,74 ₼")
    expect(find("calculation-ref")).toBeNull()
    await act(async () => at("product-ref").querySelector("button")!.click())
    expect(plain("calculation-ref")).toContain("За 4 ədəd472,06 ₼")
    expect(plain("output-expenses")).toBe("Расходы цеха за декабрьМатериалыиз выпусков526,30 ₼Sexin maaşıвписано вручную, сегодня420,00 ₼Sexin işığıвписано вручную, сегодня64,50 ₼ Добавить расходВсего1 010,80 ₼")
  })

  it("u2-B-511: a product cheaper than its plan says so with a minus", async () => {
    const [komod] = OPEN.products
    respond = page({ ...OPEN, products: [{ ...komod, price: "180.00", planPrice: "195.00", actual: "360.00", difference: "-30.00" }] })
    await show(createElement(OutputCostPage), "az")
    expect(plain("difference-komod").replace("−", "-")).toBe("-15,00 ₼")
  })

  it("u2-B-516: «Cədvəl» has the two sheets of the program", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = page(UNFINISHED)
    await show(createElement(OutputCostPage), "ru")
    expect(plain("output-sheet")).toBe("Себестоимость выпущенной продукцииСчётНоменклатурная группаЗатраты к распределениюНезавершённое на конецВключено в стоимостьПродукцияПлановая стоимостьКоэффициентФактическая стоимостьОтклонение от плановой"
      + "202.03.1Mebel526,30126,30400,00Komod “Söyüd”390,000,53425471,5781,57Kitab rəfi “Ladin”340,000,46575412,9372,93202.03.1Без группы (на все изделия)484,500,00484,50Всего1 010,80126,30884,50")
    expect(plain("output-calculation")).toContain("Komod “Söyüd”2 ədəd235,79471,57Materialların silinməsiLaminat lövhə, 16 mm")
    expect(plain("sheet-unfinished")).toBe("Незавершённое производство на конец месяца: 126,30")
  })

  it("a month nothing was made in says so, and leads to the workshop", async () => {
    respond = (call) => (call.url.includes("/month/output") ? ok(SCENE.empty) : null)
    await show(createElement(OutputCostPage), "az")
    expect(plain("output-products")).toContain("sex anbara heç nə verməyib")
    expect(at("output-products").querySelector("a")!.getAttribute("href")).toBe("/warehouse/production")
    expect(find("output-close")).toBeNull()
  })

  it("the page is in the menu of the accountant as a part of the closing", () => {
    const item = accessibleNavItems({ role: "admin", plan: "enterprise", modules: { accounting: true } } as never).find((one) => one.href === "/accounting/month/output")
    expect([item?.partOf, item && isMenuEntry(item)]).toEqual(["/accounting/month", false])
  })
})

describe("what a person writes there", () => {
  it("u4-D-5.18: the wages of the workshop are added by a sum: the account is known, and it goes to all the products", async () => {
    respond = page(OPEN)
    await show(createElement(OutputCostPage), "ru")
    await press("expense-add")
    expect(at<HTMLButtonElement>("expense-save").disabled).toBe(true)
    await press("expense-wages")
    await press("expense-save")
    expect([plain("expense-form").includes("Впишите сумму"), calls.some((one) => one.method === "POST")]).toEqual([true, false])
    await type("expense-sum", "420,5")
    await press("expense-save")
    const { rest, key } = sent()
    expect(rest).toEqual({ legalEntityId: "e1", month: "2026-12", action: "expense", name: "Зарплата цеха", amount: "420.50", credit: "533.01", itemGroupId: null })
    expect(key.length).toBeGreaterThan(7)
    expect(find("expense-form")).toBeNull()
  })

  it("u4-D-5.18: another expense asks what it is and where it comes from, and may be of one group; a refusal stays beside the form", async () => {
    respond = page(OPEN, { write: () => ({ status: 409, body: { code: "PERIOD_CLOSED", until: "2026-12-31" } }) })
    await show(createElement(OutputCostPage), "az")
    await press("expense-add")
    await press("expense-other")
    await type("expense-name", "Dəzgahın təmiri")
    await type("expense-sum", "100")
    await press("expense-group-mebel")
    await press("expense-save")
    expect(calls.some((one) => one.method === "POST")).toBe(false)
    await press("expense-account")
    const option = at("expense-account-list").querySelector<HTMLElement>('[data-option="531.01"]')!
    await act(async () => { option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); option.click() })
    await settle(5)
    await press("expense-save")
    expect(sent().rest).toEqual({ legalEntityId: "e1", month: "2026-12", action: "expense", name: "Dəzgahın təmiri", amount: "100.00", credit: "531.01", itemGroupId: "mebel" })
    expect(plain("expense-failed")).toContain("31.12.2026")
  })

  it("u2-B-513: the work that is not finished is written by a group; more than was spent is refused in words", async () => {
    let refuse = true
    respond = page(OPEN, { write: () => (refuse ? { status: 409, body: { code: "UNFINISHED_OVER", spent: "526.30" } } : ok({ made: null, view: UNFINISHED })) })
    await show(createElement(OutputCostPage), "ru")
    await press("unfinished-open")
    await type("unfinished-sum-mebel", "900")
    await press("unfinished-save-mebel")
    expect(plain("unfinished-mebel")).toContain("Это больше, чем цех потратил на эту группу: 526,30 ₼.")
    refuse = false
    await type("unfinished-sum-mebel", "126,30")
    await press("unfinished-save-mebel")
    expect(sent().rest).toEqual({ legalEntityId: "e1", month: "2026-12", action: "unfinished", account: "202.03.1", itemGroupId: "mebel", amount: "126.30" })
    expect([plain("price-komod"), plain("unfinished-mebel").includes("Перейдёт на следующий месяц")]).toEqual(["235,79 ₼", true])
  })

  it("u2-B-514: a group nothing was made of is named: its costs stay for the next month", async () => {
    respond = page({ ...OPEN, groups: [...OPEN.groups, { account: "202.03.1", itemGroupId: "qapi", name: "Qapılar", cost: "75.00", unfinished: null, stays: "75.00", made: false, over: false }] })
    await show(createElement(OutputCostPage), "ru")
    expect(plain("unfinished-idle")).toBe("Qapılar: ничего не сделали, расходы останутся на следующий месяц75,00 ₼")
  })

  it("who only reads, and a month closed with a ban, are offered nothing to write", async () => {
    respond = page(OPEN, { may: false })
    await show(createElement(OutputCostPage), "az")
    expect([find("expense-add"), find("unfinished-open"), find("output-close")]).toEqual([null, null, null])
    respond = page({ ...CLOSED, closed: "2026-12-31" })
    nav.query = "month=2026-12&organization=e1"
    await show(createElement(OutputCostPage, { key: "again" }), "az")
    expect([find("expense-add"), find("unfinished-save-mebel")]).toEqual([null, null])
  })
})

describe("the third operation of the closing", () => {
  const closing = (month: MonthClose) => (call: Call): Reply | null => (call.url.includes("/api/v1/accounting/month") ? ok({ ...SCENE.month, month }) : null)

  it("u4-D-5.16: once the month is closed the real price is said to be written; what came after it asks to close again", async () => {
    respond = page(CLOSED)
    await show(createElement(OutputCostPage), "ru")
    expect(plain("output-written")).toContain("Настоящая цена записана")
    expect(at("output-written").querySelector("a")!.getAttribute("href")).toBe(`/accounting/entries?document=${CLOSED.counted!.document!.id}`)
    respond = page({ ...CLOSED, counted: { ...CLOSED.counted!, stale: true } })
    await show(createElement(OutputCostPage, { key: "again" }), "ru")
    expect([find("output-written"), plain("output-close")]).toEqual([null, "Закрыть декабрь заново"])
  })

  it("u4-D-5.16: the closing names it and leads to what it counts", async () => {
    respond = closing(MONTH)
    await show(createElement(MonthClosePage), "ru")
    expect(plain("operation-output_cost")).toBe("Стоимость изделий цехаПлановая цена станет настоящей: с зарплатой и светомждётПосмотреть")
    expect(at("operation-output").getAttribute("href")).toBe("/accounting/month/output?month=2026-12&organization=e1")
  })

  it("u4-D-5.16: a refusal of a group is said by its name: there is no document to open", async () => {
    const operations = MONTH.operations.map((one) => (one.operation === "output_cost" ? { ...one, state: "failed" as const, problems: [{ id: "mebel", kind: "production" as never, number: "", name: "Mebel", date: "2026-12-31", code: "UNFINISHED_OVER" }] } : one))
    respond = closing({ ...MONTH, state: "failed", operations })
    await show(createElement(MonthClosePage), "ru")
    expect(plain("month-problems")).toBe("MebelНезаконченной работы вписано больше, чем потрачено")
  })

  it("u2-B-517: its entries are told in words, with the group of the workshop's costs", async () => {
    nav.query = `document=${CLOSED.counted!.document!.id}`
    respond = (call) => (call.url.includes("/movements") ? ok(SCENE.entries) : null)
    await show(createElement(DocumentEntriesPage), "ru")
    const said = container.textContent!.replace(/\s+/g, " ")
    for (const one of ["Изделия получили настоящую цену", "Доля проданных изделий", "Mebel", "Общие расходы цеха"]) expect(said).toContain(one)
  })

  it("u4-D-5.17: the check before it says each thing it found, and warns only", async () => {
    const check = (more: Partial<MonthCheck>): MonthCheck => ({ key: "output", state: "look", count: 1, sum: null, day: null, documents: [], names: [], ...more })
    const withCheck = (one: MonthCheck) => closing({ ...MONTH, checks: MONTH.checks!.map((other) => (other.key === "output" ? one : other)) })
    respond = withCheck(check({ count: 4, sum: "12.00", documents: [{ id: "p1", kind: "production", number: "0000-000009", date: "2026-12-20T10:00:00", counterpartyName: "" }], names: ["Qapılar", ""] }))
    await show(createElement(MonthClosePage), "ru")
    expect(plain("check-output")).toBe("Выпуск и расходы цеха1 выпуск без материалов. Qapılar: ничего не сделали, расходы перейдут дальше. Общие расходы никуда не вошли. На других счетах 202 ещё 12,00 ₼, в стоимость изделий они не войдут4Посмотреть")
    expect(at("check-go-output").getAttribute("href")).toBe("/accounting/month/output?organization=e1&month=2026-12")
    // A report alone is opened itself.
    respond = withCheck(check({ documents: [{ id: "p1", kind: "production", number: "0000-000009", date: "2026-12-20T10:00:00", counterpartyName: "" }] }))
    await show(createElement(MonthClosePage, { key: "again" }), "ru")
    expect(at("check-go-output").getAttribute("href")).toBe("/warehouse/production/p1")
  })
})
