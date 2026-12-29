// @vitest-environment jsdom
/** ERP card 013: «Склады», «Контрагенты», the two lists of items and «Проведение документов» as a person sees them. */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({
  useRouter: () => router, usePathname: () => "/warehouse/warehouses", useSearchParams: () => new URLSearchParams(nav.query),
}))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true } } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { WarehouseCard, WarehousesList } from "@/components/erp/warehouses"
import { CounterpartyCard, CounterpartiesList } from "@/components/erp/counterparties"
import { StatementItems } from "@/components/erp/statement-items"
import { PostingSettingsForm } from "@/components/erp/posting-settings"
import { voenMissingForInvoice } from "@/lib/erp/warehouses"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } = () => ({ status: 404, body: { code: "NOT_FOUND" } })
let container: HTMLDivElement
let root: Root
const onError = vi.fn()

beforeEach(() => {
  calls = []
  nav.query = ""
  nav.pushed = []
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const call = { method: init?.method ?? "GET", url, body }
    calls.push(call)
    const answer = respond(call)
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  expect(onError).not.toHaveBeenCalled()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  await settle()
  await settle()
}
const at = <T extends Element = HTMLElement>(selector: string): T => {
  const found = container.querySelector<T>(selector)
  if (!found) throw new Error(`nothing on the screen for ${selector}`)
  return found
}
const press = async (el: Element) => { await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle() }
const ok = (data: unknown) => ({ body: { success: true, data } })
const labels = () => [...container.querySelectorAll("[data-field] > label")].map((label) => label.textContent?.replace("*", "").trim())

const WAREHOUSES = [
  { id: "w1", code: "00-000001", name: "Əsas anbar", kind: "wholesale", comment: "", responsible: "Əliyev Rəşad" },
  { id: "w2", code: "00-000002", name: "Topdan satış anbar", kind: "wholesale", comment: "filial", responsible: null },
]
const CARD = {
  ...WAREHOUSES[0], updatedAt: "2026-12-22T10:00:00.000Z",
  history: [{ id: "h2", validFrom: "2026-12-01", fullName: "Əliyev Rəşad" }, { id: "h1", validFrom: null, fullName: "Quliyev Orxan" }],
}
const PARTY = {
  id: "c1", erpKind: null, name: "LD Alıcı MMC", fullName: "", folderId: null, country: "Azərbaycan", voen: "", bankName: "", bankAccount: "",
  address: "", phone: "", contactPersonId: null, comment: "", contacts: [{ id: "p1", fullName: "Həsənova Nərmin", phone: "+994501112233" }],
  locked: [], fromRegister: false, updatedAt: "2026-12-22T10:00:00.000Z",
}

describe("«Склады»", () => {
  it("u2-B-208: the list of the company's warehouses opens each card", async () => {
    respond = () => ok({ warehouses: WAREHOUSES, mainId: null, mayWrite: true })
    await show(createElement(WarehousesList))
    expect([...container.querySelectorAll("[data-warehouse]")].map((row) => row.getAttribute("data-warehouse"))).toEqual(["00-000001", "00-000002"])
    expect(at('a[href="/warehouse/warehouses/w2"]').textContent).toBe("Topdan satış anbar")
    expect(at('[data-testid="warehouse-create"] a, a[data-testid="warehouse-create"]').getAttribute("href")).toBe("/warehouse/warehouses/new")
  })

  it("u2-B-210: the program's columns and «Əsas olaraq istifadə et» marks the person's own main warehouse", async () => {
    let mainId: string | null = null
    respond = (call) => {
      if (call.method === "POST" && call.url.endsWith("/w2/main")) { mainId = "w2"; return ok({ mainId }) }
      return ok({ warehouses: WAREHOUSES, mainId, mayWrite: false })
    }
    await show(createElement(WarehousesList))
    expect([...container.querySelectorAll("thead th")].map((th) => th.textContent).slice(0, 5)).toEqual(["Adı", "Kod", "Anbarın növü", "Pərakəndə satış qiymətlərinin növü", "Şərh"])
    expect(at('[data-warehouse="00-000002"]').textContent).toContain("Topdan anbar")
    expect(container.querySelector('[data-testid="main-mark"]')).toBeNull()
    // Choosing one's own main warehouse asks no write right: the button is there for a reader too.
    await press(at('[data-testid="make-main-00-000002"]'))
    expect(calls.some((call) => call.method === "POST" && call.url === "/api/v1/warehouse/warehouses/w2/main")).toBe(true)
    expect(at('[data-warehouse="00-000002"] [data-testid="main-mark"]').textContent).toBe("Əsas")
    expect(container.querySelector('[data-testid="make-main-00-000002"]')).toBeNull()
    expect(container.textContent).toContain("Əsas olaraq istifadə et")
  })

  it("u2-B-209: the card has the name, the wholesale kind, the person in charge with its history and the comment — no address", async () => {
    respond = (call) => (call.url.endsWith("/warehouses/w1") ? ok({ warehouse: CARD, mayWrite: true }) : ok({ warehouse: CARD }))
    await show(createElement(WarehouseCard, { id: "w1" }))
    expect(labels()).toEqual(["Adı", "Anbarın növü", "Məsul şəxs", "Şərh"])
    expect(at<HTMLSelectElement>("#warehouse-kind").disabled).toBe(true)
    expect([...at<HTMLSelectElement>("#warehouse-kind").options].map((one) => one.textContent)).toEqual(["Topdan anbar"])
    expect(at<HTMLInputElement>("#warehouse-responsible").value).toBe("Əliyev Rəşad")
    expect(container.textContent).not.toMatch(/Ünvan|Telefon|Vəzifə/)
    await press(at('[data-testid="responsible-history"]'))
    const records = document.body.querySelector('[data-testid="responsible-records"]')!
    expect(records.textContent).toContain("Əliyev Rəşad")
    expect(records.textContent).toContain("əvvəldən — Quliyev Orxan")
    // A new person in charge goes in with the card; the server writes it from today.
    await act(async () => {
      const input = at<HTMLInputElement>("#warehouse-responsible")
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Məmmədova Leyla")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await press(at('[data-testid="warehouse-save"]'))
    const sent = calls.find((call) => call.method === "PATCH")
    expect(sent?.body).toEqual({ name: "Əsas anbar", comment: "", responsible: "Məmmədova Leyla", updatedAt: CARD.updatedAt })
  })
})

describe("«Контрагенты»", () => {
  it("u1-A-57: the list in its folders, and the card with the program's fields in its order", async () => {
    respond = () => ok({ counterparties: [{ id: "c1", name: "LD Alıcı MMC", voen: "1700000001", erpKind: "legal", folderId: null }], total: 1, folders: [{ id: "f1", name: "Təchizatçılar", parentId: null }], mayRead: true, mayWrite: true, mayAddContacts: true })
    await show(createElement(CounterpartiesList))
    expect(at('[data-folder="Təchizatçılar"]')).toBeTruthy()
    expect(at('[data-counterparty="LD Alıcı MMC"]').textContent).toContain("1700000001")
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = () => ok({ counterparty: PARTY, folders: [{ id: "f1", name: "Təchizatçılar", parentId: null }], mayRead: true, mayWrite: true, mayAddContacts: true })
    await show(createElement(CounterpartyCard, { id: "c1" }))
    expect(labels()).toEqual([
      "Kontragentin növü", "Proqramdakı adı", "Sənədlər üçün ad", "Qrupa daxildir", "Qeydiyyatda olduğu ölkə", "VÖEN",
      "Bank", "Hesabın nömrəsi", "Ünvan", "Telefon", "Əlaqə şəxsi", "Şərh",
    ])
    expect(container.textContent).toContain("Əsas bank hesabı")
    expect(container.textContent).toContain("Ünvan və telefon")
    expect(container.textContent).not.toMatch(/KPP|OQRN|ОГРН|1СПАРК|ЭДО/)
    // A company the CRM made starts as «Hüquqi şəxs»; its contacts are who may be the contact person.
    expect(at<HTMLSelectElement>("#counterparty-erpKind").value).toBe("legal")
    expect([...at<HTMLSelectElement>("#counterparty-contactPersonId").options].map((one) => one.textContent)).toEqual(["Seçilməyib", "Həsənova Nərmin · +994501112233"])
    // Without VÖEN an e-qaimə is not sent: the card says it.
    expect(at('[data-testid="voen-missing"]').textContent).toContain("e-qaimə")
    expect(voenMissingForInvoice({ voen: "" })).toBe(true)
    expect(voenMissingForInvoice({ voen: "1700000001" })).toBe(false)
    // «Наименование для документов» follows the name until it is written apart.
    await act(async () => {
      const input = at<HTMLInputElement>("#counterparty-name")
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "LD Alıcı ASC")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(at<HTMLTextAreaElement>("#counterparty-fullName").value).toBe("LD Alıcı ASC")
  })

  it("u1-A-57: a field the person may not change stays read-only and is not sent", async () => {
    respond = (call) => call.method === "PATCH"
      ? ok({ counterparty: { ...PARTY, comment: "yeni" } })
      : ok({ counterparty: { ...PARTY, name: "443 Aptek", locked: ["name", "address", "phone"], fromRegister: true }, folders: [], mayRead: true, mayWrite: true, mayAddContacts: false })
    await show(createElement(CounterpartyCard, { id: "c1" }))
    expect(at<HTMLInputElement>("#counterparty-name").disabled).toBe(true)
    expect(at('[data-field="name"]').textContent).toContain("1C")
    expect(container.querySelector('[data-testid="person-create"]')).toBeNull()
    await press(at('[data-testid="counterparty-save"]'))
    const sent = calls.find((call) => call.method === "PATCH")!.body as Record<string, unknown>
    expect(Object.keys(sent)).not.toContain("name")
    expect(Object.keys(sent)).not.toContain("address")
    expect(sent.updatedAt).toBe(PARTY.updatedAt)
  })
})

describe("«Прочие доходы и расходы», «Статьи затрат»", () => {
  it("u2-B-212: two lists, each says where its items are chosen", async () => {
    for (const [kind, title, path] of [["otherIncomeExpenses", "Digər gəlirlər və xərclər", "/other-income-expenses"], ["costItems", "Xərc maddələri", "/cost-items"]] as const) {
      respond = () => ok({ items: [{ id: "i1", name: "İnventar artıqlığı" }], mayWrite: true })
      await show(createElement(StatementItems, { kind }))
      expect(container.querySelector("h1")?.textContent).toContain(title)
      expect(at('[data-testid="statement-items"]').textContent).toContain("İnventar artıqlığı")
      expect(calls.some((call) => call.url === `/api/v1/warehouse${path}`)).toBe(true)
      await act(async () => root.unmount())
      root = createRoot(container)
      calls = []
    }
  })
})

describe("«Проведение документов»", () => {
  it("u1-A-29: the switch is off and closed, with the reason", async () => {
    respond = () => ok({ settings: { allowNegativeStock: false, allowNegativeStockOpen: false } })
    await show(createElement(PostingSettingsForm))
    const box = at<HTMLInputElement>('[data-setting="allowNegativeStock"] input[type="checkbox"]')
    expect(box.checked).toBe(false)
    expect(box.disabled).toBe(true)
    expect(at('[data-setting="allowNegativeStock"]').textContent).toContain("Uçot məlumatlarına görə qalıq olmadıqda ehtiyatların silinməsinə icazə ver")
    expect(at('[data-testid="negative-stock-closed"]').textContent!.length).toBeGreaterThan(10)
  })

  it("says on an example what happens when goods are short, and from which month the cost is counted", async () => {
    respond = () => ok({ settings: { allowNegativeStock: false, allowNegativeStockOpen: false }, costFrom: "2026-10-01" })
    await show(createElement(PostingSettingsForm))
    expect(at('[data-testid="stock-answer"]').textContent).toBe("Yox, proqram dayandıracaq")
    expect(at('[data-testid="posting-cost"]').textContent).toContain("Oktyabr 2026 ayından")
    expect(at<HTMLAnchorElement>('[data-testid="posting-cost"] a').getAttribute("href")).toBe("/accounting/cost")
    session.user = { ...session.user, modules: { warehouse: true, accounting: false } }
    respond = () => ok({ settings: { allowNegativeStock: false, allowNegativeStockOpen: false }, costFrom: null })
    await show(createElement(PostingSettingsForm), "ru")
    expect(at('[data-testid="posting-cost"]').textContent).toContain("Ещё не считаем")
    expect(container.querySelector('[data-testid="posting-cost"] a')).toBeNull()
    session.user = { ...session.user, modules: { warehouse: true, accounting: true } }
  })

  it("u1-A-30: the form's two other switches are not shown", async () => {
    respond = () => ok({ settings: { allowNegativeStock: false, allowNegativeStockOpen: false } })
    await show(createElement(PostingSettingsForm), "ru")
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(1)
    expect(container.textContent).not.toMatch(/Проверять проведение документов|Время документов устанавливать/)
  })
})
