// @vitest-environment jsdom
/**
 * The lead's card on real React, in Azerbaijani, with the network stubbed (owner 2026-12-24, the second card of
 * docs/mockups/contact-lead-cards). What a lead is asked for is decided on the server and proved in lib-person-card.test.ts
 * and person-card-postgres.test.ts; here is what the page does with it.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TOUR_DEFINITIONS } from "@/lib/tour-definitions"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Json

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u1", role: "admin", organizationId: "o1", modules: { crm: true, sales: true, voip: true } } } },
  router: { push: vi.fn() },
  query: { value: "" },
  fields: { isVisible: (_field: string): boolean => true, isEditable: () => true },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({ useRouter: () => stable.router, useParams: () => ({ id: "l1" }), usePathname: () => "/leads/l1", useSearchParams: () => new URLSearchParams(stable.query.value) }))
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: Json) => createElement("a", { href, ...rest }, children) }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: (error) => { throw error } }))
      return translators.get(namespace)
    },
    useLocale: () => "az",
  }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/hooks/use-field-permissions", () => ({ useFieldPermissions: () => stable.fields }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {}, useTour: () => ({ startTour: vi.fn(), resetTour: vi.fn() }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/inbox/customer-panel/meeting-dialog", () => ({ MeetingDialog: ({ open, day, client }: Json) => (open ? createElement("div", { "data-testid": "meeting-window", "data-day": day }, client.name) : null) }))
vi.mock("@/components/companies/company-picker", () => ({ CompanyPicker: () => null }))
vi.mock("@/components/sequences/person-sequence-card", () => ({ PersonSequenceCard: () => null }))
vi.mock("@/components/sequences/enroll-in-sequence-dialog", () => ({ EnrollInSequenceDialog: () => null }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))

vi.mock("@/components/lead-form", () => ({ LeadForm: ({ open }: Json) => (open ? createElement("div", { "data-testid": "edit-window" }) : null) }))
vi.mock("@/components/lead-convert-dialog", () => ({ LeadConvertDialog: ({ onConverted }: Json) => createElement("button", { "data-testid": "convert-window", onClick: () => onConverted({ id: "d9" }) }) }))
vi.mock("@/components/delete-confirm-dialog", () => ({ DeleteConfirmDialog: ({ open }: Json) => (open ? createElement("div", { "data-testid": "delete-window" }) : null) }))
vi.mock("@/components/leads/lead-voice-permission", () => ({ LeadVoicePermission: () => null }))
vi.mock("@/components/leads/lead-call-analytics", () => ({ LeadCallAnalytics: () => createElement("div", { "data-testid": "call-analytics" }) }))
vi.mock("@/components/leads/lead-browser-call-action", () => ({ LeadBrowserCallAction: () => createElement("button", { "data-testid": "browser-call" }) }))
vi.mock("@/components/leads/lead-manual-call-action", () => ({ LeadManualCallAction: () => null }))
vi.mock("@/components/leads/lead-ai-call-action", () => ({ LeadAiCallAction: () => createElement("button", { "data-testid": "ai-call" }) }))

import LeadPage from "@/app/(dashboard)/leads/[id]/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
const ALL = { reply: true, edit: true, convert: true, tasks: true, meetings: true, notes: true, remove: true }
const LEAD: Json = {
  id: "l1", contactName: "Orxan Məmmədov", companyName: "Nümunə", company: null, email: "orxan@x.test", phone: "+994 50 555 01 42", phoneWhatsApp: null, telegramHandle: null, source: "website", sourceDetail: null, sourceProfileUrl: null,
  interest: "12 nəfər üçün Excel kursu", brand: null, category: null, status: "new", priority: "high", score: 82, scoreDetails: { factors: { sourceQuality: 90, engagementLevel: 35, dealPotential: 78 } }, estimatedValue: 4800, customFields: {}, notes: "Fevrala qədər",
  salesCallOutcomes: [], assignedTo: "u1", assignedToName: "Aynur", pipelineId: null, pipeline: null, convertedAt: null, lastScoredAt: ago(1), createdAt: ago(3), updatedAt: ago(1),
}
const CARD: Json = { lead: { id: "l1", status: "new", contactId: null }, lastTouch: null, steps: [{ code: "lead_call", since: ago(3.2) }], conversation: null, tasks: [], meetings: [], tickets: null, can: ALL }
const talk = { id: "t1", channel: "instagram", to: "178", waitingSince: ago(1), answerable: true, messages: [{ id: "m1", inbound: true, auto: false, body: "Şənbə yer var?", author: null, at: ago(1) }] }

describe("the lead's card", () => {
  let root: Root | null = null
  let host: HTMLDivElement
  let sent: Array<{ method: string; url: string; body: Json }> = []
  let lead: Json
  let card: Json
  let refuse: Record<string, number> = {}

  const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const el = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const press = async (target: string | HTMLElement | null) => {
    const node = typeof target === "string" ? el(target) : target
    if (!node) throw new Error(`nothing to press: ${String(target)}`)
    await act(async () => { node.click() })
    await settle()
  }
  const type = async (selector: string, value: string) => {
    const field = host.querySelector<HTMLTextAreaElement>(selector)!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  }
  const open = async () => {
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root!.render(createElement(LeadPage)) })
    await settle()
  }
  const as = (role: string) => { stable.session.data.user.role = role }

  beforeEach(() => {
    sent = []; refuse = {}; lead = { ...LEAD }; card = { ...CARD }; as("admin")
    stable.fields = { isVisible: () => true, isEditable: () => true }
    toast.success.mockReset(); toast.error.mockReset(); stable.router.push.mockReset()
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const answer = (status: number, body: Json) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      if (init.method && init.method !== "GET") {
        sent.push({ method: init.method, url, body: JSON.parse(String(init.body)) })
        return refuse[url] ? answer(refuse[url], { error: "x" }) : answer(200, { success: true, data: { id: "new" } })
      }
      if (url === "/api/v1/leads/l1/card") return answer(200, { success: true, data: card })
      if (url.startsWith("/api/v1/leads/l1/timeline")) return answer(200, { success: true, data: { items: [], next: null, groups: [] } })
      if (url === "/api/v1/leads/l1") return answer(200, { success: true, data: lead })
      if (url === "/api/v1/users?module=sales") return answer(200, { success: true, data: [{ id: "u1", name: "Aynur", email: "a@x" }, { id: "u2", name: "Murad", email: "m@x" }] })
      return answer(404, { error: "not stubbed" })
    }))
  })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals() })

  it("asks to call a new lead, in his own words, with one filled button — not to turn him into a deal", async () => {
    await open()
    const step = el("card-step")!
    expect(step.dataset.step).toBe("lead_call")
    expect(step.textContent).toContain("3 saatdır zəng gözləyir")
    expect(step.textContent).toContain("«12 nəfər üçün Excel kursu»")
    expect(host.querySelectorAll('[data-testid="lead-card"] [data-crm-button="default"]')).toHaveLength(1)
    // The score says what makes it, in words, on one scale.
    expect(el("card-mood")!.textContent).toContain("Güclü lid")
    expect(el("card-mood")!.textContent).toContain("Mənbə keyfiyyəti: 90%")
    for (const stop of TOUR_DEFINITIONS.leadDetail.steps) expect(host.querySelector(`[data-tour-id="${stop.targetId}"]`), stop.targetId).not.toBeNull()
  })

  it("the result of the call is chosen in the call: the talk, the stage and the seller's report in one press", async () => {
    await open()
    await press("card-step-go")
    expect(el("browser-call")).not.toBeNull()
    expect(el("ai-call")).not.toBeNull()
    await press("card-talked")
    expect([...host.querySelectorAll('[data-testid^="card-out-"]')].map((chip) => chip.textContent)).toEqual(["Maraqlanır", "Ala bilər", "Qiyməti soruşdu", "Sonra zəng et", "Nəticə olmadı", "Almayacaq", "Satış oldu"])
    // «Bought» and «will not buy» cannot both be true.
    await press("card-out-notSold"); await press("card-out-sold"); await press("card-out-notSold"); await press("card-out-notSold")
    await press("card-out-interested"); await press("card-out-askedPrice")
    await type('[data-testid="card-call"] textarea', "Şənbə günü")
    await press("card-talk-save")
    expect(sent).toEqual([
      { method: "POST", url: "/api/v1/activities", body: { type: "call", subject: "Maraqlanır · Qiyməti soruşdu", description: "Şənbə günü", relatedType: "lead", relatedId: "l1" } },
      { method: "PATCH", url: "/api/v1/leads/l1", body: { status: "contacted", salesCallOutcomes: ["sales_contacted", "interested"], customerStageReason: "Şənbə günü" } },
    ])
  })

  it("nobody picked up: said in the report, a task comes back in time, and the stage does not move", async () => {
    await open()
    await press("card-step-go"); await press("card-missed"); await press("card-back-tomorrow")
    expect(sent.map((one) => [one.method, one.url])).toEqual([["POST", "/api/v1/activities"], ["POST", "/api/v1/tasks"], ["PATCH", "/api/v1/leads/l1"]])
    expect(sent[1].body).toMatchObject({ title: "Yenidən zəng et: Orxan Məmmədov", relatedType: "lead", relatedId: "l1" })
    expect(sent[2].body).toEqual({ salesCallOutcomes: ["unable_to_contact"], customerStageReason: "Zəng etdik, götürmədi" })
  })

  it("a colleague's talk moves the lead on, but the seller's report stays the seller's", async () => {
    as("sales"); lead = { ...LEAD, assignedTo: "u2", assignedToName: "Murad" }
    await open()
    // Not a manager: the name, not a list to hand the lead over.
    expect(el("lead-assignee")).toBeNull()
    await press("card-step-go"); await press("card-talked"); await press("card-out-sold"); await press("card-talk-save")
    expect(sent.at(-1)).toEqual({ method: "PATCH", url: "/api/v1/leads/l1", body: { status: "contacted" } })
    // The talk is saved even when what follows it is refused — and that is said.
    sent = []; refuse["/api/v1/leads/l1"] = 403
    await press("card-act-call"); await press("card-talked"); await press("card-talk-save")
    expect(sent[0].url).toBe("/api/v1/activities")
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Zəng yazıldı"))
    expect(el("card-call")).toBeNull()
    // Refused as a report, the talk still moves the lead on.
    sent = []; as("admin")
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    await open()
    await press("card-act-call"); await press("card-talked"); await press("card-out-interested"); await press("card-talk-save")
    expect(sent.map((one) => one.body.salesCallOutcomes ?? one.body.status ?? one.body.type)).toEqual(["call", ["sales_contacted", "interested"], "contacted"])
  })

  it("moves the stage by a press on it; the last one opens the conversion, and the deal it made is opened", async () => {
    await open()
    await press("lead-stage-qualified")
    expect(sent).toEqual([{ method: "PUT", url: "/api/v1/leads/l1", body: { status: "qualified" } }])
    await press("lead-stage-converted")
    expect(sent).toHaveLength(1)
    await press("convert-window")
    expect(stable.router.push).toHaveBeenCalledWith("/deals/d9")
  })

  it("answers in the lead's channel as the lead, and changes the note in place", async () => {
    card = { ...CARD, conversation: talk, steps: [{ code: "reply", conversationId: "t1", channel: "instagram", since: talk.waitingSince, text: "Şənbə yer var?" }] }
    await open()
    await press("card-step-go")
    await type("#card-answer", "Bəli, var")
    await press("card-answer-send")
    expect(sent[0]).toMatchObject({ url: "/api/v1/inbox", body: { channel: "instagram", conversationId: "t1", leadId: "l1", body: "Bəli, var" } })
    expect(sent[0].body.contactId).toBeUndefined()
    expect(el("lead-note-save")).toBeNull()
    await type("#lead-note", "Martda başlayacaq")
    await press("lead-note-save")
    expect(sent[1]).toEqual({ method: "PATCH", url: "/api/v1/leads/l1", body: { notes: "Martda başlayacaq" } })
  })

  it("a lead that became a deal leads to the deal; a lost one asks for nothing and can come back", async () => {
    lead = { ...LEAD, status: "converted" }; card = { ...CARD, steps: [{ code: "open_deal", deal: { id: "d1", name: "Excel kursu" } }] }
    await open()
    expect(el("card-step")!.textContent).toContain("Excel kursu")
    await press("card-step-go")
    expect(stable.router.push).toHaveBeenCalledWith("/deals/d1")
    expect(el("lead-stage-new")).toBeNull()
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    lead = { ...LEAD, status: "lost" }; card = { ...CARD, steps: [] }
    await open()
    expect(el("lead-card")!.textContent).toContain("Lid itirilib")
    await press("lead-stage-contacted")
    expect(sent.at(-1)!.body).toEqual({ status: "contacted" })
  })

  it("shows no score where there is none and no field that is hidden, and offers nobody what he may not do", async () => {
    as("sales")
    lead = { ...LEAD, lastScoredAt: null, score: 0 }
    card = { ...CARD, steps: [], can: Object.fromEntries(Object.keys(ALL).map((key) => [key, false])) }
    stable.fields = { isVisible: (field: string) => !["phone", "notes"].includes(field), isEditable: () => true }
    await open()
    expect(el("card-mood")!.dataset.level).toBe("unknown")
    expect(host.textContent).not.toContain("555 01 42")
    expect(host.textContent).not.toContain("Fevrala qədər")
    for (const id of ["lead-stage-qualified", "card-act-meet", "card-act-task", "lead-note", "card-task-add"]) expect(el(id), id).toBeNull()
    expect(host.querySelector("#lead-note")).toBeNull()
  })

  it("keeps the rarely used parts under one heading, read only when opened", async () => {
    await open()
    expect(el("call-analytics")).toBeNull()
    await press("card-extra-calls")
    expect(el("call-analytics")).not.toBeNull()
    await press("card-extra-score")
    expect(el("call-analytics")).toBeNull()
    expect(el("card-extra-open")!.textContent).toContain("78%")
  })
})
