// @vitest-environment jsdom
/**
 * «Üzləşmə» on the real screens with the real words (owner 2026-12-28, docs/mockups/customer-reconciliation — «Давай,
 * строй»): who agrees and who does not, one press that sends the act to the rest, the card that finds the missing payment
 * in the bank, and the page where the customer answers. The company behind them is invented (fixtures/reconcile-company.ts).
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import { reconcileCompany } from "./fixtures/reconcile-company"

const TODAY = "2026-12-28"
const shell = vi.hoisted(() => ({ locale: "az" as "az" | "ru", params: {} as Record<string, string>, query: "", said: [] as { kind: string; text: string }[], copied: [] as string[] }))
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
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => shell.params, useSearchParams: () => new URLSearchParams(shell.query), usePathname: () => "/invoices" }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("sonner", () => { const say = (kind: string) => (text: string) => { shell.said.push({ kind, text }) }; return { toast: { success: say("success"), error: say("error"), warning: say("warning") } } })

import PublicActPage from "@/app/portal/act/[token]/page"
import { ReconcileBoard } from "@/components/invoices/reconcile/reconcile-board"
import { ReconcileCardPage } from "@/components/invoices/reconcile/reconcile-card"

let container: HTMLDivElement
let root: Root
let company: ReturnType<typeof reconcileCompany>
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T09:00:00Z`) })
  company = reconcileCompany(TODAY)
  Object.assign(shell, { locale: "az", params: {}, query: "", said: [], copied: [] })
  session.data.user.role = "admin"
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: async (text: string) => { shell.copied.push(text) } } }))
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const mine = company.answer(init?.method ?? "GET", String(input), init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : null)
    return new Response(JSON.stringify(mine?.body ?? { success: false }), { status: mine?.status ?? 404 })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers() })

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 4)) }) }
const show = async (element: ReturnType<typeof createElement>) => { await act(async () => root.render(element)); await settle() }
const list = (canWrite = true) => show(createElement(ReconcileBoard, { canWrite, tabs: null }))
const card = (key: string, query = "") => { Object.assign(shell, { params: { key }, query }); return show(createElement(ReconcileCardPage as ComponentType)) }
const page = (key: string) => { shell.params = { token: company.of(key)!.acts[company.year].token }; return show(createElement(PublicActPage as ComponentType)) }
const byId = (id: string) => document.body.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
const all = (id: string) => [...document.body.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const words = (one: Element | null | undefined) => one?.textContent?.replace(/\u00a0/g, " ") ?? ""
const press = async (one: HTMLElement | null | undefined) => { expect(one).toBeTruthy(); await act(async () => one!.click()); await settle() }
const type = async (selector: string, value: string) => { const element = document.body.querySelector(selector); expect(element).toBeTruthy(); await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value); element!.dispatchEvent(new Event("input", { bubbles: true })) }) }
const sent = () => company.world.sent
const row = (key: string) => container.querySelector<HTMLElement>(`[data-testid="reconcile-row"][data-key="${key}"]`)!
const names = () => all("reconcile-row").map((one) => one.dataset.key)

describe("the list", () => {
  it("counts who sees the same and puts who does not first, with what is wrong", async () => {
    await list()
    expect(words(byId("reconcile-title"))).toBe("3 razıdır, 3 qalıb")
    expect(words(byId("reconcile-hero"))).toContain("28 dekabr tarixinə müştərilərin borcu: 5 546,00 ₼")
    expect(names()).toEqual(["c:dalga", "c:bereket", "n:Günəş Kliniki", "c:plaza", "c:sahil", "c:nar"])
    expect(words(row("c:dalga"))).toContain("Fərq 236 ₼")
    expect(words(row("c:bereket"))).toContain("Açıb, cavab verməyib. Göndərilib 26 dekabr")
    expect(words(row("c:sahil"))).toContain("Rəna Quliyeva, direktor, 26 dekabr")
    expect(words(row("c:nar"))).toContain("borc yoxdur")
    expect(byId("row-find")!.getAttribute("href")).toBe("/invoices/reconcile/c-dalga?period=2026&currency=AZN")
  })

  it("leaves one part of the ring on a press, and finds a customer without their letters", async () => {
    await list()
    await press(byId("state-agreed"))
    expect(names()).toEqual(["c:plaza", "c:sahil", "c:nar"])
    await press(byId("state-all"))
    await type('[data-testid="reconcile-search"]', "gunes")
    expect(names()).toEqual(["n:Günəş Kliniki"])
  })

  it("sends the act of a quarter to everybody with an address in one press, and names who did not get it", async () => {
    shell.query = "period=2026-4"
    company.world.noMail = ["c:nar"]
    await list()
    expect(words(byId("reconcile-title"))).toBe("Müştərilərlə hesabı tutuşdurun")
    await press(byId("reconcile-send"))
    await press(byId("send-c:sahil"))
    expect(words(byId("send-go"))).toBe("4 müştəriyə göndər")
    await press(byId("send-go"))
    expect(sent()[0]).toMatchObject({ path: "/api/v1/invoices/reconcile/send", body: { period: "2026-4" } })
    expect((sent()[0].body as { targets: { key: string }[] }).targets.map((one) => one.key).sort()).toEqual(["c:bereket", "c:dalga", "c:nar", "c:plaza"])
    expect(shell.said).toEqual([{ kind: "success", text: "Akt getdi: 3 müştəri" }])
    // The panel stays with the reason: somebody still has not got it.
    expect(words(byId("send-problem"))).toContain("Getmədi: Nar Mebel")
    expect(words(byId("state-waiting"))).toContain("3")
  })

  it("gives the link of a customer without an address, and reminds the silent once a day", async () => {
    await list()
    await press(byId("row-link"))
    expect(shell.copied[0]).toMatch(/^https:\/\/app\.example\.test\/portal\/act\/[\w-]{36}\?lang=az$/)
    expect(words(row("n:Günəş Kliniki"))).toContain("Link kopyalanıb")
    await press(byId("reconcile-remind"))
    expect(sent().at(-1)!.path).toBe("/api/v1/invoices/reconcile/remind")
    // Written to a minute ago: the button has gone.
    expect(byId("reconcile-remind")).toBeNull()
    expect(byId("row-remind")).toBeNull()
  })

  it("offers nothing to press to who only reads, and leads a company with «Mühasibat» there", async () => {
    await list(false)
    for (const id of ["reconcile-send", "reconcile-remind", "row-send", "row-remind", "row-link"]) expect(byId(id)).toBeNull()
    company.world.books = true
    await act(async () => root.unmount())
    root = createRoot(container)
    await list()
    expect(byId("reconcile-books")!.querySelector("a")!.getAttribute("href")).toBe("/accounting/reconciliations")
  })

  it("speaks Russian with the right cases", async () => {
    shell.locale = "ru"
    await list()
    expect(words(byId("reconcile-title"))).toBe("Согласны: 3, осталось 3")
    expect(words(row("c:bereket"))).toContain("Открыл, но не ответил. Отправлено 26 декабря")
  })
})

describe("the card", () => {
  it("lays the two balances side by side and writes the transfer it found on the invoice", async () => {
    await card("c-dalga", "period=2026&currency=AZN")
    expect(words(byId("card-title"))).toBe("Müştəri razı deyil")
    expect(["gap-ours", "gap-theirs", "gap-difference"].map((id) => words(byId(id)))).toEqual(["826,00 ₼", "590,00 ₼", "236,00 ₼"])
    expect(words(byId("gap-said"))).toBe("236 ₼ ödəmişik, aktda yoxdur")
    expect(byId("gap-file")!.getAttribute("href")).toMatch(/\/acts\/act-\d+\/file$/)
    expect(words(byId("gap-found"))).toContain("14 noyabr, 236,00 ₼, «Dalğa Servis» MMC")
    await press(byId("gap-write"))
    expect(sent()[0]).toMatchObject({ body: { lineId: "line-1" } })
    expect(shell.said).toEqual([{ kind: "success", text: "Ödəniş yazıldı, qalıqlar eynidir" }])
    expect(words(byId("card-title"))).toBe("Hesablar üst-üstə düşür")
    expect(words(byId("gap-difference"))).toBe("0,00 ₼")
    // The customer still has the old act: the next step is the new one.
    await press(byId("card-send"))
    expect(sent()[1]).toMatchObject({ body: { again: true, targets: [{ key: "c:dalga", currency: "AZN" }] } })
    expect(words(byId("card-title"))).toBe("Müştəridən cavab gözlənilir")
  })

  it("says that the bank has no such payment and leads to writing it by hand", async () => {
    company.world.transfer = null
    await card("c-dalga", "period=2026&currency=AZN")
    expect(words(byId("gap-missing"))).toContain("Son çıxarış 27 dekabr tarixinədəkdir")
    expect(byId("gap-by-hand")!.getAttribute("href")).toBe("/invoices/inv-1?pay=1")
  })

  it("sends the answer only when something is written, and shows where it went", async () => {
    await card("c-dalga", "period=2026&currency=AZN")
    await press(byId("gap-reply"))
    await press(byId("gap-reply-send"))
    expect(sent()).toEqual([])
    expect(words(byId("field-problem"))).toBe("Cavabı yazın")
    await type("#gap-reply-text", "Ödənişi tapdıq")
    await press(byId("gap-reply-send"))
    expect(shell.said[0].text).toBe("Cavab getdi: hesab@dalga.example")
    expect(words(byId("gap-replied"))).toContain("Ödənişi tapdıq")
  })

  it("opens from a notice by the act alone, and offers no bank to who may not write there", async () => {
    session.data.user.role = "sales"
    await card(`act-${company.of("c:dalga")!.acts[company.year].id}`)
    expect(words(byId("card-title"))).toBe("Müştəri razı deyil")
    expect(byId("gap-found")).toBeTruthy()
    expect(byId("gap-write")).toBeNull()
    // The file names the customer, not the notice.
    expect(byId("card-pdf")!.getAttribute("href")).toMatch(/pdf\?act=act-/)
  })

  it("draws every month that has come and says the sum of the one pressed", async () => {
    await card("c-dalga", "period=2026&currency=AZN")
    expect(words(byId("month-sum"))).toBe("826,00 ₼ bu günə")
    await press(byId("month-9"))
    expect(words(byId("month-sum"))).toBe("236,00 ₼ sentyabr ayının sonunda")
    expect(all("move")).toHaveLength(5)
  })
})

describe("the customer's page", () => {
  it("takes «everything is right» with a name, and thanks once", async () => {
    await page("c:bereket")
    expect(words(byId("act-sum"))).toContain("2 124,00 ₼")
    await press(byId("act-yes"))
    await press(byId("act-send"))
    expect(words(byId("act-ask"))).toContain("Adınızı yazın")
    expect(sent()).toEqual([])
    await type("#act-name", "Kamran Əliyev, mühasib")
    await press(byId("act-send"))
    expect(sent()[0].body).toMatchObject({ kind: "yes", name: "Kamran Əliyev, mühasib" })
    expect(byId("act-ask")).toBeNull()
    expect(words(byId("act-said"))).toContain("Təşəkkür edirik, hesablar üst-üstə düşür")
  })

  it("reads a sum as people write it and refuses one that is not a sum", async () => {
    await page("c:bereket")
    await press(byId("act-no"))
    await press(byId("act-kind-payment"))
    await type("#act-name", "Kamran")
    await type("#act-sum-field", "çox")
    await press(byId("act-send"))
    expect(words(byId("act-form"))).toContain("Məbləği rəqəmlə yazın")
    await type("#act-sum-field", "1 180,50")
    await press(byId("act-send"))
    expect(sent()[0].body).toMatchObject({ kind: "payment", amount: 1180.5 })
    expect(words(byId("act-said"))).toContain("Yazmısınız: 1 180,50 ₼ ödənişiniz görünmür")
  })

  it("points at the invoice that is not theirs in the list below", async () => {
    await page("c:bereket")
    await press(byId("act-no"))
    await press(byId("act-kind-invoice"))
    expect(all("act-bill")).toHaveLength(4)
    await press(all("act-bill")[1])
    expect(all("act-line").filter((one) => /color-mix/.test(one.className)).map(words)).toEqual([expect.stringContaining("INV-2026-075")])
    await type("#act-name", "Kamran")
    await press(byId("act-send"))
    expect(company.of("c:bereket")!.acts[company.year]).toMatchObject({ state: "differs", theirs: 1180 })
  })

  it("shows what they answered and what the company wrote back; a wrong link says so", async () => {
    company.of("c:dalga")!.acts[company.year].reply = { text: "Ödənişi tapdıq", at: `${TODAY}T08:00:00.000Z` }
    await page("c:dalga")
    expect(words(byId("act-said"))).toContain("Yazmısınız: 236 ₼ ödənişiniz görünmür")
    expect(words(byId("act-reply"))).toBe("«Nümunə Servis» MMC cavab yazıbÖdənişi tapdıq")
    shell.params = { token: "nope" }
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(PublicActPage as ComponentType))
    expect(document.body.textContent).toContain("Akt tapılmadı")
  })
})
