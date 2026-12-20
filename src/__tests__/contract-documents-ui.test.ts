// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }))
// the editor asks which modules the organization has (lib/client/use-org-modules.ts); a test may take Finance away
const org = vi.hoisted(() => ({ modules: { contracts: true, finance: true } as Record<string, boolean> }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin", modules: org.modules } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { ContractDocumentsChain } from "@/components/contracts/contract-documents-chain"
import { ContractDocumentEditor } from "@/components/contracts/contract-document-editor"
import { InvoiceProtocolCheck } from "@/components/contracts/invoice-protocol-check"
import { readHint } from "./helpers/hint"

/**
 * The contract's document chain as the owner's mock has it (2026-11-25): the
 * chain in the contract card, a protocol's page, and the invoice's warning
 * about a price off the protocol. Real React in jsdom; the server is `fetch`.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let responses: Record<string, unknown> = {}
// requests that get no answer at all — the network, not a refusal
const broken = new Set<string>()

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  push.mockReset()
  responses = {}
  broken.clear()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, method, body })
      if (broken.has(`${method} ${url.split("?")[0]}`)) throw new TypeError("Failed to fetch")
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

const chainData = (over: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    contract: { status: "active", signedAt: "2026-11-25T10:00:00Z" },
    documents: [],
    activeProtocol: null,
    invoices: [],
    ...over,
  },
})

describe("the document chain in the contract card", () => {
  it("lights the missing protocol and makes one from the button that says so", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData()
    responses["POST /api/v1/contracts/ctr-1/documents"] = { success: true, data: { id: "pp-1" } }
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    expect(q("chain-contract")?.textContent).toContain("status_signed")
    expect(q("chain-protocol")?.className).toContain("border-primary")
    const make = q("chain-make-protocol")!
    expect(make.textContent).toContain("makeProtocol")
    expect(await readHint(make.closest("span") ?? make)).toBe("makeProtocolHint")
    await click(make)
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({ kind: "price_protocol" })
    expect(push).toHaveBeenCalledWith("/contracts/ctr-1/documents/pp-1")
  })

  it("shows each invoice with its act, and makes the missing act from the invoice", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData({
      documents: [{ id: "pp-1", kind: "price_protocol", number: 1, status: "signed", documentDate: "2026-11-25T00:00:00Z", validFrom: "2026-11-25T00:00:00Z", validTo: null, invoiceId: null, currency: "AZN", totalAmount: 0, invoice: null }],
      activeProtocol: { id: "pp-1", number: 1, signed: true },
      invoices: [
        { id: "inv-1", invoiceNumber: "INV-1", status: "sent", totalAmount: 45312, currency: "AZN", act: { id: "act-1", status: "draft" } },
        { id: "inv-2", invoiceNumber: "INV-2", status: "draft", totalAmount: 100, currency: "AZN", act: null },
      ],
    })
    responses["POST /api/v1/contracts/ctr-1/documents"] = { success: true, data: { id: "act-2" } }
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    expect(q("chain-acts")?.textContent).toContain('actCount{"done":1,"total":2}')
    expect(q("chain-make-act-inv-1")).toBeNull()
    expect(container.textContent).toContain("45 312,00 AZN")
    await click(q("chain-make-act-inv-2"))
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({ kind: "acceptance_act", invoiceId: "inv-2" })
    expect(push).toHaveBeenCalledWith("/contracts/ctr-1/documents/act-2")
  })

  it("a draft protocol whose prices invoices take is «prices from here», not «in force» (prod walk 2026-12-04)", async () => {
    const draft = { id: "pp-1", kind: "price_protocol", number: 1, status: "draft", documentDate: "2026-12-04T00:00:00Z", validFrom: "2026-12-04T00:00:00Z", validTo: null, invoiceId: null, currency: "AZN", totalAmount: 0, invoice: null }
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData({ documents: [draft], activeProtocol: { id: "pp-1", number: 1, signed: false } })
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    expect(q("chain-protocol-row-pp-1")?.textContent).toContain("activeDraft")
    expect(q("chain-protocol-row-pp-1")?.textContent).not.toMatch(/active(?!Draft)/)
  })

  // 2026-12-03, filming the card: «Выставить счёт» in «Что сделать сейчас» made the invoice and said so, while this block
  // kept «выставлено 0, осталось 4 300» until the page was opened again. The card now hands the block a new key.
  it("reads itself again when the card made an invoice outside it, and the money shows that invoice", async () => {
    const money = (drafts: number, remaining: number) => ({ currency: "AZN", invoiced: 0, invoicedCount: 0, drafts, draftCount: drafts ? 1 : 0, paid: 0, debt: 0, overdue: 0, value: 4300, remaining, overInvoiced: 0, other: [] })
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData({ money: money(0, 4300) })
    const seen: Array<{ remaining: number | null } | null> = []
    const render = (reloadKey: number) =>
      root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true, onMoney: (m) => seen.push(m), reloadKey }))
    await act(async () => render(0))
    await flush()
    expect(seen.at(-1)?.remaining).toBe(4300)
    expect(container.textContent).not.toContain("INV-2026-00002")

    // the next step's button made it on the server
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData({
      money: money(4300, 0),
      invoices: [{ id: "inv-9", invoiceNumber: "INV-2026-00002", status: "draft", totalAmount: 4300, currency: "AZN", act: null }],
    })
    await act(async () => render(0))
    await flush()
    expect(sent.filter((s) => s.method === "GET")).toHaveLength(1)

    await act(async () => render(1))
    await flush()
    expect(sent.filter((s) => s.method === "GET")).toHaveLength(2)
    expect(seen.at(-1)?.remaining).toBe(0)
    expect(container.textContent).toContain("INV-2026-00002")
  })

  it("a chain that could not be read says so, tells the card, and reads again on «Повторить» (audit 2026-12-05)", async () => {
    const onMoney = vi.fn()
    const onLoadFailed = vi.fn()
    // no reply set: the server answers 404
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true, onMoney, onLoadFailed })))
    await flush()
    expect(q("contract-documents-chain-failed")?.textContent).toContain("chainLoadFailed")
    expect(q("chain-contract")).toBeNull()
    // a failed read is not «no money»
    expect(onLoadFailed).toHaveBeenCalledTimes(1)
    expect(onMoney).not.toHaveBeenCalled()

    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData()
    await click(q("contract-documents-chain-retry"))
    expect(q("contract-documents-chain-failed")).toBeNull()
    expect(q("chain-contract")).not.toBeNull()
    // read: the card now knows there is no money to show, which is not the same as «could not be read»
    expect(onMoney).toHaveBeenCalledWith(null)
  })

  it("a protocol that could not be made for want of an answer says so and frees the button", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData()
    broken.add("POST /api/v1/contracts/ctr-1/documents")
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    await click(q("chain-make-protocol"))
    expect(container.textContent).toContain("errCreate")
    expect(push).not.toHaveBeenCalled()
    expect((q("chain-make-protocol") as HTMLButtonElement).disabled).toBe(false)
  })

  it("a month the contract already has an invoice for, and a second amendment of prices, are refused in words — not as «could not create»", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData({
      documents: [{ id: "pp-1", kind: "price_protocol", number: 1, status: "signed", documentDate: "2026-11-25T00:00:00Z", validFrom: "2026-11-25T00:00:00Z", validTo: null, invoiceId: null, currency: "AZN", totalAmount: 0, invoice: null }],
      activeProtocol: { id: "pp-1", number: 1, signed: true },
    })
    responses["POST /api/v1/contracts/ctr-1/create-invoice"] = { error: "This month is already invoiced", code: "MONTH_ALREADY_INVOICED" }
    responses["POST /api/v1/contracts/ctr-1/documents"] = { error: "An amendment of lines is not signed yet", code: "AMENDMENT_OPEN", number: 2 }
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()

    await click(q("chain-make-invoice"))
    expect(container.textContent).toContain("errMonthAlreadyInvoiced")
    expect(container.textContent).not.toContain("errInvoice")

    await click(q("chain-make-amendment"))
    expect(container.textContent).toContain("errAmendmentOpen")
    expect(container.textContent).not.toContain("errCreate")
    expect(push).not.toHaveBeenCalled()
    expect((q("chain-make-invoice") as HTMLButtonElement).disabled).toBe(false)
  })

  it("someone who may not write sees the chain without the buttons", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData()
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: false, canInvoice: false })))
    await flush()
    expect(q("contract-documents-chain")).not.toBeNull()
    expect(q("chain-make-protocol")).toBeNull()
    expect(q("chain-make-invoice")).toBeNull()
    // reading is enough to take everything in one file
    expect(q("chain-pack-pdf")).not.toBeNull()
  })

  it("«Всё одним PDF» opens the whole set in the screen's language and the browser's zone (2026-12-20)", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData()
    const open = vi.spyOn(window, "open").mockImplementation(() => null)
    await act(async () => root.render(createElement(ContractDocumentsChain, { contractId: "ctr-1", canWrite: true, canInvoice: true })))
    await flush()
    const button = q("chain-pack-pdf")!
    expect(button.textContent).toContain("packPdf")
    // the hint names the invoices when the reader sees them
    expect(await readHint(button.closest("span") ?? button)).toBe("packPdfHint")
    await click(button)
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(open).toHaveBeenCalledWith(`/api/v1/contracts/ctr-1/documents/pack/pdf?download=1&lang=az&tz=${encodeURIComponent(zone)}`, "_blank")
    open.mockRestore()
  })
})

const protocolDoc = (status = "draft") => ({
  success: true,
  data: {
    id: "pp-1", kind: "price_protocol", number: 1, status, documentDate: "2026-11-25T00:00:00Z", validFrom: "2026-11-25T00:00:00Z", validTo: "2027-11-24T00:00:00Z",
    currency: "AZN", vatRate: 0.18, note: null, invoice: null,
    contract: { id: "ctr-1", contractNumber: "AS/2026-0775", title: "Alğı-satqı" },
    lines: [{ productId: "p-palet", name: "Taxta palet", unit: "ədəd", quantity: 400, unitPrice: 96 }],
  },
})

describe("a protocol's page", () => {
  it("edits a draft's lines, shows the totals with VAT, and saves them all at once", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents/pp-1"] = protocolDoc()
    responses["PUT /api/v1/contracts/ctr-1/documents/pp-1"] = { success: true, data: {} }
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    expect(q("document-totals")?.textContent).toContain("38 400,00 AZN")
    expect(q("document-totals")?.textContent).toContain("45 312,00 AZN")

    await click(q("add-line"))
    const rows = container.querySelectorAll('[data-testid="document-lines"] tbody tr')
    const last = rows[rows.length - 1]
    const [name, unit, , price] = [...last.querySelectorAll("input")] as HTMLInputElement[]
    await setValue(name, "Çatdırılma")
    await setValue(unit, "reys")
    await setValue(price, "60")
    await click(q("document-save"))

    const put = sent.find((s) => s.method === "PUT")!
    expect(put.body).toMatchObject({
      documentDate: "2026-11-25",
      validFrom: "2026-11-25",
      validTo: "2027-11-24",
      vatRate: 0.18,
      lines: [
        { productId: "p-palet", name: "Taxta palet", unit: "ədəd", quantity: 400, unitPrice: 96 },
        { productId: null, name: "Çatdırılma", unit: "reys", quantity: null, unitPrice: 60 },
      ],
    })
    expect(container.textContent).toContain("saved")
  })

  it("the product catalog is offered only where the organization has Finance (audit 2026-12-03)", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents/pp-1"] = protocolDoc()
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    expect(q("add-from-catalog")).not.toBeNull()

    org.modules = { contracts: true, finance: false }
    try {
      await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
      await flush()
      // a line is typed by hand; nothing asks the Finance module's products
      expect(q("add-from-catalog")).toBeNull()
      expect(q("add-line")).not.toBeNull()
      expect(sent.some((s) => s.url.startsWith("/api/v1/products"))).toBe(false)
    } finally {
      org.modules = { contracts: true, finance: true }
    }
  })

  it("only reads once it left the draft", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents/pp-1"] = protocolDoc("signed")
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    expect(q("document-status")?.textContent).toBe("status_signed")
    expect(q("document-save")).toBeNull()
    expect(q("add-line")).toBeNull()
    expect([...container.querySelectorAll('[data-testid="document-lines"] input')].every((i) => (i as HTMLInputElement).disabled)).toBe(true)
    expect(q("document-pdf")).not.toBeNull()
  })

  // Audit 2026-12-05: what was typed into a protocol is not lost silently — not to a stray click, not to the network.
  const inDialog = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null
  const dialogSays = (text: string) => [...document.body.querySelectorAll("[role='dialog']")].some((el) => el.textContent?.includes(text))

  it("the link back asks before unsaved lines are lost, and goes at once when nothing was typed", async () => {
    const passed: boolean[] = []
    const recordLink = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.("a[href]")) return
      passed.push(!e.defaultPrevented)
      e.preventDefault()
    }
    window.addEventListener("click", recordLink)
    try {
      responses["GET /api/v1/contracts/ctr-1/documents/pp-1"] = protocolDoc()
      await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
      await flush()
      const back = () => container.querySelector('a[href="/contracts/ctr-1"]')
      await click(back())
      expect(passed).toEqual([true])
      expect(dialogSays("leaveTitle")).toBe(false)

      await click(q("add-line"))
      await click(back())
      // held back: the click never reached the window, and the page asks
      expect(passed).toEqual([true])
      expect(dialogSays("leaveTitle")).toBe(true)
      expect(push).not.toHaveBeenCalled()
      await click(inDialog("cancel"))
      expect(dialogSays("leaveTitle")).toBe(false)
      expect(container.querySelectorAll('[data-testid="document-lines"] tbody tr').length).toBeGreaterThan(1)

      await click(back())
      await click(inDialog("leaveConfirm"))
      expect(push).toHaveBeenCalledWith("/contracts/ctr-1")
    } finally {
      window.removeEventListener("click", recordLink)
    }
  })

  it("a save that got no answer says so and leaves the lines as typed", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents/pp-1"] = protocolDoc()
    broken.add("PUT /api/v1/contracts/ctr-1/documents/pp-1")
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    await click(q("add-line"))
    const rows = container.querySelectorAll('[data-testid="document-lines"] tbody tr')
    const [name] = [...rows[rows.length - 1].querySelectorAll("input")] as HTMLInputElement[]
    await setValue(name, "Çatdırılma")
    await click(q("document-save"))
    expect(container.textContent).toContain("errSave")
    expect(container.textContent).not.toContain("saved")
    const after = container.querySelectorAll('[data-testid="document-lines"] tbody tr')
    expect(([...after[after.length - 1].querySelectorAll("input")] as HTMLInputElement[])[0].value).toBe("Çatdırılma")
    expect((q("document-save") as HTMLButtonElement).disabled).toBe(false)
  })

  it("«Отменить документ?» has two buttons that cannot be confused, and a cancel that did not happen says so", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents/pp-1"] = protocolDoc()
    await act(async () => root.render(createElement(ContractDocumentEditor, { contractId: "ctr-1", docId: "pp-1" })))
    await flush()
    await click(q("document-cancel"))
    const keep = document.body.querySelector('[data-testid="cancel-document-keep"]') as HTMLElement
    const confirm = () => document.body.querySelector('[data-testid="cancel-document-confirm"]') as HTMLElement
    expect(keep.textContent).toBe("cancelDocKeep")
    expect(confirm().textContent).toBe("cancelDocConfirm")

    // the server did not cancel it (no reply set → 404): the dialog stays and says so, nobody is sent away
    await click(confirm())
    expect(document.body.querySelector('[data-testid="cancel-document-error"]')?.textContent).toBe("errSave")
    expect(push).not.toHaveBeenCalled()

    responses["DELETE /api/v1/contracts/ctr-1/documents/pp-1"] = { success: true }
    await click(confirm())
    expect(sent.filter((s) => s.method === "DELETE")).toHaveLength(2)
    expect(push).toHaveBeenCalledWith("/contracts/ctr-1")
  })
})

describe("the invoice's warning about a price off the protocol", () => {
  it("names the line and both prices, and records the reason", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData({
      activeProtocol: { id: "pp-1", number: 1, signed: true, lines: [{ productId: null, name: "Çatdırılma", unit: "reys", quantity: null, unitPrice: 60 }] },
    })
    responses["POST /api/v1/invoices/inv-1/protocol-deviation"] = { success: true }
    const onRecorded = vi.fn()
    await act(async () =>
      root.render(createElement(InvoiceProtocolCheck, { invoiceId: "inv-1", contractId: "ctr-1", items: [{ productId: null, name: "Çatdırılma", unitPrice: 75 }], onRecorded })),
    )
    await flush()
    const banner = q("invoice-protocol-deviation")!
    expect(banner.textContent).toContain('deviationLine{"name":"Çatdırılma","invoice":"75,00","protocol":"60,00"}')
    await setValue(banner.querySelector("input")!, "Gecə çatdırılması")
    await click(q("invoice-deviation-save"))
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({ reason: "Gecə çatdırılması" })
    expect(onRecorded).toHaveBeenCalled()
  })

  it("draws nothing when the prices match the protocol", async () => {
    responses["GET /api/v1/contracts/ctr-1/documents"] = chainData({
      activeProtocol: { id: "pp-1", number: 1, signed: true, lines: [{ productId: null, name: "Çatdırılma", unit: null, quantity: null, unitPrice: 60 }] },
    })
    await act(async () => root.render(createElement(InvoiceProtocolCheck, { invoiceId: "inv-1", contractId: "ctr-1", items: [{ name: "Çatdırılma", unitPrice: 60 }] })))
    await flush()
    expect(q("invoice-protocol-deviation")).toBeNull()
  })
})
