// @vitest-environment jsdom
/**
 * The screens of «Деньги у сотрудников» (ERP card 047i; the owner's drawing docs/mockups/erp-accountable): who holds the company's money, giving it, the report by receipts, one
 * employee's story, and the same money in the ordinary payment. The company, its people and sums are invented; the scene is what the real functions answered (how they count is
 * proved in erp-accountable-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (to: string) => { nav.pushed.push(to) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/accountable", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))

import SCENE from "./fixtures/erp-accountable.json"
import { AccountableGivePage } from "@/components/erp/accountable-give"
import { AccountablePage } from "@/components/erp/accountable-home"
import { AccountablePersonPage } from "@/components/erp/accountable-person"
import { AccountableReportPage } from "@/components/erp/accountable-report"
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
const PLACES: Record<string, unknown> = { elchin: SCENE["place-elchin"], tural: SCENE["place-tural"] }
/** The company of the scene: a coffee roaster. */
const books = (call: Call): Reply | null => {
  const url = new URL(call.url, "http://localhost"), path = url.pathname.replace("/api/v1/accounting", ""), who = url.searchParams.get("person") ?? ""
  if (call.method !== "GET") return null
  if (path === "/accountable") return ok(SCENE.home)
  if (path === "/accountable/reports/place") return ok(url.searchParams.has("without") ? SCENE.placeReport : PLACES[who] ?? SCENE.placeNobody)
  if (path === "/accountable/people/elchin") return ok(SCENE.elchin)
  if (path === "/accountable/reports/report-elchin") return ok(SCENE.report)
  if (path === "/payments/parties") return ok(SCENE.parties)
  if (path === "/movements") return ok({ movements: SCENE.movements })
  if (path.includes("/warehouse/nomenclature")) return ok({ items: [{ id: "item-box", name: "Hədiyyə qutusu", unit: "ədəd" }] })
  return null
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []; own = () => null; nav.query = ""; nav.pushed = []; onError.mockReset()
  window.history.replaceState(null, "", "/accounting/accountable")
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
const again = async () => { await act(async () => root.unmount()); root = createRoot(container) }
const sent = () => calls.filter((call) => call.method !== "GET").map((call) => [call.method, new URL(call.url, "http://localhost").pathname.replace("/api/v1/accounting", ""), call.body])

describe("«Деньги у сотрудников»", () => {
  it("u4-D-12.1: says who holds how much, since when, and whom the company owes; each has the one act that is due", async () => {
    await open(createElement(AccountablePage))
    expect(text("accountable-title")).toBe("Əməkdaşlarda 800,00 ₼ pulumuz var")
    expect([text("accountable-samira"), text("accountable-elchin"), text("accountable-tural")]).toEqual([
      "SƏSamirə Əfəndiyeva12 gün əvvəl verilib · Ofis üçünüzərindədir300,00 ₼Hesabatı qəbul et", "EMElçin Məmmədov3 gün əvvəl verilib · Gəncəyə yolüzərindədir500,00 ₼Hesabatı qəbul et", "THTural Həsənovöz pulundan xərcləyibona borcluyuq10,00 ₼Pulunu ver",
    ])
    expect(one("accountable-act-elchin")!.getAttribute("href")).toBe("/accounting/accountable/report/new?person=elchin")
    expect(one("accountable-act-tural")!.getAttribute("href")).toBe("/accounting/accountable/give?person=tural&sum=10.00")
    expect(text("accountable-clear")).toContain("Əli Rəhimov"); expect(text("accountable-clear")).not.toContain("Tural")
    const entries = (modules: Record<string, boolean>) => accessibleNavItems({ role: "admin", modules, plan: "enterprise", addons: [], hiddenModules: [] } as unknown as Parameters<typeof accessibleNavItems>[0]).filter(isMenuEntry).map((item) => item.href)
    expect(entries({ accounting: true })).toContain("/accounting/accountable"); expect(entries({ accounting: false, warehouse: true })).not.toContain("/accounting/accountable")
  })
  it("a new company is told what this is for with an example; who only looks is offered nothing to press", async () => {
    own = (call) => (call.url.endsWith("/accountable") || call.url.includes("/accountable?") ? ok(SCENE.empty) : null); await open(createElement(AccountablePage), "ru")
    expect(text("accountable-nobody")).toContain("Денег пока никому не выдавали"); expect(text("accountable-nobody")).toContain("76,50 ₼"); expect(container.querySelectorAll('[data-testid="accountable-give"]')).toHaveLength(1)
    await again(); own = (call) => (call.url.includes("/accountable") ? ok({ ...SCENE.home, mayWrite: false }) : null); await open(createElement(AccountablePage), "ru")
    expect(one("accountable-give")).toBeNull(); expect(one("accountable-act-elchin")).toBeNull(); expect(one("accountable-elchin")).not.toBeNull()
  })
})

describe("«Выдать деньги»", () => {
  it("u4-D-12.1 u4-D-12.2: what will change is said before the press, and what goes to the books is an ordinary payment from the cash desk", async () => {
    nav.query = "person=elchin"; own = (call) => (call.method === "POST" ? { status: 201, body: { success: true, data: { payment: {} } } } : null)
    await open(createElement(AccountableGivePage), "ru")
    await write("give-amount", "120,50"); await press("give-for-goods")
    expect(text("give-effect")).toContain("будет на руках620,50 ₼"); expect(text("give-effect")).toContain("останется1 755,50 ₼"); expect(text("give-effect")).toContain("Это ещё не расход: деньги просто числятся за Elçin.")
    await press("give-save")
    expect(sent()).toEqual([["POST", "/payments/cash_out", expect.objectContaining({ legalEntityId: "kofe", operation: "accountable_given", personId: "elchin", amount: "120.50", purpose: "Купить товар", costAccount: "244.01", post: true })]])
    expect(nav.pushed.at(-1)).toContain("/accounting/accountable")
  })
  it("nothing goes to the server until it is said who and how much; someone new is added right here", async () => {
    own = (call) => (call.method === "POST" ? { status: 201, body: { success: true, data: { person: { id: "new", name: "Rauf Səfərov", userId: null } } } } : null)
    await open(createElement(AccountableGivePage))
    await press("give-save"); expect(sent()).toEqual([])
    await press("person-other"); await write("person-name", "Rauf Səfərov"); await press("person-add")
    expect(sent()).toEqual([["POST", "/accountable/people", expect.objectContaining({ name: "Rauf Səfərov" })]]); expect(text("give-effect")).toContain("Rauf Səfərov")
    await press("give-save"); expect(sent()).toHaveLength(1); expect(container.textContent).toContain("Məbləği yazın, məsələn 120,50")
  })
  it("u4-D-12.7: who spent their own money is paid exactly that, in one press", async () => {
    nav.query = "person=tural"; await open(createElement(AccountableGivePage), "ru"); await press("give-all")
    expect((one("give-amount") as HTMLInputElement).value).toMatch(/^10([.,]00)?$/); expect(text("give-effect")).toContain("0,00 ₼"); expect(text("give-effect")).toContain("Это возврат своих денег: чеки уже приняты.")
  })
})

describe("«Принять отчёт»", () => {
  const start = async (locale = "ru") => { nav.query = "person=elchin"; await open(createElement(AccountableReportPage, { id: null }), locale) }
  it("u4-D-12.3 u4-D-12.5 u4-D-12.6: receipts one by one — the sum, the VAT that goes to expenses and what is left are counted as they are typed", async () => {
    own = (call) => (call.method === "POST" ? { status: 201, body: { success: true, data: { report: SCENE.report.report } } } : null)
    await start()
    expect(text("report-title")).toBe("Elçin: на что ушли деньги?"); expect(text("report-about")).toBe("26 декабря выдали 500,00 ₼")
    expect((one("report-accept") as HTMLButtonElement).disabled).toBe(true)
    await press("add-expenses"); await press("spent-hotel"); await write("row-amount", "118"); await write("row-paper", "118"); await press("row-vat"); await press("place-sales"); await press("row-done")
    expect(text("row-expenses")).toBe("Гостиницачек № 118 · Продаж · НДС 18,00 ₼ входит в стоимость118,00 ₼")
    await press("add-goods"); await write("report-goods-input", "qutu"); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) }); await press("report-goods-item-box"); await write("row-quantity", "40"); await write("row-amount", "180"); await press("row-done")
    expect(text("row-goods")).toContain("Hədiyyə qutusu, 40"); expect(text("row-goods")).toContain("придёт на склад")
    expect([text("report-spent"), text("report-left"), text("report-vat")]).toEqual(["потрачено 298,00 ₼", "202,00 ₼", "В том числе НДС 18,00 ₼: он входит в стоимость купленного."])
    await press("report-accept")
    expect(sent()).toEqual([["POST", "/accountable/reports", expect.objectContaining({
      legalEntityId: "kofe", personId: "elchin", warehouseId: "main", post: true, rest: { to: "cash" }, debts: [],
      goods: [expect.objectContaining({ itemId: "item-box", quantity: "40", amount: "180.00" })], expenses: [expect.objectContaining({ spentOn: "hotel", amount: "118.00", vatRate: "18", paper: "118", costAccount: "711.05" })],
    })]]); expect(nav.pushed.at(-1)).toContain("/accounting/accountable/person/elchin")
  })
  it("u4-D-12.7: spent more than was given — the difference is what the company owes, and it is asked whether to pay it now", async () => {
    await start(); await press("add-expenses"); await write("row-amount", "560"); await press("row-done")
    expect(text("report-sums")).toContain("Из своих60,00 ₼"); expect(text("report-sums")).toContain("Вернём эти деньги?"); expect(one("rest-stays")!.getAttribute("aria-pressed")).toBe("true")
  })
  it("an empty receipt is not sent: the row opens and says what is missing; the server's refusal is said in words", async () => {
    await start(); await press("add-expenses"); await press("row-done"); await press("report-accept")
    expect(sent()).toEqual([]); expect(container.textContent).toContain("Впишите сумму, например 120,50"); expect(one("row-expenses-form")).not.toBeNull()
    own = (call) => (call.method === "POST" ? { status: 409, body: { error: "closed", code: "PERIOD_CLOSED", until: "2026-12-31" } } : null)
    await write("row-amount", "5"); await press("report-accept"); expect(text("report-failed")).not.toBe(""); expect(text("report-failed")).not.toContain("closed")
  })
  it("u4-D-12.8: a report that is taken stands as text; it is corrected in place with its own version, and what is in the books is one press away", async () => {
    own = (call) => (call.method === "PATCH" ? ok({ report: SCENE.report.report }) : null)
    await open(createElement(AccountableReportPage, { id: "report-elchin" }), "ru")
    expect([text("report-about"), text("report-state"), text("report-left")]).toEqual(["Отчёт № 4, сегодня", "принят", "76,50 ₼"]); expect(container.querySelector("input")).toBeNull()
    expect(text("row-goods")).toContain("на складе"); expect(text("row-debts")).toBe("Nümunə Kargo MMCпо накладной № 1 — 61,00 ₼61,00 ₼")
    expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toContain("/accounting/entries?document=report-elchin")
    await press("report-correct"); expect(one("report-rest")).toBeNull()
    await act(async () => container.querySelectorAll<HTMLElement>('[data-testid="row-open"]')[1].click()); await settle(); await write("row-amount", "70"); await press("report-accept")
    expect(sent()).toEqual([["PATCH", "/accountable/reports/report-elchin", expect.objectContaining({ updatedAt: SCENE.report.report.updatedAt, date: SCENE.report.report.date, post: true })]])
    expect((sent()[0][2] as { expenses: { amount: string }[] }).expenses[0].amount).toBe("70.00"); expect(sent()[0][2]).not.toHaveProperty("rest")
  })
  it("in a closed period a report is only read", async () => {
    own = (call) => (call.url.includes("/reports/report-elchin") ? ok({ ...SCENE.report, closed: "2026-12-31" }) : null)
    await open(createElement(AccountableReportPage, { id: "report-elchin" }), "ru")
    expect(text("report-closed")).toContain("Период закрыт по 31 декабря"); expect(one("report-correct")).toBeNull()
  })
})

describe("one employee, and the books", () => {
  it("u4-D-12.1: his money from the first day: what was given, spent and brought back, and how much stood after each", async () => {
    await open(createElement(AccountablePersonPage, { id: "elchin" }), "ru")
    expect([text("person-title"), text("person-held"), text("total-given"), text("total-spent"), text("total-back")]).toEqual(["Elçin Məmmədov", "на руках 500,00 ₼", "Выдали700,00 ₼", "Потрачено182,00 ₼", "Возвращено18,00 ₼"])
    const story = text("person-story"); expect(story).toContain("Выдали из кассы26 декабря · Gəncəyə yol+500,00 ₼стало 500,00 ₼"); expect(story).toContain("Возврат в кассу14 декабря−18,00 ₼стало 0,00 ₼")
    expect(text("person-main")).toBe("Принять отчёт")
  })
  it("u4-D-12.3 u4-D-12.5 u4-D-12.6: «Что записано в учёт» tells the entries of the report in plain words", async () => {
    nav.query = "document=report-elchin"; await open(createElement(DocumentEntriesPage), "ru")
    const said = container.textContent!; for (const words of ["Как этот отчёт записан в учёт?", "Сотрудник купил товар", "Сотрудник потратил", "Сотрудник оплатил наш долг", "НДС ушёл в расход"]) expect(said).toContain(words)
    expect(said).not.toContain("erpWork.")
  })
})
