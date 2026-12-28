// @vitest-environment jsdom
/**
 * «Hər ay» on the real screens with the real words (owner 2026-12-28, docs/mockups/invoice-monthly — «Давай, строй»): the
 * band of the month and its days, a price raised for many at once, the card of one with its months, and the form that
 * asks four questions. The company behind them is invented (fixtures/monthly-company.ts) and counts by the job's rules.
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import { monthlyCompany } from "./fixtures/monthly-company"

const TODAY = "2026-12-28"
const shell = vi.hoisted(() => ({ locale: "az" as "az" | "ru", params: { id: "" }, push: [] as string[], said: [] as { kind: string; text: string; more?: { description?: string; action?: { onClick: () => void } } }[] }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const made = new Map<string, unknown>()
  return { ...actual, useLocale: () => shell.locale, useTranslations: (namespace: string) => {
    const key = `${shell.locale}:${namespace}`
    if (!made.has(key)) made.set(key, actual.createTranslator({ locale: shell.locale, messages: (shell.locale === "az" ? az : ru) as never, namespace: namespace as never }))
    return made.get(key)
  } }
})
const session = { data: { user: { id: "u-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => session }))
const router = { push: (to: string) => { shell.push.push(to) }, replace: vi.fn() }
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => shell.params, useSearchParams: () => new URLSearchParams(), usePathname: () => "/invoices" }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("sonner", () => { const say = (kind: string) => (text: string, more?: never) => { shell.said.push({ kind, text, more }) }; return { toast: { success: say("success"), error: say("error"), warning: say("warning") } } })

import { MonthlyBoard } from "@/components/invoices/monthly/monthly-board"
import { MonthlyCardPage } from "@/components/invoices/monthly/monthly-card"
import { MonthlyFormPage } from "@/components/invoices/monthly/monthly-form"

let container: HTMLDivElement
let root: Root
let company: ReturnType<typeof monthlyCompany>
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // The screens read the person's own day; the timers of React stay real.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T09:00:00`) })
  company = monthlyCompany(TODAY)
  Object.assign(shell, { locale: "az", params: { id: "" }, push: [], said: [] })
  session.data.user.role = "admin"
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const mine = company.answer(init?.method ?? "GET", path, init?.body ? JSON.parse(String(init.body)) : null)
    if (mine) return new Response(JSON.stringify(mine.body), { status: mine.status })
    const data = path.includes("/next-number") ? { number: "INV-1", paymentTerms: "net30", taxRate: 0.18, includeVat: true, seller: null, recentCompanies: [{ id: "c-gunes", name: "Günəş Kliniki" }], usedProducts: [] }
      : path.includes("/api/v1/products") ? [{ id: "p-1", name: "Saytın saxlanması", price: 300, currency: "AZN" }] : /companies\/c-gunes/.test(path) ? { voen: "1401112223", email: "hesab@gunes.example" } : path.includes("default-currency") ? { defaultCurrency: "AZN" } : []
    return new Response(JSON.stringify({ success: true, data }))
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers() })

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 4)) }) }
const show = async (element: ReturnType<typeof createElement>) => { await act(async () => root.render(element)); await settle() }
const list = (canWrite = true) => show(createElement(MonthlyBoard, { canWrite, tabs: null }))
const card = (id: string) => { shell.params.id = id; return show(createElement(MonthlyCardPage as ComponentType)) }
const byId = (id: string) => document.body.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
const all = (id: string) => [...document.body.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const words = (one: Element | null | undefined) => one?.textContent?.replace(/\u00a0/g, " ") ?? ""
const press = async (one: HTMLElement | null | undefined) => { expect(one).toBeTruthy(); await act(async () => one!.click()); await settle() }
const choose = (id: string, within: Element = document.body) => press(within.querySelector<HTMLElement>(`[data-choice="${id}"]`))
const type = async (element: Element | null, value: string) => { expect(element).toBeTruthy(); await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value); element!.dispatchEvent(new Event("input", { bubbles: true })) }); await settle() }
const sent = () => company.world.sent
const row = (id: string) => container.querySelector<HTMLElement>(`[data-testid="monthly-row"][data-key="${id}"]`)!

describe("the list", () => {
  it("says what January writes by itself, on which days, and what each customer's last invoice came to", async () => {
    await list()
    expect(words(byId("monthly-hero"))).toContain("Yanvarda özü yazılan hesablar")
    expect(words(byId("monthly-total"))).toBe("2 832,00 ₼")
    expect(words(byId("monthly-hero"))).toContain("Növbəti gün 1 yanvar: 2 hesab, 1 416 ₼.")
    expect(all("monthly-row").map((one) => one.dataset.key)).toEqual(["sahil", "plaza", "nar", "dalga", "bereket", "lale"])
    expect(words(row("sahil"))).toContain("1 yanvarda özü gedəcək")
    expect(words(row("plaza"))).toContain("1 yanvarda sizi gözləyəcək")
    expect(words(row("plaza"))).toContain("Dekabr hesabı 12 gün gecikir")
    expect(words(row("dalga"))).toContain("590,00 ₼")
    expect(words(row("bereket"))).toContain("Müqavilə 2026-014, Dəstək")
    expect(words(row("lale"))).toContain("Dayandırılıb")
    expect(row("bereket").querySelector("a[data-testid=monthly-open]")!.getAttribute("href")).toBe("/invoices/recurring/c-bereket")
  })

  it("a column of the band leaves the invoices of its day; the search finds without the Azerbaijani letters", async () => {
    await list()
    await press(byId("monthly-day-2027-01-01"))
    expect(all("monthly-row").map((one) => one.dataset.key)).toEqual(["sahil", "plaza"])
    await press(byId("monthly-day-2027-01-01"))
    await type(byId("monthly-search"), "dalga")
    expect(all("monthly-row").map((one) => one.dataset.key)).toEqual(["dalga"])
  })

  it("a stopped one goes on by one press, from its nearest day", async () => {
    await list()
    await press(row("lale").querySelector<HTMLElement>("[data-testid=monthly-resume]"))
    expect(sent()).toEqual([{ method: "PUT", path: "/api/v1/recurring-invoices/lale", body: { isActive: true } }])
    expect(shell.said.at(-1)!.text.replace(/\u00a0/g, " ")).toBe("Davam edir. Növbəti hesab: 5 yanvar")
    expect(words(row("lale"))).toContain("5 yanvarda özü gedəcək")
  })

  it("to a role that only reads it draws no change", async () => {
    await list(false)
    expect([byId("monthly-raise"), byId("monthly-resume")]).toEqual([null, null])
    expect(row("lale").querySelector("a[data-testid=monthly-open]")).toBeTruthy()
  })
})

describe("prices raised for many", () => {
  it("shows each customer's new sum before anything is pressed; a contract is not among them", async () => {
    await list()
    await press(byId("monthly-raise"))
    expect(words(byId("raise"))).toContain("260 ₼")
    expect(words(byId("raise"))).toContain("1 298 ₼")
    expect(words(byId("raise"))).toContain("Müqaviləyə əlavə razılaşma ilə dəyişir")
    expect(byId("raise-bereket")).toBeNull()
    await press(byId("raise-nar"))
    expect(words(byId("raise-go"))).toBe("3 hesaba tətbiq et+201 ₼")
    await press(byId("raise-letter"))
    expect(words(byId("raise-letter-text"))).toContain("Yeni məbləğ: 260,00 ₼. İndiyə qədər: 236,00 ₼.")
    expect(sent()).toEqual([])

    await press(byId("raise-go"))
    expect(sent()).toEqual([{ method: "POST", path: "/api/v1/recurring-invoices/prices", body: { ids: ["sahil", "plaza", "dalga"], percent: 10, from: "2027-02-01", tell: true } }])
    expect(words(row("sahil"))).toContain("fevraldan 260 ₼")
    expect(words(row("nar"))).toContain("hər ay")
    expect(shell.said.at(-1)).toMatchObject({ kind: "success", text: "Fevraldan yeni qiymət: 3 hesab", more: { description: "Məktub getdi: 3." } })
    // A second raise leaves alone who has one written down.
    await press(byId("monthly-raise"))
    expect(all("raise").length && words(byId("raise-go"))).toBe("1 hesaba tətbiq et+35 ₼")
  })

  it("a percent of one's own is checked; without a mail the company is told that no letter went", async () => {
    company.world.raised = { changed: 4, told: 0, noEmail: 0, failed: 0, nowhere: true }
    await list()
    await press(byId("monthly-raise"))
    await choose("own", byId("raise")!)
    await type(byId("raise-own"), "150")
    await press(byId("raise-go"))
    expect(sent()).toEqual([])
    expect(words(byId("raise"))).toContain(az.invoiceMonthly.raise.percent)
    await type(byId("raise-own"), "7,5")
    await press(byId("raise-go"))
    expect(sent()[0].body).toMatchObject({ percent: 7.5 })
    expect(shell.said.at(-1)).toMatchObject({ kind: "warning", more: { description: az.invoiceMonthly.raise.nowhere } })
  })
})

describe("the card", () => {
  it("draws every month, and the late one is what it opens on, with a reminder", async () => {
    await card("plaza")
    expect(words(byId("monthly-headline"))).toBe("Növbəti hesab 1 yanvarda sizi gözləyəcək")
    expect(words(byId("monthly-received"))).toContain("11 hesab ödənilib, 1 gecikir")
    expect([...container.querySelectorAll<HTMLElement>("[data-testid^='tile-2']")].map((one) => one.dataset.state)).toEqual([...Array(11).fill("paid"), "late", "coming", "coming", "coming"])
    expect(words(byId("tile-text"))).toContain("son gün 16 dekabr idi, 12 gün gecikir")
    expect(byId("tile-remind")!.getAttribute("href")).toBe("/invoices/inv-plaza-2026-12-01?remind=1")
    await press(byId("tile-2026-03-01"))
    expect(words(byId("tile-text"))).toContain("1 mart yaranıb, 9 mart ödənilib")
  })

  it("passes January over, says so, and takes it back", async () => {
    await card("sahil")
    expect(words(byId("monthly-skip"))).toBe("Yanvarı burax")
    await press(byId("monthly-skip"))
    expect(sent()[0]).toMatchObject({ path: "/api/v1/recurring-invoices/sahil/next", body: { act: "skip", day: "2027-01-01" } })
    expect(words(byId("monthly-headline"))).toBe("Növbəti hesab 1 fevralda özü gedəcək")
    expect(byId("tile-2027-01-01")!.dataset.state).toBe("passes")
    await press(byId("monthly-unskip"))
    expect(sent()[1].body).toEqual({ act: "unskip", day: "2027-01-01" })
    expect(words(byId("monthly-headline"))).toBe("Növbəti hesab 1 yanvarda özü gedəcək")
    // «Geri al» of the message does the same as the button.
    await press(byId("monthly-skip"))
    await act(async () => shell.said.at(-1)!.more!.action!.onClick()); await settle()
    expect(sent().at(-1)!.body).toEqual({ act: "unskip", day: "2027-01-01" })
  })

  it("writes a new price from a month on, and takes it off", async () => {
    await card("sahil")
    await press(byId("monthly-price"))
    await type(document.querySelector("#monthly-new-price"), "abc")
    await press(byId("monthly-price-save"))
    expect(sent()).toEqual([])
    expect(words(byId("field-problem"))).toBe(az.invoiceMonthly.card.priceWrong)
    await type(document.querySelector("#monthly-new-price"), "260,50")
    await choose("2027-03-01")
    await press(byId("monthly-price-save"))
    expect(sent()[0].body).toEqual({ act: "price", total: 260.5, from: "2027-03-01" })
    expect(words(byId("monthly-change"))).toBe("Martdan 260,50 ₼.")
    expect(words(byId("tile-2027-02-01"))).toContain("236 ₼")
    expect(words(byId("tile-2027-03-01"))).toContain("260,50 ₼")
    await press(byId("monthly-change-off"))
    expect(sent().at(-1)!.body).toEqual({ act: "price-off" })
    expect(byId("monthly-change")).toBeNull()
  })

  it("to go by itself it asks for the address first, when there is none", async () => {
    company.world.rules[1].recipientEmail = null
    company.world.rules[1].companyEmail = null
    await card("plaza")
    await press(byId("send-goes"))
    expect(sent()).toEqual([])
    await press(byId("monthly-email-save"))
    expect(words(byId("field-problem"))).toBe(az.invoiceMonthly.send.emailWrong)
    await type(document.querySelector("#monthly-email"), "hesab@plaza.example")
    await press(byId("monthly-email-save"))
    expect(sent()).toEqual([{ method: "PUT", path: "/api/v1/recurring-invoices/plaza", body: { autoSend: true, recipientEmail: "hesab@plaza.example" } }])
  })

  it("ends on a day or after a number, and not before what is already made", async () => {
    await card("sahil")
    await choose("count", byId("monthly-until")!)
    await type(document.querySelector("#monthly-until-count"), "12")
    await press(byId("monthly-until-save"))
    expect(sent()).toEqual([])
    await type(document.querySelector("#monthly-until-count"), "24")
    await press(byId("monthly-until-save"))
    expect(sent()[0].body).toEqual({ endDate: null, maxOccurrences: 24 })
  })

  it("a contract's invoices are drawn, its price and its end are the contract's", async () => {
    session.data.user = { ...session.data.user, orgModules: { contracts: true } } as never
    await card("c-bereket")
    expect(words(byId("monthly-card-hero"))).toContain("Müqavilə 2026-014")
    expect([byId("monthly-price"), byId("monthly-skip"), byId("monthly-stop"), byId("monthly-edit"), byId("send-goes")]).toEqual([null, null, null, null, null])
    expect(words(byId("monthly-send"))).toContain(az.invoiceMonthly.send.contract)
    expect(words(byId("monthly-until"))).toContain("Müqavilənin son gününə qədər")
  })

  it("says the server's refusal in the reader's words, and an address of nothing says so", async () => {
    company.world.refuse = "NOT_A_RUN"
    await card("sahil")
    await press(byId("monthly-skip"))
    expect(shell.said).toEqual([{ kind: "error", text: az.invoiceMonthly.refused.NOT_A_RUN, more: undefined }])
    await act(async () => root.unmount()); root = createRoot(container)
    await card("nobody")
    expect(words(byId("monthly-card-none"))).toContain(az.invoiceMonthly.card.none)
  })
})

describe("a new one", () => {
  it("asks for whom, what, when and how — and draws the days before it is made", async () => {
    await show(createElement(MonthlyFormPage))
    await press(byId("monthly-save"))
    expect(sent()).toEqual([])
    expect(words(byId("monthly-missing"))).toBe("Qalıb: müştəri, sətir və qiymət")
    await press(byId("monthly-recent")!.querySelector("button"))
    await press(byId("form-product"))
    await choose("5")
    expect(words(byId("monthly-ahead"))).toContain("5 yanvar 2027")
    expect(words(byId("monthly-ahead"))).toContain("İldə 4 248 ₼")
    await press(byId("send-goes"))
    // The address of the customer's card is offered, not asked for.
    expect(document.querySelector<HTMLInputElement>("#monthly-mail")!.value).toBe("hesab@gunes.example")
    await press(byId("monthly-save"))
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({ method: "POST", path: "/api/v1/recurring-invoices", body: { title: "Saytın saxlanması", companyId: "c-gunes", startDate: "2027-01-05", dayOfMonth: 5, paymentTerms: "net30", includeVat: true, autoSend: true, recipientEmail: "hesab@gunes.example", voen: "1401112223" } })
    expect(shell.push).toEqual(["/invoices?view=monthly"])
  })

  it("the first one due today is made at once, not in six hours", async () => {
    await show(createElement(MonthlyFormPage))
    await press(byId("monthly-recent")!.querySelector("button"))
    await press(byId("form-product"))
    await choose("other", document.querySelector("#monthly-part-day")!)
    await type(byId("monthly-other-day"), "28")
    await press(byId("monthly-save"))
    expect(sent().map((one) => one.path)).toEqual(["/api/v1/recurring-invoices", "/api/v1/recurring-invoices/generate"])
    expect(shell.said.at(-1)!.text).toBe(az.invoiceMonthly.form.madeToday)
  })

  it("a refusal keeps what was written on the screen, in the reader's language", async () => {
    shell.locale = "ru"
    company.world.refuse = "AUTO_SEND_NEEDS_EMAIL"
    await show(createElement(MonthlyFormPage))
    await press(byId("monthly-recent")!.querySelector("button"))
    await press(byId("form-product"))
    await press(byId("monthly-save"))
    expect(shell.said).toEqual([{ kind: "error", text: ru.invoiceMonthly.refused.AUTO_SEND_NEEDS_EMAIL, more: undefined }])
    expect(words(byId("monthly-company-picked"))).toContain("Günəş Kliniki")
    expect(shell.push).toEqual([])
  })
})

describe("correcting one", () => {
  it("opens filled in; only what was changed about its days and lines is sent, and a price written down ahead is named", async () => {
    company.world.rules[3].nextPrices = { from: "2027-02-01", prices: { "i-dalga": 110 } }
    await show(createElement(MonthlyFormPage, { ruleId: "dalga" }))
    expect(words(byId("monthly-ahead"))).toContain("15 yanvar 2027")
    expect(byId("monthly-pending")).toBeNull()
    await type(document.querySelector(`[data-testid="form-line"] input[aria-label="${az.invoiceBoard.form.price}"]`), "120")
    expect(words(byId("monthly-pending"))).toContain("Fevraldan keçərli yeni qiymət (649,00 ₼) silinəcək")
    await choose("25")
    await press(byId("monthly-save"))
    expect(sent()[0]).toMatchObject({ method: "PUT", path: "/api/v1/recurring-invoices/dalga", body: { dayOfMonth: 25, items: [{ quantity: 5, unitPrice: 120 }] } })
    expect(sent()[0].body).not.toHaveProperty("startDate")
    expect(shell.push).toEqual(["/invoices/recurring/dalga"])
  })

  it("is deleted only by who may, and the invoices it made stay", async () => {
    await show(createElement(MonthlyFormPage, { ruleId: "nar" }))
    await press(byId("monthly-delete"))
    expect(document.body.textContent).toContain(az.invoiceMonthly.form.deleteText)
    await press([...document.body.querySelectorAll<HTMLElement>("[role=dialog] button, button")].filter((one) => one.textContent?.trim() === az.common.delete).at(-1))
    expect(sent()).toEqual([{ method: "DELETE", path: "/api/v1/recurring-invoices/nar", body: null }])
    await act(async () => root.unmount()); root = createRoot(container)
    session.data.user.role = "manager"
    await show(createElement(MonthlyFormPage, { ruleId: "sahil" }))
    expect(byId("monthly-delete")).toBeNull()
  })
})
