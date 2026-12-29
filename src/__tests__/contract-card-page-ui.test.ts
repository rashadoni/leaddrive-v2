// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
const who = vi.hoisted(() => ({ role: "manager", simple: false }))
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "ctr-1" }),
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
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (m: string) => toastError(m), info: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
vi.mock("@/lib/clm/use-contracts-simple-view", () => ({ useContractsSimpleView: () => ({ simple: who.simple, ready: true }) }))

import ContractDetailPage from "@/app/(dashboard)/contracts/[id]/page"
import { TooltipProvider } from "@/components/ui/tooltip"

/**
 * The contract's own page, as a person of each role meets it (audit 2026-12-05). Real React in jsdom, the
 * server stood in by `fetch`; keys stand in for the translated words.
 *
 *  - A page with no contract says why — not found, not theirs to see, not read — with the way back.
 *  - A button the server would refuse is not drawn: someone who only reads has no menu and no «send», a
 *    manager has no «delete», the words of a signed contract are the administrator's to amend.
 *  - «Отправить на подпись» stands only where a contract can be sent; elsewhere the block says what comes first.
 *  - Who decides a stage is picked from the CRM's roles; a refusal reads in our words, never the server's.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let contractAnswer: { status: number; body: unknown }
let overrides: Record<string, { status: number; body: unknown }> = {}

const contract = (over: Record<string, unknown> = {}) => ({
  id: "ctr-1", contractNumber: "XS/2026-0042", title: "Xidmət müqaviləsi", status: "draft", type: "service_agreement",
  companyId: "co-1", company: { id: "co-1", name: "«Nümunə» MMC" }, contactId: null, contact: null, dealId: null,
  startDate: "2026-12-01T00:00:00.000Z", endDate: "2027-11-30T00:00:00.000Z", valueAmount: "14400.0000", currency: "AZN",
  signedAt: null, signedBy: null, notes: null, renderedBody: "Müqavilə mətni", approvalStages: [], currentApprovalStage: null,
  paperSignature: null, closing: null, renewalSource: null, renewedAs: [], terminationDate: null, terminationReason: null, closeNote: null, closedAt: null,
  autoRenew: false, autoRenewMonths: null, autoRenewNoticeDays: null, autoRenewCount: 0, autoRenewTermAmount: null,
  ...over,
})

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  push.mockReset()
  toastError.mockReset()
  who.role = "manager"
  who.simple = false
  overrides = {}
  contractAnswer = { status: 200, body: { success: true, data: contract() } }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const path = url.split("?")[0]
      sent.push({ url, method, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null })
      const forced = overrides[`${method} ${path}`]
      if (forced) return json(forced.body, forced.status)
      if (method === "GET" && path === "/api/v1/contracts/ctr-1") return json(contractAnswer.body, contractAnswer.status)
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/versions") return json({ versions: [{ id: "v1", versionNo: 1, source: "manual", isCanonicalSigned: false, contentHash: "abcdef0123456789", note: null, createdBy: null, createdAt: "2026-12-01T09:00:00Z" }] })
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/esign") return json({ success: true, data: [] })
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/documents") return json({ success: true, data: { contract: { status: "draft", signedAt: null }, documents: [], activeProtocol: null, invoices: [], money: null } })
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/milestones") return json({ success: true, data: [] })
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/files") return json({ success: true, data: [] })
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/timeline") return json({ success: true, data: [] })
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/deviations") return json({ success: true, data: [] })
      if (method === "GET" && path === "/api/v1/contracts/ctr-1/performance-obligations") return json({ success: true, data: [] })
      if (method === "GET" && path === "/api/v1/contracts/people") return json({ success: true, data: [] })
      return json({ success: false, error: "Not found" }, 404)
    }),
  )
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
const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null
const mount = async () => {
  // the dashboard layout mounts the one TooltipProvider
  await act(async () => root.render(createElement(TooltipProvider, null, createElement(ContractDetailPage))))
  await flush()
}

describe("a page with no contract to show", () => {
  it("says there is no such contract and leads back to the list", async () => {
    contractAnswer = { status: 404, body: { success: false, error: "Not found" } }
    await mount()
    expect(q("contract-load-not_found")?.textContent).toContain("cardNotFound")
    expect(q("contract-load-back")?.getAttribute("href")).toBe("/contracts")
    expect(q("contract-load-retry")).toBeNull()
    expect(document.body.textContent).not.toContain("Not found")
  })

  it("says the contract is not this person's to see", async () => {
    contractAnswer = { status: 403, body: { success: false, error: "Forbidden" } }
    await mount()
    expect(q("contract-load-forbidden")?.textContent).toContain("cardNoAccess")
    expect(q("contract-load-back")).not.toBeNull()
  })

  it("a contract that could not be read offers «Повторить», and the card opens once it can", async () => {
    contractAnswer = { status: 500, body: { success: false, error: "Internal server error" } }
    await mount()
    expect(q("contract-load-error")?.textContent).toContain("cardLoadError")
    contractAnswer = { status: 200, body: { success: true, data: contract() } }
    await click(q("contract-load-retry"))
    expect(q("contract-load-error")).toBeNull()
    expect(document.body.textContent).toContain("Xidmət müqaviləsi")
  })
})

describe("a button the server would refuse is not drawn", () => {
  const withContract = async (role: string, over: Record<string, unknown> = {}) => {
    who.role = role
    contractAnswer = { status: 200, body: { success: true, data: contract(over) } }
    await mount()
  }
  const openMenu = async () => click(q("contract-menu-open"))

  it("someone who only reads contracts has no menu, no editor, no «send for approval», no «send for signature»", async () => {
    await withContract("viewer", { status: "approved" })
    expect(document.body.textContent).toContain("Xidmət müqaviləsi")
    expect(q("contract-menu-open")).toBeNull()
    expect(button("openEditor")).toBeNull()
    expect(button("submitForApproval")).toBeNull()
    expect(q("esign-send-open")).toBeNull()
    expect(q("contract-letter-open")).toBeNull()
    // they are not told what «has to happen first» either: nothing is theirs to do
    expect(q("esign-wait")).toBeNull()
    // the document itself they may read
    expect(q("contract-view-document")?.textContent).toContain("viewDocument")
  })

  it("a manager edits a draft but is not offered «delete» — neither the button nor its lock", async () => {
    await withContract("manager")
    await openMenu()
    expect(q("contract-menu-editor")).not.toBeNull()
    expect(q("contract-edit-open")).not.toBeNull()
    expect(q("contract-cancel-open")).not.toBeNull()
    expect(q("contract-menu-delete")).toBeNull()
    expect(q("contract-delete-locked")).toBeNull()
  })

  it("an administrator deletes a draft, and a refusal of the server reads in words", async () => {
    await withContract("admin")
    await openMenu()
    await click(q("contract-menu-delete"))
    overrides["DELETE /api/v1/contracts/ctr-1"] = { status: 409, body: { success: false, code: "CONTRACT_HAS_INVOICES", error: "Contract has invoices" } }
    await click(button("delete"))
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe("safety.deleteHasInvoices")
    expect(document.body.textContent).not.toContain("Contract has invoices")
    expect(push).not.toHaveBeenCalled()
  })

  it("the words of a signed contract are the administrator's to amend, not a manager's", async () => {
    const signed = { status: "active", signedAt: "2026-12-02T10:00:00.000Z" }
    await withContract("manager", signed)
    await openMenu()
    expect(q("contract-edit-open")).not.toBeNull()
    expect(q("contract-menu-amend")).toBeNull()
    expect(q("contract-terminate-open")).not.toBeNull()

    await act(async () => root.unmount())
    root = createRoot(container)
    await withContract("admin", signed)
    await openMenu()
    expect(q("contract-menu-amend")).not.toBeNull()
  })
})

describe("«Отправить на подпись» stands only where a contract can be sent", () => {
  it("a draft says approval comes first, and has no button", async () => {
    await mount()
    expect(q("esign-send-open")).toBeNull()
    expect(q("esign-wait")?.textContent).toBe("esignWaitApproval")
  })

  it("an approved contract has the button and no «first…» line; a closed one says it is closed", async () => {
    contractAnswer = { status: 200, body: { success: true, data: contract({ status: "approved" }) } }
    await mount()
    expect(q("esign-send-open")?.textContent).toContain("esignSendForSignature")
    expect(q("esign-wait")).toBeNull()

    await act(async () => root.unmount())
    root = createRoot(container)
    contractAnswer = { status: 200, body: { success: true, data: contract({ status: "terminated", signedAt: "2026-12-02T10:00:00.000Z" }) } }
    await mount()
    expect(q("esign-send-open")).toBeNull()
    expect(q("esign-wait")?.textContent).toBe("esignWaitClosed")
  })

  it("a refusal of the server while sending reads in our words", async () => {
    contractAnswer = { status: 200, body: { success: true, data: contract({ status: "approved", contact: { fullName: "Fərid Kaspiyev", phone: null, email: "f@kaspi.az" }, contactId: "p-1" }) } }
    await mount()
    await click(q("esign-send-open"))
    overrides["POST /api/v1/contracts/ctr-1/esign"] = { status: 400, body: { error: "An envelope has at most 20 signers", code: "SIGNERS_TOO_MANY", max: 20 } }
    await click(q("esign-send-submit"))
    expect(q("esign-send-error")?.textContent).toBe("esignErrTooMany")

    overrides["POST /api/v1/contracts/ctr-1/esign"] = { status: 409, body: { error: 'Contract must be approved or active before e-signature (current: "draft")' } }
    await click(q("esign-send-submit"))
    expect(q("esign-send-error")?.textContent).toBe("esignCreateError")
    expect(document.body.textContent).not.toContain("Contract must be approved")
  })

  it("the way of sending is asked only where DocuSign is connected, and DocuSign needs an address of everybody", async () => {
    const approved = (contact: Record<string, unknown>) => ({ status: 200, body: { success: true, data: contract({ status: "approved", contact, contactId: "p-1" }) } })
    contractAnswer = approved({ fullName: "Fərid Kaspiyev", phone: "+994505550147", email: null })
    await mount()
    await click(q("esign-send-open"))
    expect(q("esign-via")).toBeNull()

    await act(async () => root.unmount())
    root = createRoot(container)
    overrides["GET /api/v1/contracts/ctr-1/esign"] = {
      status: 200,
      body: {
        success: true,
        providers: { docusign: true },
        data: [{
          id: "env-9", subject: "Xidmət müqaviləsi", status: "sent", sentAt: "2026-12-28T10:00:00Z", completedAt: null, expiresAt: null, provider: "docusign",
          external: { fileReady: false, status: "sent", problem: "address_bounced" },
          signers: [{ id: "sg-9", fullName: "Elçin", email: "e@example.test", order: 1, role: "signer", status: "sent", signedAt: null }],
        }],
      },
    }
    await mount()
    // What went out through DocuSign says so, and offers only what DocuSign can do.
    expect(q("docusign-problem-env-9")?.textContent).toBe("docusignBounced")
    expect(q("signer-remind-sg-9")).not.toBeNull()
    expect(q("signer-fix-sg-9")).toBeNull()
    expect(q("signer-delivery-sg-9")).toBeNull()

    await click(q("esign-send-open"))
    const [own, docuSign] = [...q("esign-via")!.querySelectorAll("button")]
    expect(own.getAttribute("aria-checked")).toBe("true")
    await click(docuSign)
    sent.length = 0
    await click(q("esign-send-submit"))
    expect(q("esign-send-error")?.textContent).toBe("esignErrDocuSignEmail")
    expect(sent.filter((call) => call.method === "POST")).toEqual([])

    await act(async () => root.unmount())
    root = createRoot(container)
    contractAnswer = approved({ fullName: "Fərid Kaspiyev", phone: null, email: "f@kaspi.az" })
    overrides["POST /api/v1/contracts/ctr-1/esign"] = { status: 201, body: { success: true, data: { envelope: { id: "env-10" } } } }
    overrides["POST /api/v1/contracts/ctr-1/esign/env-10/send"] = { status: 422, body: { error: "The envelope allowance has been exceeded.", code: "DOCUSIGN_REFUSED" } }
    await mount()
    await click(q("esign-send-open"))
    await click(q("esign-via")!.querySelectorAll("button")[1])
    await click(q("esign-send-submit"))
    expect(sent.find((call) => call.url.endsWith("/env-10/send"))?.body).toEqual({ provider: "docusign" })
    expect(q("esign-send-error")?.textContent).toBe("esignErrDocuSignRefused")
    expect(document.body.textContent).not.toContain("allowance has been exceeded")
  })
})

describe("approval", () => {
  it("who decides a stage is picked from the CRM's roles, and a refused role reads in words", async () => {
    await mount()
    await click(button("submitForApproval"))
    const role = q("approver-role") as HTMLSelectElement
    expect([...role.options].map((o) => o.value)).toEqual(["", "admin", "manager", "sales", "support"])
    expect([...role.options].map((o) => o.textContent)).toEqual(["approvalAnyManager", "approvalRoleAdmin", "approvalRoleManager", "approvalRoleSales", "approvalRoleSupport"])
    await act(async () => {
      role.value = "sales"
      role.dispatchEvent(new Event("change", { bubbles: true }))
    })
    const label = document.body.querySelector<HTMLInputElement>('input[placeholder="approvalStageLabelPlaceholder"]') ?? [...document.body.querySelectorAll<HTMLInputElement>("[role='dialog'] input")][0]
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(label, "Hüquqşünas")
      label.dispatchEvent(new Event("input", { bubbles: true }))
    })
    overrides["POST /api/v1/contracts/ctr-1/submit-for-approval"] = { status: 400, body: { error: "Invalid enum value", code: "ASSIGNEE_ROLE_INVALID" } }
    await click(button("submitForApprovalTitle"))
    const post = sent.find((s) => s.method === "POST" && s.url.endsWith("/submit-for-approval"))!
    expect((post.body!.stages as Array<{ approvers: Array<{ assigneeRole?: string }> }>)[0].approvers[0].assigneeRole).toBe("sales")
    expect(document.body.textContent).toContain("approvalErrRole")
    expect(document.body.textContent).not.toContain("Invalid enum value")
  })

  it("deciding a contract one sent oneself is refused in words under the chain", async () => {
    contractAnswer = {
      status: 200,
      body: { success: true, data: contract({ status: "pending_approval", currentApprovalStage: 1, approvalStages: [{ id: "st-1", order: 1, label: "Direktor", status: "pending", assigneeRole: "manager", assigneeUserId: null, parallelMode: "all", quorumThreshold: null, slaHours: null, dueAt: null, escalationLevel: 0, decidedAt: null }] }) },
    }
    await mount()
    overrides["POST /api/v1/contracts/ctr-1/approvals/1"] = { status: 403, body: { error: "You sent this contract for approval yourself: another person decides it", code: "OWN_CONTRACT_APPROVAL" } }
    await click(button("approvalApproveAction"))
    expect(document.body.textContent).toContain("approvalErrOwnContract")
    expect(document.body.textContent).not.toContain("You sent this contract")
  })
})

describe("the text section", () => {
  it("the simple card does not show the text's fingerprint; the full one does", async () => {
    who.simple = true
    await mount()
    // the version itself is listed there — only its fingerprint is not
    expect(q("simple-text")?.textContent).toContain("v1")
    expect(document.body.textContent).not.toContain("abcdef012345")
    expect(q("version-hash")).toBeNull()

    await act(async () => root.unmount())
    root = createRoot(container)
    who.simple = false
    await mount()
    expect(q("version-hash")?.textContent).toBe("abcdef012345")
  })
})
