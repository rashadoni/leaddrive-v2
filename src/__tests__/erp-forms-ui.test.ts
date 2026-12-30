// @vitest-environment jsdom
/**
 * The screen of «Balans və mənfəət» (ERP card 047o; rules D-16.1–D-16.8): the plain look, the official form, the printed sheet and the steps before the report is ready. The company is
 * invented; its figures are what the counting itself made (how it counts is proved in erp-forms-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "" }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/reports/forms", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))

import RAW from "./fixtures/erp-forms.json"
import { FormsPage, type FormsAnswer } from "@/components/erp/forms"
import { balanceRows, natureRows, profitByNatureRows, profitRows } from "@/lib/erp/forms"
import { dayAz, lineName, paperFigure, yearAz } from "@/lib/erp/form-words"
import { navItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const SCENE = RAW as unknown as Record<"start" | "done", FormsAnswer>
type Call = { method: string; url: string; body: Record<string, unknown> | null }
type Reply = { status?: number; body: unknown }
let calls: Call[] = []
let own: (call: Call) => Reply | null = () => null
let scene: FormsAnswer = SCENE.done
let container: HTMLDivElement
let root: Root
const onError = vi.fn()

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem("ld-erp-look", "simple")
  calls = []; own = () => null; scene = SCENE.done; nav.query = ""; onError.mockReset()
  window.history.replaceState(null, "", "/accounting/reports/forms")
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } }
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = own(call) ?? { body: { success: true, data: call.method === "GET" ? scene : {} } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); expect(onError).not.toHaveBeenCalled() })

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
const open = async (locale = "az") => {
  await act(async () => root.render(createElement(Provider, { locale, timeZone: "Asia/Baku", messages: JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")), onError }, createElement(FormsPage))))
  await settle()
  await settle()
}
const one = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (one(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (target: string | HTMLElement) => { const it = typeof target === "string" ? one(target) : target; expect(it, String(target)).not.toBeNull(); await act(async () => it!.click()); await settle(); await settle() }
const write = async (id: string, value: string) => {
  const field = one(id) as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle()
}
const sent = () => calls.filter((call) => call.method !== "GET").map((call) => call.body)
const inside = (id: string, name: string) => [...one(id)!.querySelectorAll("button")].find((button) => button.textContent!.includes(name))!

describe("«Balans və mənfəət»", () => {
  it("u4-D-16.1 u4-D-16.3: says in one line what the company has, and a pressed line tells its accounts with the way to each", async () => {
    await open("ru")
    expect(text("forms-title")).toMatch(/^У компании имущества на [\d ]+,\d\d ₼, своего из него [\d ]+,\d\d ₼$/)
    expect([text("bar-have"), text("bar-whose")].map((bar) => bar.replace(/^\D+/, ""))).toEqual([text("bar-have").replace(/^\D+/, ""), text("bar-have").replace(/^\D+/, "")])
    expect(text("forms-even")).toBe("Баланс сходится: обе стороны равны до копейки.")
    await press(one("line-53")!.querySelector("button")!)
    const link = one("parts-53")!.querySelector("a")!
    const address = new URL(link.getAttribute("href")!, "http://localhost")
    expect([address.pathname, address.searchParams.get("to"), JSON.parse(address.searchParams.get("settings")!).account]).toEqual(["/accounting/reports/account", "2026-12-31", "531"])
    expect(text("parts-53")).toContain("533")
  })

  it("u4-D-16.1: sides that differ are never called equal", async () => {
    scene = SCENE.start
    await open()
    expect([one("forms-even"), text("bar-have") === text("bar-whose")]).toEqual([null, false])
    // Before the capital has a name the company is not in debt for it: its own is what it has less what it owes (seen on the site, 29.12).
    expect(text("forms-title")).toBe("Şirkətin 87 860,00 ₼ əmlakı var, 44 670,00 ₼ onun özünündür")
    expect(text("own-unnamed")).toBe("Kapital, hələ yazılmayıb30 000,00")
    // The card and the bar count it too: the sum above is the sum of the rows, and the two bars are as long.
    expect(one("side-own")!.querySelector("b")!.textContent!.replace(/\s+/g, " ")).toBe("44 670,00 ₼")
    expect(text("bar-whose")).toContain("87 860,00 ₼")
  })

  it("u4-D-16.2: the profit goes from the sales to what is left, step by step, beside the year before", async () => {
    nav.query = "report=profit"
    await open("ru")
    expect(text("forms-title")).toMatch(/^В 2026 году компания заработала/)
    expect([...one("profit-ladder")!.querySelectorAll('li[data-testid^="profit-"]')].map((row) => row.getAttribute("data-testid"))).toEqual(["profit-60", "profit-70", "profit-gross", "profit-61", "profit-72", "profit-73", "profit-operating", "profit-90", "profit-net"])
    expect(text("profit-60")).toBe("Продали63 000,0052 000,00")
    expect(text("tile-more")).toBe("+11 000,00 ₼продажи выше прошлого года")
    await press(one("profit-72")!.querySelector("button")!)
    expect(text("parts-72")).toContain("721")
  })

  it("u4-D-16.7 u4-D-16.8: the form leaves out its empty lines until asked, and has the expenses by nature under the profit", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    await open()
    expect([one("row-20") !== null, one("row-13")]).toEqual([true, null])
    await press("forms-all")
    expect([...one("table-balance")!.querySelectorAll("tbody tr")]).toHaveLength(balanceRows(scene.view!.balance).filter((row) => row.kind !== "head").length)
    await press(inside("forms-report", "Mənfəət"))
    expect(text("row-70")).toContain("(33 500,00)")
    expect(text("table-nature")).toContain("İstifadə edilmiş material ehtiyatları")
    // The address holds what is looked at.
    expect(window.location.search).toContain("report=profit")
  })

  it("u4-D-16.1: a supplier paid too much stands under the advances, and a person says his money is asked back", async () => {
    await open("ru")
    await press(one("line-24")!.querySelector("button")!)
    expect(text("prepaid-24")).toMatch(/Поставщикам заплатили лишнее.*Nümunə Taxta MMC.*400,00/)
    expect([one("prepaid-advance")!.getAttribute("aria-pressed"), one("prepaid-refund")!.getAttribute("aria-pressed")]).toEqual(["true", "false"])
    await press(one("prepaid-refund")!)
    expect(calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([{ action: "refund", legalEntityId: scene.view!.legalEntityId, month: "2026-12", counterpartyId: "wood", contractId: "c-wood", back: true }])
  })

  it("u4-D-16.8: the printed sheet is in Azerbaijani with every line, whatever the language of the screen", async () => {
    await open("en")
    await press(inside("forms-report", "Printed sheet"))
    expect(text("forms-paper")).toContain("Maliyyə vəziyyəti haqqında hesabat")
    expect(text("forms-paper")).toContain("31 dekabr 2026-cı il tarixə")
    expect(one("forms-paper")!.querySelectorAll("tbody tr")).toHaveLength(balanceRows(scene.view!.balance).length)
    await press(inside("paper-report", "Profit"))
    expect(one("forms-paper")!.querySelectorAll("tbody tr")).toHaveLength(profitRows(scene.view!.profit).length + natureRows(scene.view!.nature).length)
    expect([one("forms-pdf")!.getAttribute("href"), one("forms-excel")!.getAttribute("href")]).toEqual([expect.stringMatching(/^\/api\/v1\/accounting\/reports\/forms\/paper\?.*month=2026-12&form=profit$/), expect.stringMatching(/^\/api\/v1\/accounting\/reports\/forms\/export\?.*month=2026-12$/)])
    expect([paperFigure("-1234567.50"), paperFigure("0.00"), paperFigure(null), yearAz(2026), yearAz(2027), yearAz(2030), yearAz(2040), dayAz("2027-03-31")]).toEqual(["(1 234 567,50)", "—", "", "2026-cı", "2027-ci", "2030-cu", "2040-cı", "31 mart 2027-ci il tarixə"])
    for (const locale of ["az", "ru", "en"] as const) for (const row of [...balanceRows(scene.view!.balance), ...profitRows(scene.view!.profit), ...natureRows(scene.view!.nature)]) expect(lineName(row.key, locale), row.key).not.toBe(row.key)
  })

  it("u4-D-16.6: what is missing stands at the top, and each step leads where it is done", async () => {
    scene = SCENE.start
    await open()
    expect([...one("forms-steps")!.querySelectorAll('li[data-testid^="step-"]')].map((step) => step.getAttribute("data-testid"))).toEqual(["step-month", "step-capital", "step-before", "step-earlier", "step-details"])
    expect(text("forms-steps")).toContain("Hesabata 5 addım qalıb")
    expect(one("go-month")!.getAttribute("href")).toContain("/accounting/profit")
    // Who may only look sees the steps, not the fields.
    scene = { ...SCENE.start, mayWrite: false }
    await act(async () => root.unmount()); root = createRoot(container)
    await open()
    expect([one("go-capital"), one("go-month") !== null]).toEqual([null, true])
  })

  it("u4-D-16.5: the capital: what the founders put in, and the rest is said before it is written", async () => {
    scene = SCENE.start
    await open("ru")
    await press("go-capital")
    await press("forms-save")
    expect([sent(), text("problem-capital")]).toEqual([[], "Напишите сумму цифрами, например 1200,50"])
    await write("capital-nominal", "10 000")
    expect(text("capital-rest")).toMatch(/^Остальные 20 000,00 ₼ запишутся как прибыль, заработанная до начала учёта\./)
    await press("forms-save")
    expect(sent()).toEqual([{ action: "capital", legalEntityId: scene.view!.legalEntityId, month: "2026-12", sum: "30000.00", nominal: "10000", key: expect.any(String) }])

    // The day of the first balances is closed: the refusal leads to the page that opens its month.
    own = (call) => (call.method === "POST" ? { status: 409, body: { code: "PERIOD_CLOSED", until: "2026-10-31" } } : null)
    await press("go-capital")
    await write("capital-nominal", "10000")
    await press("forms-save")
    expect(text("forms-refused")).toContain("31.10.2026")
    expect(one("capital-open")!.getAttribute("href")).toBe(`/accounting/month/open?month=${scene.view!.capital!.day.slice(0, 7)}&organization=${scene.view!.legalEntityId}`)
  })

  it("u4-D-16.4: last year is not taken while its sides differ, and says by how much", async () => {
    scene = SCENE.start
    await open("ru")
    await press("go-before")
    await write("balance-20", "3 000,50")
    await write("balance-30", "1000")
    expect(text("years-uneven")).toBe("Активы больше капитала и долгов на 2 000,50 ₼. Стороны должны быть равны.")
    await press("forms-save")
    expect(sent()).toEqual([])
    await write("balance-34", "2000,50")
    await write("profit-60", "abc")
    await press("forms-save")
    expect([sent(), text("problem-profit-60")]).toEqual([[], "Напишите сумму цифрами, например 1200,50"])
    await write("profit-60", "9000")
    own = (call) => (call.method === "POST" ? { status: 409, body: { code: "FORM_OWN" } } : null)
    await press("forms-save")
    expect(text("forms-refused")).toBe("Цифры этого года уже есть в учёте, вписывать их не нужно.")
    expect(sent()[0]).toMatchObject({ action: "before", balance: { "20": "3000.50", "30": "1000", "34": "2000.50" }, profit: { "60": "9000" } })
    // What was said once is corrected from below, with its own figures in the fields.
    scene = SCENE.done
    await act(async () => root.unmount()); root = createRoot(container)
    await open("ru")
    expect(one("forms-steps")).toBeNull()
    await press("edit-before")
    expect((one("balance-20") as HTMLInputElement).value).toBe("24 000,00")
  })

  it("u4-D-16.7: the form by nature is the other way to show the same profit, on the screen, on the sheet and in the PDF", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet"); nav.query = "report=profit"
    await open()
    const net = text("row-net")
    await press(inside("forms-by", "Xarakter üzrə"))
    expect([text("row-net"), one("row-70"), one("table-nature")]).toEqual([net, null, null])
    expect([text("row-materials"), text("row-73")]).toEqual(["İstifadə edilmiş material ehtiyatları(33 500,00)(31 000,00)", expect.stringContaining("(750,00)")])
    expect(one("forms-pdf")!.getAttribute("href")).toMatch(/form=profit&by=nature$/)
    await press(inside("forms-report", "Çap vərəqi"))
    expect(text("forms-paper")).toContain("(xərclərin xarakteri üzrə)")
    expect(one("forms-paper")!.querySelectorAll("tbody tr")).toHaveLength(profitByNatureRows(scene.view!.profit, scene.view!.nature).length)
    expect(one("paper-draft")).toBeNull()
  })

  it("u4-D-16.6: a sheet that is not ready says so, what nobody has told is left empty, and a difference on 000 is no capital", async () => {
    scene = { ...SCENE.start, view: { ...SCENE.start.view!, steps: ["helper"], capital: null, helper: "-1.00" } }
    await open("ru")
    expect(text("step-helper")).toContain("Это не капитал")
    const link = new URL(one("go-helper")!.getAttribute("href")!, "http://localhost")
    expect([link.pathname, JSON.parse(link.searchParams.get("settings")!).account]).toEqual(["/accounting/reports/card", "000"])
    await press(inside("forms-report", "Печатный лист"))
    expect(text("paper-draft")).toBe("İLKİN VARİANT. Hesabat hələ tam hazır deyil, rəqəmlər dəyişə bilər.")
    const cells = [...one("forms-paper")!.querySelectorAll("tbody tr")].find((row) => row.firstElementChild!.textContent === "10")!.querySelectorAll("td")
    expect([cells[3].textContent, cells[4].textContent]).toEqual(["—", ""])
  })

  it("the report is a tile of the reports and belongs to them in the menu", () => {
    expect(navItems.find((one) => one.href === "/accounting/reports/forms")).toMatchObject({ partOf: "/accounting/reports", module: "accounting" })
  })
})
