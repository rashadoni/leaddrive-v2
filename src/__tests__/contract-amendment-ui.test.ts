// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }))
// the editor asks which modules the organization has (lib/client/use-org-modules.ts); this one has Finance
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin", modules: { contracts: true, finance: true } } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { ContractDocumentEditor } from "@/components/contracts/contract-document-editor"
import { ContractDocumentsChain } from "@/components/contracts/contract-documents-chain"

/**
 * «Дополнительное соглашение» on the screen (owner 2026-12-02, mock «Договор после подписи», screen «Доп.
 * соглашение», «Давай»): the chain offers a new agreement for a contract in force; the agreement shows each
 * protocol line as it was and as it becomes, its own text as it will be signed, and what happens once both sides
 * sign; it is sent only when it changes something, and it may be recorded as signed on paper. Real React in
 * jsdom; the server is `fetch`. Parties and sums invented.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null; form: FormData | null }> = []
let responses: Record<string, { status?: number; body: unknown }> = {}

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
      const form = init?.body instanceof FormData ? init.body : null
      const body = init?.body && !form ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, method, body, form })
      const reply = responses[`${method} ${url.split("?")[0]}`]
      if (reply === undefined) return { ok: false, status: 404, json: async () => ({}) } as Response
      const status = reply.status ?? 200
      return { ok: status < 400, status, json: async () => reply.body } as Response
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const qa = (id: string) => [...document.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[]
const click = async (el: Element | null) => { await act(async () => (el as HTMLElement).click()); await flush() }
const setValue = async (input: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const byLabel = (scope: Element, label: string) => scope.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement

const DOC_URL = "/api/v1/contracts/ctr-1/documents/am-1"
const base = [
  { id: "ln-setup", productId: null, name: "Sistemin quraşdırılması", unit: "xidmət", quantity: 1, unitPrice: 4800, section: "one_time" },
  { id: "ln-support", productId: null, name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, section: "monthly" },
  { id: "ln-report", productId: null, name: "Hesabat modulu", unit: "ay", quantity: 1, unitPrice: 150, section: "monthly" },
]

const amendment = (over: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    id: "am-1", kind: "amendment", number: 1, status: "draft", changeKind: "lines",
    documentDate: "2026-12-10T00:00:00Z", validFrom: "2027-01-01T00:00:00Z", validTo: null, newEndDate: null, clauseText: null,
    currency: "AZN", vatRate: 0.18, note: null, invoice: null, signedAt: null, billingDay: null, paymentDays: 10,
    contract: { id: "ctr-1", contractNumber: "XS/2026-0042", title: "Xidmət müqaviləsi", status: "active" },
    facts: { contractDate: "2026-10-03T00:00:00Z" },
    lines: base.map(({ id, ...line }) => ({ ...line, baseLineId: id })),
    amendmentView: { base: { number: 1, lines: base }, contractStart: "2026-10-03T00:00:00Z", contractEnd: "2027-10-02T00:00:00Z", problem: "NO_CHANGE" },
    resultProtocol: null,
    paperSigned: null,
    ...over,
  },
})

const renderEditor = async () => {
  await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "am-1" })))
  await flush()
}

describe("an amendment of lines", () => {
  it("is not sent while it changes nothing; a new price and a removed line show as was → becomes and in its own text, and save with their protocol lines", async () => {
    responses[`GET ${DOC_URL}`] = { body: amendment() }
    responses[`PUT ${DOC_URL}`] = { body: { success: true, data: {} } }
    await renderEditor()

    expect(q("contract-amendment-editor")).not.toBeNull()
    expect(q("amendment-problem")?.textContent).toBe("problem_NO_CHANGE")
    expect((q("document-send-open") as HTMLButtonElement).disabled).toBe(true)
    expect((q("document-paper-open") as HTMLButtonElement).disabled).toBe(true)
    expect(qa("amendment-row")).toHaveLength(3)
    // a line the agreement does not change says so
    expect(qa("amendment-row")[1].textContent).toContain("unchanged")

    await setValue(byLabel(qa("amendment-row")[1], "colPrice"), "1120")
    expect(q("amendment-problem")).toBeNull()
    // the text as it will be signed, in the person's language
    expect(q("amendment-text")?.textContent).toContain("— «Texniki dəstək»: 1 ay × 1 120,00 AZN = 1 120,00 AZN (было: 1 ay × 970,00 AZN = 970,00 AZN);")
    expect(q("amendment-text")?.textContent).toContain("2. Остальные условия договора остаются без изменений.")

    const remove = qa("amendment-row")[2].querySelector('button[aria-label="remove"]') as HTMLButtonElement
    await click(remove)
    expect(qa("amendment-row")).toHaveLength(2)
    expect(q("amendment-removed")?.textContent).toContain("Hesabat modulu")
    expect(q("amendment-text")?.textContent).toContain("— исключается: «Hesabat modulu».")
    // what happens after both sides sign: the next protocol from the day
    expect(q("amendment-after")?.textContent).toContain('after_lines{"date":"01.01.2027","n":2}')
    // unsaved edits are not sent for signature
    expect((q("document-send-open") as HTMLButtonElement).disabled).toBe(true)

    await click(q("document-save"))
    const put = sent.find((s) => s.method === "PUT")!
    expect(put.body).toMatchObject({ changes: ["lines"], validFrom: "2027-01-01", newEndDate: null, clauseText: null })
    expect((put.body!.lines as Array<{ name: string; unitPrice: number; baseLineId: string | null }>).map((l) => [l.name, l.unitPrice, l.baseLineId])).toEqual([
      ["Sistemin quraşdırılması", 4800, "ln-setup"], ["Texniki dəstək", 1120, "ln-support"],
    ])
  })

  it("a removed line comes back with «Вернуть», and a new line is named by hand", async () => {
    responses[`GET ${DOC_URL}`] = { body: amendment() }
    await renderEditor()
    await click(qa("amendment-row")[2].querySelector('button[aria-label="remove"]'))
    await click(q("amendment-removed")!.querySelector("button"))
    expect(q("amendment-removed")).toBeNull()
    expect(qa("amendment-row")).toHaveLength(3)

    await click(q("amendment-add-line"))
    const added = qa("amendment-row")[3]
    expect(added.textContent).toContain("newLine")
    await setValue(byLabel(added, "colName"), "Mobil tətbiq")
    await setValue(byLabel(added, "colPrice"), "100")
    expect(q("amendment-text")?.textContent).toContain("— добавляется: «Mobil tətbiq»: 1 × 100,00 AZN = 100,00 AZN;")
  })

  it("a new price written «1 120,50» saves; one that is not a number is said at its cell, and the press saves nothing (owner 2026-12-09)", async () => {
    responses[`GET ${DOC_URL}`] = { body: amendment() }
    responses[`PUT ${DOC_URL}`] = { body: { success: true, data: {} } }
    await renderEditor()
    const price = byLabel(qa("amendment-row")[1], "colPrice")
    await setValue(price, "1120 man")
    expect(q("amend-row-2-number-problem")?.textContent).toBe("problemNumber")
    expect(price.getAttribute("aria-invalid")).toBe("true")
    expect(container.textContent).not.toContain("NaN")
    expect((q("document-save") as HTMLButtonElement).disabled).toBe(false)
    await click(q("document-save"))
    expect(sent.some((s) => s.method === "PUT")).toBe(false)
    expect(document.activeElement).toBe(price)
    expect(q("document-problems")?.textContent).toContain('problemsLeft{"count":1}')

    await setValue(price, "1 120,50")
    expect(q("amend-row-2-number-problem")).toBeNull()
    await click(q("document-save"))
    const put = sent.find((s) => s.method === "PUT")!
    expect((put.body!.lines as Array<{ unitPrice: number }>)[1].unitPrice).toBe(1120.5)
  })
})

describe("an amendment of the term or of a clause", () => {
  it("the term: the new last day is the text and what happens after; it saves the day", async () => {
    responses[`GET ${DOC_URL}`] = { body: amendment({ changeKind: "term", lines: [], amendmentView: { base: null, contractStart: "2026-10-03T00:00:00Z", contractEnd: "2027-10-02T00:00:00Z", problem: "END_DATE_REQUIRED" } }) }
    responses[`PUT ${DOC_URL}`] = { body: { success: true, data: {} } }
    await renderEditor()
    expect(q("amendment-problem")?.textContent).toBe("problem_END_DATE_REQUIRED")
    await setValue(q("amendment-new-end") as HTMLInputElement, "2028-10-02")
    expect(q("amendment-problem")).toBeNull()
    expect(q("amendment-text")?.textContent).toContain("1. Срок действия договора устанавливается до 02.10.2028.")
    expect(q("amendment-after")?.textContent).toContain('after_term{"date":"02.10.2028"}')
    await click(q("document-save"))
    expect(sent.find((s) => s.method === "PUT")!.body).toMatchObject({ changes: ["term"], newEndDate: "2028-10-02" })
  })

  it("a clause added to the term asks for both, the term first; each is a paragraph of its own; the last change picked stays", async () => {
    responses[`GET ${DOC_URL}`] = { body: amendment({ changeKind: "term", lines: [], amendmentView: { base: null, contractStart: null, contractEnd: null, problem: "END_DATE_REQUIRED" } }) }
    responses[`PUT ${DOC_URL}`] = { body: { success: true, data: {} } }
    await renderEditor()
    await click(q("amendment-kind-text"))
    // both are picked now: a press adds, it does not switch
    expect(q("amendment-kind-term")?.getAttribute("aria-pressed")).toBe("true")
    expect(q("amendment-kind-text")?.getAttribute("aria-pressed")).toBe("true")
    expect(q("amendment-problem")?.textContent).toBe("problem_END_DATE_REQUIRED")
    await setValue(q("amendment-new-end") as HTMLInputElement, "2028-10-02")
    expect(q("amendment-problem")?.textContent).toBe("problem_CLAUSE_REQUIRED")
    await setValue(q("amendment-clause") as HTMLTextAreaElement, "5.2. Ödəniş 10 iş günü ərzində edilir.")
    expect(q("amendment-problem")).toBeNull()
    const text = q("amendment-text")?.textContent ?? ""
    expect(text).toContain("1. Срок действия договора устанавливается до 02.10.2028.")
    expect(text).toContain("2. 5.2. Ödəniş 10 iş günü ərzində edilir.")
    expect(text).toContain("3. Остальные условия договора остаются без изменений.")
    expect(q("amendment-after")?.textContent).toContain('after_term{"date":"02.10.2028"}')
    expect(q("amendment-after")?.textContent).toContain("after_text")
    await click(q("document-save"))
    expect(sent.find((s) => s.method === "PUT")!.body).toMatchObject({ changes: ["term", "text"], newEndDate: "2028-10-02" })

    // the term taken off: the clause alone, numbered 1
    await click(q("amendment-kind-term"))
    expect(q("amendment-kind-term")?.getAttribute("aria-pressed")).toBe("false")
    expect(q("amendment-text")?.textContent).toContain("1. 5.2. Ödəniş 10 iş günü ərzində edilir.")
    // an amendment changes something: the last change picked is not taken off
    await click(q("amendment-kind-text"))
    expect(q("amendment-kind-text")?.getAttribute("aria-pressed")).toBe("true")
  })
})

// Audit 2026-12-05: an agreement being written is not lost to a stray click, and its «cancel» cannot be misread.
describe("leaving an amendment with changes not saved, and cancelling it", () => {
  const dialogSays = (text: string) => [...document.querySelectorAll("[role='dialog']")].some((el) => el.textContent?.includes(text))
  const inDialog = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null

  it("the link back asks first once something changed, and «Уйти» goes there", async () => {
    const passed: boolean[] = []
    const recordLink = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.("a[href]")) return
      passed.push(!e.defaultPrevented)
      e.preventDefault()
    }
    window.addEventListener("click", recordLink)
    try {
      responses[`GET ${DOC_URL}`] = { body: amendment() }
      await renderEditor()
      const back = () => document.querySelector('a[href="/contracts/ctr-1"]')
      await click(back())
      expect(passed).toEqual([true])
      expect(dialogSays("leaveTitle")).toBe(false)

      await click(q("amendment-kind-term"))
      await click(back())
      expect(passed).toEqual([true])
      expect(dialogSays("leaveTitle")).toBe(true)
      await click(inDialog("leaveConfirm"))
      expect(push).toHaveBeenCalledWith("/contracts/ctr-1")
    } finally {
      window.removeEventListener("click", recordLink)
    }
  })

  it("«Отменить документ?» offers «keep» and «cancel the document», and a save with no answer says so", async () => {
    responses[`GET ${DOC_URL}`] = { body: amendment() }
    await renderEditor()
    await click(q("document-cancel"))
    expect(q("cancel-document-keep")?.textContent).toBe("cancelDocKeep")
    expect(q("cancel-document-confirm")?.textContent).toBe("cancelDocConfirm")
    await click(q("cancel-document-keep"))
    expect(q("cancel-document-confirm")).toBeNull()
    expect(sent.some((s) => s.method === "DELETE")).toBe(false)

    await click(q("amendment-kind-term"))
    const answered = globalThis.fetch
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") throw new TypeError("Failed to fetch")
      return answered(url, init)
    }))
    const end = q("amendment-new-end") as HTMLInputElement
    await setValue(end, "2028-10-02")
    await click(q("document-save"))
    expect(document.body.textContent).toContain("errSave")
    expect((q("amendment-new-end") as HTMLInputElement).value).toBe("2028-10-02")
  })
})

describe("signed on paper", () => {
  it("records the day and the scan; a contract no longer in force is said in words", async () => {
    responses[`GET ${DOC_URL}`] = { body: amendment({ changeKind: "term", lines: [], newEndDate: "2028-10-02T00:00:00Z", amendmentView: { base: null, contractStart: null, contractEnd: "2027-10-02T00:00:00Z", problem: null } }) }
    responses[`POST ${DOC_URL}/paper-signature`] = { status: 409, body: { code: "CONTRACT_NOT_IN_FORCE" } }
    await renderEditor()
    expect((q("document-paper-open") as HTMLButtonElement).disabled).toBe(false)
    await click(q("document-paper-open"))
    // the dialog says what follows: the new last day
    expect(q("document-paper-consequence")?.textContent).toContain('after_term{"date":"02.10.2028"}')

    const file = new File(["%PDF-1.4"], "razilasma-1.pdf", { type: "application/pdf" })
    const input = document.getElementById("doc-paper-scan") as HTMLInputElement
    Object.defineProperty(input, "files", { value: [file], configurable: true })
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })))
    await act(async () => (q("document-paper-form") as HTMLFormElement).requestSubmit())
    await flush()

    const post = sent.find((s) => s.method === "POST" && s.url.endsWith("/paper-signature"))!
    expect(post.form?.get("signedAt")).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect((post.form?.get("file") as File).name).toBe("razilasma-1.pdf")
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("paperErr_CONTRACT_NOT_IN_FORCE")
  })
})

describe("a signed amendment", () => {
  it("names the protocol it made and edits nothing", async () => {
    responses[`GET ${DOC_URL}`] = {
      body: amendment({
        status: "signed", signedAt: "2026-12-12T10:00:00Z",
        lines: [{ productId: null, name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 1120, section: "monthly", baseLineId: "ln-support" }],
        amendmentView: { base: { number: 1, lines: base }, contractStart: null, contractEnd: null, problem: null },
        resultProtocol: { id: "pp-2", number: 2 },
      }),
    }
    await renderEditor()
    expect(q("amendment-result")?.querySelector('a[href="/contracts/ctr-1/documents/pp-2"]')).not.toBeNull()
    expect(q("document-save")).toBeNull()
    expect(q("amendment-add-line")).toBeNull()
    expect(q("document-paper-open")).toBeNull()
  })
})

describe("the chain", () => {
  const chain = (status: string, documents: unknown[] = []) => ({
    body: { success: true, data: { contract: { status, signedAt: "2026-10-03T10:00:00Z" }, documents, activeProtocol: { id: "pp-1", number: 1, signed: true }, invoices: [] } },
  })

  it("offers a new agreement for a contract in force and opens it", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chain("active", [
      { id: "am-0", kind: "amendment", number: 1, status: "signed", changeKind: "term", documentDate: "2026-11-01T00:00:00Z", totalAmount: 0, currency: "AZN" },
    ])
    responses["POST /api/v1/contracts/ctr-1/documents"] = { status: 201, body: { success: true, data: { id: "am-1" } } }
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    expect(q("chain-amendments")?.textContent).toContain('amendmentN{"n":1}')
    expect(q("chain-amendments")?.textContent).toContain("amendmentKind_term")
    await click(q("chain-make-amendment"))
    expect(sent.find((s) => s.method === "POST")!.body).toEqual({ kind: "amendment" })
    expect(push).toHaveBeenCalledWith("/contracts/ctr-1/documents/am-1")
  })

  it("offers none for a contract not in force, nor to someone who may only read", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chain("approved")
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    expect(q("chain-make-amendment")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    responses["GET /api/v1/contracts/ctr-1/documents"] = chain("active")
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: false, canInvoice: false })))
    await flush()
    expect(q("chain-make-amendment")).toBeNull()
  })
})
