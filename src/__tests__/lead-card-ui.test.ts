// @vitest-environment jsdom
/**
 * The lead's card on real React, in Azerbaijani, with the network stubbed (owner 2026-12-25, docs/mockups/lead-card-2). What a lead is asked for is decided on the server and proved in lib-person-card.test.ts
 * and person-card-postgres.test.ts; here is what the page does with it.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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
  interest: "12 nəfər üçün Excel kursu", brand: null, category: null, status: "new", priority: "high", score: 82, scoreDetails: { factors: { sourceQuality: 0, engagementLevel: 43 }, points: { start: 30, contactCompleteness: 25, person: 0, dealPotential: 12, engagementLevel: 20, sourceQuality: null, recency: -5 }, sourceHistory: { leads: 3, deals: 0 } }, estimatedValue: 4800, customFields: {}, notes: "Fevrala qədər",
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
    const field = host.querySelector<HTMLTextAreaElement | HTMLInputElement>(selector)!
    await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  }
  const open = async () => {
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(LeadPage))) })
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
      if (url === "/api/v1/bookings/context") return answer(200, { success: true, data: { timezone: "Asia/Baku", hosts: [], pages: [{ id: "p0", title: "Köhnə", hostIds: ["u1"], isActive: false }, { id: "p1", title: "Demo", hostIds: ["u1"], isActive: true }] } })
      if (url.startsWith("/api/v1/bookings/availability")) return answer(200, { success: true, data: { days: [{ slots: Array.from({ length: 10 }, (_, index) => ({ startsAt: `2027-01-11T${String(5 + index).padStart(2, "0")}:00:00.000Z` })) }] } })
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
    // The score in one word above, and what makes it in its own widget: points that add up to it, in a seller's words.
    expect(el("card-mood")!.textContent).toContain("82")
    expect(el("card-mood")!.textContent).toContain("Güclü lid")
    expect(el("card-score")!.textContent).toContain("Niyə 82 bal?")
    expect(el("score-reasons")!.textContent).toBe("Hər lidə verilir+30Telefon və e-poçt+25Danışıq olub?+20Pul və ehtiyac+12Nə qədər təzədir−5Haradan gəlibhələ bilinmir")
    expect(30 + 25 + 20 + 12 - 5).toBe(LEAD.score)
    // Everything stands once: one button to call, six widgets, and the row has no hole at its end.
    expect([...host.querySelectorAll("button, a")].filter((one) => one.textContent === "Zəng et")).toHaveLength(1)
    expect([...el("lead-wall")!.children].map((one) => one.id)).toEqual(["card-want", "card-score", "card-tasks", "card-chat", "card-meetings", "card-davinci"])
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
    await press("card-step-go"); await press("card-talked"); await press("card-talk-save")
    expect(sent[0].url).toBe("/api/v1/activities")
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Zəng yazıldı"))
    expect(el("card-call")).toBeNull()
    // Refused as a report, the talk still moves the lead on.
    sent = []; as("admin")
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    await open()
    await press("card-step-go"); await press("card-talked"); await press("card-out-interested"); await press("card-talk-save")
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
    expect(el("card-step")!.textContent).toContain("Lid itirilib")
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
    for (const id of ["lead-stage-qualified", "card-meetings", "card-tasks", "card-task-ready", "card-act-write", "card-score-again", "lead-take"]) expect(el(id), id).toBeNull()
    // Nothing to do on the card where nothing may be written: a hidden note is not offered as an empty one to overwrite.
    stable.fields = { isVisible: (field: string) => !["notes", "score"].includes(field), isEditable: () => true }
    as("admin"); card = { ...CARD }
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    await open()
    expect(host.querySelector("#lead-note")).toBeNull()
    for (const id of ["card-mood", "card-score"]) expect(el(id), id).toBeNull()
  })

  it("Da Vinci's tools open under the wall, one at a time, and are read only then", async () => {
    await open()
    expect(el("call-analytics")).toBeNull()
    await press("card-tool-calls")
    expect(el("call-analytics")).not.toBeNull()
    await press("card-tool-mood")
    expect(el("call-analytics")).toBeNull()
    expect(el("card-tool-open")!.textContent).toContain("Əhvalını yoxlasın")
    await press("card-tool-close")
    expect(el("card-tool-open")).toBeNull()
  })

  it("the request the site wrote is read apart from the seller's note, and a changed note is saved under it", async () => {
    const sheet = "LeadDrive demo sorğusu\nKanal: website-hero\nVəzifə: Sahibkar\nMaraq: CRM, Zənglər\nMesaj: Sadə bir CRM lazımdır.\nTez olsun.\nRazılıq: 2026-11-15 04:39 UTC\nE-poçt təsdiqlənib: 2026-11-15 04:40 UTC"
    lead = { ...LEAD, source: "demo", sourceDetail: "demo:website", interest: "Bütün kanallar, AI zənglər", notes: `${sheet}\nZəng etdim` }
    await open()
    // His own words, not the list of ticks and not the sheet.
    expect(el("card-step")!.querySelector("blockquote")!.textContent).toBe("«Sadə bir CRM lazımdır.\nTez olsun.»")
    expect([...el("card-want")!.querySelectorAll("ul li")].map((one) => one.textContent)).toEqual(["Bütün kanallar", "AI zənglər"])
    expect(el("lead-request")!.textContent).toContain("Sahibkar")
    expect(host.textContent).not.toMatch(/website-hero|demo:website|UTC/)
    expect(host.textContent).toContain("Saytda demo sorğusu")
    expect(host.querySelector<HTMLTextAreaElement>("#lead-note")!.value).toBe("Zəng etdim")
    await type("#lead-note", "Sabah danışırıq")
    await press("lead-note-save")
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/leads/l1", body: { notes: `${sheet}\nSabah danışırıq` } }])
  })

  it("quotes the customer, not the seller: ticks without a message are a list, a lone note is the form's message", async () => {
    lead = { ...LEAD, interest: "CRM, Zənglər", notes: "Mən zəng etdim, götürmədi" }
    await open()
    expect(el("card-step")!.querySelector("blockquote")).toBeNull()
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    lead = { ...LEAD, interest: null, notes: "Qiymətlər maraqlıdır" }
    await open()
    expect(el("card-step")!.querySelector("blockquote")!.textContent).toBe("«Qiymətlər maraqlıdır»")
  })

  it("the amount and the priority are changed in place; words instead of a number are not sent", async () => {
    await open()
    const field = host.querySelector<HTMLInputElement>("#lead-value")!
    const leave = async () => { await act(async () => { field.focus(); field.blur() }); await settle() }
    await leave()
    expect(sent).toEqual([])
    await type("#lead-value", "bir az")
    await leave()
    expect(sent).toEqual([])
    expect(el("card-want")!.querySelector('[role="alert"]')!.textContent).toContain("Rəqəmlə yazın")
    await type("#lead-value", "5 200,50")
    await leave()
    await press("lead-priority-low")
    expect(sent.map((one) => one.body)).toEqual([{ estimatedValue: 5200.5 }, { priority: "low" }])
    // A thousands mark is not a decimal one: «4,500» is what an English reader sees and types.
    sent = []
    for (const [typed, saved] of [["4,500", 4500], ["12.750", 12750], ["1,200.50", 1200.5], ["99,9", 99.9]] as const) {
      await type("#lead-value", typed)
      await leave()
      expect(sent.at(-1)?.body, typed).toEqual({ estimatedValue: saved })
    }
  })

  it("books a meeting on the card: a day, an hour, one button — and one press is one meeting", async () => {
    await open()
    expect(fetch).not.toHaveBeenCalledWith("/api/v1/bookings/context", expect.anything())
    await press(host.querySelector<HTMLElement>('[data-testid^="card-day-"]'))
    expect(host.querySelectorAll('[data-testid="card-hour"]')).toHaveLength(8)
    expect((el("card-meet-book") as HTMLButtonElement).disabled).toBe(true)
    await press("card-hours-all")
    expect(host.querySelectorAll('[data-testid="card-hour"]')).toHaveLength(10)
    // The company's own hours, whatever zone the reader's computer is in.
    expect(el("card-hour")!.textContent).toBe("09:00")
    await press(host.querySelectorAll<HTMLElement>('[data-testid="card-hour"]')[2])
    expect(el("card-meet-book")!.textContent).toBe("11 yanvar, 11:00: təyin et")
    refuse["/api/v1/bookings"] = 409
    await press("card-meet-book")
    expect(el("card-meet-refused")).not.toBeNull()
    refuse = {}
    await press("card-meet-book")
    expect(sent).toHaveLength(2)
    expect(sent[1]).toMatchObject({ url: "/api/v1/bookings", body: { startsAt: "2027-01-11T07:00:00.000Z", pageId: "p1", name: "Orxan Məmmədov", phone: "+994 50 555 01 42", client: { type: "lead", id: "l1" } } })
    // An unanswered request is sent again under the same key; a booked hour is let go.
    expect(sent[1].body.idempotencyKey).toBe(sent[0].body.idempotencyKey)
    expect((el("card-meet-book") as HTMLButtonElement).disabled).toBe(true)
  })

  it("somebody nobody has written to: a ready text opens in the seller's own WhatsApp, and a ready task takes one press", async () => {
    await open()
    await press("card-act-write")
    const text = host.querySelector<HTMLTextAreaElement>("#card-first")!.value
    expect(text).toContain("Müraciətinizi aldıq")
    await type("#card-first", "Salam & sabahınız xeyir")
    expect(el("card-first-whatsapp")!.getAttribute("href")).toBe("https://wa.me/994505550142?text=Salam%20%26%20sabah%C4%B1n%C4%B1z%20xeyir")
    expect(el("card-first-email")!.getAttribute("href")).toContain("mailto:orxan@x.test?body=Salam")
    expect(sent).toEqual([])
    await press("card-task-ready")
    expect(sent[0]).toMatchObject({ url: "/api/v1/tasks", body: { title: "Qiymət göndər", relatedType: "lead", relatedId: "l1", assignedTo: "u1" } })
  })

  it("an unowned lead is taken by one press of the manager", async () => {
    lead = { ...LEAD, assignedTo: null, assignedToName: null }
    await open()
    await press("lead-take")
    expect(sent).toEqual([{ method: "PATCH", url: "/api/v1/leads/l1", body: { assignedTo: "u1" } }])
  })
})
