// @vitest-environment jsdom
/**
 * The money of the books as its people see it (ERP card 031; the owner's pictures docs/mockups/erp-money): «Pulun ayarları»
 * with the bank accounts, the terms and the articles, the two journals, the third table of the rules of accounts, and the
 * day a debt is to be paid by in a contract and in a document. What the server keeps is proved in erp-money-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "" }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { AccountRules } from "@/components/erp/account-rules"
import { AdvanceInvoicesPage } from "@/components/erp/advance-invoices"
import { ContractForm } from "@/components/erp/contract-form"
import { FileLoad } from "@/components/erp/file-load"
import { MoneyJournalPage } from "@/components/erp/money-journal"
import { MoneySettings } from "@/components/erp/money-settings"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { SUPPLIED_CASH_ITEMS } from "@/lib/erp/cash-flow-items"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { commandsOf } from "@/lib/erp/documents"
import { dayFigures } from "@/lib/erp/money-documents"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const API = "/api/v1/accounting"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
const no = (code: string, status = 409) => ({ status, body: { success: false, code } })
const LD = { id: "ld", name: "LD TEST MMC" }, SECOND = { id: "sc", name: "SC TEST MMC" }
const KAPITAL = "AZ47AIIB00000000000000004001", OWN = "AZ86AIIB00000000000000000001"

const account = (id: string, more: object = {}) => ({
  id, legalEntityId: "ld", legalEntityName: LD.name, kind: "settlement", bankName: "Kapital Bank", bankCode: "", swiftCode: "", accountNumber: KAPITAL, currency: "AZN",
  openedOn: null, closedOn: null, balance: "71340.50", used: false, trend: [], updatedAt: "2026-12-01T00:00:00.000Z", ...more,
})
const VAT = account("vat", { kind: "vat_deposit", bankName: "Dövlət Vergi Xidməti", balance: "4000.00" })
const ITEMS = SUPPLIED_CASH_ITEMS.map(([key, name, movement]) => ({ id: `supplied:${key}`, key, name, movement, used: false, updatedAt: "x" }))
/** What «Pulun ayarları» reads; the rest a case answers itself. */
const settings = ({ accounts = [account("kb"), VAT], onCards = [], legalEntities = [LD], items = ITEMS, terms = { customerDays: 0, supplierDays: 0, invoiceDays: 0 }, mayWrite = true }: {
  accounts?: unknown[]; onCards?: unknown[]; legalEntities?: unknown[]; items?: unknown[]; terms?: object; mayWrite?: boolean
} = {}, more: (call: Call) => { status?: number; body: unknown } | null = () => null) => (call: Call) => more(call)
  ?? (call.method !== "GET" ? null : call.url === `${API}/bank-accounts` ? ok({ accounts, onCards, legalEntities, mayWrite }) : call.url === `${API}/cash-flow-items` ? ok({ items, mayWrite }) : call.url === `${API}/payment-terms` ? ok({ terms, mayWrite }) : null)

const row = (id: string, kind: string, date: string, operation: string, amount: string, more: object = {}) => ({
  id, kind, number: `LD00-00000${id}`, date, state: "posted", operation, amount, purpose: "", counterpartyId: null, counterpartyName: "", paperNumber: "", paperDate: null, otherBankAccountId: null, bankAccountId: kind.startsWith("bank") ? "kb" : null, legalEntityId: "ld", legalEntityName: LD.name, ...more,
})
const BANK = {
  journal: "bank", more: false, today: "2026-12-25", total: "84320.50", mayWrite: true, legalEntities: [LD], parties: [],
  days: [dayFigures("2026-12-25", "71200", "23600", "10479.5"), dayFigures("2026-12-24", "65300", "5900", "0")],
  accounts: [account("kb", { trend: [60, 71] }), VAT, account("old", { closedOn: "2026-10-01", balance: "0.00" })],
  owed: { customer: { parties: [], total: "0.00", owed: 0 }, supplier: { parties: [], total: "0.00", owed: 0 } },
  spent: [{ id: "a", name: "Tədarükçülərə (podratçılara) ödəniş", amount: "7080.00" }, { id: "", name: "", amount: "82.40" }],
  rows: [
    row("1", "bank_in", "2026-12-25T15:20:00", "customer_payment", "23600.00", { counterpartyId: "p", counterpartyName: "Mağaza Şərq MMC", purpose: "Satış 14 üzrə", paperNumber: "318", paperDate: "2026-12-25" }),
    row("2", "bank_out", "2026-12-25T12:00:00", "tax", "3364.50"),
    row("3", "bank_out", "2026-12-25T10:00:00", "supplier_payment", "2360.00", { state: "draft", counterpartyId: "q", counterpartyName: "Kofe İdxal MMC" }),
    row("4", "bank_in", "2026-12-24T10:00:00", "customer_payment", "5900.00", { counterpartyId: "r", counterpartyName: "Kafe Nar MMC" }),
  ],
}
const CASH = {
  ...BANK, journal: "cash", total: "1240.00", accounts: [], spent: [], days: [dayFigures("2026-12-25", "880", "2360", "2000")], parties: [{ id: "r", name: "Kafe Nar MMC" }],
  rows: [row("6", "cash_out", "2026-12-25T16:00:00", "to_bank", "2000.00"), row("5", "cash_in", "2026-12-25T12:00:00", "customer_payment", "2360.00", { counterpartyId: "r", counterpartyName: "Kafe Nar MMC" })],
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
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
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const choose = async (id: string, value: string) => { const el = at<HTMLSelectElement>(id); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })) }); await settle(5) }
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const heads = () => [...container.querySelectorAll("th[data-column]")].map((th) => th.textContent)
const sheet = () => window.localStorage.setItem("ld-erp-look", "sheet")

describe("«Pulun ayarları»", () => {
  it.each(["az", "ru", "en"])("u1-A-60: our bank accounts as cards, in %s", async (locale) => {
    const w = words(locale).erpWork.money.accounts
    respond = settings({ accounts: [account("kb"), VAT, account("usd", { currency: "USD" }), account("old", { closedOn: "2026-10-01" }), account("nobody", { legalEntityId: null, legalEntityName: "" })] })
    await show(createElement(MoneySettings), locale)
    expect(text("account-kb")).toContain("Kapital Bank")
    expect(text("account-kb")).toContain("AZ··4001 · AZN")
    expect(text("account-kb")).toContain(w.kinds.settlement)
    // The deposit account of VAT is called what it is, not by its bank.
    expect(text("account-vat")).toContain(w.vatDeposit)
    expect(text("account-vat")).toContain(w.onlyVat)
    expect(text("account-usd")).toContain(w.otherCurrency.replace("{currency}", "USD"))
    expect(text("account-nobody")).toContain(w.whose)
    expect(at("accounts-file").getAttribute("href")).toBe("/warehouse/file-load?catalog=bankAccounts")
  })

  it("u1-A-60: «Cədvəl» shows the program's columns", async () => {
    sheet()
    respond = settings()
    await show(createElement(MoneySettings), "ru")
    expect([...at("accounts-table").querySelectorAll("th")].map((th) => th.textContent).slice(0, 7)).toEqual(["Номер счета", "Банк", "Вид счета", "Валюта счета", "Организация", "Дата открытия", "Дата закрытия"])
    expect(text("account-row-kb")).toContain(KAPITAL)
  })

  it("u1-A-60: a company without an account is asked for one; the account of the organization's card is taken with one press", async () => {
    respond = settings({ accounts: [] })
    await show(createElement(MoneySettings))
    expect(text("accounts-empty")).toContain("Bank hesabı hələ yoxdur")
    respond = settings({ accounts: [], onCards: [{ legalEntityId: "ld", legalEntityName: LD.name, bankName: "Paşa Bank", accountNumber: OWN }] }, (call) => (call.method === "POST" ? ok({ account: account("new") }, 201) : null))
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(MoneySettings))
    expect(find("accounts-empty")).toBeNull()
    await press("account-take")
    expect([at<HTMLInputElement>("account-accountNumber").value, at<HTMLInputElement>("account-bankName").value]).toEqual([OWN, "Paşa Bank"])
    await press("account-kind-vat_deposit")
    expect(text("account-vat-means")).toContain("223.01")
    await act(async () => at("account-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await settle(5)
    expect(sent()).toMatchObject({ url: `${API}/bank-accounts`, body: { legalEntityId: "ld", kind: "vat_deposit", bankName: "Paşa Bank", accountNumber: OWN, openedOn: null, closedOn: null } })
  })

  it("u1-A-61: what is wrong stands at its field; whose the account is is asked only of a company with several organizations", async () => {
    const submit = async () => { await act(async () => at("account-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); await settle(5) }
    respond = settings({ legalEntities: [LD, SECOND] }, (call) => (call.method === "POST" ? no("BANK_ACCOUNT_EXISTS") : call.method === "PATCH" ? no("BANK_ACCOUNT_USED") : null))
    await show(createElement(MoneySettings))
    await press("account-add")
    await submit()
    expect(text("problem-legalEntityId")).toBe("Təşkilatı seçin")
    await press("account-entity-ld")
    expect(text("problem-bankName")).toBe("Bankın adını yazın")
    await type("account-bankName", "Kapital Bank")
    expect(text("problem-accountNumber")).toBe("Hesabın nömrəsini yazın")
    await type("account-accountNumber", "AZ00AIIB00000000000000004001")
    expect(text("problem-accountNumber")).toContain("Nömrə düz deyil")
    await type("account-accountNumber", KAPITAL)
    expect(find("problem-accountNumber")).toBeNull()
    await type("account-openedOn", "2026-05-02")
    await type("account-closedOn", "2026-05-01")
    expect(text("problem-closedOn")).toContain("açılmazdan əvvəl")
    expect(sent()).toBeUndefined()
    await type("account-closedOn", "")
    await submit()
    // The server knows what the screen does not: the number is there already.
    expect(text("problem-accountNumber")).toBe("Bu hesab siyahıda artıq var")
    await press("account-cancel")
    await press("account-edit-kb")
    await press("account-entity-sc")
    await submit()
    expect(sent("PATCH")).toMatchObject({ url: `${API}/bank-accounts/kb`, body: { legalEntityId: "sc", updatedAt: "2026-12-01T00:00:00.000Z" } })
    expect(text("problem-legalEntityId")).toContain("təşkilat dəyişmir")
  })

  it("u1-A-27: the two terms, with an example that counts itself; the button stands only when something changed", async () => {
    respond = settings({}, (call) => (call.method === "PUT" ? ok({ terms: call.body }) : null))
    await show(createElement(MoneySettings))
    expect(text("terms-example")).toContain("0 gün — alıcı 20 dekabr tarixinə qədər")
    expect(find("terms-save")).toBeNull()
    await type("terms-customerDays", "30")
    expect(text("terms-example")).toContain("30 gün — alıcı 19 yanvar")
    await type("terms-supplierDays", "on")
    expect(text("problem-supplierDays")).toContain("tam rəqəm")
    expect(at<HTMLButtonElement>("terms-save").disabled).toBe(true)
    await type("terms-supplierDays", "10")
    await act(async () => at("payment-terms").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await settle(5)
    expect(sent("PUT")!.body).toEqual({ customerDays: 30, supplierDays: 10, invoiceDays: 0 })
    expect(find("terms-save")).toBeNull()
    // The third number of the program stands in its own table.
    expect(find("terms-invoiceDays")).toBeNull()
  })

  it("u1-A-63: the articles — the everyday ones first, all 22 with a press; the supplied ones have no «Sil»", async () => {
    respond = settings({ items: [...ITEMS, { id: "own", key: "", name: "Ofis icarəsi", movement: "other_out", used: false, updatedAt: "x" }] }, (call) => (call.method === "DELETE" ? no("CASH_ITEM_USED") : call.method === "POST" ? no("CASH_ITEM_EXISTS") : null))
    await show(createElement(MoneySettings))
    const shown = () => container.querySelectorAll('[data-testid="cash-items"] li').length
    expect([shown(), text("articles-count")]).toEqual([5, "23 maddə"])
    expect(text("article-supplied:own_transfer")).toContain("öz hesablarımız")
    await press("articles-all")
    expect(shown()).toBe(23)
    expect([find("article-delete-supplied:own_transfer"), find("article-delete-own") === null]).toEqual([null, false])
    await press("article-delete-own")
    expect(find("articles-failed")).not.toBeNull()
    await press("article-add")
    await type("article-name", "Ofis icarəsi")
    await act(async () => at("article-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await settle(5)
    expect(text("problem-article")).toBe("Bu adla maddə artıq var")
  })

  it("who only looks is offered nothing to change", async () => {
    respond = settings({ mayWrite: false })
    await show(createElement(MoneySettings))
    expect(["account-add", "accounts-file", "account-edit-kb", "terms-save", "article-add"].filter((id) => find(id))).toEqual([])
    expect(find("terms-customerDays")).toBeNull()
  })
})

describe("the two journals", () => {
  const journals = (call: Call) => (call.url.startsWith(`${API}/money/bank`) ? ok(BANK) : call.url.startsWith(`${API}/money/cash`) ? ok(CASH) : null)

  it("u3-D-02: the bank — what is on the accounts, the day in four figures, the payments under it", async () => {
    respond = journals
    await show(createElement(MoneyJournalPage, { journal: "bank" }))
    expect(text("money-total")!.replace(/\s/g, " ")).toBe("84 320,50 ₼")
    // A closed account with nothing on it is not among the cards.
    expect([find("money-account-kb") !== null, find("money-account-vat") !== null, find("money-account-old")]).toEqual([true, true, null])
    const figures = (id: string) => at(`day-${id}`).querySelector("b")!.textContent!.replace(/\s/g, " ")
    expect(["start", "came", "went", "end"].map(figures)).toEqual(["71 200,00", "23 600,00", "10 479,50", "84 320,50"])
    expect(text("money-day-2026-12-24")!.replace(/\s/g, " ")).toContain("Günün sonu 71 200,00 ₼")
    expect(text("money-row-1")!.replace(/\s/g, " ")).toContain("+23 600,00 ₼")
    expect(text("money-row-2")!.replace(/\s/g, " ")).toContain("Verginin ödənişi")
    expect(text("money-row-3")).toContain("qaralama")
    expect(text("money-spent")).toContain("Maddəsi yazılmayıb")
    await press("show-out")
    expect([find("money-row-1"), find("money-row-2") !== null]).toEqual([null, true])
    // An account pressed is asked for alone; pressed again, all of them.
    await press("money-account-kb")
    expect(calls.at(-1)!.url).toBe(`${API}/money/bank?account=kb`)
    expect(at("money-account-kb").getAttribute("aria-pressed")).toBe("true")
    await press("money-account-kb")
    expect(calls.at(-1)!.url).toBe(`${API}/money/bank`)
  })

  it("u3-D-02: «Cədvəl» of the bank — the program's columns, its filters and the totals of the day", async () => {
    sheet()
    respond = journals
    await show(createElement(MoneyJournalPage, { journal: "bank" }), "ru")
    expect(container.querySelector("h1")!.textContent).toBe("Банковские выписки")
    expect(heads()).toEqual(["Дата", "Поступление", "Списание", "Назначение платежа", "Контрагент", "Вид операции", "Вх. номер", "Вх. дата", "Банковский счёт"])
    const cells = [...at("sheet-row-1").querySelectorAll("td")].map((td) => td.textContent!.replace(/\s/g, " "))
    expect(cells.slice(0, 8)).toEqual(["25.12.2026 15:20:00", "23 600,00", "", "Satış 14 üzrə", "Mağaza Şərq MMC", "Оплата от покупателя", "318", "25.12.2026"])
    expect(cells[8]).toContain("Kapital Bank")
    expect(["start", "came", "went", "end"].map((key) => text(`total-${key}`)!.replace(/\s/g, " "))).toEqual(["71 200,00", "23 600,00", "10 479,50", "84 320,50"])
    await choose("filter-account", "vat")
    await type("filter-day", "2026-12-24")
    expect(calls.at(-1)!.url).toBe(`${API}/money/bank?account=vat&day=2026-12-24`)
  })

  it("u3-D-03: the cash desk — receipts and payments with their own numbers, chosen by who took or gave", async () => {
    sheet()
    respond = journals
    await show(createElement(MoneyJournalPage, { journal: "cash" }), "ru")
    expect(container.querySelector("h1")!.textContent).toBe("Кассовые документы")
    expect(heads()).toEqual(["Дата", "Номер", "Приход", "Расход", "Валюта", "Контрагент", "Вид операции"])
    expect([...at("sheet-row-6").querySelectorAll("td")].map((td) => td.textContent!.replace(/\s/g, " ")).slice(1, 5)).toEqual(["LD00-000006", "", "2 000,00", "AZN"])
    await choose("filter-party", "r")
    expect(calls.at(-1)!.url).toBe(`${API}/money/cash?counterparty=r`)
  })

  it.each(["az", "ru", "en"])("u3-D-01: an empty journal says what will stand in it, in %s", async (locale) => {
    const w = words(locale).erpWork.money.journal
    respond = (call) => (call.url.startsWith(`${API}/money/`) ? ok({ ...(call.url.includes("/cash") ? CASH : BANK), rows: [], accounts: [], spent: [], days: [], total: "0.00" }) : null)
    await show(createElement(MoneyJournalPage, { journal: "bank" }), locale)
    expect(text("money-empty")).toContain(w.bank.empty)
    expect(at("money-no-accounts").querySelector("a")!.getAttribute("href")).toBe("/accounting/settings/money")
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(MoneyJournalPage, { journal: "cash" }), locale)
    expect(text("money-empty")).toContain(w.cash.empty)
  })
})

describe("where the money stands and when a debt is to be paid", () => {
  it("u1-A-60a: the third table of the rules — each bank account and the cash desk with its account; another is chosen as in the other tables", async () => {
    const accounts = parseSupply(CHART_SUPPLY).map((one) => ({ ...one, id: one.code, supplied: true }))
    const books = { editions: [], accounts, legalEntities: [LD], today: "2026-12-25", mayWrite: true, places: [{ id: "kb", bankName: "Kapital Bank", accountNumber: KAPITAL, vat: false }, { id: "vat", bankName: "DVX", accountNumber: OWN, vat: true }] }
    nav.query = "table=money"
    respond = (call) => (call.url.startsWith(`${API}/account-rules/affected`) ? ok({ count: 0, from: null, to: null, days: [], documents: [] }) : call.url === `${API}/account-rules` ? ok(books) : null)
    await show(createElement(AccountRules))
    expect(["kb", "vat", "cash"].map((id) => text(`code-money-${id}`))).toEqual(["223.01", "223.01", "221.01"])
    expect(text("rule-money-vat")).toContain("ƏDV depozit hesabı")
    await press("change-money-vat")
    await press("rule-all")
    await press("choice-224.04.1")
    await press("since-today")
    await press("rule-save")
    expect(sent()!.body).toEqual({ role: "money", groupKey: "vat", legalEntityId: "", validFrom: "2026-12-25", accountCode: "224.04.1" })
  })

  it("u1-A-28a: «Ödəniş müddəti təyin edilib» of a contract opens its days", async () => {
    respond = (call) => (call.method === "POST" ? ok({ contract: { id: "c1" } }, 201) : null)
    await show(createElement(ContractForm, { contract: null, start: { kind: "customer", party: { id: "p", name: "Mağaza Şərq MMC" } }, legalEntities: [LD], organization: "ld", onSaved: () => {}, onClose: () => {} } as never))
    expect(find("contract-dueDays")).toBeNull()
    await press("contract-dueSet")
    await type("contract-number", "14")
    await type("contract-dueDays", "on")
    const submit = async () => { await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); await settle(5) }
    await submit()
    expect([find("problem-dueDays") === null, sent()]).toEqual([false, undefined])
    await type("contract-dueDays", "45")
    await submit()
    expect(sent()!.body).toMatchObject({ kind: "customer", number: "14", dueSet: true, dueDays: 45 })
  })

  const DAY = "2026-12-23"
  const receipt = (more: object = {}) => ({
    id: "d1", kind: "receipt", legalEntityId: "ld", legalEntityName: LD.name, number: "LD00-000037", date: `${DAY}T11:08:00`, state: "draft", priceMode: "on_top", comment: "", authorName: "admin", totals: { amount: "284.00", vat: "51.12", total: "335.12" }, operation: "goods",
    counterpartyId: "supplier", counterpartyName: "Kofe İdxal MMC", contractId: "c1", contractName: "Müqavilə 8", warehouseId: "main", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "", incomingNumber: "", incomingDate: null,
    lines: [{ lineNo: 1, itemId: "bean", itemName: "Qəhvə", unit: "ədəd", quantity: "20.000", price: "14.20", amount: "284.00", vatRate: "18", vat: "51.1200", total: "335.12" }],
    commands: commandsOf("draft", "receipt"), basedOn: [], dueDate: "2027-01-02", dueByHand: false, dueDays: 10, advanceMode: "auto", advances: [], updatedAt: "2026-12-23T07:08:00.000Z", ...more,
  })
  const W = "/api/v1/warehouse"
  const around = (document: object, contract: object = {}, advances: object[] = []) => (call: Call) => {
    if (call.method !== "GET") return ok({ document })
    if (call.url.startsWith(`${W}/documents/receipt/advances?`)) return ok({ advances })
    if (call.url === `${W}/warehouses`) return ok({ warehouses: [{ id: "main", name: "Əsas anbar", responsible: null }], mainId: "main", mayWrite: true })
    if (call.url.startsWith(`${W}/contracts?`)) return ok({ contracts: [{ id: "c1", kind: "supplier", legalEntityId: "ld", legalEntityName: LD.name, counterpartyId: "supplier", counterpartyName: "", number: "8", date: null, name: "Müqavilə 8", validTo: null, closed: false, signed: true, without: false, dueSet: false, dueDays: 0, updatedAt: "x", ...contract }], mayWrite: true })
    if (call.url === `${W}/documents/receipt/d1`) return ok({ document, legalEntities: [LD], mayWrite: true })
    return null
  }

  it("u1-A-28: the accountant's sheet — «Hesablaşmalar» opens a window with the day and the accounts; the day goes with the date until it is named", async () => {
    sheet()
    respond = around(receipt())
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }), "ru")
    expect(text("document-settlement")).toContain("02.01.2027")
    expect(text("document-settlement")).toContain("531.01")
    await press("document-settlement")
    const window = () => document.querySelector('[data-testid="settlement-window"]')!
    const field = (id: string) => window().querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!
    expect([field("document-due").value, field("settlement-debt").value, field("settlement-offset").value, field("settlement-offset").disabled]).toEqual(["2027-01-02", "531.01", "auto", false])
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field("document-due"), "2027-02-15"); field("document-due").dispatchEvent(new Event("input", { bubbles: true })) })
    await settle(5)
    expect(text("document-settlement")).toContain("15.02.2027")
    // Back to the usual day with one press.
    await act(async () => field("due-usual").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })))
    await settle(5)
    expect(text("document-settlement")).toContain("02.01.2027")
  })

  const AHEAD = [{ left: "200.00", document: { id: "p9", kind: "bank_out", number: "LD00-000009", date: "2026-12-05T10:00:00" } }, { left: "590.00", document: { id: "p12", kind: "bank_out", number: "LD00-000012", date: "2026-12-12T10:00:00" } }]
  const spaced = (id: string) => text(id).replace(/\s/g, " ")

  it("u3-R-02: the steps say what an invoice takes of the money ahead; a person names the payments, or takes none", async () => {
    respond = around(receipt(), {}, AHEAD)
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }), "ru")
    expect(calls.some((call) => call.url === `${W}/documents/receipt/advances?organization=ld&counterparty=supplier&contract=c1&date=2026-12-23T11%3A08%3A00&document=d1`)).toBe(true)
    expect([spaced("advance-says"), spaced("advance-rest")]).toEqual(["Возьмём из аванса 335,12 ₼", "Аванс закрывает накладную полностью"])
    await press("advance-change")
    expect([spaced("advance-takes-p9"), spaced("advance-takes-p12")]).toEqual(["200,00 ₼", "135,12 ₼"])
    await press("advance-none")
    expect(spaced("advance-says")).toBe("Из аванса ничего не возьмём")
    await press("advance-auto")
    // Chosen by hand it begins with the same sums, and says when there is not so much.
    await press("advance-document")
    expect([at<HTMLInputElement>("advance-sum-p9").value, at<HTMLInputElement>("advance-sum-p12").value]).toEqual(["200,00", "135,12"])
    await type("advance-sum-p9", "300")
    expect(spaced("advance-list")).toContain("Здесь есть только 200,00 ₼")
    await type("advance-sum-p9", "100")
    await type("advance-sum-p12", "")
    expect([spaced("advance-says"), spaced("advance-rest")]).toEqual(["Возьмём из аванса 100,00 ₼", "Останется заплатить: 235,12 ₼"])
    await press("step-draft")
    expect(sent("PATCH")!.body).toMatchObject({ advanceMode: "document", advances: [{ documentId: "p9", amount: "100" }] })
  })

  it("u3-R-02: no money ahead — not a word of it; whoever takes none is still told so", async () => {
    respond = around(receipt())
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }))
    expect(find("fact-advance")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = around(receipt({ advanceMode: "none" }))
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }))
    expect(text("advance-says")).toBe(words("az").erpWork.advance.takesNone)
  })

  it("u3-R-03: a posted invoice says what it took and leads to the payment", async () => {
    respond = around(receipt({ state: "posted", commands: commandsOf("posted", "receipt"), advances: [{ documentId: "p9", amount: "200.00", vat: "0.00", document: AHEAD[0].document }] }))
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }), "ru")
    expect(spaced("advance-taken")).toBe("Из нашего аванса взято 200,00 ₼Останется заплатить: 135,12 ₼Платёж 9, 5 декабря200,00 ₼")
    expect(at("advance-taken").querySelector("a")!.getAttribute("href")).toBe("/accounting/bank/out/p9")
  })

  it("u3-S-06b: the advances of the month, a tag where the payment has charged its VAT already, and one press for the documents", async () => {
    const row = (id: string, more: object = {}) => ({ payment: { id, kind: "bank_in", number: "LD00-000041", date: "2026-12-04T10:00:00" }, counterpartyId: "serq", counterpartyName: "Mağaza Şərq MMC", contractId: "c", contractName: "14", amount: "950.14", vatRate: "18", vat: "125.75", charged: false, document: null, ...more })
    const answer = { from: "2026-12-01", to: "2026-12-31", legalEntityId: "ld", legalEntities: [LD], mayWrite: true, total: "1900.28", vat: "251.50", rows: [row("p1", { charged: true }), row("p2", { document: { id: "x3", number: "LD00-000003" } })] }
    respond = (call) => (call.url.startsWith(`${API}/advance-invoices`) ? ok(call.method === "POST" ? { made: 1 } : answer) : null)
    await show(createElement(AdvanceInvoicesPage), "ru")
    expect([find("advance-charged-p1") !== null, find("advance-charged-p2"), find("advance-twice") !== null, spaced("advance-sums")]).toEqual([true, null, true, "Авансы 1 900,28 ₼, НДС 251,50 ₼"])
    expect(text("advance-make")).toBe("Сделать 1 счёт-фактуру")
    await press("advance-make")
    expect([sent()!.body, text("advance-invoices-made")]).toEqual([{ from: "2026-12-01", to: "2026-12-31", organization: "ld" }, "Готов 1 счёт-фактура"])
    await press("advance-drop-p2")
    expect(sent("DELETE")!.url).toBe(`${API}/advance-invoices/x3`)
    // The accountant's own form has the columns of the program.
    await act(async () => root.unmount())
    root = createRoot(container)
    sheet()
    await show(createElement(AdvanceInvoicesPage), "ru")
    expect([...at("advance-table").querySelectorAll("th")].map((one) => one.textContent)).toEqual(["Контрагент", "Договор", "Сумма", "% НДС", "НДС", "Документ-основание", "Счёт-фактура", "Дата"])
    expect(text("advance-make")).toBe("Выполнить")
  })

  it("u1-A-28a: the days of the contract stand over the general ones, and the sheet says them", async () => {
    sheet()
    respond = around(receipt({ dueDate: "2027-02-06" }), { dueSet: true, dueDays: 45 })
    await show(createElement(StockDocumentPage, { kind: "receipt", id: "d1" }))
    expect(text("document-settlement")).toContain("06.02.2027")
  })
})

it("u1-A-64#031: «Bank hesabları» opens in the load with its blank, and leads to the list", async () => {
  nav.query = "catalog=bankAccounts"
  await show(createElement(FileLoad))
  await press("load-next")
  expect(text("blank-columns")).toContain("Hesabın nömrəsi")
  expect(text("blank-columns")).toContain("Hesab növü")
})
