// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }))
// the editor asks which modules the organization has (lib/client/use-org-modules.ts); this one has Finance
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin", modules: { contracts: true, finance: true } } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { ContractDocumentEditor } from "@/components/contracts/contract-document-editor"
import { ContractDocumentsChain } from "@/components/contracts/contract-documents-chain"

/**
 * A price protocol in sections and its payment schedule (owner 2026-12-02, mock «Договор после
 * подписи», screen «Протокол и оплаты», «Давай»): the draft gets one-time and monthly sections and
 * a 50/30/20 schedule; once signed, each share is invoiced from the protocol, and the general
 * invoice says where to go. Real React in jsdom; the server is `fetch`. Parties and sums invented.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let responses: Record<string, unknown> = {}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  push.mockReset()
  responses = {}
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, method, body })
      const reply = responses[`${method} ${url.split("?")[0]}`]
      if (reply === undefined) return { ok: false, status: 404, json: async () => ({}) } as Response
      return { ok: true, status: 200, json: async () => reply } as Response
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null) => { await act(async () => (el as HTMLElement).click()); await flush() }
const setValue = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const choose = async (select: HTMLSelectElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(select, value)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}
const inputs = (el: Element | null) => [...(el as HTMLElement).querySelectorAll("input")] as HTMLInputElement[]

const DOC_URL = "/api/v1/contracts/ctr-1/documents/pp-1"
const money = (subtotal: number, vatAmount: number) => ({ subtotal, vatAmount, totalAmount: Math.round((subtotal + vatAmount) * 100) / 100 })

const protocol = (over: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    id: "pp-1", kind: "price_protocol", number: 1, status: "draft",
    documentDate: "2026-12-02T00:00:00Z", validFrom: "2026-12-02T00:00:00Z", validTo: null,
    currency: "AZN", vatRate: 0.18, note: null, invoice: null, billingDay: null, paymentDays: 10,
    contract: { id: "ctr-1", contractNumber: "XS/2026-0042", title: "Xidmət müqaviləsi", status: "active" },
    lines: [
      { productId: null, name: "Quraşdırma", unit: "xidmət", quantity: 1, unitPrice: 4800, section: null },
      { productId: null, name: "İnteqrasiya", unit: "xidmət", quantity: 1, unitPrice: 2200, section: null },
    ],
    schedule: { sections: { one_time: money(7000, 1260), monthly: money(0, 0) }, billingDay: null, paymentDays: 10, billedMonth: null, canInvoice: true, stages: [] },
    ...over,
  },
})

describe("a draft protocol: sections and the payment schedule", () => {
  it("splits the lines into one-time and monthly, shares the one-time part 50/30/20, invoices monthly on the 5th — and saves it all at once", async () => {
    responses[`GET ${DOC_URL}`] = protocol()
    responses[`PUT ${DOC_URL}`] = { success: true, data: {} }
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()

    await click(q("sections-toggle")!.querySelector("input"))
    expect(q("section-one_time")).not.toBeNull()

    await click(q("add-monthly-line"))
    const rows = container.querySelectorAll('[data-testid="document-lines"] tbody tr')
    const [name, unit, , price] = inputs(rows[rows.length - 1])
    await setValue(name, "Texniki dəstək")
    await setValue(unit, "ay")
    await setValue(price, "970")
    expect(q("section-monthly")).not.toBeNull()
    expect(q("document-totals")?.textContent).toContain("totalMonthly")

    await click(q("schedule-toggle"))
    await setValue(inputs(q("stage-0"))[0], "50")
    await click(q("add-stage"))
    expect(inputs(q("stage-1"))[0].value).toBe("50") // what is left, after the event
    await setValue(inputs(q("stage-1"))[0], "30")
    await setValue(inputs(q("stage-1"))[1], "İnteqrasiya başa çatdıqda")
    await click(q("add-stage"))
    await choose(q("stage-2")!.querySelector("select")!, "act")
    expect(q("stages-sum")?.textContent).toBe('stagesSum{"sum":100}')
    expect(q("stage-0")?.textContent).toContain("4 130,00 AZN")
    expect(q("stage-1")?.textContent).toContain("2 478,00 AZN")
    expect(q("stage-2")?.textContent).toContain("1 652,00 AZN")
    expect(q("schedule-problem")).toBeNull()

    await click(q("monthly-toggle"))
    await choose(q("monthly-editor")!.querySelector("select")!, "5")
    await click(q("document-save"))

    const put = sent.find((s) => s.method === "PUT")!
    expect(put.body).toMatchObject({
      lines: [
        { name: "Quraşdırma", section: "one_time" },
        { name: "İnteqrasiya", section: "one_time" },
        { name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, section: "monthly" },
      ],
      stages: [
        { percent: 50, trigger: "signed", eventText: null },
        { percent: 30, trigger: "event", eventText: "İnteqrasiya başa çatdıqda" },
        { percent: 20, trigger: "act", eventText: null },
      ],
      billingDay: 5,
      paymentDays: 10,
    })
  })

  it("shares that do not add up to 100 % are named and not saved", async () => {
    responses[`GET ${DOC_URL}`] = protocol()
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    await click(q("schedule-toggle"))
    await setValue(inputs(q("stage-0"))[0], "60")
    expect(q("schedule-problem")?.textContent).toBe("err_STAGES_SUM")
    // not a grey button that says nothing (owner 2026-12-09): the press says what is left and saves nothing
    expect((q("document-save") as HTMLButtonElement).disabled).toBe(false)
    await click(q("document-save"))
    expect(q("document-problems")?.textContent).toContain('problemsLeft{"count":1}')
    expect(sent.some((s) => s.method === "PUT")).toBe(false)
  })

  it("Əlavə №2 that would not save (owner 2026-12-09): a price written «3 441,47» saves, and no share reads «NaN»", async () => {
    responses[`GET ${DOC_URL}`] = protocol()
    responses[`PUT ${DOC_URL}`] = { success: true, data: {} }
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    await click(q("schedule-toggle"))
    await setValue(inputs(q("stage-0"))[0], "60")
    await click(q("add-stage"))
    // as on the owner's screen: 60 % after the protocol is signed, 40 % after the act
    await choose(q("stage-1")!.querySelector("select")!, "act")
    // a price with a space between thousands, as this very page prints sums, and one with a point between them
    const rows = container.querySelectorAll('[data-testid="document-lines"] tbody tr')
    await setValue(inputs(rows[0])[3], "3 441,47")
    await setValue(inputs(rows[1])[3], "1.200,50")
    expect(container.textContent).not.toContain("NaN")
    expect(q("doc-line-1-price-problem")).toBeNull()
    await click(q("document-save"))
    const put = sent.find((s) => s.method === "PUT")!
    expect((put.body as { lines: Array<{ unitPrice: number }> }).lines.map((l) => l.unitPrice)).toEqual([3441.47, 1200.5])
  })

  it("a price that is not a number is said at its cell at once, the sums never read «NaN», and the press goes there", async () => {
    responses[`GET ${DOC_URL}`] = protocol()
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    await click(q("schedule-toggle"))
    await setValue(inputs(q("stage-0"))[0], "60")
    await click(q("add-stage"))
    // as on the owner's screen: 60 % after the protocol is signed, 40 % after the act
    await choose(q("stage-1")!.querySelector("select")!, "act")
    const rows = container.querySelectorAll('[data-testid="document-lines"] tbody tr')
    const price = inputs(rows[1])[3]
    await setValue(price, "1200 AZN")
    expect(q("doc-line-2-price-problem")?.textContent).toBe("problemNumber")
    expect(price.getAttribute("aria-invalid")).toBe("true")
    expect(container.textContent).not.toContain("NaN")
    expect(q("stage-0")?.textContent).not.toContain("—")
    expect((q("document-save") as HTMLButtonElement).disabled).toBe(false)
    await click(q("document-save"))
    expect(sent.some((s) => s.method === "PUT")).toBe(false)
    expect(document.activeElement).toBe(price)
    expect(q("document-problems")?.textContent).toContain('problemsLeft{"count":1}')
  })

  it("a protocol without sections or schedule saves as before: every line one piece, no shares, no monthly day", async () => {
    responses[`GET ${DOC_URL}`] = protocol()
    responses[`PUT ${DOC_URL}`] = { success: true, data: {} }
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    expect(q("monthly-editor")).toBeNull()
    await setValue(inputs(container.querySelector('[data-testid="document-lines"] tbody tr'))[0], "Quraşdırma və sazlama")
    await click(q("document-save"))
    expect(sent.find((s) => s.method === "PUT")!.body).toMatchObject({
      lines: [{ name: "Quraşdırma və sazlama", section: null }, { name: "İnteqrasiya", section: null }],
      stages: [],
      billingDay: null,
    })
  })
})

const signedSchedule = (over: Record<string, unknown> = {}) =>
  protocol({
    status: "signed",
    billingDay: 5,
    lines: [
      { productId: null, name: "Quraşdırma", unit: "xidmət", quantity: 1, unitPrice: 4800, section: "one_time" },
      { productId: null, name: "İnteqrasiya", unit: "xidmət", quantity: 1, unitPrice: 2200, section: "one_time" },
      { productId: null, name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, section: "monthly" },
    ],
    schedule: {
      sections: { one_time: money(7000, 1260), monthly: money(970, 174.6) },
      billingDay: 5,
      paymentDays: 10,
      billedMonth: "2026-11",
      canInvoice: true,
      stages: [
        { id: "st-1", percent: 50, trigger: "signed", eventText: null, eventAt: null, amount: money(3500, 630), state: "invoiced", invoice: { id: "inv-1", invoiceNumber: "INV-2026-00041", status: "sent" } },
        { id: "st-2", percent: 30, trigger: "event", eventText: "İnteqrasiya başa çatdıqda", eventAt: null, amount: money(2100, 378), state: "event", invoice: null },
        { id: "st-3", percent: 20, trigger: "act", eventText: null, eventAt: null, amount: money(1400, 252), state: "needs_act", invoice: null },
      ],
      ...over,
    },
  })

describe("a signed protocol: the payments", () => {
  it("names each share with its sum and invoice; the share whose event happened is invoiced from here", async () => {
    responses[`GET ${DOC_URL}`] = signedSchedule()
    responses[`POST ${DOC_URL}/stages/st-2/invoice`] = { success: true, data: { invoice: { id: "inv-2", invoiceNumber: "INV-2026-00042" }, amount: 2478 } }
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    expect(q("schedule-editor")).toBeNull()

    const advance = q("stage-row-st-1")!
    expect(advance.textContent).toContain("4 130,00 AZN")
    expect(advance.querySelector('a[href="/invoices/inv-1"]')?.textContent).toBe('invoiceLink{"number":"INV-2026-00041"}')
    expect(advance.textContent).toContain("state_invoiced")
    expect(q("stage-invoice-st-1")).toBeNull()

    expect(q("stage-row-st-3")?.textContent).toContain("state_needs_act")
    expect(q("stage-invoice-st-3")).toBeNull()

    expect(q("monthly-row")?.textContent).toContain('monthlyRow{"amount":"1 144,60 AZN"}')
    expect(q("monthly-row")?.textContent).toContain('"day":"5-ci"')

    const gets = () => sent.filter((s) => s.method === "GET" && s.url.startsWith(DOC_URL)).length
    const before = gets()
    expect(q("stage-invoice-st-2")?.textContent).toBe("invoiceEvent")
    await click(q("stage-invoice-st-2"))
    expect(sent.find((s) => s.method === "POST")?.url).toBe(`${DOC_URL}/stages/st-2/invoice`)
    expect(q("schedule-message")?.textContent).toBe('made{"number":"INV-2026-00042"}')
    expect(gets()).toBeGreaterThan(before) // the protocol is read again: the share now shows its invoice
  })

  it("someone who may not issue invoices sees where each share stands, without the buttons", async () => {
    responses[`GET ${DOC_URL}`] = signedSchedule({ canInvoice: false })
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    expect(q("stage-invoice-st-2")).toBeNull()
    expect(q("stage-row-st-2")?.textContent).toContain("state_event")
  })

  it("a share someone invoiced a moment ago says so and shows its invoice", async () => {
    responses[`GET ${DOC_URL}`] = signedSchedule()
    responses[`POST ${DOC_URL}/stages/st-2/invoice`] = { success: false, code: "STAGE_INVOICED" }
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    const reads = () => sent.filter((s) => s.method === "GET" && s.url === DOC_URL).length
    expect(reads()).toBe(1)
    await click(q("stage-invoice-st-2"))
    expect(q("schedule-message")?.textContent).toBe("err_STAGE_INVOICED")
    expect(reads()).toBe(2)
  })

  it("a share's invoice that got no answer from the server says so and frees the button (audit 2026-12-05)", async () => {
    responses[`GET ${DOC_URL}`] = signedSchedule()
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    const answered = globalThis.fetch
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new TypeError("Failed to fetch")
      return answered(url, init)
    }))
    await click(q("stage-invoice-st-2"))
    expect(q("schedule-message")?.textContent).toBe("err_generic")
    expect((q("stage-invoice-st-2") as HTMLButtonElement).disabled).toBe(false)
  })
})

describe("the general invoice of a contract whose protocol has a schedule", () => {
  it("says the one-time part is invoiced by shares in the protocol", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = {
      success: true,
      data: { contract: { status: "active", signedAt: "2026-12-02T10:00:00Z" }, documents: [], activeProtocol: { id: "pp-1", number: 1, signed: true }, invoices: [] },
    }
    responses["POST /api/v1/contracts/ctr-1/create-invoice"] = { success: false, code: "USE_PAYMENT_SCHEDULE" }
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    await click(q("chain-make-invoice"))
    expect(container.textContent).toContain("errUsePaymentSchedule")
    expect(push).not.toHaveBeenCalled()
  })
})
