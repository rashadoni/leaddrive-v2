// @vitest-environment jsdom
import { act } from "react"
import { cleanup, fireEvent, render, screen } from "./helpers/dom"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { bandActs, callStatusKey, companyGroup, lastTouch, siteHref, type CompanyGroup, type TimelineEntry } from "@/components/companies/card/model"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

/** The card of a company: the real page, the real words; only the server and the heavy neighbours are replaced. */
const push = vi.fn()
const session = vi.hoisted(() => ({ data: { user: { id: "u1", organizationId: "org-1", role: "admin" } } }))
const asked = vi.hoisted(() => ({ tab: null as string | null, hidden: [] as string[] }))
const forms = vi.hoisted(() => ({ deal: null as null | { open: boolean; initialData?: Record<string, unknown> }, company: null as null | { open: boolean; initialData?: Record<string, unknown> }, contact: null as null | { open: boolean } }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "co1" }), useRouter: () => ({ push }), useSearchParams: () => ({ get: () => asked.tab }) }))
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("@/hooks/use-field-permissions", () => ({ useFieldPermissions: () => ({ isVisible: (field: string) => !asked.hidden.includes(field), isEditable: () => true }) }))
vi.mock("@/components/deal-form", () => ({ DealForm: (props: typeof forms.deal) => { forms.deal = props; return null } }))
vi.mock("@/components/company-form", () => ({ CompanyForm: (props: typeof forms.company) => { forms.company = props; return null } }))
vi.mock("@/components/contact-form", () => ({ ContactForm: (props: typeof forms.contact) => { forms.contact = props; return null } }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
vi.mock("@/components/social/company-monitoring-link", () => ({ CompanyMonitoringLink: () => null }))
vi.mock("@/components/signatures/card-signatures", () => ({ CardSignatures: () => null }))
vi.mock("@/components/pharmacy-orders/company-phone-orders", () => ({ CompanyPhoneOrders: () => <div data-testid="phone-orders" />, PharmacySourceNote: () => null }))
vi.mock("@/components/call-widget", () => ({ ClickToCallButton: () => <i data-testid="click-to-call" /> }))
vi.mock("@/components/leads/lead-browser-call-action", () => ({ BrowserCallAction: () => <i data-testid="browser-call" /> }))
vi.mock("@/components/mcp-connect/made-through", () => ({ MadeThrough: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import CompanyDetailPage from "@/app/(dashboard)/companies/[id]/page"

const ALL = { az, en, ru } as unknown as Record<string, Record<string, unknown>>
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
type Row = Record<string, unknown>
const DEAL = { id: "d1", name: "Warehouse", stage: "PROPOSAL", valueAmount: "8000", currency: "AZN", createdAt: ago(9) }
const COMPANY: Row = {
  id: "co1", name: "Sunny Toys", industry: "Retail", website: "sunny.example.com", phone: "+994501112233", email: "hi@sunny.example.com", address: "Main st 1", city: "Baku", country: "Azerbaijan",
  status: "active", category: "client", employeeCount: 40, annualRevenue: 250000, description: "Toys", voen: "1234567891", director: "A. Aliyev", bankName: "Example Bank",
  slaPolicyId: "s1", slaPolicy: { id: "s1", name: "Fast" }, managerId: "u2", manager: { id: "u2", name: "Leyla" }, creditLimit: 5000, creditCurrency: "AZN",
  externalSource: null, externalSyncedAt: null, externalRemovedAt: null, createdAt: "2025-03-04T10:00:00.000Z",
  contacts: [{ id: "c1", fullName: "Aynur M", position: null, email: null, phone: null }], deals: [DEAL], activities: [],
}
const NOTE = { id: "a1", type: "activity", title: "Agreed on the price", date: ago(2), meta: { activityType: "note", relatedType: null } }

let row: Row, timeline: Row[], contracts: Row[] | null, broken: Set<string>, asks: string[], closed: boolean
beforeEach(() => {
  row = COMPANY; timeline = [NOTE]; contracts = null; broken = new Set(); asks = []; closed = false
  asked.tab = null; asked.hidden = []; session.data.user.role = "admin"; push.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asks.push(url)
    const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status === 200, data }), { status })
    if ([...broken].some((part) => url.includes(part))) return json(null, 500)
    if (url === "/api/v1/companies/co1") return row.id ? json(row) : json(null, 404)
    if (url.endsWith("/timeline")) return json({ timeline })
    if (url.startsWith("/api/v1/contracts?")) return contracts ? json({ contracts }) : json(null, 403)
    if (url.startsWith("/api/v1/leads?")) return json({ leads: [] })
    if (url.startsWith("/api/v1/calls?") && closed) return json(null, 403)
    if (url.startsWith("/api/v1/calls?")) return json([{ id: "k1", createdAt: ago(1), direction: "outbound", duration: 75, status: "completed", contact: { fullName: "Aynur M" } }, { id: "k2", createdAt: ago(1), direction: "inbound", duration: 0, status: "no-answer" }])
    if (url.includes("default-currency")) return json({ defaultCurrency: "AZN" })
    return json({})
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function show(over: Row = {}, locale = "en") {
  row = { ...row, ...over }
  render(<NextIntlClientProvider locale={locale} messages={ALL[locale]} timeZone="Asia/Baku" onError={(error) => { throw error }}><CompanyDetailPage /></NextIntlClientProvider>)
  await settle()
}
const press = async (id: string) => { fireEvent.click(screen.getByTestId(id)); await settle() }
// A Radix tab answers the mouse going down, not the click.
const tab = async (id: string) => { await act(async () => { screen.getByTestId(`company-tab-${id}`).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })) }); await settle() }
const text = (id: string) => screen.getByTestId(id).textContent ?? ""
const group = () => screen.getByTestId("company-hero").getAttribute("data-group")
const band = () => [...screen.getByTestId("company-hero").querySelectorAll("button, a")].map((one) => one.getAttribute("data-testid"))

describe("how a company stands", () => {
  const base = { status: "active", category: "client", externalSource: null as string | null, externalRemovedAt: null as string | null, contacts: [1], deals: [] as { stage: string }[] }
  const now = new Date("2026-12-28T10:00:00Z").getTime()
  const of = (over: Partial<typeof base> & Row, live = 0, last: string | null = null) => companyGroup({ ...base, ...over } as typeof base, { liveContracts: live, lastTouch: last }, now)

  it("names what matters first", () => {
    expect(of({})).toBe("empty")
    expect(of({ contacts: [] })).toBe("people")
    expect(of({ deals: [{ stage: "Qazanıldı" }] })).toBe("idle")
    expect(of({}, 1)).toBe("contract")
    expect(of({ deals: [{ stage: "LEAD" }] }, 1)).toBe("deals")
    expect(of({ externalSource: "zeytun-1c", contacts: [] })).toBe("pharmacy")
    expect(of({ externalSource: "zeytun-1c", externalRemovedAt: "2026-12-01", deals: [{ stage: "LEAD" }] })).toBe("removed")
    expect(of({ category: "inactive" })).toBe("inactive")
  })

  it("calls a company quiet only when an entry is known and old", () => {
    const open = { deals: [{ stage: "LEAD" }] }
    expect(of(open, 0, "2026-12-20T10:00:00Z")).toBe("deals")
    expect(of(open, 0, "2026-11-20T10:00:00Z")).toBe("quiet")
    expect(of(open, 0, null)).toBe("deals")
  })

  it("does not take a deal's own note, a task or a ticket for being in touch", () => {
    const rows = [
      { id: "1", type: "activity", title: "Stage: LEAD → WON", date: "2026-12-05", meta: { activityType: "note", relatedType: "deal" } },
      { id: "2", type: "activity", title: "Call back", date: "2026-12-06", meta: { activityType: "task" } },
      { id: "3", type: "ticket", title: "Broken", date: "2026-12-07" },
      { id: "4", type: "email", title: "Hello", date: "2026-12-01" },
    ] as TimelineEntry[]
    expect(lastTouch(rows)).toBe("2026-12-01")
    expect(lastTouch(rows.slice(0, 3))).toBeNull()
  })

  it("offers nothing a reader may not do", () => {
    const none = { deal: false, contract: false, person: false, record: false }
    for (const one of ["removed", "inactive", "contract", "pharmacy", "people", "idle", "empty"] as CompanyGroup[]) expect(bandActs(one, none)).toEqual([])
    expect(bandActs("deals", none)).toEqual(["deals"])
    expect(bandActs("quiet", { deal: true, contract: true, person: true, record: true })[0]).toBe("record")
  })

  it("links only a web address, and knows a call's status", () => {
    expect(siteHref("sunny.example.com")).toBe("https://sunny.example.com/")
    expect(siteHref("http://a.example")).toBe("http://a.example/")
    expect(siteHref("javascript:alert(1)")).toBeNull()
    expect([callStatusKey("no-answer"), callStatusKey("in-progress"), callStatusKey("strange")]).toEqual(["noAnswer", "inProgress", "unknown"])
  })
})

describe("the card of a company", () => {
  it("opens with the deal in work, its money and the way into it", async () => {
    await show()
    expect(group()).toBe("deals")
    expect(text("company-state")).toBe("1 open deal")
    expect(text("company-sub")).toContain("Warehouse")
    expect(text("company-money")).toBe("8,000 AZN")
    expect(screen.getByTestId("company-act-deals").getAttribute("href")).toBe("/deals/d1")
    expect(text("company-last-entries")).toContain("Agreed on the price")
    expect(text("company-about")).toContain("Leyla")
    expect(text("company-about")).toContain("250,000 AZN")
    expect(text("company-about")).toContain("5,000 AZN")
    expect(screen.getByText("sunny.example.com").getAttribute("href")).toBe("https://sunny.example.com/")
  })

  it("opens the deal, person, note and edit forms from the band", async () => {
    contracts = []
    await show({ contacts: [], deals: [] })
    expect(band()).toEqual(["company-act-person", "company-action-deal", "company-action-contract", "company-act-record"])
    await press("company-act-person")
    expect(forms.contact?.open).toBe(true)
    await press("company-action-deal")
    expect(forms.deal).toMatchObject({ open: true, initialData: { companyId: "co1" } })
    await press("company-act-record")
    expect(screen.getByTestId("company-activity-form")).toBeTruthy()
    await press("company-action-contract")
    expect(push).toHaveBeenCalledWith("/contracts/new?company=co1")
    await press("company-edit-open")
    expect(forms.company).toMatchObject({ open: true, initialData: { voen: "1234567891", bankName: "Example Bank", slaPolicyId: "s1", creditLimit: "5000" } })
  })

  it("keeps an open form's data the same object while the history arrives", async () => {
    await show()
    await press("company-edit-open")
    const before = forms.company!.initialData
    await tab("timeline")
    expect(forms.company!.initialData).toBe(before)
  })

  it("says the history in words: no codes and no English of the server", async () => {
    timeline = [
      { id: "s1", type: "activity", title: "Stage: LEAD → PROPOSAL", date: ago(1), meta: { activityType: "note", relatedType: "deal" } },
      { id: "k1", type: "call", title: "+994501112233", subtitle: "Outgoing call", date: ago(2), meta: { direction: "outbound", status: "no-answer", duration: 0 } },
      { id: "e1", type: "email", title: "Qiymətlər", subtitle: "Inbound email", date: ago(3), meta: { direction: "inbound" } },
      { id: "m1", type: "message", title: "Salam", subtitle: "whatsapp · outbound", date: ago(4), meta: { direction: "outbound", channel: "whatsapp" } },
      { id: "t1", type: "ticket", title: "Çap olunmur", subtitle: "in_progress", date: ago(5), meta: { status: "in_progress" } },
      { id: "d1", type: "deal", title: "Warehouse", subtitle: "8,000 AZN", date: ago(9), meta: { stage: "PROPOSAL" } },
    ]
    await show({}, "az")
    await tab("timeline")
    const said = text("company-history")
    for (const code of ["Stage:", "Outgoing", "Inbound", "outbound", "in_progress", "no-answer", "PROPOSAL"]) expect(said).not.toContain(code)
    expect(said).toContain("Gedən zəng")
    expect(said).toContain("WhatsApp")
    const links = [...screen.getByTestId("company-history").querySelectorAll("a")].map((link) => link.getAttribute("href"))
    expect(links).toEqual(["/tickets/t1", "/deals/d1"])
  })

  it("reads the calls when their tab opens, and says when it could not", async () => {
    await show()
    expect(asks.some((url) => url.startsWith("/api/v1/calls?"))).toBe(false)
    broken.add("/calls?")
    await tab("calls")
    expect(screen.getByTestId("company-read-failed")).toBeTruthy()
    broken.clear()
    fireEvent.click(screen.getByTestId("company-read-failed").querySelector("button")!); await settle()
    expect(text("company-calls")).toContain("1:15")
    expect(text("company-calls")).toContain("No Answer")
    expect(text("company-calls")).not.toContain("completed")
  })

  it("does not call a company without telephony a failure", async () => {
    closed = true
    await show()
    await tab("calls")
    expect(screen.getByTestId("company-calls-closed")).toBeTruthy()
    expect(screen.queryByTestId("company-read-failed")).toBeNull()
  })

  it("tells a company that is not there from one that could not be read", async () => {
    await show({ id: null })
    expect(screen.getByTestId("company-missing")).toBeTruthy()
    cleanup()
    row = COMPANY; broken.add("/companies/co1")
    await show()
    broken.clear()
    fireEvent.click(screen.getByTestId("company-failed").querySelectorAll("button")[1]); await settle()
    expect(group()).toBe("deals")
  })

  it("does not call a company quiet when its history could not be read", async () => {
    broken.add("/timeline")
    await show()
    expect(group()).toBe("deals")
    expect(text("company-figure-last")).toContain("—")
    expect(screen.getByTestId("company-read-failed")).toBeTruthy()
  })

  it("shows a reader no way to change anything, and no field hidden from them", async () => {
    session.data.user.role = "viewer"; asked.hidden = ["phone", "email", "voen", "annualRevenue"]
    await show()
    expect(band()).toEqual(["company-act-deals"])
    expect(screen.queryByTestId("company-edit-open")).toBeNull()
    expect(screen.queryByTestId("browser-call")).toBeNull()
    const card = text("company-card")
    for (const hidden of ["994", "hi@sunny", "1234567891", "250,000", "5,000 AZN"]) expect(card).not.toContain(hidden)
    await tab("contacts"); expect(screen.queryByTestId("company-people-add")).toBeNull()
    await tab("deals"); expect(screen.queryByTestId("company-new-deal")).toBeNull()
    await tab("timeline"); expect(screen.queryByTestId("company-activity-record")).toBeNull()
  })

  it("opens a pharmacy on its orders, and the tab a link asks for", async () => {
    await show({ externalSource: "zeytun-1c", deals: [], contacts: [] })
    expect(group()).toBe("pharmacy")
    expect(screen.getByTestId("phone-orders")).toBeTruthy()
    cleanup(); asked.tab = "contacts"
    await show()
    expect(screen.getByTestId("company-people")).toBeTruthy()
  })

  it.each(["az", "ru", "en"])("has words for every state in %s", async (locale) => {
    const live = [{ id: "x", status: "active", valueAmount: null }]
    const cases: [CompanyGroup, Row, Row[], Row[] | null][] = [
      ["quiet", {}, [{ ...NOTE, date: ago(60) }], null], ["deals", { deals: [DEAL, { ...DEAL, id: "d2", currency: "USD" }] }, [], null], ["contract", { deals: [] }, [], live],
      ["people", { deals: [], contacts: [] }, [], null], ["idle", { deals: [{ ...DEAL, stage: "WON" }] }, [], null], ["empty", { deals: [] }, [], null],
      ["inactive", { status: "inactive" }, [], null], ["pharmacy", { externalSource: "zeytun-1c", deals: [] }, [], null], ["removed", { externalSource: "zeytun-1c", externalRemovedAt: ago(3) }, [], null],
    ]
    for (const [name, over, history, papers] of cases) {
      row = COMPANY; timeline = history; contracts = papers
      await show(over, locale)
      expect(group()).toBe(name)
      expect(text("company-state")).not.toMatch(/companies\.|\{/)
      cleanup()
    }
  })
})
