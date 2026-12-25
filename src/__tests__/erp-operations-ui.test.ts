// @vitest-environment jsdom
/**
 * «Uçota əl ilə yazılanlar» (ERP card 027): the journal, «Операция» and «Сторно документа» as words and as the program's
 * forms — on the real pages. The API is `fetch`; what the books hold is proved on Postgres (erp-operations-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", id: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.pushed.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/operations", useSearchParams: () => new URLSearchParams(nav.query), useParams: () => (nav.id ? { id: nav.id } : {}) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true } } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { AccountingPanel } from "@/components/erp/accounting-panel"
import { OperationPage } from "@/components/erp/operation-page"
import { OperationsPage } from "@/components/erp/operations-list"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import type { DocumentKind } from "@/lib/erp/documents"
import type { MovementEntry, Movements } from "@/lib/erp/movements-store"
import { operationPatchSchema, operationSchema, type OperationAccount, type OperationType } from "@/lib/erp/operations"
import type { Effect, OperationCard, ReversedGlance } from "@/lib/erp/operations-store"
import { navItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: Record<string, unknown> | null }
let calls: Call[] = []
/** What a single test answers itself, before the books below. */
let instead: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const opened: string[] = []
const OPERATIONS = "/api/v1/accounting/operations"
const PAGE = "/accounting/operations"
const ok = (data: unknown) => ({ status: 200, body: { success: true, data } })

const FIRM = { id: "nt", name: "Nümunə Ticarət MMC" }
const NOW = "2026-12-24T11:40:12"
const ROWS = CHART_SUPPLY.split("\n").map((line) => line.split("|"))
const ACCOUNTS: OperationAccount[] = ROWS.map(([code, name, kind, flags = "", about = ""]) => ({
  code, name, kind, quantity: flags.includes("Q"), offBalance: flags.includes("O"), about: about ? about.split(",").map((one) => one.replace("~", "")) : [], group: ROWS.some((row) => row[0].startsWith(`${code}.`)),
}) as OperationAccount)
const nameOf = (code: string) => ACCOUNTS.find((one) => one.code === code)!.name
const RECEIPT: ReversedGlance = { id: "r31", legalEntityId: "nt", kind: "receipt", number: "NT00-000031", date: "2026-11-18T10:20:00", counterpartyName: "Kofe İdxal MMC", sum: "1180.00", items: 1 }
const SALE: ReversedGlance = { id: "s14", legalEntityId: "nt", kind: "sale", number: "NT00-000014", date: "2026-11-25T12:05:00", counterpartyName: "Mağaza Şərq MMC", sum: "2478.00", items: 2 }
const card = (id: string, type: OperationType, number: string, more: Partial<OperationCard>): OperationCard => ({
  id, type, number, date: NOW, state: "posted", legalEntityId: FIRM.id, legalEntityName: FIRM.name, content: "", comment: "", authorName: "Aysel Məmmədova", amount: "47.40", worth: "47.40", reversed: null, lines: [], movements: null, effect: null, updatedAt: "2026-12-24T08:00:00.000Z", ...more,
}) as OperationCard
const sideOf = (code: string, role: string, about: object[] = [], quantity: string | null = null) => ({ code, name: nameOf(code), role, about, quantity, unit: quantity === null ? "" : "ədəd" }) as unknown as MovementEntry["debit"]
/** What the receipt has in the books; `minus` — what its storno has. */
const booksOf = (minus: boolean, own?: { id: string; number: string }): Movements => {
  const under = (amount: string) => (minus ? `-${amount}` : amount)
  const party = [{ kind: "counterparties", text: RECEIPT.counterpartyName }]
  return {
    document: { id: own?.id ?? RECEIPT.id, kind: (own ? "operation" : "receipt") as DocumentKind, number: own?.number ?? RECEIPT.number, date: own ? NOW : RECEIPT.date, legalEntityName: FIRM.name, counterpartyName: RECEIPT.counterpartyName, reversed: own ? { id: RECEIPT.id, kind: "receipt", number: RECEIPT.number, date: RECEIPT.date } : null },
    entries: [
      { kind: "purchase.goods", date: RECEIPT.date, debit: sideOf("205.01", "stock", [{ kind: "items", text: "Qəhvə dənəli 1 kq" }], under("10.000")), credit: sideOf("531.01", "supplier", party), amount: under("1000.00") },
      { kind: "purchase.vat", date: RECEIPT.date, debit: sideOf("241.03", "inputVat", party), credit: sideOf("531.01", "supplier", party), amount: under("180.00") },
    ],
    owed: [], due: [], vatOffsets: [], saleVat: [], saleSettlements: [],
  } as unknown as Movements
}
const effectOf = (minus: boolean): Effect => {
  const under = (amount: string) => (minus ? `-${amount}` : amount)
  return { goods: [{ name: "Qəhvə dənəli 1 kq", unit: "ədəd", quantity: under("10.000") }], debts: [{ side: "supplier", party: RECEIPT.counterpartyName, amount: under("1180.00") }], vat: [{ side: "purchase", amount: under("180.00") }], money: [] } as Effect
}
const BANK = card("o4", "manual", "NT00-000004", {
  content: "Bankın xidmət haqqı və faizi", comment: "dekabr",
  lines: [
    { lineNo: 1, debit: "721.05", debitName: nameOf("721.05"), credit: "223.01", creditName: nameOf("223.01"), debitAbout: [{ kind: "costItems", id: "c1", text: "Bankın xidmətləri" }], creditAbout: [{ kind: "bankAccounts", text: "Kapital Bank" }], debitQuantity: "0.000", creditQuantity: "0.000", amount: "35.00", content: "Aylıq haqq" },
    { lineNo: 2, debit: "223.01", debitName: nameOf("223.01"), credit: "631.01", creditName: nameOf("631.01"), debitAbout: [], creditAbout: [], debitQuantity: "0.000", creditQuantity: "0.000", amount: "12.40", content: "" },
  ] as OperationCard["lines"],
})
const STORNO = card("o3", "reversal", "NT00-000003", { date: "2026-12-24T10:15:00", amount: "-1180.00", worth: "-1180.00", reversed: RECEIPT, movements: booksOf(true, { id: "o3", number: "NT00-000003" }), effect: effectOf(true) })
const WAGES = card("o2", "manual", "NT00-000002", { date: "2026-11-30T18:02:00", content: "Noyabrın maaşı hesablanıb", amount: "6450.00", worth: "6450.00", comment: "sənəd 12" })

let journal: OperationCard[]
let firms: { id: string; name: string }[]
let mayWrite: boolean
const BALANCES: Record<string, string> = { "223.01": "13450.00", "721.05": "1240.00", "631.01": "0.00" }
/** The books of this file. */
const books = (call: Call) => {
  const url = new URL(call.url, "http://x")
  const query = url.searchParams
  if (url.pathname === OPERATIONS && call.method === "GET") return ok({ operations: journal, more: false, today: NOW.slice(0, 10), mayWrite })
  // The form is taken by the route's own strict shape, or not at all.
  if (call.method === "PATCH" ? !operationPatchSchema.safeParse(call.body).success : url.pathname === OPERATIONS && !operationSchema.safeParse(call.body).success) return { status: 400, body: { code: "INVALID" } }
  if (url.pathname === OPERATIONS) {
    const taken = call.body!.reversedId ? RECEIPT : null
    return ok({ operation: card("o5", taken ? "reversal" : "manual", "NT00-000005", { content: String(call.body!.content), ...(taken ? { reversed: taken } : {}) }), mayWrite })
  }
  if (url.pathname === `${OPERATIONS}/new`) return ok({ date: NOW, legalEntities: firms, accounts: ACCOUNTS, mayWrite })
  if (url.pathname === `${OPERATIONS}/balances`) return ok({ balances: Object.fromEntries(query.get("codes")!.split(",").map((code) => [code, BALANCES[code] ?? "0.00"])) })
  if (url.pathname === `${OPERATIONS}/about`) return ok(query.get("kind") === "costItems" ? { listed: true, choices: [{ kind: "costItems", id: "c1", text: "Bankın xidmətləri" }], more: false } : { listed: false, choices: [], more: false })
  if (url.pathname === `${OPERATIONS}/reversible`) {
    const one = [RECEIPT, SALE].find((document) => document.id === query.get("document"))
    if (one) return ok({ document: { ...one, content: "", reversals: [] }, movements: booksOf(false), effect: effectOf(false) })
    return ok({ documents: [SALE, RECEIPT].filter((document) => `${document.number} ${document.counterpartyName}`.includes(query.get("search") ?? "")).map((document) => ({ ...document, content: "", reversals: [] })), more: false })
  }
  const found = /\/operations\/(\w+)(\/mark)?$/.exec(url.pathname)
  const kept = journal.find((one) => one.id === found?.[1])
  if (!kept) return null
  if (found![2]) return ok({ operation: { ...kept, state: call.body!.marked ? "marked" : "posted" }, mayWrite })
  return ok({ operation: call.method === "PATCH" ? { ...kept, content: String(call.body!.content) } : kept, mayWrite })
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  opened.length = 0
  instead = () => null
  Object.assign(nav, { query: "", id: "", pushed: [] })
  journal = [BANK, STORNO, WAGES]
  firms = [FIRM]
  mayWrite = true
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("open", vi.fn((address: string) => { opened.push(address); return { close: () => {}, location: { set href(next: string) { opened.push(next) } } } }))
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = instead(call) ?? books(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  // Not one word of the screen is missing in the language it was shown in.
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 5; turn += 1) await settle(5)
}
const table = () => window.localStorage.setItem("ld-erp-look", "sheet")
const showNew = (type: OperationType, locale = "az") => show(createElement(OperationPage, { type }), locale)
const showOne = (id: string, locale = "az") => { nav.id = id; return show(createElement(OperationPage), locale) }
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const NBSP = "\u00a0"
const text = (id: string) => (at(id).textContent ?? "").replaceAll(NBSP, " ")
const pressOn = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) }); await settle(5); await settle(5) }
const press = (id: string) => pressOn(at(id))
async function fill(id: string, value: string) {
  const field = at<HTMLInputElement>(id)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
/** An account or a value from the list with a search. */
async function pick(id: string, search: string, option: string) {
  await press(id)
  await fill(`${id}-search`, search)
  await settle(300)
  await pressOn(at(`${id}-list`).querySelector(`[data-option="${option}"]`)!)
}
const written = () => calls.filter((one) => one.method !== "GET")
const cells = (id: string) => [...at(id).querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => (cell.textContent ?? "").replaceAll(NBSP, " ")))
const heads = (id: string) => [...at(id).querySelectorAll("th")].map((cell) => cell.textContent)

describe("the journal of what was written by hand", () => {
  it.each(["az", "ru", "en"])("u4-D-4.1: the program's journal has its seven columns, the sum of a storno below zero, and «Создать» offers the two, in %s", async (locale) => {
    table()
    await show(createElement(OperationsPage, {}), locale)
    const said = words(locale)
    const { head, commands } = said.erpDocuments
    const { sheet } = said.erpWork.operations
    expect(heads("operations-table")).toEqual([head.date, head.number, sheet.amount, sheet.content, head.organization, head.comment, head.responsible])
    const rows = cells("operations-table")
    expect(rows.map((row) => row[1])).toEqual(["NT00-000004", "NT00-000003", "NT00-000002"])
    expect(rows[0]).toEqual(["24.12.2026 11:40:12", "NT00-000004", "47,40", "Bankın xidmət haqqı və faizi", FIRM.name, "dekabr", "Aysel Məmmədova"])
    expect(rows[1][2]).toMatch(/^−1.180[.,]00$/)
    expect(rows[1][3]).toContain("NT00-000031")
    expect(text("command-create")).toContain(commands.create)
    expect(find("create-menu")).toBeNull()
    await press("command-create")
    expect([...at("create-menu").querySelectorAll("a")].map((one) => [one.textContent, one.getAttribute("href")])).toEqual([[sheet.types.manual, `${PAGE}/new`], [sheet.types.reversal, `${PAGE}/reversal`]])
  })

  it("u4-D-4.1: «ДтКт» and the note are about the row that was pressed, and two presses open it", async () => {
    table()
    await show(createElement(OperationsPage, {}))
    expect(at<HTMLButtonElement>("command-entries").disabled).toBe(true)
    expect(at<HTMLButtonElement>("command-note").disabled).toBe(true)
    await press("row-o3")
    await press("command-entries")
    expect(nav.pushed).toEqual(["/accounting/entries?document=o3"])
    await press("command-note")
    expect(opened).toEqual([`${OPERATIONS}/o3/note/export`])
    await act(async () => { at("row-o4").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) })
    expect(nav.pushed.at(-1)).toBe(`${PAGE}/o4`)
  })

  it("in words: the two things that are done here, and what was done, by months; a storno is named by its document", async () => {
    await show(createElement(OperationsPage, {}))
    expect(at("new-manual").getAttribute("href")).toBe(`${PAGE}/new`)
    expect(at("new-reversal").getAttribute("href")).toBe(`${PAGE}/reversal`)
    expect(text("month-2026-12")).toContain("Dekabr: 2 yazı")
    expect(text("month-2026-11")).toContain("Noyabr: 1 yazı")
    expect(text("operation-o3")).toContain("Kofe İdxal MMC: mal qəbulu ləğv olunub")
    expect(text("operation-o3")).toContain("−1 180,00 ₼")
    await press("show-reversal")
    expect(find("operation-o4")).toBeNull()
    expect(find("operation-o3")).not.toBeNull()
  })

  it("whoever only reads the books sees what was written and is offered nothing to write", async () => {
    mayWrite = false
    await show(createElement(OperationsPage, {}))
    expect(find("new-manual")).toBeNull()
    expect(find("open-o4")).not.toBeNull()
    expect(at("note-o4").getAttribute("href")).toBe(`${OPERATIONS}/o4/note/export`)
  })

  it("nothing was written: it says so instead of an empty table; one marked for deletion has neither a sum nor a note", async () => {
    journal = []
    await show(createElement(OperationsPage, {}))
    expect(text("operations-empty")).toContain(words("az").erpWork.operations.empty)
    journal = [{ ...BANK, state: "marked" }]
    await act(async () => root.render(null))
    await show(createElement(OperationsPage, {}))
    expect(text("operation-o4")).toContain(words("az").erpWork.operations.marked)
    expect(text("operation-o4")).not.toContain("47,40")
    expect(find("note-o4")).toBeNull()
  })

  it("the menu and the panel of the module lead here", async () => {
    expect(navItems.find((one) => one.href === PAGE)).toMatchObject({ module: "accounting" })
    instead = (call) => (call.url.includes("/accounting/summary") ? ok({ summary: { today: "2026-12-24", eqaime: { missing: 0, late: 0, withNumber: 0 }, money: { bank: "0.00", cash: "0.00" }, month: { bought: "0.00", sold: "0.00", vat: "0.00", documents: 0 }, debt: { total: "0.00", invoices: 0 }, waiting: 0, cancelled: { count: 0, first: [] }, rules: { organization: { count: 1, name: FIRM.name, ready: true }, valuation: "fifo", vatPayer: true, accounts: 0, people: 0 } } }) : null)
    await show(createElement(AccountingPanel))
    expect([...container.querySelectorAll("a")].map((one) => one.getAttribute("href"))).toContain(PAGE)
  })
})

describe("«Операция»: a sum from one account to another", () => {
  it.each(["az", "ru", "en"])("u4-D-4.2: the program's form has its fields and its table, and no «Провести», in %s", async (locale) => {
    table()
    await showNew("manual", locale)
    const said = words(locale)
    const { sheet } = said.erpWork.operations
    const { head, commands, lines } = said.erpDocuments
    expect(text("operation-title")).toBe(sheet.creating)
    expect([...at("operation-commands").querySelectorAll("button, a")].map((one) => one.textContent!.trim())).toEqual([sheet.writeAndClose, commands.write, sheet.note])
    expect([...at("operation-commands").querySelectorAll("button")].some((one) => one.textContent!.includes(commands.post))).toBe(false)
    expect([...at("operation-head").querySelectorAll("label")].map((one) => one.textContent)).toEqual([head.number, head.incomingDate, head.organization, sheet.content, sheet.sum])
    expect(heads("operation-table")).toEqual([lines.no, sheet.debit, sheet.credit, sheet.amount, sheet.lineContent, lines.remove])
    expect(at<HTMLInputElement>("operation-date").value).toContain("2026-12-24T11:40")
  })

  it("u4-D-4.2: an account asks for the analytics it keeps; «Сумма операции» is the lines; what is written goes as it was filled", async () => {
    table()
    await showNew("manual")
    await fill("operation-content", "Bank haqqı")
    await pick("debit-1", "721.05", "721.05")
    expect(find("about-debit-costItems-1")).not.toBeNull()
    await pick("about-debit-costItems-1", "", "c1")
    await pick("credit-1", "bankda", "223.01")
    await fill("amount-1", "1 035,50")
    await press("line-add")
    await pick("debit-2", "223.01", "223.01")
    await pick("credit-2", "631.01", "631.01")
    await fill("amount-2", "12,40")
    expect(at<HTMLInputElement>("operation-sum").value.replaceAll(NBSP, " ")).toBe("1 047,90")
    await press("command-write")
    const [post] = written()
    expect([post.method, post.url]).toEqual(["POST", OPERATIONS])
    expect(post.body).toMatchObject({ legalEntityId: "nt", date: NOW, content: "Bank haqqı", lines: [
      { debit: "721.05", credit: "223.01", debitAbout: [{ kind: "costItems", id: "c1" }], amount: expect.stringMatching(/^1.035,50$/) }, { debit: "223.01", credit: "631.01", amount: "12,40" },
    ] })
    expect(nav.pushed).toEqual([`${PAGE}/o5?written=1`])
  })

  it("u4-D-4.2: what is missing is said at its own field, and nothing is sent", async () => {
    await showNew("manual")
    const { wrong } = words("az").erpWork.operations
    await press("operation-write")
    expect(text("problem-debit-1")).toContain(wrong.debit.required)
    await pick("debit-1", "721.05", "721.05")
    await press("operation-write")
    expect(find("problem-debit-1")).toBeNull()
    expect(text("problem-credit-1")).toContain(wrong.credit.required)
    await pick("credit-1", "223.01", "223.01")
    await fill("amount-1", "beş")
    await press("operation-write")
    expect(text("problem-amount-1")).toContain(wrong.amount.number)
    expect(written()).toEqual([])
  })

  it("in words: beside the form it says what the accounts had and what they will have; a refusal of the server is said on the screen", async () => {
    await showNew("manual")
    expect(find("changes-none")).not.toBeNull()
    await pick("debit-1", "721.05", "721.05")
    await pick("credit-1", "223.01", "223.01")
    await fill("amount-1", "35")
    await settle(20)
    expect(text("change-223.01")).toMatch(/13 450,00.*13 415,00/)
    expect(text("change-721.05")).toMatch(/1 240,00.*1 275,00/)
    expect(text("operation-total")).toBe("35,00 ₼")
    instead = (call) => (call.method === "POST" ? { status: 409, body: { code: "DOCUMENT_STALE" } } : null)
    await press("operation-write")
    expect(text("operation-failed").length).toBeGreaterThan(5)
    // The next press is the same operation: a second press of the same makes no second document.
    instead = () => null
    await press("operation-write")
    expect(written().map((one) => one.body!.key)).toEqual([written()[0].body!.key, written()[0].body!.key])
  })

  it("two organizations: which one is asked at once, and without it nothing is written", async () => {
    firms = [FIRM, { id: "ns", name: "Nümunə Servis MMC" }]
    await showNew("manual")
    expect(find("operation-organization")).not.toBeNull()
    await pick("debit-1", "721.05", "721.05")
    await pick("credit-1", "223.01", "223.01")
    await fill("amount-1", "35")
    await press("operation-write")
    expect(at("operation-where").querySelector('[data-testid="field-problem"]')?.textContent).toContain(words("az").erpWork.operations.pickOrganization)
    expect(written()).toEqual([])
  })

  it("the next choice keeps the cursor: the one just made does not take it back and close it", async () => {
    await showNew("manual")
    // A slow machine: the frame asked for after the first choice comes when the second is already open.
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run))
    await pick("debit-1", "721.05", "721.05")
    expect(frames.length).toBeGreaterThan(0)
    await press("credit-1")
    await act(async () => { frames.splice(0).forEach((run) => run(0)) })
    expect(document.activeElement).toBe(at("credit-1-search"))
    // With nothing else open the cursor does go back to the button it came from.
    await pressOn(at("credit-1-list").querySelector('[data-option="223.01"]')!)
    await act(async () => { frames.splice(0).forEach((run) => run(0)) })
    expect(document.activeElement).toBe(at("credit-1"))
  })

  it("a written one is read as sentences; it is corrected in place, and marked it leaves the books", async () => {
    nav.query = "written=1"
    await showOne("o4")
    expect(text("operation-title")).toBe("Bankın xidmət haqqı və faizi")
    expect(text("operation-done")).toContain("NT00-000004")
    expect(text("operation-line-1")).toContain("Kapital Bank")
    expect(text("operation-line-1")).toContain("Aylıq haqq")
    await press("operation-edit")
    await fill("operation-content", "Bank haqqı, dekabr")
    await press("operation-write")
    expect(written().at(-1)).toMatchObject({ method: "PATCH", url: `${OPERATIONS}/o4`, body: { content: "Bank haqqı, dekabr", updatedAt: BANK.updatedAt } })
    expect((written().at(-1)!.body!.lines as unknown[]).length).toBe(2)
    await press("operation-mark")
    expect(written().at(-1)).toMatchObject({ method: "POST", url: `${OPERATIONS}/o4/mark`, body: { marked: true } })
    expect(find("operation-marked")).not.toBeNull()
    expect(find("operation-edit")).toBeNull()
    expect(find("operation-note")).toBeNull()
  })
})

describe("«Сторно документа»: a posted document is taken back", () => {
  it.each(["az", "ru", "en"])("u4-D-4.5: the program's form has its fields, the document is required, and its entries stand with a minus, in %s", async (locale) => {
    table()
    await showNew("reversal", locale)
    const said = words(locale)
    const { sheet } = said.erpWork.operations
    const { head, commands, lines, kinds } = said.erpDocuments
    expect([...at("operation-commands").querySelectorAll("button, a")].map((one) => one.textContent!.trim())).toEqual([sheet.writeAndClose, commands.write, sheet.note])
    expect([...at("operation-head").querySelectorAll("label")].map((one) => one.textContent)).toEqual([head.number, head.incomingDate, head.organization, sheet.reversed, sheet.content, sheet.sum])
    expect(heads("operation-table")).toEqual([lines.no, sheet.debit, sheet.credit, sheet.amount])
    expect(text("lines-empty")).toBe(sheet.noEntries)
    await press("command-write")
    expect(text("problem-reversed")).toContain(sheet.pickDocument)
    expect(written()).toEqual([])
    await pick("operation-reversed", "Kofe", "r31")
    expect(text("operation-reversed")).toContain(kinds.receipt)
    const rows = cells("operation-table")
    expect(rows.map((row) => row[3])).toEqual([expect.stringMatching(/^−1.000[.,]00$/), expect.stringMatching(/^−180[.,]00$/)])
    expect(rows[0][1]).toContain("205.01")
    expect(rows[0][1]).toContain("−10 ədəd")
    expect(at<HTMLInputElement>("operation-sum").value).toMatch(/^−1.180[.,]00$/)
    await press("command-writeAndClose")
    expect(written()[0]).toMatchObject({ method: "POST", url: OPERATIONS, body: { legalEntityId: "nt", date: NOW, reversedId: "r31" } })
    expect(nav.pushed).toEqual([PAGE])
  })

  it("in words: what was, what is taken, on which day — and the two together are nothing", async () => {
    await showNew("reversal")
    expect(find("found-documents")).not.toBeNull()
    await fill("document-search", "Kofe")
    await settle(400)
    expect(find("pick-s14")).toBeNull()
    await press("pick-r31")
    expect(text("reversed-document")).toContain("Kofe İdxal MMC")
    expect(text("effect-goods")).toContain("−10 ədəd")
    expect(text("effect-debt-supplier-0")).toContain("−1 180,00 ₼")
    expect(text("effect-vat-purchase")).toContain("−180,00 ₼")
    expect(text("looks-together")).toContain("0,00 ₼")
    expect(text("taken-1")).toContain("−1 000,00 ₼")
    // The month of the document stays as it was: today is offered first.
    expect(at("day-today").getAttribute("aria-pressed")).toBe("true")
    expect(text("day-today")).toContain("noyabr")
    await press("day-other")
    await fill("operation-day", "2026-11-10")
    expect(find("day-early")).not.toBeNull()
    await fill("operation-day", "2026-12-01")
    expect(find("day-early")).toBeNull()
    await press("operation-write")
    expect(written()[0].body).toMatchObject({ reversedId: "r31", date: "2026-12-01T11:40:12" })
    expect(nav.pushed).toEqual([`${PAGE}/o5?written=1`])
  })

  it("a document that is taken back already is told before it is taken again; goods that are not there are refused in words", async () => {
    nav.query = "document=r31"
    instead = (call) => (call.url.includes("reversible?document=r31") ? ok({ document: { ...RECEIPT, content: "", reversals: [{ id: "o3", number: "NT00-000003", date: STORNO.date }] }, movements: booksOf(false), effect: effectOf(false) })
      : call.method === "POST" ? { status: 409, body: { code: "NEGATIVE_STOCK", item: "Qəhvə dənəli 1 kq", warehouse: "Əsas anbar", at: NOW, missing: "4.000" } } : null)
    await showNew("reversal")
    expect(at("already-taken").querySelector("a")!.getAttribute("href")).toBe(`${PAGE}/o3`)
    await press("operation-write")
    expect(text("operation-failed")).toContain("Qəhvə dənəli 1 kq")
    expect(nav.pushed).toEqual([])
  })

  it("a written storno says what it took and where the document is", async () => {
    await showOne("o3")
    expect(text("operation-title")).toBe("Kofe İdxal MMC: mal qəbulu ləğv olunub")
    expect(text("effect-goods")).toContain("−10 ədəd")
    expect(at("open-reversed").getAttribute("href")).toMatch(/\/r31$/)
    expect(find("reversal-days")).toBeNull()
  })
})

describe("«Бухгалтерская справка»", () => {
  it.each([["o4", "manual"], ["o3", "reversal"]])("u4-D-4.6: it is printed from the operation %s (%s), in words and in the table", async (id) => {
    await showOne(id)
    expect(at("operation-note").getAttribute("href")).toBe(`${OPERATIONS}/${id}/note/export`)
    await act(async () => root.render(null))
    table()
    await showOne(id)
    await press("command-note")
    expect(opened).toEqual([`${OPERATIONS}/${id}/note/export`])
    expect(at("command-entries").getAttribute("href")).toBe(`/accounting/entries?document=${id}`)
  })

  it("u4-D-4.6: printing what is not written yet writes it first, and opens its note", async () => {
    await showNew("manual")
    await press("operation-print")
    expect(written()).toEqual([])
    expect(opened).toEqual([""])
    opened.length = 0
    await pick("debit-1", "721.05", "721.05")
    await pick("credit-1", "223.01", "223.01")
    await fill("amount-1", "35")
    await press("operation-print")
    expect(written().map((one) => [one.method, one.url])).toEqual([["POST", OPERATIONS]])
    expect(opened).toEqual(["", `${OPERATIONS}/o5/note/export`])
  })
})

it.each(["az", "ru", "en"])("a hint of these screens names a button by the name it has, in %s", (locale) => {
  const said = words(locale)
  const quoted = [...(said.erpWork.operations.easier.text as string).matchAll(/«([^»]+)»|“([^”]+)”/g)].map((found) => found[1] ?? found[2])
  expect(quoted.length).toBeGreaterThan(0)
  const names = new Set([...Object.values(said.erpDocuments.commands), ...Object.values(said.erpWork.text), ...Object.values(said.erpWork.steps)])
  expect(quoted.filter((name) => !names.has(name))).toEqual([])
})
