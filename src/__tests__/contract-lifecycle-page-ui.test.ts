// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const who = vi.hoisted(() => ({ role: "manager", id: "u-me" }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: who.id, role: who.role, organizationId: "org-1" } }, status: "authenticated" }),
}))
const translate = vi.hoisted(() => (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key))
vi.mock("next-intl", () => ({ useLocale: () => "ru", useTranslations: () => translate }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))

import ContractLifecyclePage from "@/app/(dashboard)/contracts/lifecycle/page"
import { mayDecideStage } from "@/lib/clm/screen-refusals"

/**
 * «Продления и согласования» (audit 2026-12-05). Real React in jsdom, the server stood in by `fetch`.
 *
 *  - The page that could not be read says so in words with «Повторить» — not «HTTP 500».
 *  - «Согласовать / Отклонить» stand only on the stages this person may decide: an administrator's on all,
 *    otherwise the person or the role the stage names; a stage of somebody else says who decides it.
 *  - A refused decision reads in our words.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let pageAnswer: { status: number; body: unknown }
let decideAnswer: { status: number; body: unknown }

const approval = (over: Record<string, unknown>) => ({
  contractId: "c-1", contractNumber: "XS-1", contractTitle: "Xidmət", companyName: "«Nümunə» MMC", valueAmount: 1200, currency: "AZN",
  currentStageLabel: "Direktor", currentStageOrder: 1, currentStageId: "st-1", assigneeUserId: null, assigneeRole: null, ageMs: 3_600_000,
  ...over,
})
const page = (items: Array<Record<string, unknown>>) => ({
  status: 200,
  body: {
    renewals: { items: [], total: 0, overdueCount: 0, next30dCount: 0, truncated: false },
    approvals: { items, groups: [{ label: "Direktor", contracts: items }], total: items.length, bottleneckStage: null, bottleneckCount: 0, truncated: false },
    fetchCap: 500,
  },
})
const stages = () => [
  approval({ currentStageId: "st-admin", assigneeRole: "admin", contractNumber: "XS-1" }),
  approval({ currentStageId: "st-manager", assigneeRole: "manager", contractNumber: "XS-2" }),
  approval({ currentStageId: "st-mine", assigneeUserId: "u-me", contractNumber: "XS-3" }),
  approval({ currentStageId: "st-theirs", assigneeUserId: "u-other", contractNumber: "XS-4" }),
  approval({ currentStageId: "st-open", contractNumber: "XS-5" }),
]
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  who.role = "manager"
  who.id = "u-me"
  pageAnswer = page(stages())
  decideAnswer = { status: 200, body: { success: true, data: {} } }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null })
      if (method === "GET" && url === "/api/v1/contract-lifecycle") return json(pageAnswer.body, pageAnswer.status)
      if (method === "POST" && /\/approvals\/\d+$/.test(url)) return json(decideAnswer.body, decideAnswer.status)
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
const button = (text: string, scope: ParentNode = document.body) => [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null
const mount = async () => {
  await act(async () => root.render(createElement(ContractLifecyclePage)))
  await flush()
}

describe("the page that could not be read", () => {
  it("says so in words with «Повторить» — not «HTTP 500» — and shows the queue once it can", async () => {
    pageAnswer = { status: 500, body: { error: "Internal server error" } }
    await mount()
    expect(q("lifecycle-error")?.textContent).toContain("errorFetchFailed")
    expect(document.body.textContent).not.toMatch(/HTTP 500|Internal server error/)
    pageAnswer = page(stages())
    await click(q("lifecycle-retry"))
    expect(q("lifecycle-error")).toBeNull()
    expect(document.body.textContent).toContain("XS-1")
  })
})

describe("«Согласовать / Отклонить» stand only where this person may decide", () => {
  it("a manager decides the manager's stage, their own and one that names nobody; the others say who decides", async () => {
    await mount()
    expect(q("approval-decide-st-manager")).not.toBeNull()
    expect(q("approval-decide-st-mine")).not.toBeNull()
    expect(q("approval-decide-st-open")).not.toBeNull()
    expect(q("approval-decide-st-admin")).toBeNull()
    expect(q("approval-decides-st-admin")?.textContent).toBe('decidesRole{"role":"approvalRoleAdmin"}')
    expect(q("approval-decide-st-theirs")).toBeNull()
    expect(q("approval-decides-st-theirs")?.textContent).toBe("decidesPerson")
  })

  it("someone in sales decides only the stage that names them", async () => {
    who.role = "sales"
    await mount()
    expect(q("approval-decide-st-mine")).not.toBeNull()
    expect(q("approval-decide-st-manager")).toBeNull()
    expect(q("approval-decide-st-open")).toBeNull()
    expect(q("approval-decides-st-open")?.textContent).toBe("decidesManager")
    expect(q("approval-decides-st-manager")?.textContent).toBe('decidesRole{"role":"approvalRoleManager"}')
  })

  it("an administrator decides every stage", async () => {
    who.role = "admin"
    who.id = "u-admin"
    await mount()
    for (const id of ["st-admin", "st-manager", "st-mine", "st-theirs", "st-open"]) expect(q(`approval-decide-${id}`)).not.toBeNull()
  })

  it("the rule is the server's: administrator, the named person, the named role, a manager for a stage that names nobody", () => {
    const manager = { userId: "u-me", role: "manager" }
    expect(mayDecideStage({ userId: "u-a", role: "admin" }, { assigneeUserId: "u-other" })).toBe(true)
    expect(mayDecideStage({ userId: "u-a", role: "superadmin" }, { assigneeRole: "sales" })).toBe(true)
    expect(mayDecideStage(manager, { assigneeUserId: "u-me" })).toBe(true)
    expect(mayDecideStage(manager, { assigneeUserId: "u-other" })).toBe(false)
    expect(mayDecideStage(manager, { assigneeRole: "manager" })).toBe(true)
    expect(mayDecideStage(manager, { assigneeRole: "sales" })).toBe(false)
    // the person is named AND a role is named: both must hold
    expect(mayDecideStage(manager, { assigneeUserId: "u-me", assigneeRole: "sales" })).toBe(false)
    expect(mayDecideStage(manager, {})).toBe(true)
    expect(mayDecideStage({ userId: "u-s", role: "sales" }, {})).toBe(false)
    expect(mayDecideStage({ userId: "u-s", role: undefined }, {})).toBe(false)
  })
})

describe("a refused decision", () => {
  const approve = async (stage: string) => {
    await click(button("approveStage", q(`approval-decide-${stage}`)!))
    await click(button("confirmApprove"))
  }

  it("on one's own contract reads «свой договор согласует другой», not the server's sentence", async () => {
    await mount()
    decideAnswer = { status: 403, body: { error: "You sent this contract for approval yourself: another person decides it", code: "OWN_CONTRACT_APPROVAL" } }
    await approve("st-mine")
    expect(sent.find((s) => s.method === "POST")).toMatchObject({ url: "/api/v1/contracts/c-1/approvals/1", body: { decision: "approve" } })
    expect(q("lifecycle-error")?.textContent).toBe("decideErrOwnContract")
    expect(document.body.textContent).not.toContain("You sent this contract")
    // a refusal is not a page that failed to load: nothing to «Повторить»
    expect(q("lifecycle-retry")).toBeNull()
  })

  it("a stage that is not theirs after all, and a server that fell, each read in words", async () => {
    await mount()
    decideAnswer = { status: 403, body: { error: "Forbidden" } }
    await approve("st-manager")
    expect(q("lifecycle-error")?.textContent).toBe("decideErrNotYours")
    decideAnswer = { status: 500, body: { error: "Internal server error" } }
    await approve("st-manager")
    expect(q("lifecycle-error")?.textContent).toBe("decideError")
  })
})
