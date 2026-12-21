// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))

import { ContractFiles, ContractHistory } from "@/components/contracts/contract-files-history"
import { CompanyContracts } from "@/components/contracts/company-contracts"

/**
 * «Файлы», «История» and the company's «Договоры» (owner 2026-12-02, mock «Договор после подписи»),
 * on real React in jsdom with the server stood in by `fetch`.
 */
const sent: Array<{ url: string; method: string; body: unknown }> = []
// what the server cannot read just now (a 500) — files, the timeline
const down = new Set<"files" | "timeline">()
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  down.clear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    sent.push({ url, method, body: init?.body })
    const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
    if (url.endsWith("/files") && method === "GET" && down.has("files")) return json({ success: false, error: "boom" }, 500)
    if (url.endsWith("/timeline") && down.has("timeline")) return json({ success: false, error: "boom" }, 500)
    if (url.endsWith("/files") && method === "GET") {
      return json({ success: true, data: [
        { id: "f1", fileName: "a.pdf", originalName: "XS-2026-0042 imzalı.pdf", fileSize: 240_000, purpose: "signed_copy", createdAt: "2026-10-03T09:00:00Z" },
        { id: "f2", fileName: "b.pdf", originalName: "Məktub.pdf", fileSize: 1_200, purpose: "letter", createdAt: "2026-10-08T09:00:00Z" },
      ] })
    }
    if (url.endsWith("/timeline")) {
      return json({ success: true, data: [
        { at: "2026-12-03T09:00:00Z", kind: "deadline_done", label: "Ay üzrə akt", who: "Leyla", next: "2027-01-05T00:00:00.000Z" },
        { at: "2026-10-03T09:00:00Z", kind: "signed_all", document: { kind: "price_protocol", number: 1 } },
        { at: "2026-10-04T09:00:00Z", kind: "invoice_issued", number: "2026-118", amount: "2360.00", currency: "AZN" },
      ] })
    }
    if (url.startsWith("/api/v1/contracts/debt")) return json({ success: true, data: { debt: [{ currency: "AZN", debt: 1144.6 }, { currency: "USD", debt: 50 }] } })
    return json({ success: true, data: {} }, method === "POST" ? 201 : 200)
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })

describe("files of a contract", () => {
  it("say what they are; the signed scan cannot be deleted; a letter is filed as a letter", async () => {
    const onCount = vi.fn()
    await act(async () => root.render(createElement(ContractFiles, { contractId: "c-1", canWrite: true, canDelete: true, onCount })))
    await flush()
    expect(onCount).toHaveBeenLastCalledWith(2)
    const scan = container.querySelector('[data-testid="contract-file-f1"]')!
    expect(scan.textContent).toContain("kind_signed_copy")
    expect([...scan.querySelectorAll("button")].some((b) => b.textContent === "delete")).toBe(false)
    const letter = container.querySelector('[data-testid="contract-file-f2"]')!
    expect(letter.textContent).toContain("kind_letter")
    expect([...letter.querySelectorAll("button")].some((b) => b.textContent === "delete")).toBe(true)

    const select = container.querySelector("select")!
    await act(async () => { select.value = "letter"; select.dispatchEvent(new Event("change", { bubbles: true })) })
    const input = container.querySelector<HTMLInputElement>('[data-testid="contract-file-input"]')!
    const file = new File(["%PDF-1.4"], "cavab.pdf", { type: "application/pdf" })
    Object.defineProperty(input, "files", { value: [file] })
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
    await flush()
    const upload = sent.find((s) => s.method === "POST")!
    expect(upload.url).toBe("/api/v1/contracts/c-1/files")
    expect((upload.body as FormData).get("purpose")).toBe("letter")
  })
})

describe("the history of a contract", () => {
  it("is said in words, the latest first in the section's line", async () => {
    const onLatest = vi.fn()
    await act(async () => root.render(createElement(ContractHistory, { contractId: "c-1", onLatest })))
    await flush()
    const text = container.querySelector('[data-testid="contract-history"]')!.textContent!
    expect(text).toContain('deadlineDoneNext {"label":"Ay üzrə akt","who":"Leyla"')
    expect(text).toContain('signedAll {"document":"docProtocol {\\"number\\":1}"}')
    expect(text).toContain('invoiceIssued {"number":"2026-118","amount":"2360.00 AZN"}')
    expect(onLatest.mock.calls[0][0]).toContain("deadlineDoneNext")
  })
})

// Audit 2026-12-05: a read that failed is not «nothing here».
describe("files and history that could not be read", () => {
  const $ = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const click = async (el: Element | null) => { await act(async () => (el as HTMLElement).click()); await flush() }

  it("files say so instead of «no files», and read again on «Повторить»", async () => {
    down.add("files")
    const onCount = vi.fn()
    await act(async () => root.render(createElement(ContractFiles, { contractId: "c-1", canWrite: true, canDelete: true, onCount })))
    await flush()
    expect($("contract-files-load-failed")?.textContent).toContain("loadFailed")
    expect(container.textContent).not.toContain("empty")
    // nobody was told «0 files»
    expect(onCount).not.toHaveBeenCalled()
    down.clear()
    await click($("contract-files-retry"))
    expect($("contract-files-load-failed")).toBeNull()
    expect($("contract-file-f1")).not.toBeNull()
    expect(onCount).toHaveBeenLastCalledWith(2)
  })

  it("the history says so instead of «nothing happened», and reads again on «Повторить»", async () => {
    down.add("timeline")
    await act(async () => root.render(createElement(ContractHistory, { contractId: "c-1" })))
    await flush()
    expect($("contract-history-load-failed")?.textContent).toContain("loadFailed")
    expect(container.textContent).not.toContain("empty")
    down.clear()
    await click($("contract-history-retry"))
    expect($("contract-history-load-failed")).toBeNull()
    expect($("contract-history")?.textContent).toContain("signedAll")
  })
})

describe("the company's contracts", () => {
  it("figures per currency, the client's debt, every contract with its status and term", async () => {
    const rows = [
      { id: "c1", contractNumber: "XS/2026-0042", title: "Xidmət", type: "service_agreement", status: "active", valueAmount: 12000, currency: "AZN", startDate: "2026-10-03", endDate: "2027-10-03", autoRenew: true },
      { id: "c2", contractNumber: "P-9", title: "Pilot", type: "other", status: "expired", valueAmount: "1200", currency: "USD", startDate: "2025-10-01", endDate: "2026-09-30" },
    ]
    await act(async () => root.render(createElement(CompanyContracts, { companyId: "co-1", rows })))
    await flush()
    expect(sent.some((s) => s.url === "/api/v1/contracts/debt?companyId=co-1")).toBe(true)
    expect(container.querySelector('[data-testid="company-contracts-debt"]')!.textContent).toBe("1 144,60 AZN · 50,00 USD")
    expect(container.querySelector('[data-testid="company-contract-c1"]')!.textContent).toContain('untilRenews')
    expect(container.querySelector('[data-testid="company-contract-c1"]')!.textContent).toContain("typeService")
    expect(container.querySelector('[data-testid="company-contract-c2"]')!.textContent).toContain("statusExpired")
    // «Новый договор» opens the wizard for this company
    expect([...container.querySelectorAll("a")].some((a) => a.getAttribute("href") === "/contracts/new?company=co-1")).toBe(true)
  })
})
