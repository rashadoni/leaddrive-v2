// @vitest-environment jsdom
/**
 * Wages on both sides (ERP card 047d; the owner's drawing docs/mockups/payroll-to-accounting): «Mühasibata yaz» under the approved month in «Кадры», and the
 * accountant's page — what the month cost, what is still owed and to whom, the units, the entries on demand. People and sums are invented; how they get into the
 * books is proved in erp-wages-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "" }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/wages", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))

import SCENE from "./fixtures/erp-wages.json"
import { WagesPage } from "@/components/erp/wages"
import { PayrollBooks } from "@/components/mtm/attendance-payroll-books"
import { accessibleNavItems, isMenuEntry } from "@/lib/nav-items"
import type { PayrollEntryView } from "@/lib/mtm/payroll-to-books"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
type Call = { method: string; url: string; body: unknown }
type Reply = { status?: number; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => Reply | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown): Reply => ({ body: { success: true, data } })

beforeEach(() => {
  window.localStorage.clear()
  calls = []; nav.query = ""; onError.mockReset()
  window.history.replaceState(null, "", "/accounting/wages")
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, personnel: true } }
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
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
const text = (id: string) => (one(id)?.textContent ?? "").replace(/\s/g, " ")
const press = async (id: string) => { expect(one(id), id).not.toBeNull(); await act(async () => one(id)!.click()); await settle() }
const books = (list: object = SCENE.list) => (call: Call): Reply | null => {
  const path = new URL(call.url, "http://localhost").pathname
  return path.endsWith("/accounting/wages") ? ok(list) : path.endsWith("/accounting/wages/2026-11") ? ok(SCENE.one) : null
}

describe("«Əmək haqqı» at the accountant's", () => {
  it("u4-D-11.9 shows what the month cost, what is still owed and to whom, the dearest unit first, and the entries when they are asked for", async () => {
    respond = books()
    await open(createElement(WagesPage))
    expect(text("wages-title")).toBe("Əmək haqqı, noyabr 2026")
    expect(text("wages-expense")).toContain("19 717,50"); expect(text("wages-parts")).toContain("icra vərəqəsi və digər tutulmalar 150,00")
    expect(text("wages-people")).toContain("13 957,00"); expect(text("wages-people")).toContain("13 nəfər")
    expect(text("wages-state")).toContain("5 610,50")
    expect([...one("wages-units")!.querySelectorAll("li b:first-child")].map((unit) => unit.textContent)).toEqual(["Sex", "Satış", "Ofis"])
    expect(one("wages-making")).not.toBeNull()
    expect(calls.some((call) => call.url.includes("2026-11"))).toBe(false)
    await press("wages-lines-open")
    expect(one("wages-lines")!.querySelectorAll("tbody tr")).toHaveLength(17); expect(text("wages-lines")).toContain("202.03.1533.01")
  })
  it("u4-D-11.7 opens the payment with the account and the sum in it, and a paid month says so", async () => {
    respond = books()
    await open(createElement(WagesPage))
    const pay = new URL(one("wages-pay-people")!.getAttribute("href")!, "http://localhost")
    expect(pay.pathname).toBe("/accounting/bank/out/new")
    expect(Object.fromEntries(pay.searchParams)).toEqual({ operation: "other_out", against: "533.01", sum: "13957.00", organization: "main-firm" })
    await press("wage-month-2026-10")
    expect(window.location.search).toContain("month=2026-10")
    expect(text("wages-people")).toContain("borc bağlanıb"); expect(one("wages-pay-people")).toBeNull()
    expect(text("wages-state")).toContain("5 027,50"); expect(text("wages-state")).toContain("5 610,50")
    // Every tax by itself: what is paid says so, the rest opens its own payment.
    await press("wages-pay-state")
    expect(text("wages-tax-521.01")).toContain("ödənilib"); expect(one("wages-tax-521.01")!.querySelector("a")).toBeNull()
    expect(Object.fromEntries(new URL(one("wages-tax-522.02")!.querySelector("a")!.href, "http://localhost").searchParams)).toEqual({ operation: "tax", against: "522.02", sum: "1645.00", organization: "main-firm" })
    await press("wage-month-2026-09")
    expect(text("wage-month-2026-09")).toContain("ödənilib"); expect(one("wages-pay-state")).toBeNull()
  })
  it("u4-D-11.9 opens the month it was asked for, offers no payment to whoever writes none, and says where the months come from", async () => {
    nav.query = "month=2026-10"; respond = books({ ...SCENE.list, mayPay: false })
    await open(createElement(WagesPage), "ru")
    expect(text("wages-title")).toBe("Зарплата за октябрь 2026 г."); expect(one("wages-pay-state")).toBeNull()
    await act(async () => root.unmount()); root = createRoot(container)
    respond = books({ ...SCENE.list, months: [] })
    await open(createElement(WagesPage), "en")
    expect(text("wages-none")).toContain("No month is written yet"); expect(one("wages-none")!.querySelector("a")!.getAttribute("href")).toBe("/mtm/attendance/payroll")
    // Whoever has the books and not «Kadr uçotu» is told of it, and led nowhere.
    await act(async () => root.unmount()); root = createRoot(container)
    session.user = { id: "u2", role: "manager", organizationId: "org", plan: "enterprise", modules: { accounting: true }, hiddenModules: ["personnel"] }
    await open(createElement(WagesPage), "en")
    expect(one("wages-none")!.querySelector("a")).toBeNull()
  })
  it("stands in the menu of «Mühasibat» for whoever has it", () => {
    const entries = (modules: Record<string, boolean>) => accessibleNavItems({ modules, role: "admin" } as never).filter(isMenuEntry).map((item) => item.href)
    expect(entries({ accounting: true })).toContain("/accounting/wages"); expect(entries({ warehouse: true })).not.toContain("/accounting/wages")
  })
})

describe("«Mühasibata yaz» in «Кадры»", () => {
  const view = (more: Partial<PayrollEntryView> = {}): PayrollEntryView => ({ available: true, entities: [{ id: "a", name: "Nümunə Mebel MMC" }], written: false, changed: false, closed: null, ...more })
  const month = { month: "2026-11", units: [{ unit: "Sex", people: 6, kind: "making" }], accounts: {}, ownAccounts: false, book: { totals: [{ currency: "AZN", expense: 1_971_750, people: 1_395_700, state: 561_050, held: 15_000, turnover: 0 }], lines: [], companyUnknown: 0 } }
  /** The routes of «Кадры»: the month stays as it was written. */
  const pay = (first: PayrollEntryView, refusal?: string) => { let stands = first; return (call: Call): Reply | null => {
    const path = new URL(call.url, "http://localhost").pathname
    if (path.endsWith("/payroll/books")) return ok(month)
    if (!path.endsWith("/books/entry")) return null
    if (call.method !== "POST") return ok(stands)
    if (refusal) return { status: 409, body: { code: `MTM_ATTENDANCE_PAYROLL_${refusal}` } }
    stands = { ...stands, written: true, changed: false }; return ok({ ok: true })
  } }
  const posted = () => calls.filter((call) => call.method === "POST").map((call) => call.body)

  it("u4-D-11.5 one press writes the month and leads to it; the file for another program is a press away", async () => {
    respond = pay(view()); await open(createElement(PayrollBooks, { month: "2026-11" }))
    expect(text("own-books")).toContain("Adlar və maaşlar göndərilmir"); expect(one("books-file")).toBeNull()
    await press("own-books-send")
    expect(posted()).toEqual([{ month: "2026-11" }]); expect(text("own-books")).toContain("Mühasibata yazılıb"); expect(one("own-books-send")).toBeNull()
    expect(one("own-books-open")!.getAttribute("href")).toBe("/accounting/wages?month=2026-11")
    await press("books-file-open"); expect(one("books-file")).not.toBeNull()
  })
  it("u4-D-11.5 asks which organization where there are several, and says a refusal in words", async () => {
    respond = pay(view({ entities: [{ id: "a", name: "Nümunə Mebel MMC" }, { id: "b", name: "Nümunə Ticarət MMC" }] }), "BOOKS_CLOSED"); await open(createElement(PayrollBooks, { month: "2026-11" }), "ru")
    await press("own-books-send"); expect(posted()).toEqual([]); expect(text("own-books-problem")).toContain("В какую организацию?")
    await act(async () => container.querySelectorAll<HTMLInputElement>('input[name="own-books-entity"]')[1].click()); await press("own-books-send")
    expect(posted()).toEqual([{ month: "2026-11", legalEntityId: "b" }]); expect(text("own-books-problem")).toContain("Этот месяц закрыт в бухгалтерии")
  })
  it("u4-D-11.6 says the books hold the earlier answer about a unit, and till which day the month is closed there", async () => {
    respond = pay(view({ written: true, changed: true })); await open(createElement(PayrollBooks, { month: "2026-11" }), "ru")
    expect(text("own-books")).toContain("Вы изменили, чем занят отдел"); await press("own-books-again"); expect(posted()).toHaveLength(1); expect(one("own-books-again")).toBeNull()
    await act(async () => root.unmount()); root = createRoot(container)
    respond = pay(view({ written: true, closed: "2026-11-30" })); await open(createElement(PayrollBooks, { month: "2026-11" }), "ru")
    expect(text("own-books")).toContain("30 ноября 2026"); expect(one("own-books-again")).toBeNull()
  })
  it("a company without «Mühasibat» sees the file alone", async () => {
    respond = pay(view({ available: false, entities: [] })); await open(createElement(PayrollBooks, { month: "2026-11" }))
    expect(one("own-books")).toBeNull(); expect(one("books-file")).not.toBeNull()
  })
})
