// @vitest-environment jsdom
/**
 * «НДС за месяц» as its people see it (ERP card 039; the owner's pictures docs/mockups/erp-vat-month): the month, the list, the late payment, the table.
 * The answers of the server are the real store's on a made-up company. What the server keeps is proved in erp-vat-offset-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/vat", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, finance: true } } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import VAT from "./fixtures/erp-vat-month.json"
import { AccountingPanel } from "@/components/erp/accounting-panel"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { VatMonthPage, lineOfTiles } from "@/components/erp/vat-month"
import { monthCase } from "@/lib/erp/month-cases"
import { divideOffset, monthBy, offsetMoment } from "@/lib/erp/vat-offset"
import type { OffsetCard } from "@/lib/erp/vat-offset-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
/** The server of the page: the month that is asked for, and the document once it is posted. */
const books = (state: { posted?: boolean; mayWrite?: boolean; two?: boolean; marked?: boolean; none?: boolean } = {}) => (call: Call) => {
  const url = new URL(call.url, "http://localhost"), path = url.pathname.replace("/api/v1/accounting", "")
  const document = VAT.posted.document as unknown as OffsetCard
  if (path === "/vat/fill") return ok({ rows: state.posted ? VAT.posted.fill : VAT.waits.fill })
  if (path === "/vat/invoices") return ok({ rows: VAT.pick.filter((one) => one.counterpartyName.toLowerCase().includes((url.searchParams.get("q") ?? "").toLowerCase())) })
  if (path === "/vat" && call.method === "GET") {
    const month = ({ "2026-12": VAT.goes, "2026-07": VAT.none } as Record<string, unknown>)[url.searchParams.get("month") ?? ""] ?? (state.posted ? VAT.posted : VAT.waits)
    return ok({ now: VAT.now, legalEntities: state.none ? [] : [{ id: "firm", name: "Nümunə Ticarət MMC" }, ...(state.two ? [{ id: "second", name: "Nümunə Servis MMC" }] : [])], mayWrite: state.mayWrite ?? true, month: state.none ? null : month, marked: state.marked ? { ...document, state: "marked", commands: ["unmark"] } : null })
  }
  if (path.startsWith("/vat")) { state.posted = true; state.marked = false; return ok({ document }) }
  if (path === "/movements") return ok({ movements: VAT.moves })
  return null
}
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
const five = (id: string) => { const { charged, chargedVat, paid, paidVat, amount } = [...VAT.waits.fill, ...VAT.posted.fill].find((one) => one.settlementDocumentId === id)!; return { settlementDocumentId: id, charged, chargedVat, paid, paidVat, amount } }
const sentBody = () => { const { key, ...rest } = sent(calls.some((one) => one.method === "PATCH") ? "PATCH" : "POST")!.body as Record<string, unknown>; expect(String(key).length).toBeGreaterThan(7); return rest }
const lines = (prefix = "vat-line-") => [...container.querySelectorAll(`[data-testid^="${prefix}"]`)].map((one) => one.getAttribute("data-testid")!.slice(prefix.length))

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  nav.params = {}
  window.history.replaceState(null, "", "/accounting/vat")
  onError.mockReset()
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
const text = (id: string) => at(id).textContent
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const plain = (id: string) => text(id)!.replace(/\s+/g, " ").trim()

describe("the VAT of a month, as its people see it", () => {
  it("u3-I-01: one line of figures says what the month owes, and each figure opens its own report", async () => {
    respond = books()
    await show(createElement(VatMonthPage), "ru")
    expect([text("vat-title"), plain("vat-equation")]).toEqual(["НДС за ноябрь", expect.stringMatching(/Осталось с октября ?2 520,00.*Начислено с продаж ?9 180,00.*Зачитываем ?5 040,00.*Вы заплатили в бюджет ?2 160,00.*К уплате ?4 500,00 ₼/)])
    const to = at("sum-charged").getAttribute("href")!
    expect([to.split("?")[0], new URLSearchParams(to.split("?")[1]).get("from"), new URLSearchParams(to.split("?")[1]).get("to"), JSON.parse(new URLSearchParams(to.split("?")[1]).get("settings")!).account]).toEqual(["/accounting/reports/analysis", "2026-11-01", "2026-11-30", "521.02"])
    // How the months stand, and the month that is pressed.
    expect(["2026-10", "2026-11", "2026-12"].map((one) => [plain(`month-${one}`), at(`month-${one}`).getAttribute("aria-pressed")])).toEqual([["Октябрьпроведён", "false"], ["Ноябрьждёт вас", "true"], ["Декабрьмесяц идёт", "false"]])
    await press("month-2026-12")
    expect([text("vat-title"), window.location.search]).toEqual(["НДС за декабрь", "?month=2026-12&organization=firm"])
    // What is not taken this month, and why; an invoice that waits is paid from here.
    expect([plain("vat-waits"), plain("vat-lost"), plain("vat-buyers")]).toEqual([expect.stringContaining("3 780,00 ₼ждут оплаты, 3 накладные"), expect.stringContaining("270,00 ₼оплачено, но не зачтётся, 1 накладная"), expect.stringContaining("6 120,00 ₼покупатели ещё не заплатили")])
    await press("vat-show-waits")
    expect([plain("vat-waits-inv12"), [...at("vat-waits-inv12").querySelectorAll("a")].map((one) => one.getAttribute("href"))]).toEqual([expect.stringContaining("долг 10 620,00"), expect.arrayContaining([expect.stringContaining("invoice=inv12")])])
    expect(at("vat-who-owes").getAttribute("href")).toMatch(/^\/accounting\/reports\/debts\?/)
  })

  it("the figures stand in one line only where the page holds them, else one under another", () => {
    // Four short figures on a laptop; a fifth one, and sums of six digits, ask for a wider page (gate 041, 2026-12-27).
    expect(lineOfTiles(["2 520,00", "9 180,00", "5 040,00", "2 160,00"], "4 500,00 ₼").from).toBe(56)
    expect(lineOfTiles(["−189,16", "3 600,00", "1 800,00", "3 600,00", "0,00"], "1 989,16 ₼").from).toBe(66)
    expect(lineOfTiles(["−118 918,16", "236 000,00", "118 000,00", "136 000,00", "120 000,00"], "256 918,16 ₼").from).toBe(78)
  })

  it("u3-P-04: the list is gathered by the program, and one button posts it", async () => {
    respond = books()
    await show(createElement(VatMonthPage))
    expect(lines()).toEqual(["inv08", "inv09", "inv10", "inv11"])
    expect([plain("vat-line-inv08"), plain("vat-line-inv09"), plain("vat-line-inv10"), plain("vat-line-inv11")].map((one) => /tam ödənilib|40 % ödənilib|avansla bağlanıb/.exec(one)![0])).toEqual(["tam ödənilib", "40 % ödənilib", "tam ödənilib", "avansla bağlanıb"])
    expect([plain("vat-title"), plain("vat-post")]).toEqual(["Noyabrın ƏDV-si", "Əvəzləşdirməni keçir: 5 040,00 ₼"])
    await press("vat-post")
    expect(sentBody()).toEqual({ legalEntityId: "firm", month: "2026-11", balancesOn: "2026-11-30", comment: "", post: true, lines: ["inv08", "inv09", "inv10", "inv11"].map(five) })
    // Posted: the same month, its document and the entries by the accounts.
    expect([plain("vat-done"), plain("vat-written-inv08"), plain("vat-written-inv10")]).toEqual([expect.stringContaining("№ 00000000004"), expect.stringMatching(/521\.02.*241\.03.*1 800,00/), expect.stringMatching(/521\.02.*241\.04.*2 340,00/)])
    // A month that has nothing says so and offers no empty document.
    await press("vat-earlier")
    expect([plain("vat-title"), find("vat-post")]).toEqual(["İyulun ƏDV-si", null])
  })

  it("u3-P-07: a line is opened, its sum changed, a line is left for another month and brought back, an invoice is added by its name", async () => {
    respond = books()
    await show(createElement(VatMonthPage), "ru")
    await act(async () => at("vat-line-inv09").querySelector("button")!.click())
    expect(plain("vat-open-inv09")).toContain("10 000,00 + НДС 1 800,00")
    const sum = () => [...container.querySelectorAll<HTMLInputElement>('[data-testid^="vat-take-"]')].at(-1)!
    const write = async (value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(sum(), value); sum().dispatchEvent(new Event("input", { bubbles: true })) }); await settle(5) }
    await write("много")
    await press("vat-post")
    expect([sent(), plain("vat-open-inv09")]).toEqual([undefined, expect.stringContaining("Напишите сумму числом, без минуса")])
    await write("1 000,50")
    await act(async () => at("vat-line-inv10").querySelector("button")!.click())
    await press("vat-skip-inv10")
    expect([lines(), plain("vat-skipped"), plain("vat-post")]).toEqual([["inv08", "inv09", "inv11"], expect.stringContaining("Avadanlıq Təmir MMC"), "Провести зачёт: 2 980,50 ₼"])
    await press("vat-bring-inv10")
    await press("vat-add")
    await type("vat-find", "ofis")
    await settle(260)
    await settle(5)
    expect(lines("vat-found-")).toEqual(["inv13"])
    await press("vat-found-inv13")
    // The program puts no sum into a line that is added by hand: it is opened to be given one.
    expect(sum().value).toBe("")
    await write("100")
    await press("vat-post")
    expect((sentBody().lines as { settlementDocumentId: string; amount: string }[]).map((one) => [one.settlementDocumentId, one.amount])).toEqual([["inv08", "1800.00"], ["inv09", "1000.50"], ["inv11", "180.00"], ["inv10", "2340.00"], ["inv13", "100.00"]])
  })

  it("u3-I-06: a payment that came after the month was posted is offered to the next month or to this one, as the person says", async () => {
    respond = books({ posted: true })
    await show(createElement(VatMonthPage), "ru")
    expect([plain("vat-late"), at("vat-late-next").getAttribute("aria-pressed"), find("vat-late-post")]).toEqual([expect.stringContaining("Kofe İdxal MMC, накладная № 15 · 20 ноября. Её НДС, 1 800,00 ₼, в проведённый зачёт не попал."), "true", null])
    await press("vat-late-here")
    expect([plain("vat-late-here"), plain("vat-late-post")]).toEqual([expect.stringContaining("5 накладных, 6 840,00 ₼"), "Провести заново: 6 840,00 ₼"])
    await press("vat-late-post")
    expect(sentBody()).toMatchObject({ month: "2026-11", post: true, updatedAt: VAT.posted.document.updatedAt, lines: ["inv08", "inv09", "inv10", "inv11", "inv15"].map(five) })
  })

  it("u3-P-05: a posted offset is changed, taken back, marked and shows its entries under one button", async () => {
    respond = books({ posted: true })
    await show(createElement(VatMonthPage))
    expect(find("vat-commands")).toBeNull()
    await press("vat-more")
    expect([at("vat-entries").getAttribute("href"), !!find("vat-unpost"), !!find("vat-mark")]).toEqual(["/accounting/entries?document=offset4", true, true])
    await press("vat-unpost")
    expect([sent()!.url, sent()!.body]).toEqual(["/api/v1/accounting/vat/offset4/state", { action: "unpost", key: expect.any(String) }])
    await press("vat-edit")
    expect([lines(), plain("vat-post")]).toEqual([["inv08", "inv09", "inv10", "inv11"], "Yenidən keçir: 5 040,00 ₼"])
    await press("vat-cancel")
    expect(find("vat-edit")).not.toBeNull()
  })

  it("u3-P-10: the table has the program's own captions, with their long names, and «Заполнить» of a posted one warns first", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = books({ posted: true })
    await show(createElement(VatMonthPage), "ru")
    expect([...at("vat-table").querySelectorAll("thead th")].map((one) => one.textContent).filter((one) => one && one !== "N" && one !== "№")).toEqual(["Контрагент", "Договор", "Объект расчетов", "Номер Вх.", "Дата вх.", "Начислено сумма", "Начислено НДС", "Оплачено сумма", "Оплачено НДС", "Сумма к зачету"])
    expect([text("vat-title"), plain("sheet-total-amount"), plain("sheet-refill")]).toEqual(["Взаимозачет НДС 00000000004 от 30.11.2026 12:00:00", "5 040,00", expect.stringContaining("нынешние строки (4) уйдут")])
    await press("sheet-fill")
    expect([plain("sheet-total-amount"), find("sheet-row-1")]).toEqual(["1 800,00", null])
    await press("sheet-remove-0")
    expect(find("sheet-empty")).not.toBeNull()
    await press("command-write")
    expect(sentBody()).toEqual({ legalEntityId: "firm", month: "2026-11", balancesOn: "2026-11-30", comment: "", lines: [], updatedAt: VAT.posted.document.updatedAt })
  })

  it("u1-A-68#039: a new one has no number until it is written; a line with no invoice is not sent", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = books()
    await show(createElement(VatMonthPage), "ru")
    expect([at<HTMLInputElement>("sheet-number").value, at<HTMLInputElement>("sheet-number").placeholder, at<HTMLInputElement>("sheet-date").value]).toEqual(["", "появится при записи", "30.11.2026 12:00:00"])
    await press("sheet-add")
    await press("command-post")
    expect([sent(), plain("sheet-problem-4")]).toEqual([undefined, "Выберите накладную"])
  })

  it("u3-P-03: the page is of the organization that is chosen; who only looks gets the figures and no button; a marked document says so", async () => {
    respond = books({ two: true, mayWrite: false })
    await show(createElement(VatMonthPage), "en")
    expect([find("vat-post"), find("vat-add"), text("vat-title")]).toEqual([null, null, "VAT for November"])
    await act(async () => { const select = at<HTMLSelectElement>("vat-organization"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "second"); select.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle(5)
    expect(calls.at(-1)!.url).toBe("/api/v1/accounting/vat?month=2026-11&organization=second")
    respond = books({ posted: true, marked: true })
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(VatMonthPage, { document: "offset4" }), "ru")
    expect([calls.at(-1)!.url, plain("vat-month")]).toEqual(["/api/v1/accounting/vat?document=offset4", expect.stringContaining("Помечен на удаление: 5 040,00 ₼, 4 накладные")])
    await press("vat-unmark")
    expect(sent()!.body).toMatchObject({ action: "unmark" })
    respond = books({ none: true })
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(VatMonthPage), "ru")
    expect(find("vat-no-organization")).not.toBeNull()
  })

  it("u1-A-13: a company that pays no VAT is told that there is nothing to count, and where to change it", async () => {
    const ofBooks = books()
    respond = (call) => (call.method === "GET" && /\/vat(\?|$)/.test(call.url) ? ok({ now: VAT.now, legalEntities: [{ id: "firm", name: "Nümunə Ticarət MMC" }], mayWrite: true, month: { ...VAT.none, exempt: true } }) : ofBooks(call))
    await show(createElement(VatMonthPage), "ru")
    expect([plain("vat-free").startsWith("Ваша компания НДС не платит"), at("vat-free-change").getAttribute("href"), find("vat-post")]).toEqual([true, `/accounting/settings/taxes?organization=${VAT.none.legalEntityId}`, null])
  })

  it("the guide of the page is one press away and names the page's own buttons; the panel leads to the month", async () => {
    for (const locale of ["az", "ru", "en"]) {
      const said = words(locale), guide = JSON.stringify(said.erpWork.guide.vatMonth), month = said.erpWork.vatMonth
      for (const name of [month.edit, month.more, month.sum.due]) expect(guide, locale).toContain(`«${name}»`)
    }
    respond = (call) => (call.url.includes("/api/v1/accounting") ? ok({ summary: { ...VAT.summary, vatMonth: { legalEntityId: "firm", month: "2026-11", waits: true } } }) : null)
    await show(createElement(AccountingPanel), "ru")
    expect([plain("panel-vat"), at("panel-vat").dataset.waits, at("panel-vat-open").getAttribute("href")]).toEqual([expect.stringContaining("НДС за ноябрьЖдёт вас: проверьте оплаченный НДС и проведите зачёт"), "true", "/accounting/vat?month=2026-11&organization=firm"])
  })

  it("u4-D-2.3#039: what the offset wrote is told in words, an invoice a line", async () => {
    nav.query = "document=offset4"
    respond = books({ posted: true })
    await show(createElement(DocumentEntriesPage), "ru")
    const said = container.textContent!.replace(/\s+/g, " ")
    for (const one of ["Что этот зачёт записал в учёт?", "5 040,00 ₼", "Kofe İdxal MMC", "Avadanlıq Təmir MMC", "241.04"]) expect(said).toContain(one)
  })
})

describe("the arithmetic of the offset", () => {
  it("u3-P-08: a sum is divided by the VAT of the accounts, and the last takes the rest", () => {
    expect(divideOffset("267.25", [{ vat: "180.00" }, { vat: "90.00" }])).toEqual(["178.17", "89.08"])
    expect(divideOffset("0.05", [{ vat: "10.00" }, { vat: "10.00" }, { vat: "10.00" }])).toEqual(["0.02", "0.02", "0.01"])
    expect(divideOffset("100.00", [{ vat: "7.00" }])).toEqual(["100.00"])
  })

  it("u3-P-05: the last day of any month, leap years too, and the months around it", () => {
    expect(["2026-01", "2026-02", "2028-02", "2026-04", "2026-12"].map(offsetMoment)).toEqual(["2026-01-31T12:00:00", "2026-02-28T12:00:00", "2028-02-29T12:00:00", "2026-04-30T12:00:00", "2026-12-31T12:00:00"])
    expect([monthBy("2026-12", 1), monthBy("2026-01", -1), monthBy("2026-03", -14)]).toEqual(["2027-01", "2025-12", "2025-01"])
  })

  it("the months are said as each language says them", () => {
    const all = (locale: string, as: "name" | "of" | "from" | "at" | "into") => Array.from({ length: 12 }, (_, no) => monthCase(locale, `2026-${String(no + 1).padStart(2, "0")}`, as))
    expect(all("az", "of")).toEqual(["yanvarın", "fevralın", "martın", "aprelin", "mayın", "iyunun", "iyulun", "avqustun", "sentyabrın", "oktyabrın", "noyabrın", "dekabrın"])
    expect(all("ru", "from").slice(0, 5)).toEqual(["января", "февраля", "марта", "апреля", "мая"])
    expect(all("ru", "at").slice(7, 10)).toEqual(["августе", "сентябре", "октябре"])
    for (const locale of ["az", "ru", "en"]) for (const as of ["name", "of", "from", "at", "into"] as const) expect(new Set(all(locale, as)).size, `${locale} ${as}`).toBe(12)
  })
})
