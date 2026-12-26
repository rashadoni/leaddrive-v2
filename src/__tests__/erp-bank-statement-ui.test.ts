// @vitest-environment jsdom
/**
 * «Bank çıxarışı» as the accountant sees it (ERP card 034a; rules D-37a–D-37g; the owner's pictures docs/mockups/erp-statement): the file is
 * dropped, the ready payments are written by one button, the others ask one question each. What the server offers and
 * writes is proved in erp-bank-statement-postgres.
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

import { BankStatementPage } from "@/components/erp/bank-statement"
import { MoneyJournalPage } from "@/components/erp/money-journal"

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
    const call = { method: init?.method ?? "GET", url, body: init?.body instanceof FormData ? Object.fromEntries(init.body) : init?.body ? JSON.parse(String(init.body)) : null }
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
const choose = async (id: string, value: string) => { const el = at<HTMLSelectElement>(id); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })) }); await settle(5) }
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const sheet = () => window.localStorage.setItem("ld-erp-look", "sheet")

const plain = (id: string) => text(id)!.replace(/\u00a0/g, " ")
const document_ = (id: string, kind: string, no: string, day: string) => ({ id, kind, number: `LD00-0000${no}`, date: `${day}T10:00:00`, incomingNumber: "", dueDate: day })
const invoice = (id: string, no: string, day: string, left: string) => ({ documentId: id, contractId: "c1", left, document: document_(id, "sale", no, day) })
const offer = (operation: string, name: string, more: object = {}) => ({ operation, counterpartyId: name ? `p-${name}` : null, counterpartyName: name, by: "name", otherBankAccountId: null, aim: null, documentIds: [], lines: [], invoices: [], contracts: [], ask: null, ...more })
const line = (id: string, direction: "in" | "out", amount: string, said: string, offered: object | null, more: object = {}) => ({ id, bankAccountId: "kb", day: "2026-12-24", direction, amount, reference: id, said, state: "offer", payment: null, offer: offered, ...more })
const pays = (amount: string, settlementDocumentId: string | null) => ({ contractId: "c1", amount, repay: settlementDocumentId ? "document" : "auto", settlementDocumentId })
const LINES = [
  line("1", "in", "23600.00", "MAGAZA SERQ, NT00-000014", offer("customer_payment", "Mağaza Şərq MMC", { aim: "named", documentIds: ["s14"], lines: [pays("23600.00", "s14")], invoices: [invoice("s14", "14", "2026-12-10", "23600.00")] })),
  line("2", "in", "4720.00", "Kafe Nar, odenis", offer("customer_payment", "Kafe Nar MMC", { aim: "named", documentIds: ["s12"], lines: [pays("4720.00", "s12")], invoices: [invoice("s12", "12", "2026-12-08", "5900.00"), invoice("s16", "16", "2026-12-20", "1180.00")] })),
  line("4", "out", "4.50", "Xidmet haqqi", offer("bank_fee", "Kapital Bank ASC")),
  line("5", "in", "1250.00", "MEMMEDOV ELVIN, odenis", offer("customer_payment", "", { ask: "who" })),
  line("6", "in", "3540.00", "Market Bravo, odenis", offer("customer_payment", "Market Bravo MMC", { aim: "several", ask: "which", invoices: [invoice("s9", "09", "2026-12-03", "3540.00"), invoice("s13", "13", "2026-12-09", "3540.00"), invoice("s11", "11", "2026-12-05", "100.00")] })),
  line("7", "out", "1000.00", "ABB hesabina kocurme", offer("own_transfer", "", { otherBankAccountId: "abb" }), { state: "same", payment: { id: "h47", kind: "bank_out", number: "LD00-000047", date: "2026-12-24T15:00:00", state: "posted", operation: "own_transfer", counterpartyName: "" } }),
]
const ACCOUNTS = [{ id: "kb", bankName: "Kapital Bank", accountNumber: "AZ47AIIB00000000000000004001", legalEntityName: "", days: ["2026-12-23", "2026-12-24"] }, { id: "abb", bankName: "ABB", accountNumber: "AZ10IBAZ0000000000000092", legalEntityName: "", days: [] }]
const VIEW = {
  now: "2026-12-25T10:00:00", mayWrite: true, split: false, more: 0, accounts: ACCOUNTS, lines: LINES as object[],
  statement: { id: "st", bankAccountId: "kb", bankName: "Kapital Bank", accountNumber: ACCOUNTS[0].accountNumber, from: "2026-12-24", to: "2026-12-24", check: { opening: "55825.00", came: "33110.00", went: "1004.50", closing: "87930.50", books: "55825.00", waiting: "32105.50", differs: "0.00" } },
}
const PARTIES = { parties: [{ id: "elvin", name: "Məmmədov Elvin", debt: "1250.00", due: null, advance: "0.00" }], total: "1250.00", owed: 1 }
const page = (view: object = VIEW, more: (call: Call) => { status?: number; body: unknown } | null = () => null) => (call: Call) => more(call)
  ?? (call.method === "GET" && call.url.startsWith(`${API}/payments/parties`) ? ok(PARTIES) : call.method === "GET" && /\/statements(\?|$)/.test(call.url) ? ok(view) : null)
const EMPTY = { ...VIEW, lines: [], statement: null }
async function drop(name = "kapital.xlsx") {
  const event = new Event("drop", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "dataTransfer", { value: { files: [new File(["x"], name)] } })
  await act(async () => at("statement-drop").dispatchEvent(event))
  await settle(5)
  await settle(5)
}

describe("«Bank çıxarışı»", () => {
  it.each(["az", "ru", "en"])("u3-D-37a: the page says where to take the file and which days the bank has told about, in %s", async (locale) => {
    const w = words(locale).erpWork.statement
    respond = page(EMPTY)
    await show(createElement(BankStatementPage), locale)
    expect([text("statement-choose"), at("statement-drop").textContent]).toEqual([w.choose, expect.stringContaining(w.formats)])
    const days = [...at("statement-days").querySelectorAll("[data-day]")].map((one) => [one.getAttribute("data-day"), one.getAttribute("data-how")])
    // The last eight days of each account: loaded, a day off, and the ones that wait for a file.
    expect([days.length, days[0], days[6], days[7], days[14]]).toEqual([16, ["2026-12-18", "waits"], ["2026-12-24", "loaded"], ["2026-12-25", "waits"], ["2026-12-24", "waits"]])
    expect(days.filter(([, how]) => how === "rest").map(([day]) => day)).toEqual(["2026-12-19", "2026-12-20", "2026-12-19", "2026-12-20"])
  })

  it("u3-D-37a: a dropped file is loaded; whose it is and which column is the sum are asked once, about the same file", async () => {
    const answers = [
      ok({ kind: "account" }), ok({ kind: "columns", bankAccountId: "abb", shape: { header: ["Gün", "Pul", ""], sample: [["24.12.2026", "10,00", "x"]], guess: { date: 0 } } }),
      ok({ kind: "imported", statementId: "st", lines: 6, added: 6 }, 201),
    ]
    let loaded = false
    respond = (call) => {
      if (call.method === "POST" && call.url === `${API}/statements`) { const next = answers.shift()!; loaded = !answers.length; return next }
      return page(loaded ? VIEW : EMPTY)(call)
    }
    await show(createElement(BankStatementPage), "ru")
    await drop()
    expect(text("statement-ask-account")).toContain("kapital.xlsx")
    await press("statement-account-abb")
    expect((sent()!.body as { account: string }).account).toBe("abb")
    await press("statement-read")
    expect(text("statement-problem")).toBe(words("ru").erpWork.statement.columnsNeed)
    await choose("statement-column-1", "amount")
    await press("statement-read")
    expect(JSON.parse((sent()!.body as { columns: string }).columns)).toEqual({ date: 0, amount: 1 })
    expect([plain("statement-loaded"), find("statement-ready") !== null]).toEqual(["Файл прочитан: движений 6, новых 6", true])
  })

  it("u3-D-37a: a file that is not taken says why in words", async () => {
    let answer: { status?: number; body: unknown } = { status: 400, body: { success: false, code: "FILE_PDF" } }
    respond = page(EMPTY, (call) => (call.method === "POST" ? answer : null))
    await show(createElement(BankStatementPage), "ru")
    await drop("cixaris.pdf")
    expect(text("statement-problem")).toBe(words("ru").erpWork.statement.problems.FILE_PDF)
    answer = { status: 409, body: { success: false, code: "STATEMENT_OTHER_ACCOUNT", account: "AZ99OTHER" } }
    await drop()
    expect(text("statement-problem")).toContain("AZ99OTHER")
  })

  it("u3-D-37g: the ready payments are written by one button, after a person has said the VAT; a refusal stands at its line", async () => {
    let done = false
    respond = page(VIEW, (call) => {
      if (call.method === "POST") { done = true; return ok({ results: [{ lineId: "1", payment: { id: "x", kind: "bank_in", number: "LD00-000051" } }, { lineId: "2", payment: null, code: "STATEMENT_LINE_TAKEN" }] }) }
      return done && /\/statements$/.test(call.url) ? ok({ ...VIEW, lines: [{ ...LINES[0], state: "done", offer: null, payment: { id: "x", kind: "bank_in", number: "LD00-000051", date: "2026-12-24T23:59:00", state: "posted", operation: "customer_payment", counterpartyName: "Mağaza Şərq MMC" } }, ...LINES.slice(1)] }) : null
    })
    await show(createElement(BankStatementPage), "ru")
    expect([plain("shelf-ready"), plain("shelf-questions"), plain("shelf-done")].map((one) => one.slice(-1))).toEqual(["3", "3", "0"])
    expect([plain("what-1"), plain("what-2"), plain("what-4"), text("statement-write")]).toEqual(["Продажа 14, 10 декабря: долг закроется полностью", "Продажа 12, 8 декабря: останется 1 180,00 ₼", "Комиссия банка", "Записать 3 платежа"])
    // Nothing is chosen for the accountant (rule D-27): without the VAT the button asks and sends nothing.
    await press("statement-write")
    expect([find("statement-vat-missing") !== null, calls.some((one) => one.method === "POST")]).toEqual([true, false])
    await press("all-vat18")
    expect([find("statement-vat-missing"), text("vat-of-1"), text("vat-of-4")]).toEqual([null, "С НДС 18 %", "без НДС"])
    await press("take-4")
    expect(text("statement-write")).toBe("Записать 2 платежа")
    await press("statement-write")
    expect(sent()!.body).toEqual({ lines: [
      { lineId: "1", operation: "customer_payment", counterpartyId: "p-Mağaza Şərq MMC", otherBankAccountId: null, vatKind: "vat18", vatDue: false, lines: [pays("23600.00", "s14")] },
      { lineId: "2", operation: "customer_payment", counterpartyId: "p-Kafe Nar MMC", otherBankAccountId: null, vatKind: "vat18", vatDue: false, lines: [pays("4720.00", "s12")] },
    ] })
    expect([text("statement-written"), text("refused-2"), find("line-1"), plain("shelf-done").slice(-1)]).toEqual(["В учёт записан 1 платёж", words("ru").accountingSettings.errors.STATEMENT_LINE_TAKEN, null, "1"])
  })

  it("u3-D-37v: each line may have its own VAT and another invoice; what is over the invoice is an advance", async () => {
    respond = page({ ...VIEW, split: true }, (call) => (call.method === "POST" ? ok({ results: [] }) : null))
    await show(createElement(BankStatementPage), "ru")
    await press("statement-vat-due")
    await press("all-each")
    await press("take-1")
    await press("take-4")
    await press("statement-write")
    expect(text("statement-vat-missing")).toBe(words("ru").erpWork.statement.vatMissingEach)
    await press("vat-2-vat0")
    await press("change-2")
    await press("which-2-s16")
    expect(plain("what-2")).toBe("Продажа 16, 20 декабря: долг закроется полностью Остальное аванс: 3 540,00 ₼")
    await press("statement-write")
    expect((sent()!.body as { lines: object[] }).lines).toEqual([expect.objectContaining({ lineId: "2", vatKind: "vat0", vatDue: true, lines: [{ contractId: "c1", amount: "1180.00", repay: "document", settlementDocumentId: "s16" }, { contractId: "c1", amount: "3540.00", repay: "none", settlementDocumentId: null }] })])
    expect(at("whole-2").getAttribute("href")).toBe("/accounting/bank/in/new?line=2")
  })

  it("u3-D-37v: a line the program does not know asks one question, and answered it is ready", async () => {
    respond = page(VIEW, (call) => (call.url.startsWith(`${API}/statements/lines/5`) ? ok({ offer: offer("customer_payment", "Məmmədov Elvin", { aim: "oldest", lines: [pays("1250.00", null)], invoices: [invoice("s20", "20", "2026-12-20", "1250.00")] }) }) : null))
    await show(createElement(BankStatementPage), "ru")
    expect([at("question-5").getAttribute("data-ask"), at("question-6").getAttribute("data-ask")]).toEqual(["who", "which"])
    await settle(10)
    await press("who-5-elvin")
    expect([find("question-5"), plain("what-5")]).toEqual([null, "С самого старого долга"])
    // Of the invoices only the ones with this very sum are asked about.
    expect([find("which-6-s9") !== null, find("which-6-s13") !== null, find("which-6-s11")]).toEqual([true, true, null])
    await press("which-6-s13")
    expect([find("statement-questions"), plain("what-6")]).toEqual([null, "Продажа 13, 9 декабря: долг закроется полностью"])
  })

  it("u3-D-37v: nobody in the list is the one — a card is opened for the name the bank writes, and its fee asks which bank", async () => {
    const fee = line("9", "out", "2.50", "Kapital Bank ASC, Bank xidmət haqqı", offer("bank_fee", "", { ask: "who" }), { party: "Kapital Bank ASC" })
    respond = page({ ...VIEW, mayAdd: true, lines: [fee, { ...LINES[3] as object, party: "Məmmədov Elvin" }] }, (call) => (call.method === "POST" ? ok({ offer: offer("bank_fee", "Kapital Bank ASC") }, 201) : null))
    await show(createElement(BankStatementPage), "ru")
    if (!find("question-9")) await press("shelf-questions")
    await settle(10)
    expect([plain("question-9").includes("Комиссия банка: какому банку?"), plain("who-new-9")]).toEqual([true, "Завести карточку «Kapital Bank ASC»"])
    // Of the one who is in the list no second card is offered.
    expect(find("who-new-5")).toBeNull()
    await press("who-new-9")
    expect(sent()).toMatchObject({ url: `${API}/statements/lines/9`, body: { name: "Kapital Bank ASC" } })
    expect(find("question-9")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = page({ ...VIEW, mayAdd: false, lines: [fee] })
    await show(createElement(BankStatementPage), "ru")
    if (!find("question-9")) await press("shelf-questions")
    await settle(10)
    expect(find("who-new-9")).toBeNull()
  })

  it("u3-D-37b: a payment typed by hand is offered to be tied, and «Нет, другой» makes the line a payment of its own", async () => {
    let tied = false
    respond = page(VIEW, (call) => {
      if (call.method === "PATCH") { tied = true; return ok({ tied: true }) }
      return tied && /\/statements$/.test(call.url) ? ok({ ...VIEW, lines: LINES.slice(0, 5) }) : null
    })
    await show(createElement(BankStatementPage), "ru")
    expect(text("same-7")).toContain("Платёж 47, 24 декабря")
    await press("other-7")
    expect([find("same-7"), plain("what-7")]).toEqual([null, "Перевод на свой счёт: ABB, AZ··0092"])
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(BankStatementPage), "ru")
    await press("tie-7")
    expect([sent("PATCH")!.url, sent("PATCH")!.body, find("same-7")]).toEqual([`${API}/statements/lines/7`, { payment: "h47" }, null])
  })

  it("u3-D-37g: the end of the day is held against the bank's: it will meet, or the difference is named and holds nothing", async () => {
    respond = page()
    await show(createElement(BankStatementPage), "ru")
    expect([find("statement-agrees") !== null, find("statement-differs")]).toEqual([true, null])
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = page({ ...VIEW, statement: { ...VIEW.statement, check: { ...VIEW.statement.check, differs: "-240.00" } } })
    await show(createElement(BankStatementPage), "ru")
    expect([plain("statement-differs"), at<HTMLButtonElement>("statement-write").disabled]).toEqual([expect.stringContaining("разница 240,00 ₼"), false])
  })

  it("«Cədvəl» shows the same lines as a table; who only looks has no button", async () => {
    sheet()
    respond = page({ ...VIEW, mayWrite: false })
    await show(createElement(BankStatementPage), "ru")
    expect([...at("statement-table").querySelectorAll("thead th")].map((one) => one.textContent)).toEqual(["Отметить", "Дата", "Вид операции", "Контрагент", "Сумма", "Погашение задолженности", "Вид оплаты", "Текст банка", "Документ"])
    expect([plain("row-4"), find("statement-write"), find("statement-read-only") !== null]).toEqual([expect.stringContaining("24.12.2026"), null, true])
  })

  it("the page is opened from «Bank»", async () => {
    respond = (call) => (call.url.startsWith(`${API}/money/bank`) ? ok({ journal: "bank", more: false, today: "2026-12-25", total: "0.00", mayWrite: true, legalEntities: [{ id: "ld", name: "LD" }], parties: [], days: [], accounts: [{ id: "kb", legalEntityId: "ld", legalEntityName: "LD", kind: "settlement", bankName: "Kapital Bank", bankCode: "", swiftCode: "", accountNumber: "AZ47", currency: "AZN", openedOn: null, closedOn: null, balance: "0.00", used: false, trend: [], updatedAt: "x" }], owed: { customer: { parties: [], total: "0.00", owed: 0 }, supplier: { parties: [], total: "0.00", owed: 0 } }, spent: [], rows: [] }) : null)
    await show(createElement(MoneyJournalPage, { journal: "bank" }), "ru")
    expect([at("money-statement").getAttribute("href"), text("money-statement")]).toEqual(["/accounting/bank/statement", expect.stringContaining("Загрузить выписку")])
  })
})
