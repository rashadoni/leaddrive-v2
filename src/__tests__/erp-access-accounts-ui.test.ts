// @vitest-environment jsdom
/**
 * «Kim nə edir» and «Nə hansı hesaba düşür» as a person sees them, and the accounts in a document (ERP card 023), on the
 * real components. The API is `fetch`; what a profile opens and what the base keeps is proved on Postgres
 * (erp-access-accounts-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/settings/accounts", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
const session = vi.hoisted(() => ({ user: { id: "u1", role: "sales", erpProfile: "chief" as string } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { AccessPeople, OFFERED_PROFILES } from "@/components/erp/access-people"
import { AccountRules } from "@/components/erp/account-rules"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { WarehousePanel } from "@/components/erp/warehouse-panel"
import { ERP_PROFILES, type ErpProfile } from "@/lib/erp/access"
import { accountFor, BEGINNING, RULE_KINDS, rulesInForce, SUPPLIED_RULES, type AccountRule } from "@/lib/erp/account-rules"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { commandsOf, type DocumentKind } from "@/lib/erp/documents"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: Record<string, unknown> | null }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const BOOKS = "/api/v1/accounting"
const STOCK = "/api/v1/warehouse"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = ""
  nav.pushed = []
  session.user = { id: "u1", role: "sales", erpProfile: "chief" }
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
  // Not one word of the screen is missing in the language it was shown in.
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
const text = (id: string) => at(id).textContent ?? ""
const pressOn = async (el: Element) => { await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
const press = (id: string) => pressOn(at(id))
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle(5)
}
const sent = () => calls.filter((one) => one.method !== "GET").at(-1)

const PEOPLE = [
  { id: "keeper", name: "Nigar Səfərova", email: "n@x.az", profile: "storekeeper", byRole: false, readsByRole: false },
  { id: "boss", name: "Rauf Qasımov", email: "r@x.az", profile: "administrator", byRole: true, readsByRole: false },
  { id: "new", name: "Leyla Hüseynova", email: "l@x.az", profile: null, byRole: false, readsByRole: false },
]
const team = (call: Call) => (call.url === `${BOOKS}/access` ? ok({ people: PEOPLE, me: "u1" })
  : call.method === "PUT" ? ok({ person: { ...PEOPLE.find((one) => call.url.endsWith(`/${one.id}`))!, profile: call.body!.profile } }) : null)

describe("«Kim nə edir»", () => {
  it.each(["az", "ru", "en"])("u1-A-88: six profiles by their names, with what each opens and closes, in %s", async (locale) => {
    respond = team
    await show(createElement(AccessPeople), locale)
    const w = words(locale).erpWork.access
    expect([...OFFERED_PROFILES].sort()).toEqual([...ERP_PROFILES].sort())
    // Whoever has no rights yet is the first to be asked about.
    expect(container.querySelector('[data-person="new"]')!.getAttribute("aria-pressed")).toBe("true")
    for (const profile of ERP_PROFILES) {
      expect(text(`job-${profile}`)).toContain(w.jobs[profile].name)
      await press(`job-${profile}`)
      expect(at("access-can").querySelectorAll("li").length, profile).toBeGreaterThan(1)
      expect(Boolean(find("access-cannot")), profile).toBe(profile !== "administrator")
    }
    await press("job-storekeeper")
    expect(text("access-can")).toContain(w.deeds.receive)
    expect(text("access-can")).not.toContain(w.deeds.eqaime)
    expect(text("access-cannot")).toContain(w.closed.prices)
    await press("job-sales")
    expect(text("access-can")).not.toContain(w.deeds.receive)
    expect(text("access-cannot")).toContain(w.closed.cost)
    await press("job-chief")
    expect(text("access-can")).toContain(w.deeds.accounts)
    expect([...at("access-cannot").querySelectorAll("li")].map((li) => li.textContent)).toEqual([w.closed.people])
  })

  it("u1-A-87: one press gives the whole job, another takes it away; an administrator's and one's own stay", async () => {
    respond = team
    await show(createElement(AccessPeople))
    expect(text("access-waiting")).toBe("1 nəfər hüquqsuz")
    expect(at<HTMLButtonElement>("access-save").disabled).toBe(true)
    await press("job-accountant")
    await press("access-save")
    expect(sent()).toEqual({ method: "PUT", url: `${BOOKS}/access/new`, body: { profile: "accountant" } })
    expect(find("access-waiting")).toBeNull()
    expect(text("access-now")).toBe("İndi: Mühasib")
    await press("access-take")
    expect(sent()!.body).toEqual({ profile: null })
    expect(text("access-now")).toBe("İndi hüququ yoxdur")
    await pressOn(container.querySelector('[data-person="boss"]')!)
    expect(find("access-save")).toBeNull()
    await press("job-viewer")
    expect(at("job-administrator").getAttribute("aria-pressed")).toBe("true")
  })

  it("the refusal of the server is said, and the choice stays", async () => {
    respond = (call) => (call.method === "PUT" ? { status: 409, body: { code: "CHANGED" } } : team(call))
    await show(createElement(AccessPeople))
    await press("job-viewer")
    await press("access-save")
    expect(text("access-failed")).toContain("indicə başqası dəyişib")
    expect(at("job-viewer").getAttribute("aria-pressed")).toBe("true")
  })

  it.each([["sales", ["sale"]], ["storekeeper", ["receive", "sale", "transfer", "count", "own", "writeoff"]], ["viewer", []]] as [ErpProfile, string[]][])(
    "u1-A-87: the panel of a %s opens only the jobs of the profile", async (profile, opens) => {
      session.user = { id: "u1", role: "sales", erpProfile: profile }
      respond = (call) => (call.url === `${STOCK}/summary` ? ok({
        today: "2026-12-24", items: 3, negative: 0, eqaime: { missing: 0, late: 0, lateNames: [], withNumber: 0 }, warehouses: [{ id: "main", name: "Əsas anbar", items: 3, negative: 0 }], days: [], drafts: { count: 0, first: [] }, recent: [],
        mayWrite: profile !== "viewer", start: null,
      }) : null)
      await show(createElement(WarehousePanel))
      const links = ["receive", "sale", "transfer", "count", "own", "writeoff"].filter((tile) => at(`panel-${tile}`).getAttribute("href")!.endsWith("/new"))
      expect(links).toEqual(opens)
    })
})

// The rules as the server gives them; a change comes back as one more edition.
const ACCOUNTS = parseSupply(CHART_SUPPLY).map(({ area: _area, ...account }) => ({ ...account, id: account.code, supplied: true }))
const EDITIONS = Object.entries(SUPPLIED_RULES).flatMap(([groupKey, roles]) => Object.entries(roles!).map(([role, accountCode]) => ({
  id: `${role}-${groupKey}`, role, groupKey, legalEntityId: "", validFrom: BEGINNING, revision: 1, accountCode, supplied: true, reason: "", authorName: "", createdAt: "2026-12-01T10:00:00",
})))
/** No posted document asks for the account: a change is made without a question (card 024 asks it, erp-contracts-debt-ui). */
const UNTOUCHED = { count: 0, from: null, to: null, days: [], documents: [] }
const books = (more: { mayWrite?: boolean; editions?: object[] } = {}) => {
  const editions: object[] = [...EDITIONS, ...(more.editions ?? [])]
  const answer = () => ({ editions: [...editions], accounts: ACCOUNTS, legalEntities: [{ id: "ld", name: "LD TEST MMC" }], today: "2026-12-24", mayWrite: more.mayWrite !== false })
  return (call: Call) => {
    if (call.url.startsWith(`${BOOKS}/account-rules/affected?`)) return ok(UNTOUCHED)
    if (call.url !== `${BOOKS}/account-rules`) return null
    if (call.method === "POST") {
      if (call.body!.accountCode === "601.04") return { status: 400, body: { code: "ACCOUNT_NOT_IN_LIST" } }
      editions.push({ id: `mine-${editions.length}`, ...call.body, revision: editions.length, supplied: false, reason: "", authorName: "Aysel Məmmədova", createdAt: "2026-12-24T12:00:00" })
    }
    return ok(answer(), call.method === "POST" ? 201 : 200)
  }
}

describe("«Nə hansı hesaba düşür»", () => {
  it.each(["az", "ru", "en"])("u1-A-40: goods on an example — what lies, what is sold, the VAT — and every kind has its words, in %s", async (locale) => {
    respond = books()
    await show(createElement(AccountRules), locale)
    const code = (role: string) => text(`code-${role}`)
    expect(["stock", "inputVat", "income", "expense", "saleVat"].map(code)).toEqual(["205.01", "241.03", "601.01.1", "701.01", "701.05.1"])
    expect(text("rule-stock")).toContain("Anbarlarda olan mallar")
    expect(text("rules-whose")).toBe(words(locale).erpWork.rules.byProgram)
    await press("kinds-all")
    for (const kind of RULE_KINDS) {
      await press(`kind-${kind}`)
      expect(at(`kind-${kind}`).textContent!.length, kind).toBeGreaterThan(3)
    }
    await press("kind-services")
    // A service lies in no warehouse, and does not leave one.
    expect(find("rule-stock")).toBeNull()
    expect(text("rule-expense")).toContain(words(locale).erpWork.rules.roles.expense.service)
    await press("kind-materials")
    expect([code("stock"), code("income")]).toEqual(["201.01", words(locale).erpWork.rules.noAccount])
  })

  it("u1-A-37: the choice is narrowed to what suits the cell; a number that is not in the list is refused at its place", async () => {
    respond = books()
    nav.query = "table=settlements"
    await show(createElement(AccountRules))
    await press("change-customer")
    const offered = () => [...at("rule-choices").querySelectorAll("button")].map((one) => one.getAttribute("data-testid")!.replace("choice-", ""))
    expect(offered()).toContain("211.01")
    await press("rule-all")
    // Only active accounts of settlements: no payable, no money, no group.
    for (const not of ["531.01", "1010", "223.01", "211"]) expect(offered()).not.toContain(not)
    expect(offered()).toEqual(expect.arrayContaining(["211.01", "211.21"]))
    await type("rule-search", "1010")
    expect(text("rule-refused")).toBe("«1010» hesabı bura uyğun deyil. Uyğun olanlar:")
    expect(at("rule-search").getAttribute("aria-invalid")).toBe("true")
    expect(at<HTMLButtonElement>("rule-save").disabled).toBe(true)
    await type("rule-search", "valyutada")
    expect(find("rule-refused")).toBeNull()
    expect(offered()).toContain("211.21")
    expect(calls.filter((one) => one.method === "POST")).toEqual([])
  })

  it("u1-A-47: another account from a day on; the change waits for its day, says who made it, and is put back in one press", async () => {
    respond = books()
    await show(createElement(AccountRules))
    await press("kind-services")
    await press("change-income")
    expect(text("rule-history")).toContain("Proqram özü qoyub")
    await press("choice-601.02")
    // The first of the next month is offered: documents before it stay on the old account.
    expect(at("since-month").getAttribute("aria-pressed")).toBe("true")
    expect(text("since-means")).toBe("Bu günə qədərki sənədlər əvvəlki hesabda qalır.")
    await press("rule-save")
    expect(sent()!.body).toEqual({ role: "income", groupKey: "services", legalEntityId: "", validFrom: "2027-01-01", accountCode: "601.02" })
    expect(text("edition-0")).toContain("601.01.1 → 601.02")
    expect(text("edition-0")).toContain("Aysel Məmmədova, bu gün · başlayır: 1 yanvar 2027")
    await press("rule-cancel")
    expect([text("code-income"), text("ahead-income")]).toEqual(["601.01.1", "1 yanvar 2027: 601.02"])
    await press("change-income")
    await press("undo-0")
    expect(sent()!.body).toMatchObject({ validFrom: "2027-01-01", accountCode: null })
    expect(text("edition-0")).toContain("601.02 → 601.01.1")
    // What the server refuses is said the same way.
    await press("choice-601.04")
    await press("since-beginning")
    expect(text("since-means")).toBe("Bütün sənədlər, köhnələr də, bu hesabla görünəcək.")
    await press("rule-save")
    expect(text("rule-refused")).toContain("«601.04»")
  })

  it("offers a reader nothing the server would refuse", async () => {
    respond = books({ mayWrite: false })
    await show(createElement(AccountRules), "ru")
    expect(text("change-stock")).toBe("Посмотреть")
    await press("change-stock")
    expect([find("rule-save"), find("rule-search")]).toEqual([null, null])
    await press("rule-cancel")
    await press("look-sheet")
    expect(find("sheet-add")).toBeNull()
  })

  it.each([
    // Rules A-40 and A-41: the conditions and the columns of each.
    ["items", ["Организация", "Вид номенклатуры", "Счёт учёта", "Счёт доходов", "Счёт расходов", "НДС по приобретённым ценностям", "НДС по реализации", "Действует с"]],
    ["settlements", ["Организация", "Счёт расчётов с поставщиком", "Счёт авансов выданных", "Счёт расчётов с покупателем", "Счёт авансов полученных", "Действует с"]],
  ])("u1-A-39: the table «%s» has the conditions and the accounts of the program for its columns", async (table, columns) => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    nav.query = `table=${table}`
    respond = books({ editions: [{ id: "mine", role: "stock", groupKey: "goods", legalEntityId: "ld", validFrom: "2026-10-01", revision: 1, accountCode: "205.02", supplied: false, reason: "", authorName: "A", createdAt: "2026-09-30T10:00:00" }] })
    await show(createElement(AccountRules), "ru")
    expect([...at("rules-sheet").querySelectorAll("th")].map((th) => th.textContent)).toEqual(columns)
    if (table === "settlements") {
      expect(find("sheet-empty")).toBeTruthy()
      expect(text("sheet-program")).toContain("531.01")
      return
    }
    // The program's eleven rows, and one's own over them with its organization and day.
    const rows = [...at("rules-sheet").querySelectorAll("tbody tr")]
    expect(rows).toHaveLength(12)
    expect([...rows[0].querySelectorAll("td")].map((td) => td.textContent)).toEqual(["LD TEST MMC", "Товары", "205.02", "", "", "", "", "01.10.2026"])
    await pressOn(at("rules-sheet").querySelector('tr[data-kind="product"] td[data-role="income"] button')!)
    expect(text("rule-change")).toContain("Готовая продукция")
  })

  it("u1-A-41: a row of settlements is added by the organization alone", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    nav.query = "table=settlements"
    respond = books()
    await show(createElement(AccountRules))
    await press("sheet-add")
    expect(find("sheet-kind")).toBeNull()
    const choose = at<HTMLSelectElement>("sheet-organization")
    await act(async () => { choose.value = "ld"; choose.dispatchEvent(new Event("change", { bubbles: true })) })
    await press("sheet-put-advanceIn")
    await press("rule-all")
    await press("choice-543.21")
    await press("since-today")
    await press("rule-save")
    expect(sent()!.body).toEqual({ role: "advanceIn", groupKey: "", legalEntityId: "ld", validFrom: "2026-12-24", accountCode: "543.21" })
  })

  it("u1-A-39: the third table — the cash desk stands in it by itself, and a company without a bank account is led to write one", async () => {
    respond = books()
    nav.query = "table=money"
    await show(createElement(AccountRules))
    expect(text("code-money-cash")).toBe("221.01")
    expect(text("rules-money")).toContain("Bank hesabınız hələ siyahıda yoxdur")
    expect(at("rules-money").querySelector("a")!.getAttribute("href")).toBe("/accounting/settings/money")
    expect(find("rule-cells")).toBeNull()
  })
})

describe("the accounts in a document", () => {
  const LINE = { lineNo: 1, itemId: "bean", itemName: "Qəhvə", unit: "ədəd", quantity: "10.000", price: "20.00", amount: "200.00", vatRate: "18", vat: "36.0000", total: "236.00", warehouseId: null, warehouseName: "", accounted: null, account: "", costAccount: "", costItemId: "", costItemName: "" }
  const card = (kind: DocumentKind, more: object = {}) => ({
    id: "d1", kind, legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000004", date: "2026-12-22T11:08:00", state: "posted", priceMode: "on_top", comment: "", authorName: "admin",
    totals: { amount: "200.00", vat: "36.00", total: "236.00" }, operation: "goods", counterpartyId: "party", counterpartyName: "Dəniz Otel", warehouseId: "main", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "",
    incomingNumber: "MT260900012345", incomingDate: "2026-12-22", invoiceId: null, invoice: null, basis: "", costAccountsInLines: false, costAccount: "", costItemId: "", costItemName: "", responsible: "", stocktaking: null, bankAccount: "", signed: false, originalReceived: false,
    lines: [LINE], commands: commandsOf("posted", kind), basedOn: [], eqaimeEntry: null, accountsOpen: true, updatedAt: "2026-12-22T11:08:00.000Z", ...more,
  })
  const inForce = rulesInForce(EDITIONS as AccountRule[])
  const ask = (role: string, groupKey: string) => accountFor(inForce, { role: role as AccountRule["role"], groupKey, legalEntityId: "ld", day: "2026-12-22" }).code
  const accounts = (call: Call) => {
    if (!call.url.startsWith(`${BOOKS}/document-accounts?`)) return null
    const kinds = Object.fromEntries(["goods", "materials", "services"].map((kind) => [kind, Object.fromEntries(["stock", "inputVat", "income", "expense", "saleVat"].map((role) => [role, ask(role, kind)]))]))
    return ok({ kinds, settlement: { supplier: "531.01", advanceOut: "243.01", customer: "211.01", advanceIn: "543.01" }, names: { "205.01": "Anbarlarda olan mallar" }, items: { bean: "goods" },
      costs: call.url.includes("costs=1") ? { accounts: [{ code: "721.05", name: "İnzibati", byItem: true }, { code: "731.09", name: "Əvəzsiz", byItem: false }], items: [{ id: "off", name: "Materialların silinməsi" }, { id: "ofis", name: "Ofis" }], usual: { account: "721.05", itemId: "off" } } : null })
  }
  const page = (kind: DocumentKind, more: object = {}) => (call: Call) => accounts(call)
    ?? (call.url === `${STOCK}/documents/${kind}/d1` ? ok({ document: { ...card(kind, more), ...(call.method === "PATCH" ? { accountsOpen: true } : {}) }, legalEntities: [{ id: "ld", name: "LD TEST MMC" }], mayWrite: true })
      : call.url === `${STOCK}/warehouses` ? ok({ warehouses: [{ id: "main", name: "Əsas anbar", responsible: null }], mainId: "main", mayWrite: true }) : null)
  const open = (kind: DocumentKind, locale?: string) => show(createElement(StockDocumentPage, { kind, id: "d1" }), locale)

  it("u1-A-46: the sheet shows the accounts of the lines and of the settlements, and hides them on a press", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = page("receipt")
    await open("receipt")
    expect([text("line-account-1"), text("line-vat-account-1")]).toEqual(["205.01", "241.03"])
    expect([text("settlement-supplier"), text("settlement-advanceOut")]).toEqual(["531.01", "243.01"])
    // They are asked for the day and the organization of the document.
    const query = new URL(`http://x${calls.find((one) => one.url.includes("document-accounts"))!.url}`).searchParams
    expect([query.get("day"), query.get("organization"), query.get("items")]).toEqual(["2026-12-22", "ld", "bean"])
    await press("accounts-toggle")
    expect([find("line-account-1"), find("document-settlement-accounts")]).toEqual([null, null])
    await press("accounts-toggle")
    expect(text("line-account-1")).toBe("205.01")
  })

  it("u1-A-46: the document as text has them beside it for the accountant; whoever does not read the books is not shown and does not ask", async () => {
    // Not posted, it says which accounts it would take; a posted one says what it wrote (erp-entries-ui).
    respond = page("sale", { state: "marked", commands: commandsOf("marked", "sale") })
    await open("sale", "ru")
    expect(text("accounts-of-1")).toContain("склад205.01выручка601.01.1себестоимость701.01")
    expect(text("accounts-of-settlement")).toContain("236,00 ₼211.01")
    expect(text("accounts-of-vat")).toContain("36,00 ₼701.05.1")
    expect(at("accounts-from").getAttribute("href")).toBe("/accounting/settings/accounts")
    calls = []
    respond = page("sale", { accountsOpen: false, sums: false })
    await act(async () => root.unmount())
    root = createRoot(container)
    await open("sale")
    expect(find("document-accounts")).toBeNull()
    expect(calls.some((one) => one.url.includes("document-accounts") && one.url.includes("bean"))).toBe(false)
  })

  it("u1-A-46a#023: «Tələbnamə qaiməsi» stands on 721.05 with its cost item, and another is chosen for the document or for a line", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = page("requisition", { costAccount: "721.05", costItemId: "off", costItemName: "Materialların silinməsi" })
    await open("requisition")
    await press("document-tab-accounts")
    expect(text("document-own-account")).toContain("721.05 İnzibati")
    const item = at<HTMLSelectElement>("document-cost-item")
    expect(item.value).toBe("off")
    await act(async () => { item.value = "ofis"; item.dispatchEvent(new Event("change", { bubbles: true })) })
    await press("command-write")
    expect(sent()!.body).toMatchObject({ costAccountsInLines: false, costAccount: "721.05", costItemId: "ofis" })
    await press("document-cost-accounts")
    expect([find("document-cost-item"), find("document-tab-accounts")]).toEqual([null, null])
    expect(at("line-cost-account-1").textContent).toContain("721.05")
    await press("command-write")
    expect(sent()!.body).toMatchObject({ costAccountsInLines: true })
    expect(sent()!.body).not.toHaveProperty("costAccount")
  })

  it("u2-B-435#023: a warehouse that holds one item on two accounts is counted by both, each card naming its own", async () => {
    const held = [{ itemId: "bean", itemName: "Qəhvə", unit: "ədəd", quantity: "5.000", account: "205.01" }, { itemId: "bean", itemName: "Qəhvə", unit: "ədəd", quantity: "3.000", account: "205.02" }]
    respond = (call) => (call.url.startsWith(`${STOCK}/documents/stocktaking/fill`) ? ok({ lines: held }) : page("stocktaking", { state: "draft", commands: commandsOf("draft", "stocktaking"), lines: [] })(call))
    await open("stocktaking")
    const cards = [...at("count-cards").querySelectorAll("article")]
    expect(cards.map((one) => /hesab 205\.0\d/.exec(one.textContent!)?.[0])).toEqual(["hesab 205.01", "hesab 205.02"])
    await pressOn(cards[1].querySelector('[data-testid="shelf-same-bean"]')!)
    await pressOn([...at("count-cards").querySelectorAll("article")][0].querySelector('[data-testid="shelf-same-bean"]')!)
    await press("count-finish")
    expect((sent()!.body!.lines as { account: string; quantity: string }[]).map((line) => [line.account, line.quantity]).sort()).toEqual([["205.01", "5"], ["205.02", "3"]])
  })
})
