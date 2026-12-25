// @vitest-environment jsdom
/**
 * ERP card 028 as a person sees it: the five standard reports and «Müxabirləşmələr jurnalı», simply and as the program's own
 * form; from a sum to what it is made of; settings kept under a name; the goods in sums and the warehouse against the books.
 * The server answers with the calculations themselves (lib/erp/ledger-reports.ts), over a few entries counted by hand.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", plan: "enterprise", addons: [] as string[], modules: { warehouse: true, accounting: true } as Record<string, boolean> } }))
// The address is the only state of a report: the hooks follow `history` as Next does.
vi.mock("next/navigation", async () => {
  const react = await import("react")
  const watch = (changed: () => void) => { window.addEventListener("address", changed); return () => window.removeEventListener("address", changed) }
  const router = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }
  return {
    useRouter: () => router, usePathname: () => window.location.pathname,
    useSearchParams: () => { const query = react.useSyncExternalStore(watch, () => window.location.search); return react.useMemo(() => new URLSearchParams(query), [query]) },
  }
})
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { GoodsMovementPage, StockCheckPage } from "@/components/erp/goods-money"
import { LedgerHome } from "@/components/erp/ledger-home"
import { JournalReportPage } from "@/components/erp/ledger-journal"
import { LedgerReportPage } from "@/components/erp/ledger-page"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import type { BookEntry, BookSide, SummedEntry } from "@/lib/erp/entries-store"
import {
  ACCOUNT_REPORTS, accountCard, accountSheet, accountsKeeping, analysisSheet, balanceSheet, chartOf, reportSettingsSchema, savedSettingsSchema, subkontoSheet, within, type AccountReport,
} from "@/lib/erp/ledger-reports"
import { goodsMovement } from "@/lib/erp/stock-reports"
import { isMenuEntry, navItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
const LOCALES = ["az", "ru", "en"]

// The books: what stood on 1 December and five entries of the month.

const chart = chartOf(parseSupply(CHART_SUPPLY).map((one) => ({ ...one, id: one.code, supplied: true })))
type Told = { party?: string; item?: string; pieces?: string }
const side = (code: string, { party, item, pieces }: Told = {}): BookSide => ({
  code, name: chart.get(code)?.name ?? "", role: "manual", unit: pieces ? "ədəd" : "", quantity: pieces ?? null,
  about: [...(party ? [{ kind: "counterparties", id: party, text: party }, { kind: "contracts", id: `${party}-1`, text: "8, 02.09.2026" }] : []), ...(item ? [{ kind: "items", id: item, text: item }] : [])],
})
const NOBODY = side("")
const [KOFE, NAR] = ["Kofe İdxal MMC", "Kafe Nar MMC"]
const STOOD: SummedEntry[] = [
  { before: true, debit: side("205.01", { item: "Çay", pieces: "10.000" }), credit: NOBODY, amount: "100.00" }, { before: true, debit: side("223.01"), credit: NOBODY, amount: "500.00" },
  { before: true, debit: NOBODY, credit: side("531.01", { party: KOFE }), amount: "200.00" }, { before: true, debit: NOBODY, credit: side("301"), amount: "400.00" },
]
const entry = (n: number, kind: BookEntry["document"]["kind"], number: string, date: string, of: BookEntry["kind"], debit: BookSide, credit: BookSide, amount: string, content = ""): BookEntry =>
  ({ n, documentId: number, document: { id: number, kind, number, date }, reversal: false, legalEntityId: "ld", counterpartyId: null, kind: of, date, debit, credit, amount, content })
const BOOK: BookEntry[] = [
  entry(1, "receipt", "LD00-000041", "2026-12-02T10:20:00", "purchase.goods", side("205.01", { item: "Qəhvə", pieces: "5.000" }), side("531.01", { party: KOFE }), "50.00"),
  entry(2, "receipt", "LD00-000041", "2026-12-02T10:20:00", "purchase.vat", side("241.03", { party: KOFE }), side("531.01", { party: KOFE }), "9.00"),
  entry(1, "operation", "LD00-000011", "2026-12-08T09:30:00", "manual", side("531.01", { party: KOFE }), side("223.01"), "150.00", "Təchizatçıya ödəniş"),
  entry(1, "sale", "LD00-000060", "2026-12-24T14:30:00", "sale.cost", side("701.01"), side("205.01", { item: "Çay", pieces: "4.000" }), "40.00"),
  entry(2, "sale", "LD00-000060", "2026-12-24T14:30:00", "sale.revenue", side("211.01", { party: NAR }), side("601.01.1", { item: "Çay" }), "80.00"),
]
const formed = (report: AccountReport, query: URLSearchParams) => {
  const settings = reportSettingsSchema.parse(JSON.parse(query.get("settings") || "{}"))
  const [from, to] = [query.get("from")!, query.get("to")!]
  const inside = BOOK.filter((one) => one.date.slice(0, 10) >= from && one.date.slice(0, 10) <= to)
  const sums: SummedEntry[] = [...STOOD, ...BOOK.filter((one) => one.date.slice(0, 10) < from).map((one) => ({ ...one, before: true })), ...inside.map((one) => ({ ...one, before: false }))]
  const account = chart.get(settings.account)
  const codes = new Set(account ? within(chart, account.code) : report === "subkonto" ? accountsKeeping(chart, settings.about) : [])
  const mine = sums.filter((one) => codes.has(one.debit.code ?? "") || codes.has(one.credit.code ?? ""))
  const perAccount = new Map<string, { opening: number; debit: number; credit: number }>()
  for (const one of sums) {
    for (const [part, sign] of [[one.debit, 1], [one.credit, -1]] as const) {
      if (!part.code) continue
      const sum = perAccount.get(part.code) ?? { opening: 0, debit: 0, credit: 0 }
      if (one.before) sum.opening += sign * Number(one.amount); else sum[sign === 1 ? "debit" : "credit"] += Number(one.amount)
      perAccount.set(part.code, sum)
    }
  }
  const text = (amount: number) => amount.toFixed(2)
  return {
    report, period: { from, to }, organization: query.get("organization") ? "LD TEST MMC" : "", legalEntityId: query.get("organization") ?? "", settings,
    account: account ? { code: account.code, name: account.name, quantity: account.quantity } : null,
    table: report === "balance" ? balanceSheet(chart, [...perAccount].map(([code, sum]) => ({ code, opening: text(sum.opening), debit: text(sum.debit), credit: text(sum.credit) })), settings, settings.detail.length ? sums : [])
      : report === "account" ? accountSheet(chart, mine, settings) : report === "subkonto" ? subkontoSheet(chart, mine, settings) : null,
    analysis: report === "analysis" ? analysisSheet(chart, mine, settings).rows : null,
    card: report === "card" ? accountCard(chart, mine.filter((one) => one.before), inside, settings) : null,
  }
}

type Call = { method: string; url: string; body: Record<string, unknown> | null }
let calls: Call[] = []
let organizations: { id: string; name: string }[]
let saved: object[]
let costFrom: string | null
/** What the server says instead of its usual answer. */
let instead: (path: string, call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown) => ({ status: 200, body: { success: true, data } })
const SETTINGS = (more: object) => reportSettingsSchema.parse(more)
const goods = (warehouseId: string, warehouseName: string, itemName: string, opening: string, income: string, expense: string) => ({ warehouseId, warehouseName, itemId: itemName, itemName, unit: "ədəd", account: "205.01", pieces: "0", opening, income, expense })
const MOVEMENT = goodsMovement([goods("main", "Əsas anbar", "Çay", "60.00", "0.00", "40.00"), goods("shop", "Mağaza", "Çay", "40.00", "0.00", "0.00"), goods("main", "Əsas anbar", "Qəhvə", "0.00", "50.00", "0.00")])
const row = (itemId: string, stock: string, cost: string) => ({ itemId, itemName: itemId, unit: "ədəd", stock, cost, differs: stock !== cost })
const CHECK = { organizations: [{ id: "ld", name: "LD TEST MMC", items: [row("Çay", "6.000", "6.000"), row("Qəhvə", "2.000", "5.000")] }], compared: 2, differ: 1, totals: { quantity: 0, value: 0 }, book: "110.00", accounts: "110.00" }

function books(call: Call): { status?: number; body: unknown } | null {
  const url = new URL(call.url, "http://x")
  const query = url.searchParams
  const path = url.pathname.replace("/api/v1/", "")
  const other = instead(path, call)
  if (other) return other
  if (path === "accounting/reports") return ok({ today: "2026-12-24", accounts: [...chart.values()], organizations, saved, costFrom, maySave: true })
  if (path === "accounting/reports/settings") {
    const input = savedSettingsSchema.safeParse(call.body)
    return input.success ? ok({ saved: { id: "new", ...input.data, authorName: "Aysel", mine: true, updatedAt: "" } }) : { status: 400, body: { code: "INVALID" } }
  }
  const report = /^accounting\/reports\/(\w+)$/.exec(path)?.[1]
  if (report) return ok({ report: formed(report as AccountReport, query) })
  if (path === "accounting/entries") {
    const search = (query.get("search") ?? "").toLowerCase()
    const documents = [...new Map([...BOOK].reverse().map((one) => [one.documentId, BOOK.filter((other) => other.documentId === one.documentId)])).values()].flat()
    return ok({ entries: documents.filter((one) => JSON.stringify([one.debit, one.credit, one.document.number, one.content]).toLowerCase().includes(search)), organizations: [{ id: "ld", name: "LD TEST MMC" }], next: null, soughtTo: search ? "2026-01-01" : null })
  }
  if (path === "accounting/operations/about") return ok({ choices: [{ kind: query.get("kind"), id: KOFE, text: KOFE }], more: false, listed: true })
  if (path === "warehouse/warehouses") return ok({ warehouses: [] })
  const stock = /^warehouse\/reports\/(\w+)$/.exec(path)?.[1]
  if (stock) {
    const period = stock === "check" ? { from: null, to: query.get("date") ?? "2026-12-24" } : { from: query.get("from") ?? "2026-12-01", to: query.get("to") ?? "2026-12-31" }
    if (![...query.keys()].length) return ok({ period })
    const items = CHECK.organizations[0].items.filter((one) => one.differs || !query.get("differing"))
    return ok({ report: { report: stock, period, chosen: { organization: "", warehouse: "", item: "" }, detail: false, warehouses: [], items: [], movement: stock === "movement" ? MOVEMENT : null, check: stock === "check" ? { ...CHECK, organizations: [{ ...CHECK.organizations[0], items }] } : null } })
  }
  return null
}

const own = { pushState: window.history.pushState, replaceState: window.history.replaceState }
beforeEach(() => {
  window.localStorage.clear()
  calls = []
  organizations = [{ id: "ld", name: "LD TEST MMC" }]
  saved = []
  costFrom = "2026-01-01"
  instead = () => null
  onError.mockReset()
  for (const how of ["pushState", "replaceState"] as const) window.history[how] = function change(...args: Parameters<History["pushState"]>) { own[how].apply(window.history, args); window.dispatchEvent(new Event("address")) }
  window.history.replaceState(null, "", "/accounting/reports")
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("open", vi.fn(() => null))
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = books(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  Object.assign(window.history, own)
  // Not one word of the screen is missing in the language it was shown in.
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 5; turn += 1) await settle(5)
}
const table = () => window.localStorage.setItem("ld-erp-look", "sheet")
const DECEMBER = { from: "2026-12-01", to: "2026-12-31" }
const address = (settings: object, more: Record<string, string> = {}) => window.history.replaceState(null, "", `/accounting/reports/x?${new URLSearchParams({ ...DECEMBER, ...more, settings: JSON.stringify(settings) })}`)
const showReport = (report: AccountReport, locale = "az") => show(createElement(LedgerReportPage, { report }), locale)
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const plain = (element: Element) => (element.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replaceAll("\u2011", "-")
const text = (id: string) => plain(at(id))
const pressOn = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) }); await settle(5); await settle(5) }
const press = (id: string) => pressOn(at(id))
async function fill(id: string, value: string) {
  const field = at<HTMLInputElement | HTMLSelectElement>(id)
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value)
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
  await settle(5)
}
async function pick(id: string, search: string, option: string) {
  await press(id)
  await fill(`${id}-search`, search)
  await settle(300)
  await pressOn(at(`${id}-list`).querySelector(`[data-option="${option}"]`)!)
}
const asked = (report: string) => { const { searchParams } = new URL(calls.filter((one) => one.url.includes(`/reports/${report}?`)).at(-1)!.url, "http://x"); return { from: searchParams.get("from"), to: searchParams.get("to"), organization: searchParams.get("organization"), settings: JSON.parse(searchParams.get("settings") || "{}") } }
const rows = () => [...at("report-table").querySelectorAll("tbody tr[data-row]")].map((one) => [...one.querySelectorAll("td")].map(plain))
const heads = () => [...at("report-table").querySelectorAll("thead tr")].map((one) => [...one.querySelectorAll("th")].map((cell) => [plain(cell), Number(cell.getAttribute("colspan") ?? 1)]))
const hrefOf = (element: Element) => { const url = new URL(element.getAttribute("href")!, "http://x"); return { page: url.pathname, from: url.searchParams.get("from"), to: url.searchParams.get("to"), settings: JSON.parse(url.searchParams.get("settings") || "{}") } }

describe("the program's own form", () => {
  beforeEach(table)

  it.each(LOCALES)("u4-D-7.1: the five standard reports by the names of the program — in the menu, on «Hesabatlar», over each form, in %s", async (locale) => {
    const said = words(locale)
    const names = ACCOUNT_REPORTS.map((one) => said.erpReports.names[one])
    if (locale === "az") expect(names).toEqual(["Dövriyyə-saldo cədvəli", "Hesab üzrə dövriyyə-saldo cədvəli", "Hesab kartı", "Hesabın analizi", "Subkontonun analizi"])
    if (locale === "ru") expect(names).toEqual(["Оборотно-сальдовая ведомость", "Оборотно-сальдовая ведомость по счету", "Карточка счета", "Анализ счета", "Анализ субконто"])
    const menu = ACCOUNT_REPORTS.map((one) => navItems.find((item) => item.href === `/accounting/reports/${one}`)!)
    expect(menu.map((item) => said.nav[item.tKey])).toEqual(names)
    // One entry in the side menu: the reports themselves are behind it, and are found by their own names.
    expect(navItems.filter((item) => item.href.startsWith("/accounting/reports") && isMenuEntry(item)).map((item) => item.href)).toEqual(["/accounting/reports"])
    await show(createElement(LedgerHome), locale)
    for (const [index, one] of ACCOUNT_REPORTS.entries()) {
      expect(at(`ask-${one}`).getAttribute("href")).toBe(`/accounting/reports/${one}`)
      expect(text(`ask-${one}`)).toContain(names[index])
    }
    await showReport("balance", locale)
    expect(container.querySelector("h1")?.textContent).toBe(names[0])
  })

  it("u4-D-7.2: the period in two days with a quick month and quarter, the organization, the account with its subaccounts; formed only when asked, and titled", async () => {
    organizations = [{ id: "ld", name: "LD TEST MMC" }, { id: "b", name: "LD TEST2 MMC" }]
    await showReport("card")
    const said = words("az").erpReports
    expect([at<HTMLInputElement>("report-from").value, at<HTMLInputElement>("report-to").value]).toEqual(["2026-12-01", "2026-12-31"])
    expect(["report-form", "report-settings-open", "report-print"].map(text)).toEqual([said.form, said.showSettings, said.print].map((one) => expect.stringContaining(one)))
    // Without an account there is nothing to form, and nothing is asked of the server.
    expect(at<HTMLButtonElement>("report-form").disabled).toBe(true)
    expect(text("report-not-formed")).toBe(said.notFormed)
    expect(calls.some((one) => one.url.includes("/reports/card?"))).toBe(false)
    const quick = [...at("report-quick").querySelectorAll("option")]
    expect(quick.map(plain)).toEqual(expect.arrayContaining(["dekabr 2026", "noyabr 2026", "2026, 4-cü rüb", "2026-ci il"]))
    await fill("report-quick", quick.find((one) => plain(one) === "2026, 4-cü rüb")!.value)
    expect([at<HTMLInputElement>("report-from").value, at<HTMLInputElement>("report-to").value]).toEqual(["2026-10-01", "2026-12-31"])
    await fill("report-quick", quick.find((one) => plain(one) === "dekabr 2026")!.value)
    // Typed by the parent's number, the account offers its subaccounts.
    await press("report-account")
    await fill("report-account-search", "531")
    expect([...at("report-account-list").querySelectorAll("[data-option]")].map((one) => one.getAttribute("data-option")).slice(0, 3)).toEqual(["531", "531.01", "531.21"])
    await pressOn(at("report-account-list").querySelector('[data-option="531.01"]')!)
    await fill("report-organization", "ld")
    await press("report-form")
    expect(asked("card")).toEqual({ ...DECEMBER, organization: "ld", settings: { account: "531.01" } })
    expect([text("report-title"), text("report-sheet")]).toEqual(["531.01 hesabının kartı, dekabr 2026", expect.stringContaining("LD TEST MMC")])
    // What is changed after that is not on the sheet yet, and the form says so.
    await fill("report-to", "2026-12-10")
    expect(text("report-stale")).toBe(said.stale)
  })

  it("u4-D-7.3: «Dövriyyə-saldo cədvəli» — the account, three pairs of columns, the accounts by their codes under their sections, «Cəmi»", async () => {
    await showReport("balance")
    await press("report-form")
    const { columns } = words("az").erpReports
    expect(heads()).toEqual([
      [["", 1], [columns.openingOver, 2], [columns.turnoverOver, 2], [columns.closingOver, 2]],
      [columns.account, ...[1, 2, 3].flatMap(() => [columns.debit, columns.credit])].map((one) => [one, 1]),
    ])
    const sheet = rows()
    const line = (code: string) => sheet.find(([name]) => name.startsWith(`${code}, `))!.slice(1)
    expect(sheet.map(([name]) => name.split(",")[0])).toEqual(["2", "20", "205", "205.01", "21", "211", "211.01", "22", "223", "223.01", "24", "241", "241.03", "3", "30", "301", "5", "53", "531", "531.01", "6", "60", "601", "601.01", "601.01.1", "7", "70", "701", "701.01", columns.sum])
    expect(line("2")).toEqual(["600,00", "", "139,00", "190,00", "549,00", ""])
    expect(line("205.01")).toEqual(["100,00", "", "50,00", "40,00", "110,00", ""])
    expect(line("531.01")).toEqual(["", "200,00", "150,00", "59,00", "", "109,00"])
    expect(sheet.at(-1)).toEqual([columns.sum, "600,00", "600,00", "329,00", "329,00", "589,00", "589,00"])
  })

  it("u4-D-7.4: by an account the rows are what it is made of; the goods have «Məbləğ» and «Miqdar» in every row, a debt — its contract", async () => {
    address({ account: "205.01" })
    await showReport("account")
    const { measures, columns } = words("az").erpReports
    expect(heads()[1].map(([name]) => name).slice(0, 2)).toEqual([columns.accountAbout, columns.measures])
    expect(rows().map((one) => one.slice(0, 2).concat(one.slice(2).filter(Boolean)))).toEqual([
      ["205.01, Anbarlarda olan mallar", measures.amount, "100,00", "50,00", "40,00", "110,00"], ["", measures.quantity, "10,000", "5,000", "4,000", "11,000"],
      ["Çay", measures.amount, "100,00", "40,00", "60,00"], ["", measures.quantity, "10,000", "4,000", "6,000"],
      ["Qəhvə", measures.amount, "50,00", "50,00"], ["", measures.quantity, "5,000", "5,000"],
      [columns.sum, measures.amount, "100,00", "50,00", "40,00", "110,00"], ["", measures.quantity, "10,000", "5,000", "4,000", "11,000"],
    ])
    address({ account: "531.01" })
    await settle(20)
    expect(rows().map((one) => [one[0], one.at(-1)])).toEqual([[expect.stringMatching(/^531\.01, /), "109,00"], [KOFE, "109,00"], ["8, 02.09.2026", "109,00"], [columns.sum, "109,00"]])
  })

  it("u4-D-7.5: «Hesab kartı» — the entries by day, both analytics, the sum on its side, the balance after each with its letter; u4-D-7.8a: the document of a row opens", async () => {
    address({ account: "531.01" })
    await showReport("card")
    const { columns, sides } = words("az").erpReports
    expect(heads()[1].map(([name]) => name)).toEqual([columns.date, columns.document, columns.debitAbout, columns.creditAbout, columns.account, columns.total, columns.account, columns.total, "", columns.total])
    const sheet = rows()
    expect([sheet[0][0], sheet[0].slice(-2)]).toEqual([columns.openingCard, [sides.credit, "200,00"]])
    expect(sheet.slice(1, 4).map((one) => one.slice(4))).toEqual([["205.01", "", "531.01", "50,00", sides.credit, "250,00"], ["241.03", "", "531.01", "9,00", sides.credit, "259,00"], ["531.01", "150,00", "223.01", "", sides.credit, "109,00"]])
    expect(sheet[3][1]).toContain("Təchizatçıya ödəniş")
    expect(sheet.at(-1)!.filter(Boolean)).toEqual([columns.closingCard, "150,00", "59,00", sides.credit, "109,00"])
    expect([...at("report-table").querySelectorAll("tbody a")].map((one) => one.getAttribute("href"))).toEqual(["/warehouse/receipts/LD00-000041", "/warehouse/receipts/LD00-000041", "/accounting/operations/LD00-000011"])
    // The goods keep the balance in quantities too.
    address({ account: "205.01" })
    await settle(20)
    expect(rows().filter((one) => one.includes(words("az").erpReports.measures.quantity)).map((one) => one.at(-1))).toEqual(["10,000", "15,000", "11,000", "11,000"])
  })

  it("u4-D-7.6: «Hesabın analizi» — the opening balance, the accounts on the other side, the turnover, the closing balance", async () => {
    address({ account: "223.01", group: [] })
    await showReport("analysis")
    const { columns } = words("az").erpReports
    expect(heads()[0].map(([name]) => name)).toEqual([columns.account, columns.corr, columns.debit, columns.credit])
    expect(rows().map((one) => one.slice(1))).toEqual([[columns.openingBalance, "500,00", ""], [expect.stringMatching(/^531, /), "", "150,00"], [columns.turnover, "", "150,00"], [columns.closingBalance, "350,00", ""]])
  })

  it("u4-D-7.7: «Subkontonun analizi» — the kind is chosen in the head; a value, under it every account it stands on, «Cəmi»", async () => {
    await showReport("subkonto")
    expect(at<HTMLButtonElement>("report-form").disabled).toBe(true)
    const kinds = [...at("report-about").querySelectorAll("option")].map((one) => one.value)
    expect(kinds).toEqual(expect.arrayContaining(["counterparties", "contracts", "items"]))
    await fill("report-about", "counterparties")
    await press("report-form")
    expect(rows().map((one) => [one[0].split(",")[0], ...one.slice(1)])).toEqual([
      [NAR, "", "", "80,00", "", "80,00", ""], ["211.01", "", "", "80,00", "", "80,00", ""],
      [KOFE, "", "200,00", "159,00", "59,00", "", "100,00"], ["241.03", "", "", "9,00", "", "9,00", ""], ["531.01", "", "200,00", "150,00", "59,00", "", "109,00"],
      [words("az").erpReports.columns.sum, "", "200,00", "239,00", "59,00", "80,00", "100,00"],
    ])
  })

  it("u4-D-7.8: a sum opens a choice of three reports with the same account and period; the row it stands in goes along", async () => {
    address({ detail: [{ account: "531.01", group: ["counterparties"] }] })
    await showReport("balance")
    const sum = (key: string) => at("report-table").querySelector(`[data-row="${key}"] [data-testid="report-figure"]`)!
    await pressOn(sum("531.01"))
    const { drill } = words("az").erpReports
    const offered = [...at("report-drill").querySelectorAll("a")]
    expect(offered.map(plain)).toEqual(["account", "card", "analysis"].map((one) => drill[one].replace("{account}", "531.01")))
    expect(offered.map(hrefOf)).toEqual(["account", "card", "analysis"].map((one) => ({ page: `/accounting/reports/${one}`, ...DECEMBER, settings: { account: "531.01" } })))
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(find("report-drill")).toBeNull()
    await pressOn(sum(`531.01/counterparties:${KOFE}`))
    expect(hrefOf(at("drill-card")).settings).toEqual({ account: "531.01", filters: [{ field: "counterparties", op: "equal", values: [{ id: KOFE, text: KOFE }] }] })
    // Inside a report by an account the menu does not offer the same report again.
    address({ account: "531.01" })
    await showReport("account")
    await pressOn(at("report-table").querySelector('[data-testid="report-figure"]')!)
    expect([...at("report-drill").querySelectorAll("a")].map((one) => one.getAttribute("data-testid"))).toEqual(["drill-card", "drill-analysis"])
  })

  it("u4-D-7.9: «Qruplaşdırma», «Seçmə», «Göstəricilər»; the settings are kept under a name and chosen again", async () => {
    saved = [{ id: "s1", report: "account", name: "Tədarükçülər", authorName: "Aysel", mine: true, settings: SETTINGS({ account: "531.01", group: ["contracts"] }), updatedAt: "" }, { id: "s2", report: "card", name: "Bank", authorName: "Rauf", mine: false, settings: SETTINGS({ account: "223.01" }), updatedAt: "" }]
    await showReport("account")
    await pick("report-account", "205.01", "205.01")
    await press("report-settings-open")
    expect(["settings-group", "settings-filter", "settings-measures"].map(text)).toEqual(["Qruplaşdırma", "Seçmə", "Göstəricilər"])
    expect(["group-subaccounts", "group-items", "group-batches"].map((id) => at<HTMLInputElement>(id).checked)).toEqual([true, true, false])
    await press("group-batches")
    await press("group-batches-up")
    await fill("group-order", "sum")
    await press("settings-filter")
    await press("filter-add")
    await fill("filter-0-op", "inList")
    await press("filter-0-value")
    await settle(20)
    await pressOn(at("filter-0-value-list").querySelector("[data-option]")!)
    await press("settings-measures")
    await press("measure-quantity")
    await press("report-form")
    const chosen = { account: "205.01", group: ["batches", "items"], order: "sum", filters: [{ field: "items", op: "inList", values: [{ id: KOFE, text: KOFE }] }], measures: ["amount"] }
    expect(asked("account").settings).toEqual(chosen)
    await press("settings-save")
    // The window stands beside the form, not in it: a form within a form would lose everything that is chosen.
    expect(at("settings-name").closest("form")!.parentElement!.closest("form")).toBeNull()
    await fill("settings-name", "Mallar")
    await press("settings-keep")
    expect(calls.find((one) => one.method === "POST")).toMatchObject({ url: "/api/v1/accounting/reports/settings", body: { report: "account", name: "Mallar", settings: chosen } })
    await press("settings-choose")
    // Of this report alone, one's own first.
    expect([...at("settings-list").querySelectorAll("li b")].map(plain)).toEqual(["Mallar", "Tədarükçülər"])
    await press("settings-s1")
    expect(asked("account").settings).toEqual({ account: "531.01", group: ["contracts"] })
    expect(rows().map(([name]) => name.split(",")[0])).toEqual(["531.01", "8", words("az").erpReports.columns.sum])
  })

  it("u4-D-7.11: «Müxabirləşmələr jurnalı» — the entries of every document, the newest first; «Tap…» and «Axtarışı ləğv et»", async () => {
    await show(createElement(JournalReportPage))
    const { columns, contents, names } = words("az").erpReports
    expect(container.querySelector("h1")?.textContent).toBe(names.journal)
    expect(heads()[0].map(([name]) => name)).toEqual([columns.n, columns.document, columns.debit, columns.credit, columns.total, columns.content])
    expect(rows().map((one) => [one[0], one[2].slice(0, 6), one[3].slice(0, 6), one[4], one[5]])).toEqual([
      ["1", "701.01", "205.01", "40,00", contents.sale_cost], ["2", "211.01", "601.01", "80,00", contents.sale_revenue], ["1", "531.01", "223.01", "150,00", "Təchizatçıya ödəniş"],
      ["1", "205.01", "531.01", "50,00", contents.purchase_goods], ["2", "241.03", "531.01", "9,00", contents.purchase_vat],
    ])
    expect(rows()[0][1]).toContain("LD TEST MMC")
    await fill("journal-search", "ödəniş")
    await press("journal-look")
    expect(rows()).toHaveLength(1)
    await press("journal-cancel")
    expect([rows().length, at<HTMLInputElement>("journal-search").value]).toEqual([5, ""])
  })

  it("u2-B-804: «Malların hərəkəti» — the item with its unit, all the warehouses, then each, in sums; the account and the item can be chosen", async () => {
    await show(createElement(GoodsMovementPage, {}))
    await press("report-form")
    const { columns } = words("az").erpReports
    const four = [columns.opening, columns.income, columns.expense, columns.closing]
    expect(heads()).toEqual([[["", 1], [columns.allWarehouses, 4], ["Əsas anbar", 4], ["Mağaza", 4]], [columns.itemUnit, ...four, ...four, ...four].map((one) => [one, 1])])
    expect(rows()).toEqual([
      ["Çay, ədəd", "100,00", "", "40,00", "60,00", "60,00", "", "40,00", "20,00", "40,00", "", "", "40,00"], ["Qəhvə, ədəd", "", "50,00", "", "50,00", "", "50,00", "", "50,00", "", "", "", ""],
      [columns.sum, "100,00", "50,00", "40,00", "110,00", "60,00", "50,00", "40,00", "70,00", "40,00", "", "", "40,00"],
    ])
    await press("report-settings-open")
    await fill("report-account", "205")
    expect(find("report-item")).not.toBeNull()
    await press("report-form")
    expect(new URL(calls.at(-1)!.url, "http://x").searchParams.get("account")).toBe("205")
  })

  it("u2-B-807: «Üzləşdirmə» on a date, only the differences at first; what the totals say stands under the title", async () => {
    await show(createElement(StockCheckPage, {}))
    expect(at<HTMLInputElement>("report-date").value).toBe("2026-12-24")
    await press("report-form")
    const { columns } = words("az").erpReports
    expect(heads()[0].map(([name]) => name)).toEqual([columns.organizationItem, columns.stock, columns.cost])
    expect(rows()).toEqual([["LD TEST MMC", "", ""], ["Qəhvə, ədəd", "2,000", "5,000"]])
    expect(text("report-sheet")).toContain("Üzləşdirilən mallar: 2, fərqlənən: 1")
    await press("report-settings-open")
    await press("report-differing")
    await press("report-form")
    expect(rows()).toHaveLength(3)
  })
})

describe("the simple look", () => {
  it.each(LOCALES)("«Hesablarda indi nə var» opens by itself: the four main sums, the sections by plain words, the two sides agree, in %s", async (locale) => {
    await showReport("balance", locale)
    const said = words(locale).erpWork.ledger
    expect(container.querySelector("h1")?.textContent).toBe(said.titles.balance)
    expect(asked("balance")).toEqual({ ...DECEMBER, organization: null, settings: {} })
    expect(text("ledger-of")).toMatch(/^LD TEST MMC · .*2026$/)
    expect(["cash", "goods", "owed", "owe"].map((one) => text(`widget-${one}`).replace(said.widgets[one], ""))).toEqual([expect.stringMatching(/^350,00 ₼/), expect.stringMatching(/^110,00 ₼/), expect.stringMatching(/^80,00 ₼/), expect.stringMatching(/^109,00 ₼/)])
    // What we owe has become less: that is good news, and the arrow says «less».
    expect(at("widget-owe").querySelector("svg")?.getAttribute("aria-label")).toBe(said.wentDown)
    expect(text("widget-owe")).toContain("91,00")
    expect(text("ledger-even").trim()).toBe(said.even)
    expect(text("section-2-open")).toContain(said.sections["2"])
    // A debt is read from its own side: 200 before, 59 more, 150 paid, 109 now.
    expect(["open", "up", "down", "close"].map((key) => text(`figure-531.01-${key}`))).toEqual(["200,00", "59,00", "150,00", "109,00"])
    // The income and the expenses are folded until asked.
    expect(find("account-701.01")).toBeNull()
    await press("section-7-open")
    expect(text("account-701.01")).toContain("40,00")
  })

  it("a sum opens what it is made of, by plain words; the other look shows the same report", async () => {
    await showReport("balance")
    await press("figure-531.01-up")
    const { drill } = words("az").erpWork.ledger
    expect(text("drill-account")).toBe(`${drill.account.name}${drill.account.counterparties}`)
    expect(hrefOf(at("drill-card"))).toEqual({ page: "/accounting/reports/card", ...DECEMBER, settings: { account: "531.01", order: "sum", corrBySubaccounts: true } })
    await press("look-sheet")
    expect(text("report-title")).toBe("Dövriyyə-saldo cədvəli, dekabr 2026")
  })

  it("the two sides differ when an entry found no account: the screen says so and leads to the documents that wait", async () => {
    instead = (path, call) => {
      if (!path.endsWith("reports/balance")) return null
      const report = formed("balance", new URL(call.url, "http://x").searchParams)
      return ok({ report: { ...report, table: { ...report.table!, total: { ...report.table!.total, money: { ...report.table!.total.money, credit: "300.00" } } } } })
    }
    await showReport("balance")
    expect(find("ledger-even")).toBeNull()
    expect(at("ledger-uneven").getAttribute("href")).toBe("/accounting/not-reflected")
  })

  it("«Hesab nədən ibarətdir»: the goods by name with their quantity, the largest first; a row opens its own days", async () => {
    await showReport("account")
    expect(asked("account").settings).toEqual({ account: "205.01", order: "sum" })
    expect(text("account-stands")).toContain("110,00 ₼11 ədəd")
    expect(text("account-changed")).toContain("+10,00 ₼")
    const parts = [...at("account-parts").querySelectorAll("li a")]
    expect(parts.map((one) => plain(one.querySelector("b")!))).toEqual(["Çay", "Qəhvə"])
    expect(hrefOf(parts[0])).toMatchObject({ page: "/accounting/reports/card", settings: { account: "205.01", filters: [{ field: "items", op: "equal", values: [{ id: "Çay", text: "Çay" }] }] } })
    expect(text("parts-total")).toContain("110,00")
    // Another account is chosen by its plain name, another month by a pill: each forms the report at once.
    await pick("ledger-pick", "təchizatçı", "531.01")
    expect(asked("account").settings.account).toBe("531.01")
    expect(text("account-stands")).toContain(words("az").erpWork.ledger.stands.owe)
    await press("period-before")
    expect(asked("account")).toMatchObject({ from: "2026-11-01", to: "2026-11-30" })
  })

  it("«Hesab günbəgün»: how much is there today, every entry with what it left, the newest first; only what came, or by a word", async () => {
    await showReport("card")
    expect(asked("card").settings).toEqual({ account: "223.01" })
    expect(text("card-now")).toContain("350,00 ₼")
    expect(find("balance-line")).not.toBeNull()
    address({ account: "531.01" })
    await settle(20)
    const said = words("az").erpWork.ledger
    const entries = () => [...at("card-days").querySelectorAll("li")].map((one) => plain(one))
    expect(entries().map((one) => [/([+−][\d,]+)/.exec(one)![1], one.endsWith("109,00") || one.endsWith("259,00") || one.endsWith("250,00")])).toEqual([["−150,00", true], ["+9,00", true], ["+50,00", true]])
    expect(at("entry-LD00-000011-1").querySelector("a")!.getAttribute("href")).toBe("/accounting/operations/LD00-000011")
    // Of a debt it is not «came» and «went» but «grew» and «fell».
    expect([text("only-in"), text("only-out")]).toEqual([said.grew.in, said.grew.out])
    await press("only-out")
    expect(entries()).toHaveLength(1)
    await press("only-all")
    await fill("card-search", "000041")
    expect(entries()).toHaveLength(2)
    await fill("card-search", "yoxdur belə")
    expect(text("card-days")).toBe(said.notFound)
  })

  it("a link from a row shows its entries alone and says so; one press shows them all", async () => {
    address({ account: "205.01", filters: [{ field: "items", op: "equal", values: [{ id: "Çay", text: "Çay" }] }] })
    await showReport("card")
    expect(text("ledger-told")).toContain("Çay")
    expect(at("card-days").querySelectorAll("li")).toHaveLength(1)
    await press("ledger-told-all")
    expect(find("ledger-told")).toBeNull()
    expect(at("card-days").querySelectorAll("li")).toHaveLength(2)
  })

  it("«Haradan gəlib, haraya gedib»: the accounts on the other side by their own names, from the side the account is kept on", async () => {
    address({ account: "531.01", corrBySubaccounts: true })
    await showReport("analysis")
    expect([...at("flow-in").querySelectorAll("li")].map((one) => one.getAttribute("data-testid"))).toEqual(["corr-205.01", "corr-241.03"])
    expect([...at("flow-out").querySelectorAll("li")].map((one) => one.getAttribute("data-testid"))).toEqual(["corr-223.01"])
    expect([text("flow-in"), text("flow-out")]).toEqual([expect.stringContaining("+59,00"), expect.stringContaining("−150,00")])
    expect(text("flow-account")).toMatch(/200,00.*109,00/)
  })

  it("«Biri haqqında hər şey»: the figure of a counterparty is its debt, without the VAT of its invoices; found by a word", async () => {
    await showReport("subkonto")
    const said = words("az").erpWork.ledger
    expect([...at("ones").querySelectorAll("button[aria-pressed]")].map((one) => plain(one))).toEqual([expect.stringContaining(`${KOFE}${said.debt.owe}109,00`), expect.stringContaining(`${NAR}${said.debt.owed}80,00`)])
    expect([text("one-name"), [...at("one").querySelectorAll("section[data-testid]")].map((one) => one.getAttribute("data-testid"))]).toEqual([KOFE, ["one-531.01", "one-241.03"]])
    expect(text("one-241.03")).toContain(said.vatOfOne)
    await fill("ones-search", "nar")
    expect(text("one-name")).toBe(NAR)
    await press("about-items")
    expect(asked("subkonto").settings).toEqual({ about: "items", order: "sum" })
  })

  it("«Bütün yazılışlar ardıcıl»: by documents, each says what happened and opens; the number of what was found", async () => {
    await show(createElement(JournalReportPage))
    const said = words("az").erpWork.ledger
    const documents = () => [...container.querySelectorAll('section[data-testid^="journal-LD"]')]
    expect(documents().map((one) => one.getAttribute("data-testid"))).toEqual(["journal-LD00-000060", "journal-LD00-000011", "journal-LD00-000041"])
    expect(text("journal-LD00-000041")).toContain(`${KOFE}: ${said.did.receipt}`)
    expect(text("journal-LD00-000011")).toContain("Təchizatçıya ödəniş")
    expect(at("journal-LD00-000060-open").getAttribute("href")).toBe("/warehouse/sales/LD00-000060")
    await fill("journal-search", "kofe")
    await press("journal-look")
    expect(text("journal-found")).toBe(said.journalFound.replace("{documents}", "2").replace("{entries}", "3"))
  })

  it("«Malların pulla hərəkəti»: all the warehouses and each; without the cost it says what to do", async () => {
    await show(createElement(GoodsMovementPage, {}))
    expect(text("movement-all")).toContain("110,00 ₼")
    expect(at("movement-items").querySelectorAll("li")).toHaveLength(2)
    await press("movement-shop")
    expect([at("movement-items").querySelectorAll("li").length, text("movement-item-Çay")]).toEqual([1, expect.stringContaining("40,00 ₼")])
    instead = (path) => (path === "warehouse/reports/movement" ? { status: 409, body: { code: "COST_NOT_KEPT" } } : null)
    await press("period-before")
    expect(text("ledger-failed")).toContain(words("az").erpNomenclature.errors.COST_NOT_KEPT)
    expect(at("goods-cost").getAttribute("href")).toBe("/accounting/cost")
  })

  it("«Anbar və uçot uyğundurmu»: what differs stands first and opens its moves; the accounts are compared too", async () => {
    await show(createElement(StockCheckPage, {}))
    expect([...at("check-items").querySelectorAll("li")].map((one) => one.getAttribute("data-testid"))).toEqual(["check-Qəhvə", "check-Çay"])
    expect(at("check-Qəhvə-moves").getAttribute("href")).toBe(`/warehouse/reports/stock?item=${encodeURIComponent("Qəhvə")}`)
    expect(text("check-verdicts")).toContain("3 ədəd")
    expect(find("check-accounts")).toBeNull()
    await press("check-differing")
    expect(at("check-items").querySelectorAll("li")).toHaveLength(1)
    instead = (path, call) => (path === "warehouse/reports/check" && call.url.includes("date=2026-12-01") ? ok({ report: { report: "check", period: { from: null, to: "2026-12-01" }, chosen: { organization: "", warehouse: "", item: "" }, detail: false, warehouses: [], items: [], check: { ...CHECK, accounts: "90.00" } } }) : null)
    await press("check-other")
    await fill("check-day", "2026-12-01")
    await settle(20)
    expect(text("check-accounts")).toMatch(/110,00.*90,00/)
  })

  it("«Hesabatlar»: one's own reports open with this month; the books are compared, and what differs is shown", async () => {
    saved = [{ id: "s1", report: "account", name: "Tədarükçülər", authorName: "Aysel", mine: true, settings: SETTINGS({ account: "531.01" }), updatedAt: "" }]
    await show(createElement(LedgerHome))
    expect(hrefOf(at("mine-s1"))).toEqual({ page: "/accounting/reports/account", ...DECEMBER, settings: { account: "531.01" } })
    const said = words("az").erpWork.ledger
    expect(text("agrees-sides")).toContain("329,00")
    expect(text("agrees-totals")).toContain(said.totalsHoldText)
    expect(at("agrees-stock-look").getAttribute("href")).toBe("/warehouse/reports/check")
  })

  it("nothing kept yet, no cost, no warehouse: the page says what is missing and compares what it can", async () => {
    costFrom = null
    await show(createElement(LedgerHome))
    const said = words("az").erpWork.ledger
    expect(text("home-mine")).toContain(said.mineNone)
    expect(text("home-agrees")).toContain(said.costNotKept)
    expect([find("agrees-sides"), find("agrees-stock")].map(Boolean)).toEqual([true, false])
    expect(calls.some((one) => one.url.includes("/warehouse/"))).toBe(false)
  })

  it("a refusal is said in words, and the choice stays", async () => {
    instead = (path) => (path === "accounting/reports/balance" ? { status: 409, body: { code: "REPORT_TOO_LONG" } } : null)
    await showReport("balance")
    expect(text("ledger-failed")).toBe(words("az").erpNomenclature.errors.REPORT_TOO_LONG)
    instead = () => null
    await press("period-before")
    expect(find("ledger-failed")).toBeNull()
  })
})
