// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const org = vi.hoisted(() => ({ role: "admin", modules: { contracts: true, finance: true, crm: false } as Record<string, boolean> }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: org.role, modules: org.modules } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join(",")})` : key)
    translate.has = () => true
    return translate
  },
}))
const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

import { CounterpartyList } from "@/components/contracts/counterparty-list"
import { CounterpartyCard } from "@/components/contracts/counterparty-card"

/**
 * «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): the list and a card on real
 * React in jsdom, the server stood in by `fetch`; keys stand in for the translated words.
 */
let container: HTMLDivElement
let root: Root
const asked: Array<{ url: string; method: string; body: unknown }> = []
let debtShown = true
/** The organization has no contract yet, so nobody to list. */
let nobody = false
/** The company's last tax check as the card's GET gives it; a test sets it. */
let taxCheck: unknown = null
let canCheck = true
const TAX_CHECK = (questions: number, checkedAt: string) => ({
  voen: "1400000123",
  facts: {
    voen: "1400000123",
    card: { voen: "1400000123", name: "«Xəzər Logistika» MMC", legalForm: "MMC", legalAddress: "Bakı", director: "Rəna Məmmədova", active: true, vatPayer: true },
    risky: { listed: questions > 0, since: questions > 0 ? "2026-03-12" : null },
    changes: [],
    debt: { amount: 0, asOf: "2026-12-03" },
  },
  questions,
  checkedAt,
  checkedBy: { id: "u-1", name: "Aytən Quliyeva" },
})

const LINES = [
  {
    kind: "company", id: "co-1", name: "«Xəzər Logistika» MMC", voen: "1400000123", finTail: null, live: 2, total: 3, pending: 0,
    monthly: [{ currency: "AZN", amount: 1200 }, { currency: "USD", amount: 300 }], debt: [{ currency: "AZN", debt: 450 }],
    next: { kind: "deadline", date: "2026-11-21T00:00:00.000Z", label: "Оплата счёта", contractNumber: "2026-003", overdue: true, party: "counterparty" }, lastEnded: null,
  },
  {
    kind: "person", id: "ct-1", name: "Əliyev Kamran Rauf oğlu", voen: null, finTail: "••••P7Q", live: 1, total: 1, pending: 0,
    monthly: [{ currency: "AZN", amount: 650 }], debt: [], next: { kind: "end", date: "2027-12-01T00:00:00.000Z", contractNumber: "2026-014" }, lastEnded: null,
  },
  {
    kind: "company", id: "co-2", name: "«Bakı Mebel Evi» MMC", voen: "1300000789", finTail: null, live: 0, total: 1, pending: 1,
    monthly: [], debt: [], next: null, lastEnded: null,
  },
]

const COMPANY = {
  id: "co-1", name: "«Xəzər Logistika» MMC", voen: "1400000123", address: "Bakı, Nümunə pr. 21", director: "Rəna Məmmədova",
  phone: "", email: "", bankName: "Nümunə Bank", bankCode: "", bankAccount: "AZ00NUMU0000000000000000021", bankSwift: "", bankVoen: "", bankCorrAccount: "",
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  asked.length = 0
  debtShown = true
  nobody = false
  org.role = "admin"
  taxCheck = null
  canCheck = true
  org.modules = { contracts: true, finance: true, crm: false }
  push.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      asked.push({ url, method: init?.method ?? "GET", body })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url.startsWith("/api/v1/contracts/counterparties/companies/co-1") && init?.method === "PATCH") return json({ success: true, data: { changed: Object.keys(body) } })
      if (url.startsWith("/api/v1/contracts/counterparties/companies/co-1")) return json({ success: true, data: { company: COMPANY, canEdit: true, locked: ["bankCorrAccount"], fromRegister: false, taxCheck, canCheck } })
      if (url === "/api/v1/contracts/wizard/registry-check") return json({ success: true, data: { card: {}, check: TAX_CHECK(1, new Date().toISOString()), duplicate: null } })
      if (url.startsWith("/api/v1/contracts/counterparties")) {
        const q = new URL(url, "http://x").searchParams.get("q")
        const lines = nobody ? [] : q ? LINES.filter((l) => l.name.toLowerCase().includes(q.toLowerCase())) : LINES
        const marked = lines.map((l) => (l.id === "co-1" ? { ...l, taxCheck: { checkedAt: new Date().toISOString(), questions: 0 } } : l.id === "co-2" ? { ...l, taxCheck: { checkedAt: new Date().toISOString(), questions: 2 } } : l))
        return json({ success: true, data: { counterparties: debtShown ? marked : marked.map((l) => ({ ...l, debt: null })), debtShown } })
      }
      if (url.startsWith("/api/v1/contracts/wizard/registry-lookup")) {
        return json({ success: true, data: { card: { voen: "1400000123", name: "«Xəzər Logistika» MMC", legalAddress: "Bakı, Nümunə pr. 21", director: "Elnur Həsənov" }, duplicate: null } })
      }
      if (url.startsWith("/api/v1/contracts/debt")) return json({ success: true, data: { debt: [{ currency: "AZN", debt: 450 }] } })
      if (url.startsWith("/api/v1/contract-milestones")) {
        return json({ success: true, data: [{ id: "m1", contractId: "c1", contractNumber: "2026-003", label: "Оплата счёта", dueAt: "2026-11-21T00:00:00.000Z", isOverdue: true, party: "counterparty", ownerName: "Aytən" }] })
      }
      if (url.startsWith("/api/v1/contracts?")) {
        return json({ success: true, data: { contracts: [
          { id: "c1", contractNumber: "2026-003", title: "Xidmət", type: "service_agreement", status: "active", valueAmount: 14400, currency: "AZN", startDate: "2026-01-01", endDate: "2026-12-31", autoRenew: true, companyId: "co-1" },
          { id: "c3", contractNumber: "2025-019", title: "Xidmət", type: "service_agreement", status: "expired", valueAmount: 9000, currency: "AZN", startDate: "2025-01-01", endDate: "2025-12-31", autoRenew: false, companyId: "co-1" },
        ] } })
      }
      return json({ error: "unexpected " + url }, 500)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click() })

describe("the list", () => {
  it("companies and private persons in one list; a person by FİN's last three signs", async () => {
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    expect(q("counterparty-company-co-1")?.textContent).toContain("«Xəzər Logistika» MMC")
    expect(q("counterparty-company-co-1")?.textContent).toContain("VÖEN 1400000123")
    expect(q("counterparty-person-ct-1")?.textContent).toContain("FİN ••••P7Q")
    expect(asked[0].url).toBe("/api/v1/contracts/counterparties")
  })

  it("the filters count the same lines they show", async () => {
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    expect(q("counterparties-filter-people")?.textContent).toContain("1")
    await click(q("counterparties-filter-notLive"))
    expect(q("counterparty-company-co-2")).not.toBeNull()
    expect(q("counterparty-company-co-1")).toBeNull()
    await click(q("counterparties-filter-debt"))
    expect(q("counterparty-company-co-1")).not.toBeNull()
    expect(q("counterparty-person-ct-1")).toBeNull()
  })

  it("debt in red where it is shown; without Finance no debt column and no «С долгом»", async () => {
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    expect(q("counterparty-debt-co-1")?.textContent).toContain("450")
    // nothing invoiced is «—», not a zero in manats a USD contract never had (prod walk 2026-12-04)
    expect(container.textContent).not.toMatch(/(?<![\d\s\u00a0\u202f])0[,.]00\s*AZN/)
    await act(async () => root.unmount())
    root = createRoot(container)
    debtShown = false
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    expect(q("counterparty-debt-co-1")).toBeNull()
    expect(q("counterparties-filter-debt")).toBeNull()
    expect(container.textContent).not.toContain("colDebt")
  })

  it("a search goes to the server, which alone can find a whole FİN", async () => {
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    const input = q("counterparties-search") as HTMLInputElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      setter.call(input, "5JK2P7Q")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 350)) })
    await flush()
    expect(asked.some((a) => a.url === "/api/v1/contracts/counterparties?q=5JK2P7Q")).toBe(true)
    // a search that found nobody is not «no counterparties»: the field stays, and the page says what was not found
    expect(q("counterparties-empty")!.textContent).toBe("emptySearch")
    expect(q("counterparties-first")).toBeNull()
    expect(q("counterparties-search")).not.toBeNull()
  })

  it("nobody yet: three steps say a counterparty comes with the first contract, and one button starts it", async () => {
    nobody = true
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    const first = q("counterparties-first")!
    expect(first.textContent).toContain("firstTitle")
    expect([...first.querySelectorAll("ol > li")].map((li) => li.textContent)).toEqual(["1step1step1Text", "2step2step2Text", "3step3step3Text"])
    expect(q("counterparties-first-contract")!.getAttribute("href")).toBe("/contracts/new")
    expect(first.textContent).toContain("firstNote")
    // nothing to search or filter, and no second «Новый договор» above the one that matters
    expect(q("counterparties-search")).toBeNull()
    expect(q("counterparties-filter-all")).toBeNull()
    expect(q("counterparties-new-contract")).toBeNull()
  })

  it("nobody yet, for a reader and without Finance: no button the wizard would refuse, and no debt is promised", async () => {
    nobody = true
    debtShown = false
    org.role = "sales"
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    expect(q("counterparties-first")!.textContent).toContain("step3TextNoDebt")
    expect(q("counterparties-first-contract")).toBeNull()
    expect(q("counterparties-first")!.textContent).toContain("firstReader")
  })

  it("the filled list says where counterparties come from", async () => {
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    expect(q("counterparties-origin")!.textContent).toBe("footOrigin")
    expect(q("counterparties-new-contract")!.getAttribute("href")).toBe("/contracts/new")
  })

  it("a line opens the counterparty's card in the contracts module", async () => {
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    await click(q("counterparty-person-ct-1"))
    expect(push).toHaveBeenCalledWith("/contracts/counterparties/person/ct-1")
  })
})

describe("a company's card", () => {
  it("figures, contracts, requisites and deadlines; «Новый договор» opens the wizard with this company", async () => {
    await act(async () => root.render(createElement(CounterpartyCard, { kind: "company", id: "co-1" })))
    await flush()
    expect(q("counterparty-name")?.textContent).toBe("«Xəzər Logistika» MMC")
    expect(q("counterparty-contracts")?.textContent).toContain("2025-019")
    expect(q("requisites-value-director")?.textContent).toBe("Rəna Məmmədova")
    expect(q("counterparty-deadline-m1")?.textContent).toContain("Оплата счёта")
    expect(q("counterparty-next")?.textContent).toContain("overdueShort")
    expect(q("counterparty-new-contract")?.getAttribute("href")).toBe("/contracts/new?company=co-1")
    // no CRM here: no link into a module that would answer «off»
    expect(q("counterparty-crm-link")).toBeNull()
    expect(asked.some((a) => a.url.startsWith("/api/v1/companies"))).toBe(false)
  })

  it("without Finance: no debt tile, and the debt is not even asked", async () => {
    org.modules = { contracts: true, finance: false, crm: false }
    await act(async () => root.render(createElement(CounterpartyCard, { kind: "company", id: "co-1" })))
    await flush()
    expect(q("counterparty-debt")).toBeNull()
    expect(asked.some((a) => a.url.startsWith("/api/v1/contracts/debt"))).toBe(false)
  })

  it("with CRM: «Открыть в CRM» leads to the CRM's company card", async () => {
    org.modules = { contracts: true, finance: true, crm: true }
    await act(async () => root.render(createElement(CounterpartyCard, { kind: "company", id: "co-1" })))
    await flush()
    expect(q("counterparty-crm-link")?.getAttribute("href")).toBe("/companies/co-1?tab=contracts")
  })

  it("«Сверить с налоговой» → «Взять» the register's director → «Сохранить» sends only what changed", async () => {
    await act(async () => root.render(createElement(CounterpartyCard, { kind: "company", id: "co-1" })))
    await flush()
    await click(q("requisites-check"))
    await flush()
    expect(q("requisites-register-director")?.textContent).toContain("Elnur Həsənov")
    expect(q("requisites-register-name")?.textContent).toContain("checkSame")
    await click(q("requisites-take-director"))
    await flush()
    expect((q("requisites-input-director") as HTMLInputElement).value).toBe("Elnur Həsənov")
    // a field closed to the role stands closed
    expect((q("requisites-input-bankCorrAccount") as HTMLInputElement).disabled).toBe(true)
    await click(q("requisites-save"))
    await flush()
    const patch = asked.find((a) => a.method === "PATCH")
    expect(patch).toEqual({ url: "/api/v1/contracts/counterparties/companies/co-1", method: "PATCH", body: { director: "Elnur Həsənov" } })
  })
})

describe("the tax registry check on the card and in the list (2026-12-04)", () => {
  it("the list marks a checked company: green without questions, amber with them", async () => {
    await act(async () => root.render(createElement(CounterpartyList)))
    await flush()
    expect(q("counterparty-company-co-1")?.querySelector('[data-testid="counterparty-tax-mark"]')?.textContent).toMatch(/^listOk/)
    expect(q("counterparty-company-co-2")?.querySelector('[data-testid="counterparty-tax-mark"]')?.textContent).toMatch(/^listAsk/)
    expect(q("counterparty-person-ct-1")?.querySelector('[data-testid="counterparty-tax-mark"]')).toBeNull()
  })

  it("never checked: the card names the six things and checks on a press, by the company's VÖEN", async () => {
    await act(async () => root.render(createElement(CounterpartyCard, { kind: "company", id: "co-1" })))
    await flush()
    expect(q("tax-check")?.getAttribute("data-state")).toBe("idle")
    expect(container.querySelectorAll('[data-testid^="tax-check-wait-"]')).toHaveLength(6)
    await click(q("tax-check-first"))
    await flush()
    expect(asked.find((a) => a.url === "/api/v1/contracts/wizard/registry-check")?.body).toEqual({ voen: "1400000123" })
    expect(q("tax-check-verdict")?.getAttribute("data-tone")).toBe("ask")
    expect(q("tax-check-row-risky")?.getAttribute("data-state")).toBe("bad")
    // no contract here: the director is only named, never a question
    expect(q("tax-check-row-representative")?.getAttribute("data-state")).toBe("info")
  })

  it("an old check says so and puts «Проверить снова» first; a reader gets no button", async () => {
    taxCheck = TAX_CHECK(0, "2026-09-01T09:00:00.000Z")
    await act(async () => root.render(createElement(CounterpartyCard, { kind: "company", id: "co-1" })))
    await flush()
    expect(q("tax-check-verdict")?.getAttribute("data-tone")).toBe("ok")
    expect(q("tax-check-when")?.textContent).toContain("checkedOld")
    expect(q("tax-check-recheck")).not.toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    canCheck = false
    await act(async () => root.render(createElement(CounterpartyCard, { kind: "company", id: "co-1" })))
    await flush()
    expect(q("tax-check-verdict")).not.toBeNull()
    expect(q("tax-check-recheck")).toBeNull()
  })
})
