// @vitest-environment jsdom
import { act } from "react"
import { cleanup, fireEvent, render, screen } from "./helpers/dom"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { bandActs, campaignGroup, campaignMessage, numText, type StandingCampaign } from "@/components/campaigns/card/model"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

/** The card of a campaign: the real page, the real words; only the server and the heavy neighbours are replaced. */
const push = vi.fn()
const said = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const session = vi.hoisted(() => ({ data: { user: { organizationId: "org-1", role: "admin" } } }))
const form = vi.hoisted(() => ({ last: null as null | { open: boolean; startAsCopy?: boolean; initialData?: Record<string, unknown> } }))
vi.mock("sonner", () => ({ toast: said }))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "c1" }), useRouter: () => ({ push }) }))
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("@/components/campaign-form", () => ({ CampaignForm: (props: typeof form.last) => { form.last = props; return null } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("@/components/mcp-connect/made-through", () => ({ MadeThrough: () => null }))
vi.mock("@/components/whatsapp-campaign-deliveries", () => ({ WhatsAppCampaignDeliveries: () => null }))
vi.mock("@/components/campaigns/whatsapp-send-check", () => ({ WhatsAppSendCheck: ({ campaignId }: { campaignId: string | null }) => (campaignId ? <div data-testid="wa-check" /> : null) }))

import CampaignDetailPage from "@/app/(dashboard)/campaigns/[id]/page"

const ALL = { az, en, ru } as unknown as Record<string, Record<string, unknown>>
const soon = () => new Date(Date.now() + 3 * 86_400_000).toISOString()
const ago = () => new Date(Date.now() - 3 * 3_600_000).toISOString()
type Row = Record<string, unknown>
const LETTER = { wizard: true, emailLetter: { kind: "offer", heading: "Ten percent off", body: "Until Friday.", buttonText: "See", buttonUrl: "https://example.com", preheader: "" } }
const DRAFT: Row = { id: "c1", name: "Autumn", type: "email", status: "draft", subject: "Autumn prices", templateId: "t1", recipientMode: "all", recipientIds: [], totalRecipients: 0, totalSent: 0, budget: 300, createdAt: "2026-12-01T08:00:00.000Z" }
const WA: Row = { ...DRAFT, type: "whatsapp", templateId: null, whatsappDelivery: { pending: 600, delivered: 200 }, totalRecipients: 800, totalSent: 200 }

let row: Row
let sent: { url: string; method: string; body: Row | null }[]
let answers: Record<string, { status: number; body: unknown }>
beforeEach(() => {
  row = DRAFT; sent = []; answers = {}; session.data.user.role = "admin"
  push.mockReset(); said.success.mockReset(); said.error.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const answer = answers[`${method} ${url}`]
    if (method !== "GET" && !url.endsWith("/eligibility")) sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (answer) return new Response(JSON.stringify(answer.body), { status: answer.status })
    if (url.endsWith("/eligibility")) return new Response(JSON.stringify({ success: true, data: { channel: "email", total: 1300, eligible: 1240, noAddress: 40, refused: 0, unsubscribed: 20, duplicates: 0 } }))
    if (url.includes("/email-templates/")) return new Response(JSON.stringify({ success: true, data: { name: "Autumn letter", subject: "x", htmlBody: "<p>Hello</p>" } }))
    if (url.endsWith("/variants")) return new Response(JSON.stringify({ success: true, data: [{ id: "v1", name: "A", subject: "One", totalSent: 10, totalOpened: 4, totalClicked: 1, isWinner: true }] }))
    if (url.includes("/segments/")) return new Response(JSON.stringify({ success: true, data: { name: "VIP" } }))
    if (method === "POST" && url === "/api/v1/campaigns") return new Response(JSON.stringify({ success: true, data: { id: "c2" } }), { status: 201 })
    if (url.endsWith("/send")) return new Response(JSON.stringify({ success: true, data: { sent: 1240, total: 1240 } }))
    return new Response(JSON.stringify({ success: true, data: row }))
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function show(over: Row = {}, locale = "en") {
  row = { ...row, ...over }
  render(<NextIntlClientProvider locale={locale} messages={ALL[locale]} timeZone="Asia/Baku" onError={(error) => { throw error }}><CampaignDetailPage /></NextIntlClientProvider>)
  await settle()
}
const press = async (id: string) => { fireEvent.click(screen.getByTestId(id)); await settle() }
const text = (id: string) => screen.getByTestId(id).textContent ?? ""
const acts = () => [...document.querySelectorAll("[data-testid^=campaign-act-]")].map((button) => button.getAttribute("data-testid")!.slice(13))

describe("how a campaign stands", () => {
  const now = new Date("2026-12-10T10:00:00Z").getTime()
  const group = (over: Partial<StandingCampaign>, nobody = false) => campaignGroup({ type: "email", status: "draft", subject: "Hi", templateId: "t1", ...over }, { nobody }, now)

  it("says what a draft lacks before it calls it ready", () => {
    expect(group({})).toBe("ready")
    expect(group({ templateId: null })).toBe("empty")
    expect(group({ type: "sms", templateId: null })).toBe("ready")
    expect(group({ type: "sms", templateId: null, subject: " " })).toBe("empty")
    expect(group({}, true)).toBe("people")
    expect(group({ flowData: LETTER, templateId: null })).toBe("wizard")
  })

  it("tells a plan that waits from one whose minute has gone", () => {
    expect(group({ status: "scheduled", scheduledAt: "2026-12-10T10:01:00Z" })).toBe("planned")
    // The schedule is read once a minute: a couple of minutes is not yet «it has not gone».
    expect(group({ status: "scheduled", scheduledAt: "2026-12-10T09:58:00Z" })).toBe("planned")
    expect(group({ status: "scheduled", scheduledAt: "2026-12-10T09:00:00Z" })).toBe("late")
    expect(group({ status: "completed" })).toBe("sent")
    expect(group({ status: "ab_testing" })).toBe("testing")
  })

  it("shows the text the send takes", () => {
    const of = (over: Partial<StandingCampaign>) => campaignMessage({ type: "email", status: "draft", subject: "Hi", ...over }).kind
    expect(of({ flowData: LETTER, templateId: "t1" })).toBe("letter")
    expect(of({ templateId: "t1" })).toBe("template")
    expect(of({})).toBe("subject")
    expect(of({ subject: null })).toBe("name")
    expect(of({ type: "whatsapp", flowData: { whatsappTemplate: { name: "promo" } } })).toBe("whatsapp")
    expect(of({ type: "whatsapp", flowData: { whatsappChannelConfigId: "x" } })).toBe("text")
  })

  it("offers nothing to a reader, and a stop only where the queue can be stopped", () => {
    expect(bandActs("ready", { write: false, wizard: false, whatsapp: false })).toEqual([])
    expect(bandActs("sending", { write: true, wizard: false, whatsapp: false })).toEqual([])
    expect(bandActs("sending", { write: true, wizard: false, whatsapp: true })).toEqual(["stop"])
    expect(bandActs("planned", { write: true, wizard: true, whatsapp: false })[0]).toBe("wizard")
    expect([numText(12840, "en"), numText(1.5, "en", 2), numText(3, "ru", 2)]).toEqual(["12,840", "1.5", "3"])
  })
})

describe("the card of a campaign", () => {
  it("names the number the send would reach, and asks before it sends", async () => {
    await show()
    expect(text("campaign-people")).toBe("1,240")
    expect(text("campaign-audience")).toContain("Unsubscribed")
    expect(text("campaign-message")).toContain("Autumn letter")
    expect(acts()).toEqual(["send", "plan", "edit"])
    await press("campaign-act-send")
    expect(text("campaign-ask")).toContain("1,240 people will get it")
    expect(sent).toEqual([])
    await press("campaign-ask-yes")
    expect(sent.map((one) => `${one.method} ${one.url}`)).toEqual(["POST /api/v1/campaigns/c1/send"])
    expect(said.success).toHaveBeenCalledOnce()
    expect(screen.queryByTestId("campaign-ask")).toBeNull()
  })

  it("says a refusal in words, and calls nothing sent a failure", async () => {
    answers["POST /api/v1/campaigns/c1/send"] = { status: 422, body: { code: "MAIL_NOT_CONNECTED", error: "raw" } }
    await show()
    await press("campaign-act-send"); await press("campaign-ask-yes")
    expect(said.error).toHaveBeenCalledWith((en as unknown as { campaigns: Record<string, string> }).campaigns.refusedMailNotConnected)
    answers["POST /api/v1/campaigns/c1/send"] = { status: 200, body: { success: true, data: { sent: 0, total: 5, errors: ["No key"] } } }
    await press("campaign-act-send"); await press("campaign-ask-yes")
    expect(said.success).not.toHaveBeenCalled()
    expect(said.error.mock.calls[1][1]).toEqual({ description: "No key" })
  })

  it("plans only a time to come, and takes the plan back", async () => {
    await show()
    await press("campaign-act-plan")
    const field = screen.getByTestId<HTMLInputElement>("campaign-plan-at")
    fireEvent.change(field, { target: { value: "2020-01-01T10:00" } })
    expect(screen.getByTestId<HTMLButtonElement>("campaign-ask-yes").disabled).toBe(true)
    fireEvent.change(field, { target: { value: "2099-01-01T10:00" } })
    await press("campaign-ask-yes")
    expect(sent[0]).toEqual({ url: "/api/v1/campaigns/c1", method: "PUT", body: { status: "scheduled", scheduledAt: new Date("2099-01-01T10:00").toISOString() } })
    cleanup(); sent = []
    await show({ status: "scheduled", scheduledAt: soon() })
    expect(document.querySelector("[aria-current]")?.getAttribute("data-stage")).toBe("scheduled")
    await press("campaign-act-unplan")
    expect(sent[0].body).toEqual({ status: "draft" })
  })

  it("does not let a date on a draft pass for a plan", async () => {
    await show({ scheduledAt: soon() })
    expect(text("campaign-sub")).toContain("will not go by itself")
    expect(text("campaign-when")).toBe("Not set")
  })

  it("says so when the audience is gone, and shows what an empty campaign would send", async () => {
    answers["POST /api/v1/campaigns/eligibility"] = { status: 422, body: { code: "SEGMENT_MISSING" } }
    answers["GET /api/v1/segments/s1"] = { status: 404, body: { error: "Not found" } }
    await show({ recipientMode: "segment", segmentId: "s1" })
    expect(text("campaign-to")).toBe("The segment was deleted")
    expect(acts()).toEqual(["edit"])
    cleanup(); answers = {}
    await show({ recipientMode: "segment", segmentId: "s1", templateId: null, flowData: null })
    expect(text("campaign-to")).toContain("VIP")
    expect(text("campaign-message")).toContain("with this subject alone")
  })

  it("does not blame the recipients for a channel that is not connected", async () => {
    answers["POST /api/v1/campaigns/eligibility"] = { status: 200, body: { success: true, data: { channel: "telegram", eligible: 0, reasons: [{ code: "provider_missing", count: 12 }] } } }
    await show({ type: "telegram", templateId: null })
    expect(screen.getByTestId("campaign-hero").dataset.group).toBe("ready")
    expect(text("campaign-audience")).toContain("The channel is not connected")
  })

  it("leads a WhatsApp send through its own check", async () => {
    row = WA
    await show({ whatsappDelivery: {} })
    await press("campaign-act-send")
    expect(screen.queryByTestId("wa-check")).not.toBeNull()
    expect(sent).toEqual([])
  })

  it("says why a stopped WhatsApp campaign stands, goes on when asked, and can be ended", async () => {
    row = WA
    await show({ status: "paused", whatsappPace: { perDay: 200, reason: "quality_dropped", nextAt: null } }, "az")
    expect(text("campaign-sub")).toContain("Meta nömrənin keyfiyyətini aşağı saldı")
    expect(text("campaign-sub")).toContain("600 nəfər gözləyir")
    await press("campaign-act-resume")
    expect(sent).toEqual([])
    await press("campaign-ask-yes")
    await press("campaign-act-stop"); await press("campaign-ask-yes")
    expect(sent).toEqual([
      { url: "/api/v1/campaigns/c1/whatsapp-resume", method: "POST", body: null },
      { url: "/api/v1/campaigns/c1", method: "PUT", body: { status: "cancelled" } },
    ])
  })

  it("copies the wizard's letter with the campaign; another one opens in the form as a copy", async () => {
    await show({ status: "sent", templateId: null, totalSent: 900, totalOpened: 300, totalRecipients: 1000, sentAt: ago(), flowData: LETTER })
    expect(text("campaign-second")).toBe("33%")
    await press("campaign-act-copy")
    expect(sent[0]).toMatchObject({ url: "/api/v1/campaigns", method: "POST", body: { name: "Autumn (copy)", flowData: LETTER } })
    expect(push).toHaveBeenCalledWith("/campaigns/new?id=c2")
    cleanup(); sent = []
    await show({ flowData: null, templateId: "t1", description: "For regulars" })
    await press("campaign-act-copy")
    expect(form.last).toMatchObject({ open: true, startAsCopy: true, initialData: { templateId: "t1", description: "For regulars" } })
  })

  it("shows a reader the campaign and no way to change it", async () => {
    session.data.user.role = "viewer"
    await show()
    expect(acts()).toEqual([])
    expect(screen.queryByTestId("record-more")).toBeNull()
  })

  it("keeps the history of a started WhatsApp campaign: it cannot be deleted", async () => {
    row = WA
    await show({ status: "sent", sentAt: ago() })
    // Its copy is the band's button, so with no delete there is nothing rare left.
    expect(screen.queryByTestId("record-more")).toBeNull()
    cleanup(); row = DRAFT
    await show({ status: "sent", totalSent: 5, sentAt: ago() })
    await press("record-more")
    expect(screen.queryByTestId("campaign-more-delete")).not.toBeNull()
  })

  it("has every state in words in three languages", async () => {
    const states: Row[] = [
      {}, { flowData: LETTER }, { templateId: null }, { subject: null, templateId: null, type: "sms" }, { scheduledAt: soon() }, { status: "scheduled", scheduledAt: soon() }, { status: "scheduled", scheduledAt: ago() },
      { status: "sending" }, { ...WA, status: "sending" }, { ...WA, status: "paused" }, { status: "ab_testing", isAbTest: true, testDurationHours: 6 }, { status: "sent", sentAt: ago(), totalSent: 9 }, { status: "sent", type: "telegram", totalSent: 9 }, { status: "failed" }, { status: "cancelled" },
      ...["contacts", "leads", "manual", "segment"].map((recipientMode) => ({ recipientMode })), { recipientMode: "source", recipientSource: "cold_call" },
    ]
    for (const locale of ["az", "ru", "en"]) for (const state of states) {
      row = DRAFT
      await show(state, locale)
      expect(screen.getByTestId("campaign-card").textContent).not.toMatch(/campaigns\.|\{|undefined|null|NaN/)
      for (const act of ["send", "plan", "stop", "resume"]) {
        if (!screen.queryByTestId(`campaign-act-${act}`)) continue
        await press(`campaign-act-${act}`)
        expect(document.body.textContent).not.toMatch(/campaigns\.|\{|undefined|NaN/)
        break
      }
      cleanup()
    }
  }, 30_000)
})
