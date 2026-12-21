// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
const who = vi.hoisted(() => ({ role: "admin", simple: false }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u-me", role: who.role, organizationId: "org-1", modules: { contracts: true, finance: true, crm: true } } }, status: "authenticated" }),
}))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m), info: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/lib/clm/use-contracts-simple-view", () => ({ useContractsSimpleView: () => ({ simple: who.simple, ready: true, canEdit: false, save: async () => true }) }))
// a saved view is one click that hands its filters to the page
vi.mock("@/components/saved-view-bar", async () => {
  const { createElement: h } = await import("react")
  return {
    SavedViewBar: ({ onApply }: { onApply: (view: unknown) => void }) =>
      h("button", { "data-testid": "apply-view", onClick: () => onApply({ id: "v1", name: "NDA", filters: { status: "all", type: "nda", tagIds: ["t2"], valueMin: "1000" } }) }, "view"),
  }
})

import ContractsPage from "@/app/(dashboard)/contracts/page"
import { TooltipProvider } from "@/components/ui/tooltip"

/**
 * The list of contracts and its quick view, as a person of each role meets them (audit 2026-12-05). Real
 * React in jsdom, the server stood in by `fetch`; keys stand in for the translated words.
 *
 *  - A list that could not be read says so with «Повторить»; «nothing under these filters» offers the way
 *    back and is not a new organization's «Создать первый договор».
 *  - A tag chip, «clear» and a saved view ask the server with the filters as they are AFTER the click.
 *  - A button the server would refuse is not drawn (edit, delete, new, tags).
 *  - A tag is gone only when the server said so, and nobody is asked by the browser's own `confirm`.
 *  - The quick view tells the history in words, an invoice's status in words, files with a labelled button —
 *    and is filled only by the answer for the contract opened last.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
/** What the list read answers; a test replaces it. */
let listAnswer: (url: URL) => { status: number; body: unknown }
let overrides: Record<string, { status: number; body: unknown }> = {}
/** A contract whose own read waits until the test lets it through. */
let held: Record<string, Promise<void>> = {}
let tags: Array<{ id: string; name: string; color: string | null }>

const DAY = 86_400_000
const row = (over: Record<string, unknown> = {}) => ({
  id: "c-a", contractNumber: "XS/2026-0042", title: "Xidmət müqaviləsi", status: "draft", type: "service_agreement",
  company: { id: "co-1", name: "«Nümunə» MMC" }, startDate: "2026-01-01T00:00:00.000Z", endDate: new Date(Date.now() + 400 * DAY).toISOString(),
  valueAmount: 14400, currency: "AZN", createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z", tags: [], deviationFlags: [],
  ...over,
})
const rows = () => [row(), row({ id: "c-b", contractNumber: "NDA-7", title: "Məxfilik sazişi", status: "active", type: "nda", valueAmount: null, endDate: new Date(Date.now() + 40 * DAY + 3_600_000).toISOString(), createdAt: "2026-11-01T09:00:00.000Z" })]
const listed = (contracts: unknown[]) => ({ status: 200, body: { success: true, data: { contracts, total: contracts.length } } })

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  push.mockReset()
  toastSuccess.mockReset()
  toastError.mockReset()
  who.role = "admin"
  who.simple = false
  overrides = {}
  held = {}
  tags = [{ id: "t1", name: "Prioritet", color: null }, { id: "t2", name: "NDA", color: "#4f46e5" }]
  listAnswer = () => listed(rows())
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const parsed = new URL(url, "http://crm.test")
      const path = parsed.pathname
      sent.push({ url, method, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null })
      const forced = overrides[`${method} ${path}`]
      if (forced) return json(forced.body, forced.status)
      if (method === "GET" && path === "/api/v1/contracts") {
        const answer = listAnswer(parsed)
        return json(answer.body, answer.status)
      }
      if (method === "GET" && path === "/api/v1/contract-tags") return json({ success: true, data: tags })
      if (method === "DELETE" && path.startsWith("/api/v1/contract-tags/")) {
        tags = tags.filter((tag) => tag.id !== path.split("/").pop())
        return json({ success: true })
      }
      if (method === "GET" && path === "/api/v1/invoices") {
        return json({ success: true, data: { invoices: [{ id: "inv-1", invoiceNumber: "2026-118", totalAmount: 2360, currency: null, status: "partially_paid", issueDate: "2026-12-02T00:00:00.000Z" }] } })
      }
      const one = path.match(/^\/api\/v1\/contracts\/([^/]+)$/)
      if (method === "GET" && one) {
        const hold = held[one[1]] as Promise<void> | undefined
        if (hold) await hold
        const found = rows().find((contract) => contract.id === one[1])
        return found ? json({ success: true, data: { ...found, notes: `notes of ${one[1]}`, history: [{ id: "h1", action: "update", oldValue: { valueAmount: { old: 1, new: 2 } }, createdAt: "2026-12-01T09:00:00.000Z" }] } }) : json({ success: false, error: "Not found" }, 404)
      }
      if (method === "GET" && /\/files$/.test(path)) return json({ success: true, data: [{ id: "f1", fileName: "a.pdf", originalName: "Əlavə 1.pdf", fileSize: 12_000, purpose: "attachment", createdAt: "2026-12-01T09:00:00Z" }] })
      if (method === "GET" && /\/timeline$/.test(path)) return json({ success: true, data: [{ at: "2026-12-01T09:00:00Z", kind: "created", who: "Leyla" }] })
      if (method === "POST" && /\/submit-for-approval$/.test(path)) return json({ success: true, data: {} })
      if (method === "DELETE" && one) return json({ success: true })
      return json({ success: false, error: "Not found" }, 404)
    }),
  )
  vi.stubGlobal("confirm", vi.fn(() => { throw new Error("the browser's own confirm() must not be used") }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => document.body.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
const button = (text: string, scope: ParentNode = document.body) => [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null
const mount = async () => {
  // the dashboard layout mounts the one TooltipProvider
  await act(async () => root.render(createElement(TooltipProvider, null, createElement(ContractsPage))))
  await flush()
}
const listReads = () => sent.filter((s) => s.method === "GET" && s.url.startsWith("/api/v1/contracts?")).map((s) => new URL(s.url, "http://crm.test").searchParams)
const lastListRead = () => listReads().at(-1)!

describe("a list that could not be read is not «no contracts»", () => {
  it("says so with «Повторить» — no zeroes, no «Создать первый договор» — and shows the contracts once it can", async () => {
    listAnswer = () => ({ status: 500, body: { success: false, error: "Internal server error" } })
    await mount()
    expect(q("contracts-load-failed")?.textContent).toContain("listLoadFailed")
    expect(q("contracts-first")).toBeNull()
    expect(document.body.textContent).not.toContain("Internal server error")
    listAnswer = () => listed(rows())
    await click(q("contracts-load-retry"))
    expect(q("contracts-load-failed")).toBeNull()
    expect(document.body.textContent).toContain("Xidmət müqaviləsi")
  })

  it("a later read that failed keeps the rows already read and says they may be out of date", async () => {
    await mount()
    listAnswer = () => ({ status: 500, body: { success: false, error: "boom" } })
    await click(q("contract-tag-chip-t1"))
    expect(q("contracts-refresh-failed")?.textContent).toContain("listRefreshFailed")
    expect(document.body.textContent).toContain("Xidmət müqaviləsi")
    listAnswer = () => listed(rows())
    await click(q("contracts-load-retry"))
    expect(q("contracts-refresh-failed")).toBeNull()
  })

  it("an organization without contracts is led to its first one; someone who only reads is not offered to make it", async () => {
    listAnswer = () => listed([])
    await mount()
    expect(q("contracts-first")?.querySelector('a[href="/contracts/new"]')).not.toBeNull()
    expect(q("contracts-none-found")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    who.role = "viewer"
    await mount()
    expect(q("contracts-first")?.textContent).toContain("firstTitle")
    expect(q("contracts-first")?.querySelector("a")).toBeNull()
  })
})

describe("filters ask the server with what is on screen after the click", () => {
  it("a tag chip narrows the list at once; nothing under it reads «nothing found» with the way back", async () => {
    listAnswer = (url) => (url.searchParams.get("tagIds") ? listed([]) : listed(rows()))
    await mount()
    await click(q("contract-tag-chip-t1"))
    expect(lastListRead().get("tagIds")).toBe("t1")
    // there ARE contracts — none under this tag
    expect(q("contracts-none-found")?.textContent).toContain("listNoneFound")
    expect(q("contracts-first")).toBeNull()
    await click(q("contracts-filters-reset"))
    expect(lastListRead().get("tagIds")).toBeNull()
    expect(q("contracts-none-found")).toBeNull()
    expect(document.body.textContent).toContain("Xidmət müqaviləsi")
  })

  it("a second chip adds to the first, and «clear» reads the list without tags", async () => {
    await mount()
    await click(q("contract-tag-chip-t1"))
    await click(q("contract-tag-chip-t2"))
    expect(lastListRead().get("tagIds")).toBe("t1,t2")
    await click(q("contract-tags-clear"))
    expect(lastListRead().get("tagIds")).toBeNull()
  })

  it("a saved view reads the list with the view's filters, not with those of before the click", async () => {
    await mount()
    await click(q("apply-view"))
    const asked = lastListRead()
    expect(asked.get("type")).toBe("nda")
    expect(asked.get("tagIds")).toBe("t2")
    expect(asked.get("valueMin")).toBe("1000")
  })

  it("a search with nothing under it offers the way back too, and «Сбросить» clears the search", async () => {
    await mount()
    const search = document.body.querySelector<HTMLInputElement>('input[placeholder="searchLabelExtended"]')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => { setter.call(search, "belə müqavilə yoxdur"); search.dispatchEvent(new Event("input", { bubbles: true })) })
    await flush()
    expect(q("contracts-none-found")).not.toBeNull()
    expect(q("contracts-first")).toBeNull()
    await click(q("contracts-filters-reset"))
    expect(q("contracts-none-found")).toBeNull()
    expect(document.body.textContent).toContain("Xidmət müqaviləsi")
  })

  it("the days a contract has left are said in words, not «(40d)»", async () => {
    await mount()
    await click([...document.body.querySelectorAll("button")].find((b) => b.textContent?.includes("filterExpiring90d")))
    // one contract ends in about 40 days
    expect(document.body.textContent).toContain("Məxfilik sazişi")
    expect(document.body.textContent).not.toContain("Xidmət müqaviləsi")
    expect(q("contract-days-left")?.textContent).toMatch(/^\(termLeft\{"days":4[01]\}\)$/)
  })

  it("a draft or a cancelled contract is not «running out»: no days-left warning, as the tab does not count it", async () => {
    const soon = new Date(Date.now() + 40 * DAY + 3_600_000).toISOString()
    listAnswer = () => listed([
      row({ id: "c-d", title: "Qaralama", status: "draft", endDate: soon }),
      row({ id: "c-x", title: "Ləğv edilmiş", status: "cancelled", endDate: soon }),
    ])
    await mount()
    expect(document.body.textContent).toContain("Ləğv edilmiş")
    expect(q("contract-days-left")).toBeNull()
  })
})

describe("a button the server would refuse is not drawn", () => {
  it("someone who only reads sees the contracts and the quick view — no new, edit, delete or tags", async () => {
    who.role = "viewer"
    await mount()
    expect(q("contract-row-view-c-a")).not.toBeNull()
    expect(q("contract-row-edit-c-a")).toBeNull()
    expect(q("contract-row-delete-c-a")).toBeNull()
    expect(q("contracts-new")).toBeNull()
    expect(q("contracts-new-phone")).toBeNull()
    expect(q("contracts-from-template")).toBeNull()
    expect(q("contract-tags-manage")).toBeNull()
    await click(q("contract-row-view-c-a"))
    expect(q("contract-quick-view")).not.toBeNull()
    expect(q("quick-view-submit")).toBeNull()
    expect(q("quick-view-edit")).toBeNull()
    expect(q("quick-view-delete")).toBeNull()
    // the files are read, none can be added or deleted
    expect(q("contract-file-f1")).not.toBeNull()
    expect(q("contract-file-input")).toBeNull()
    expect(button("delete", q("quick-view-files")!)).toBeNull()
  })

  it("a manager edits and sends for approval but does not delete — a contract, a file or a tag", async () => {
    who.role = "manager"
    await mount()
    expect(q("contract-row-edit-c-a")).not.toBeNull()
    expect(q("contract-row-delete-c-a")).toBeNull()
    expect(q("contracts-new")).not.toBeNull()
    await click(q("contract-tags-manage"))
    expect(q("contract-tags-panel")).not.toBeNull()
    expect(q("contract-tag-delete-t1")).toBeNull()
    await click(q("contract-row-view-c-a"))
    expect(q("quick-view-submit")).not.toBeNull()
    expect(q("quick-view-edit")).not.toBeNull()
    expect(q("quick-view-delete")).toBeNull()
    expect(q("contract-file-input")).not.toBeNull()
    expect(button("delete", q("quick-view-files")!)).toBeNull()
    // the edit is the same steps as «Новый договор», on a page of its own — no window (owner 2026-12-09)
    await click(q("quick-view-edit"))
    expect(push).toHaveBeenLastCalledWith("/contracts/c-a/edit")
    await click(q("contract-row-edit-c-a"))
    expect(push).toHaveBeenLastCalledWith("/contracts/c-a/edit")
    // a signed contract's terms change by a supplementary agreement: its pencil leads there
    await click(q("contract-row-edit-c-b"))
    expect(push).toHaveBeenLastCalledWith("/contracts/c-b?amend=1")
  })

  it("an administrator has them all", async () => {
    await mount()
    expect(q("contract-row-edit-c-a")).not.toBeNull()
    expect(q("contract-row-delete-c-a")).not.toBeNull()
    await click(q("contract-row-view-c-a"))
    expect(q("quick-view-delete")).not.toBeNull()
    expect(button("delete", q("quick-view-files")!)).not.toBeNull()
  })
})

describe("deleting", () => {
  it("a tag is gone only when the server said so; the refusal stays in the window, in our words", async () => {
    await mount()
    await click(q("contract-tag-chip-t1"))
    await click(q("contract-tags-manage"))
    await click(q("contract-tag-delete-t1"))
    // the project's own window, with the tag's name
    expect(document.body.textContent).toContain('tagDeleteConfirm{"name":"Prioritet"}')
    overrides["DELETE /api/v1/contract-tags/t1"] = { status: 500, body: { error: "Internal server error" } }
    await click(button("delete"))
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe("tagDeleteError")
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(q("contract-tag-chip-t1")).not.toBeNull()

    overrides = {}
    await click(button("delete"))
    expect(toastSuccess).toHaveBeenCalledWith("tagDeleteSuccess")
    expect(q("contract-tag-chip-t1")).toBeNull()
    // the list is read again without the tag that is gone
    expect(lastListRead().get("tagIds")).toBeNull()
  })

  it("a contract that stays says why — invoices, signed documents — not «не удалось»", async () => {
    await mount()
    await click(q("contract-row-delete-c-a"))
    overrides["DELETE /api/v1/contracts/c-a"] = { status: 409, body: { error: "Contract has invoices", code: "CONTRACT_HAS_INVOICES" } }
    await click(button("delete"))
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe("safety.deleteHasInvoices")
    overrides["DELETE /api/v1/contracts/c-a"] = { status: 409, body: { error: "Signed documents", code: "CONTRACT_HAS_SIGNED_DOCUMENTS" } }
    await click(button("delete"))
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe("safety.deleteHasSignedDocuments")
    expect(document.body.textContent).not.toContain("Contract has invoices")
  })
})

describe("the quick view", () => {
  it("tells the history in words, an invoice's status in words and its amount without an invented currency", async () => {
    await mount()
    await click(q("contract-row-view-c-a"))
    // the contract's facts (the timeline), not the audit log's «update» and field names
    expect(sent.some((s) => s.url === "/api/v1/contracts/c-a/timeline")).toBe(true)
    expect(q("quick-view-history")?.textContent).toContain('created{"who":"Leyla"}')
    expect(q("quick-view-history")?.textContent).not.toContain("update")
    expect(q("quick-view-invoice-status-inv-1")?.textContent).toBe("status.partially_paid")
    expect(q("contract-quick-view")?.textContent).not.toContain("₼")
    // files: a heading in words with the count, a button with words
    expect(q("quick-view-files")?.textContent).toContain("sectionTitle (1)")
    expect(button("add", q("quick-view-files")!)).not.toBeNull()
  })

  it("invoices that could not be read are not «no invoices»", async () => {
    overrides["GET /api/v1/invoices"] = { status: 500, body: { error: "boom" } }
    await mount()
    await click(q("contract-row-view-c-a"))
    expect(q("quick-view-invoices-failed")?.textContent).toBe("invoicesLoadFailed")
    expect(q("contract-quick-view")?.textContent).not.toContain("noInvoices")
  })

  it("is filled by the answer for the contract opened last, however late the earlier one arrives", async () => {
    let release = () => {}
    held["c-a"] = new Promise<void>((resolve) => { release = resolve })
    await mount()
    await click(q("contract-row-view-c-a"))
    await click(q("contract-quick-view-close"))
    await click(q("contract-row-view-c-b"))
    expect(q("contract-quick-view")?.textContent).toContain("notes of c-b")
    await act(async () => release())
    await flush()
    expect(q("contract-quick-view")?.textContent).toContain("notes of c-b")
    expect(q("contract-quick-view")?.textContent).not.toContain("notes of c-a")
    expect(q("contract-quick-view")?.textContent).toContain("Məxfilik sazişi")
  })

  it("who decides a stage is picked from the CRM's roles; a refusal reads in our words", async () => {
    await mount()
    await click(q("contract-row-view-c-a"))
    await click(q("quick-view-submit"))
    const role = q("approver-role") as HTMLSelectElement
    expect([...role.options].map((o) => o.value)).toEqual(["", "admin", "manager", "sales", "support"])
    const label = document.body.querySelector<HTMLInputElement>('input[placeholder="approvalStagePlaceholder"]')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => { setter.call(label, "Hüquqşünas"); label.dispatchEvent(new Event("input", { bubbles: true })) })
    await act(async () => { role.value = "manager"; role.dispatchEvent(new Event("change", { bubbles: true })) })

    overrides["POST /api/v1/contracts/c-a/submit-for-approval"] = { status: 422, body: { error: "Contract body has unresolved variables: x", code: "UNRESOLVED_VARIABLES" } }
    await click(button("submitForApprovalTitle"))
    expect(q("approval-error")?.textContent).toBe("approvalErrUnfilled")
    expect(sent.find((s) => s.method === "POST" && s.url.endsWith("/submit-for-approval"))?.body).toEqual({ stages: [{ label: "Hüquqşünas", assigneeRole: "manager" }] })

    overrides["POST /api/v1/contracts/c-a/submit-for-approval"] = { status: 409, body: { error: "Cannot transition from active" } }
    await click(button("submitForApprovalTitle"))
    expect(q("approval-error")?.textContent).toBe("approvalSubmitError")
  })
})
