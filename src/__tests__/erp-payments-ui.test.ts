// @vitest-environment jsdom
/**
 * A payment as its people see it (ERP card 032; the owner's pictures docs/mockups/erp-money): three questions with the unpaid
 * invoices to press, the paper and what changes beside them; the accountant's form with every field of the program. What the
 * server keeps is proved in erp-payments-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: { way: "out", id: "new" } }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/bank", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { MoneyJournalPage } from "@/components/erp/money-journal"
import { PaymentPage } from "@/components/erp/payment-page"
import { readSum } from "@/components/erp/payment-state"
import { SUPPLIED_CASH_ITEMS } from "@/lib/erp/cash-flow-items"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { dayFigures, type MoneyKind } from "@/lib/erp/money-documents"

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

const LD = { id: "ld", name: "LD TEST MMC" }
const account = (id: string, more: object = {}) => ({ id, legalEntityId: "ld", legalEntityName: LD.name, kind: "settlement", bankName: "Kapital Bank", bankCode: "", swiftCode: "", accountNumber: "AZ47AIIB00000000000000004001", currency: "AZN", openedOn: null, closedOn: null, balance: "71340.50", used: true, trend: [], updatedAt: "x", ...more })
const VAT = account("vat", { kind: "vat_deposit", bankName: "DVX", accountNumber: "AZ11NABZ01360700000000006600" })
const CHART = parseSupply(CHART_SUPPLY)
const START = {
  now: "2026-12-25T14:20:05", legalEntities: [LD], accounts: [account("kb"), VAT], costItems: [{ id: "ci", name: "Bank xidmətləri" }], places: { "": "1240.00", kb: "71340.50", vat: "4000.00" }, mayWrite: true, split: true, based: null,
  items: SUPPLIED_CASH_ITEMS.map(([key, name, movement]) => ({ id: `supplied:${key}`, key, name, movement, used: false, updatedAt: "x" })),
  rules: { money: { cash: "221.01", kb: "223.01", vat: "223.01" }, settlements: { supplier: "531.01", advanceOut: "243.01", customer: "211.01", advanceIn: "543.01" } },
  chart: CHART.filter((one) => !CHART.some((other) => other.code.startsWith(`${one.code}.`))).map(({ code, name }) => ({ code, name })),
}
const contract = (id: string, kind: string, more: object = {}) => ({ id, kind, legalEntityId: "ld", legalEntityName: LD.name, counterpartyId: "kofe", counterpartyName: "", number: "8", date: null, name: "8", validTo: null, closed: false, signed: true, without: false, dueSet: false, dueDays: 0, updatedAt: "x", ...more })
const paper = (id: string, kind: string, number: string, date: string, dueDate: string | null = null) => ({ id, kind, number: `LD00-0000${number}`, date: `${date}T10:00:00`, incomingNumber: "", dueDate })
const owed = (doc: ReturnType<typeof paper>, left: string, vat = "0.00", contractId = "c8") => ({ documentId: doc.id, contractId, date: `${doc.date}|${doc.number}`, left, document: doc, contractName: "8", vat })
const ELDER = owed(paper("r15", "receipt", "15", "2026-12-02", "2026-12-24"), "11800.00", "1800.00"), NEWER = owed(paper("r16", "receipt", "16", "2026-12-16", "2027-01-15"), "4720.00", "720.00")
const OPEN = { debts: [ELDER, NEWER], advances: [], paid: [], contracts: [contract("c8", "supplier")] }
const PARTIES = { parties: [{ id: "kofe", name: "Kofe İdxal MMC", debt: "16520.00", due: "2026-12-24", advance: "0.00" }], total: "16520.00", owed: 1 }
/** What the server would answer: the start, what is open, and a written payment as it was sent. */
const books = ({ start = START, open = OPEN, saved = null as object | null }: { start?: object; open?: object; saved?: object | null } = {}) => (call: Call) => {
  const url = call.url.replace(`${API}/payments`, "")
  if (url.startsWith("/new")) return ok(start)
  if (url.startsWith("/open")) return ok(open)
  if (url.startsWith("/parties")) return ok(PARTIES)
  if (url === "/contract") return ok({ contract: contract("fresh", "supplier", { ...(call.body as object), name: "77" }) }, 201)
  if (call.method === "GET") return saved ? ok({ payment: saved, mayWrite: true }) : null
  return ok({ payment: { ...CARD, state: (call.body as { post?: boolean }).post ? "posted" : "draft" } }, 201)
}
const CARD = {
  id: "p1", kind: "bank_out", legalEntityId: "ld", legalEntityName: LD.name, number: "LD00-000031", date: "2026-12-25T14:20:05", state: "posted", operation: "supplier_payment", amount: "11800.00", counterpartyId: "kofe", counterpartyName: "Kofe İdxal MMC",
  bankAccountId: "kb", otherBankAccountId: null, paperNumber: "318", paperDate: "2026-12-25", purpose: "Müqavilə 8 üzrə", comment: "", cashFlowItemId: "supplied:supplier_payment", moneyAccount: null, costAccount: null, costItemId: null,
  vatDue: false, vatPayment: false, vatFromDeposit: false, bankConfirmed: false, orderWords: { person: "", basis: "", attached: "" }, authorName: "Nigar", vat: null, updatedAt: "2026-12-25T10:20:05.000Z", commands: ["write", "post", "unpost", "mark"],
  lines: [{ lineNo: 1, contractId: "c8", contractName: "8", amount: "11800.00", vatRate: "18", vatKind: "vat18", vatAmount: "1800.00", repay: "document", settlementDocumentId: "r15", settlementDocument: ELDER.document, debtAccount: null, advanceAccount: null, cashFlowItemId: null }],
  repaid: [{ contractId: "c8", documentId: "r15", debtKind: "debt", amount: "-11800.00", own: false, document: ELDER.document }],
}
type Sent = { operation: string; lines: { amount: string; repay: string; settlementDocumentId: string | null; contractId: string | null; vatKind: string | null; vatRate: string }[]; post?: boolean; purpose: string } & Record<string, unknown>
const body = () => sent()!.body as Sent
const plain = (id: string) => text(id)!.replace(/\s/g, " ")
const labels = (id: string) => [...at(id).querySelectorAll("label")].map((one) => one.textContent)
const options = (id: string) => [...at(id).querySelectorAll("option")].map((one) => one.textContent)
const open = async (kind: MoneyKind, query = "", locale = "az", id = "new") => { nav.params = { way: kind.endsWith("_in") ? "in" : "out", id }; nav.query = query; await show(createElement(PaymentPage, { journal: kind.startsWith("bank") ? "bank" : "cash" }), locale) }
const KOFE = "operation=supplier_payment&counterparty=kofe&name=Kofe"

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  nav.params = { way: "out", id: "new" }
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
const choose = async (id: string, value: string) => { const el = at<HTMLSelectElement>(id); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })) }); await settle(5) }
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const sheet = () => window.localStorage.setItem("ld-erp-look", "sheet")

describe("a payment in three questions", () => {
  it("u3-D-28: the unpaid invoices are pressed, the sum follows them; the oldest debt first and an advance are one press", async () => {
    respond = books()
    await open("bank_out", KOFE)
    expect([plain("party-owes"), plain("invoice-r15"), at("invoice-r15").getAttribute("aria-pressed")]).toEqual([expect.stringContaining("16 520,00 ₼"), expect.stringContaining("11 800,00 ₼"), "false"])
    await press("invoice-r15")
    await press("invoice-r16")
    expect(at<HTMLInputElement>("payment-amount").value.replace(/\s/g, " ")).toBe("16 520,00")
    // Beside: the debt and the money of the account, before and after.
    expect(plain("payment-change")).toMatch(/16 520,00→ 0,00 ₼.*71 340,50→ 54 820,50 ₼/)
    await press("invoice-r16")
    expect(plain("paper-total")).toBe("11 800,00 ₼")
    await press("vat-vat18")
    expect(plain("vat-says")).toContain("1 800,00 ₼")
    await press("payment-next")
    expect(plain("fact-for")).toContain("Gəliş 15, 2 dekabr: 11 800,00 ₼")
    await press("payment-post")
    expect(body()).toMatchObject({ operation: "supplier_payment", post: true, counterpartyId: "kofe", bankAccountId: "kb", lines: [{ repay: "document", settlementDocumentId: "r15", contractId: "c8", vatKind: "vat18", vatRate: "18" }] })
    expect(nav.replaced.at(-1)).toBe("/accounting/bank/out/p1?posted=1")
  })

  it("u3-D-28: a sum typed goes to the oldest debt, more than the debts is an advance; «this is an advance» pays none", async () => {
    respond = books()
    await open("bank_out", KOFE)
    await type("payment-amount", "12000")
    expect([at("pay-oldest").getAttribute("aria-pressed"), at("invoice-r15").getAttribute("aria-pressed"), plain("invoice-r16")]).toEqual(["true", "true", expect.stringContaining("200,00")])
    await type("payment-amount", "20000")
    expect(plain("rest-advance")).toContain("3 480,00 ₼")
    await press("pay-advance")
    expect([at("invoice-r15").getAttribute("aria-pressed"), find("rest-advance")]).toEqual(["false", null])
    await press("vat-exempt")
    await press("payment-draft")
    expect(body().lines).toEqual([expect.objectContaining({ repay: "none", settlementDocumentId: null, vatKind: "exempt", vatRate: "none" })])
    expect(body().post).toBeUndefined()
    expect(nav.pushed.at(-1)).toBe("/accounting/bank")
  })

  it.each(["az", "ru", "en"])("u3-D-27: a payment does not go on until it is said whether there is VAT in it, in %s", async (locale) => {
    const w = words(locale).erpWork.payment
    respond = books()
    await open("bank_out", KOFE, locale)
    await press("invoice-r15")
    expect(["vat-vat18", "vat-vat0", "vat-exempt"].map((id) => at(id).getAttribute("aria-pressed"))).toEqual(["false", "false", "false"])
    await press("payment-next")
    expect([text("problem-vatKind"), find("payment-facts"), text("payment-missing")]).toEqual([w.problems.vatKind, null, w.missing])
    expect(calls.filter((one) => one.method !== "GET")).toEqual([])
    await press("vat-vat18")
    await press("payment-next")
    expect(find("payment-facts")).not.toBeNull()
  })

  it("u3-D-05: money from a buyer — how much came, what it closes, the rest is his advance; the VAT is charged only when a person says so", async () => {
    respond = books({ open: { debts: [owed(paper("s14", "sale", "14", "2026-12-10"), "23600.00", "3600.00", "s1")], advances: [], paid: [], contracts: [contract("s1", "customer")] } })
    await open("bank_in", "operation=customer_payment&counterparty=serq&name=Serq")
    await type("payment-amount", "25000")
    await press("vat-vat18")
    expect([plain("invoice-s14"), plain("rest-advance")]).toEqual([expect.stringContaining("Borc tam bağlanır"), expect.stringContaining("1 400,00 ₼")])
    expect([at("vat-due").getAttribute("aria-checked"), plain("vat-due")]).toEqual(["false", expect.stringContaining("3 813,56 ₼")])
    await press("vat-due")
    await press("payment-next")
    await press("payment-post")
    expect(body()).toMatchObject({ operation: "customer_payment", vatDue: true, lines: [{ repay: "auto", contractId: "s1" }] })
  })

  it("u3-D-28b: a payment opened from an invoice offers the whole of it, says what is paid already, and takes the rest by one press", async () => {
    const based = { documentId: "r15", kind: "receipt", legalEntityId: "ld", counterpartyId: "kofe", counterpartyName: "Kofe İdxal MMC", total: "11800.00", lines: [{ contractId: "c8", amount: "11800.00", vatRate: "18", vatAmount: "1800.00" }] }
    respond = books({ start: { ...START, based }, open: { ...OPEN, debts: [owed(ELDER.document, "7080.00", "1080.00"), NEWER] } })
    await open("bank_out", "operation=supplier_payment&invoice=r15", "ru")
    expect(calls.some((one) => one.url.includes("/payments/new?invoice=r15"))).toBe(true)
    expect([at<HTMLInputElement>("payment-amount").value, plain("rest-advance")]).toEqual(["11 800,00", expect.stringContaining("4 720,00 ₼")])
    expect(plain("based-paid")).toContain("уже оплачено 4 720,00 ₼, осталось 7 080,00 ₼")
    await press("based-rest")
    expect([plain("paper-total"), find("based-paid"), find("rest-advance")]).toEqual([expect.stringContaining("7 080,00"), null, null])
    await press("vat-vat18")
    await press("payment-next")
    await press("payment-post")
    expect(body()).toMatchObject({ counterpartyId: "kofe", lines: [{ repay: "document", settlementDocumentId: "r15", contractId: "c8", vatRate: "18", vatKind: "vat18" }] })
    expect(readSum(body().lines[0].amount)).toBe("7080.00")
  })

  it("u3-D-26b: an invoice of two rates keeps its two lines, and a person says that the rates are right", async () => {
    const based = { documentId: "s14", kind: "sale", legalEntityId: "ld", counterpartyId: "serq", counterpartyName: "Serq", total: "2860.00", lines: [{ contractId: "s1", amount: "2360.00", vatRate: "18", vatAmount: "360.00" }, { contractId: "s1", amount: "500.00", vatRate: "0", vatAmount: "0.00" }] }
    respond = books({ start: { ...START, based }, open: { debts: [owed(paper("s14", "sale", "14", "2026-12-10"), "2860.00", "360.00", "s1")], advances: [], paid: [], contracts: [contract("s1", "customer")] } })
    await open("bank_in", "operation=customer_payment&invoice=s14", "ru")
    expect([[...at("vat-by-rates").querySelectorAll("li")].map((one) => one.textContent!.replace(/\s/g, " ")), find("vat-vat18")]).toEqual([[expect.stringMatching(/18.*2 360,00/), expect.stringMatching(/0.*500,00/)], null])
    await press("payment-next")
    expect(find("problem-vatKind")).not.toBeNull()
    await press("vat-confirm")
    await press("payment-next")
    await press("payment-post")
    expect(body().lines.map((one) => [one.amount.replace(/\s/g, ""), one.vatRate, one.vatKind, one.settlementDocumentId])).toEqual([[expect.stringContaining("2360"), "18", "vat18", "s14"], [expect.stringContaining("500"), "0", "vat0", "s14"]])
  })

  it("u3-S-01b: where the VAT is not split off the simple look offers nothing to send; the cash desk says what it charges on a sum without VAT", async () => {
    const debts = { debts: [owed(paper("s14", "sale", "14", "2026-12-10"), "1180.00", "180.00", "s1")], advances: [], paid: [], contracts: [contract("s1", "customer")] }
    respond = books({ start: { ...START, split: false }, open: debts })
    await open("bank_in", "operation=customer_payment&counterparty=serq&name=Serq", "ru")
    await press("invoice-s14")
    await press("vat-vat18")
    expect(find("vat-due")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books({ open: debts })
    await open("cash_in", "operation=customer_payment&counterparty=serq&name=Serq", "ru")
    await press("invoice-s14")
    await press("vat-exempt")
    expect(plain("vat-says")).toContain("НДС 212,40 ₼")
  })

  it("u3-S-04: a posted receipt says how much VAT went to the budget and how much still waits", async () => {
    respond = books({ saved: { ...CARD, kind: "bank_in", operation: "customer_payment", vat: { due: "900.00", left: "2700.00" } } })
    await open("bank_in", "", "ru", "p1")
    expect(plain("payment-vat")).toBe("НДС в бюджет: 900,00 ₼По этим накладным ещё ждёт оплаты НДС 2 700,00 ₼")
  })

  it("u3-D-34a: money a supplier returns takes his advance first, and says which", async () => {
    respond = books({ open: { debts: [], advances: [owed(paper("a1", "bank_out", "09", "2026-12-05"), "310.00")], paid: [{ documentId: "r1", contractId: "c8", date: "2026-12-01", paid: "590.00", document: paper("r1", "receipt", "01", "2026-12-01"), contractName: "8" }], contracts: [contract("c8", "supplier")] } })
    await open("bank_in", "operation=supplier_refund&counterparty=kofe&name=Kofe")
    await type("payment-amount", "400")
    const w = words("az").erpWork.payment
    const rows = [...at("payment-returned").querySelectorAll("li")].map((one) => one.textContent!.replace(/\s/g, " "))
    expect(rows).toEqual([expect.stringMatching(new RegExp(`Ödəniş 9.*${w.advanceTaken}.*310,00`)), expect.stringMatching(new RegExp(`Gəliş 1,.*${w.debtOpens}.*90,00`))])
  })

  it("u3-D-10: what the money went to is chosen from tiles; cash and our own accounts are one document in words", async () => {
    respond = books()
    await open("bank_out")
    const tiles = () => [...at("payment-kinds").querySelectorAll("button")].map((one) => one.dataset.testid)
    expect(tiles()).toEqual(["pay-supplier_payment", "pay-tax", "pay-own_transfer", "pay-cash_withdrawal", "pay-bank_fee", "pay-customer_refund", "pay-other_settlement", "pay-other_out"])
    await press("pay-cash_withdrawal")
    expect(nav.pushed.at(-1)).toBe("/accounting/cash/in/new?operation=from_bank&account=kb")
    // A transfer is offered when there is another account to move to.
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books({ start: { ...START, accounts: [account("kb")] } })
    await open("bank_out")
    expect(tiles()).not.toContain("pay-own_transfer")
  })

  it("u3-D-25: another expense asks for the account and goes without a counterparty; other settlements write their contract on the way", async () => {
    respond = books()
    await open("bank_out", "operation=other_out")
    await type("payment-amount", "30")
    await press("payment-next")
    expect([text("problem-costAccount"), find("problem-counterpartyId")]).toEqual([words("az").erpWork.payment.problems.costAccount, null])
    // A page that knows what is owed gives the account and the sum with it (the wages, card 047d).
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books()
    await open("bank_out", "operation=tax&against=522.02&sum=1645.00")
    expect(at<HTMLInputElement>("payment-amount").value.replace(/\s/g, "")).toBe("1645,00")
    expect(find("tax-account")).not.toBeNull()
    await press("payment-next")
    expect(find("problem-costAccount")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books({ open: { debts: [], advances: [], paid: [], contracts: [contract("w", "other", { without: true, name: "Müqaviləsiz" })] } })
    await open("bank_out", "operation=other_settlement&counterparty=kofe&name=Kofe")
    expect([find("pay-contract-w"), find("pay-contract-without")]).toEqual([null, null])
    await press("pay-contract-new")
    await type("pay-contract-number", "B-1")
    await press("pay-contract-save")
    expect(sent()).toMatchObject({ url: `${API}/payments/contract`, body: { kind: "other", counterpartyId: "kofe", number: "B-1" } })
  })

  it("a posted payment says what it wrote to the accounts and leads there; a draft and a document that moves nothing do not", async () => {
    const wrote = { document: { id: "p1", kind: "bank_out", number: CARD.number, date: CARD.date, legalEntityName: LD.name, counterpartyName: "", reversed: null }, owed: [], due: [], vatOffsets: [], saleVat: [], saleSettlements: [],
      entries: [{ kind: "payment.supplier", date: CARD.date, debit: { code: "531.01", name: "", role: "supplier", about: [], quantity: null, unit: "" }, credit: { code: "223.01", name: "", role: "money", about: [], quantity: null, unit: "" }, amount: "11800.00" }] }
    const withBooks = (saved: object) => (call: Call) => (call.url === `${API}/movements?document=p1` ? ok({ movements: wrote }) : books({ saved })(call))
    respond = withBooks(CARD)
    await open("bank_out", "", "ru", "p1")
    expect([at("document-entries").getAttribute("href"), plain("document-entries-sums")]).toEqual(["/accounting/entries?document=p1", "оплата 11 800,00"])
    for (const other of [{ ...CARD, state: "draft", repaid: [] }, { ...CARD, operation: "cash_withdrawal", lines: [], repaid: [] }]) {
      await act(async () => root.unmount())
      root = createRoot(container)
      respond = withBooks(other)
      await open("bank_out", "", "ru", "p1")
      expect(find("document-entries")).toBeNull()
    }
  })

  it("u3-D-37: a posted payment reads as text, and is taken back under «Daha çox»; «Dəyiş» opens the questions", async () => {
    respond = books({ saved: CARD })
    await open("bank_out", "posted=1", "az", "p1")
    expect([find("payment-done") !== null, plain("payment-sum"), plain("payment-repaid")]).toEqual([true, "−11 800,00 ₼", expect.stringContaining("Gəliş 15, 2 dekabr")])
    await press("payment-more")
    await press("command-unpost")
    expect(sent()).toMatchObject({ url: `${API}/payments/bank_out/p1/state`, body: { action: "unpost" } })
    await press("payment-edit")
    expect(find("payment-facts")).not.toBeNull()
  })
})

describe("«Cədvəl»: the program's own form", () => {
  beforeEach(sheet)

  it("u3-D-04: «Списание с расчетного счета» — every field of the program, the list of kinds, the accounts by the rules", async () => {
    respond = books()
    await open("bank_out", KOFE, "ru")
    expect(text("payment-title")).toBe("Списание с расчетного счета (создание)")
    expect(labels("payment-sheet")).toEqual([
      "Дата", "Вид операции", "По документу №", "от", "Получатель", "Сумма", "Договор", "Счет на оплату", "Ставка НДС", "Вид оплаты", "Сумма НДС", "Статья расходов", "Назначение платежа", "Комментарий",
      "Счет учета", "Организация", "Банковский счет", "Счет расчетов", "Счет авансов", "Погашение задолженности", "Списать НДС с депозитного счета", "Это оплата НДС", "НДС к начислению", "Подтверждено выпиской банка",
    ])
    expect(text("divide-payment")).toContain("Разбить платеж")
    expect([text("sheet-moneyAccount"), text("line-debtAccount-1"), text("line-advanceAccount-1")]).toEqual([expect.stringContaining("223.01"), expect.stringContaining("531.01"), expect.stringContaining("243.01")])
    expect(options("line-repay-1")).toEqual(["Автоматически", "По документу", "Не погашать"])
    expect(options("line-vatKind-1")).toEqual(["", "Сумма с НДС 18 %", "Сумма с НДС 0 %", "Освобождено от НДС"])
    // «Документ» is asked for when the payment is by a document.
    expect(find("line-document-1")).toBeNull()
    await choose("line-repay-1", "document")
    await choose("line-document-1", "r15")
    await type("sheet-amount", "11800")
    await choose("line-vatRate-1", "18")
    await choose("line-vatKind-1", "vat18")
    await press("sheet-bankConfirmed")
    await press("command-postAndClose")
    expect(body()).toMatchObject({ post: true, bankConfirmed: true, vatDue: false, lines: [{ amount: "11800", repay: "document", settlementDocumentId: "r15", vatRate: "18", vatKind: "vat18" }] })
    expect(nav.pushed.at(-1)).toBe("/accounting/bank")
  })

  it("u3-D-04: «Разбить платеж» — a table of lines, the sum of the payment is theirs", async () => {
    respond = books()
    await open("bank_out", KOFE, "ru")
    await press("divide-payment")
    await type("line-amount-1", "100")
    await type("line-amount-2", "50,5")
    expect(at<HTMLInputElement>("sheet-amount").value.replace(/\s/g, " ")).toBe("150,50")
    await press("line-remove-2")
    expect(at<HTMLInputElement>("sheet-amount").value).toContain("100,00")
  })

  it("u3-D-06: «Поступление на расчетный счет» — the payer, the article of income, the ticks of VAT; none is set", async () => {
    respond = books({ open: { ...OPEN, contracts: [contract("s1", "customer")] } })
    await open("bank_in", "operation=customer_payment&counterparty=serq&name=Serq", "ru")
    const names = labels("payment-sheet")
    expect(names).toEqual(expect.arrayContaining(["Плательщик", "Статья доходов", "Вид оплаты", "Это оплата НДС", "НДС к начислению", "Банковский счет"]))
    expect(names).not.toContain("Списать НДС с депозитного счета")
    expect(["sheet-vatDue", "sheet-vatPayment", "sheet-bankConfirmed"].map((id) => at<HTMLInputElement>(id).checked)).toEqual([false, false, false])
    expect([text("line-debtAccount-1"), text("line-advanceAccount-1")]).toEqual([expect.stringContaining("211.01"), expect.stringContaining("543.01")])
  })

  it("u3-D-07: the two forms of the cash desk have the number and the counterparty, the account of the cash desk", async () => {
    respond = books({ open: { ...OPEN, contracts: [contract("s1", "customer")] } })
    await open("cash_in", "operation=customer_payment&counterparty=serq&name=Serq", "ru")
    expect(labels("payment-sheet")).toEqual([
      "Номер", "Дата", "Вид операции", "Контрагент", "Сумма", "Договор", "Счет на оплату", "Ставка НДС", "Вид оплаты", "Сумма НДС", "Статья доходов", "Принято от", "Основание", "Приложение", "Комментарий", "Счет учета", "Организация", "Счет расчетов", "Счет авансов", "Погашение задолженности",
    ])
    expect(text("sheet-moneyAccount")).toContain("221.01")
  })

  it("u3-D-08: a cash order has what is printed on it, and no ticks of a bank document", async () => {
    respond = books()
    await open("cash_out", "operation=other_out", "ru")
    expect(["sheet-vatDue", "sheet-vatPayment", "sheet-vatFromDeposit", "sheet-bankConfirmed", "sheet-bankAccountId", "sheet-paperNumber"].map((id) => find(id))).toEqual([null, null, null, null, null, null])
    await type("sheet-person", "Əliyev R.")
    await type("sheet-amount", "10")
    await press("command-write")
    expect(body()).toMatchObject({ operation: "other_out", orderWords: { person: "Əliyev R.", basis: "", attached: "" }, amount: "10", lines: [] })
  })

  it("u3-D-11: the lists of kinds of the four documents, as the program orders them", async () => {
    const lists: Record<MoneyKind, string[]> = {
      bank_out: ["Оплата поставщику", "Возврат покупателю", "Уплата налога", "Прочие расчёты с контрагентами", "Перевод на другой счёт организации", "Снятие наличных", "Перечисление подотчетному лицу", "Комиссия банка", "Прочее списание"],
      bank_in: ["Оплата от покупателя", "Возврат от поставщика", "Прочие расчёты с контрагентами", "Перевод с другого счёта", "Взнос наличными из кассы", "Возврат от подотчетного лица", "Прочее поступление"],
      cash_in: ["Оплата от покупателя", "Получение наличных в банке", "Возврат от подотчетного лица"], cash_out: ["Оплата поставщику", "Возврат покупателю", "Взнос наличными в банк", "Выдача подотчетному лицу", "Прочий расход"],
    }
    for (const kind of Object.keys(lists) as MoneyKind[]) {
      respond = books()
      await open(kind, "", "ru")
      expect(options("sheet-operation").slice(1), kind).toEqual(lists[kind])
      await act(async () => root.unmount())
      root = createRoot(container)
    }
  })

  it("u3-D-12: a document that moves no money says which one does", async () => {
    respond = books()
    await open("bank_out", "operation=cash_withdrawal", "ru")
    expect(text("moves-nothing")).toBe(words("ru").erpWork.payment.twins.cash_withdrawal)
  })
})

describe("where a payment is started from", () => {
  it("u3-D-35: the bank offers both ways, who owes us and whom we owe; an account below zero is said and stops nothing", async () => {
    const page = { journal: "bank", more: false, today: "2026-12-25", total: "-20.00", mayWrite: true, legalEntities: [LD], parties: [], days: [dayFigures("2026-12-25", "0", "0", "20")], accounts: [account("kb", { balance: "-20.00" })], spent: [], rows: [], owed: { customer: { parties: [], total: "0.00", owed: 0 }, supplier: PARTIES } }
    respond = (call) => (call.url.startsWith(`${API}/money/bank`) ? ok(page) : books({ start: { ...START, places: { "": "0.00", kb: "-20.00" } } })(call))
    await show(createElement(MoneyJournalPage, { journal: "bank" }))
    expect([at("new-in").getAttribute("href"), at("new-out").getAttribute("href")]).toEqual(["/accounting/bank/in/new", "/accounting/bank/out/new"])
    expect([find("debts-customer"), at("debt-pay-kofe").getAttribute("href")]).toEqual([null, `/accounting/bank/out/new?operation=supplier_payment&counterparty=kofe&name=${new URLSearchParams({ n: "Kofe İdxal MMC" }).toString().slice(2)}`])
    expect(plain("debt-kofe")).toContain("1 gün gecikir")
    await act(async () => root.unmount())
    root = createRoot(container)
    await open("bank_out", "operation=tax")
    await type("payment-amount", "10")
    expect([find("below-zero") !== null, plain("payment-change")]).toEqual([true, expect.stringContaining("→ −30,00 ₼")])
    await press("tax-521.02")
    await press("payment-next")
    await press("payment-post")
    expect(body()).toMatchObject({ operation: "tax", costAccount: "521.02", amount: "10", post: true })
  })
})
