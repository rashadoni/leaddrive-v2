// @vitest-environment jsdom
/**
 * The contact's card on real React, in Azerbaijani, with the network stubbed (owner 2026-12-24, mock-up
 * docs/mockups/contact-lead-cards — «Давай, строй»; before it: «не интуитивные… без виджетов, без подсказок»). What is
 * checked is what the page does: the one thing it asks for, what every press sends, what it says when the server refuses,
 * and that nobody is offered what he may not do. What the card says and why is decided on the server and proved in
 * lib-person-card.test.ts and person-card-postgres.test.ts.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TOUR_DEFINITIONS } from "@/lib/tour-definitions"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Json

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u1", role: "admin", organizationId: "o1", modules: { crm: true, sales: true } } } },
  router: { push: vi.fn() },
  query: { value: "" },
  fields: { isVisible: (_field: string): boolean => true, isEditable: () => true },
  deal: { opened: null as Json | null },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({ useRouter: () => stable.router, useParams: () => ({ id: "c1" }), usePathname: () => "/contacts/c1", useSearchParams: () => new URLSearchParams(stable.query.value) }))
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
vi.mock("@/components/deal-form", () => ({ DealForm: ({ initialData }: Json) => { stable.deal.opened = initialData; return createElement("div", { "data-testid": "deal-window" }) } }))
vi.mock("@/components/cpq/quote-create-dialog", () => ({ QuoteCreateDialog: () => createElement("div", { "data-testid": "quote-window" }) }))
vi.mock("@/components/inbox/customer-panel/meeting-dialog", () => ({ MeetingDialog: ({ open, day, client }: Json) => (open ? createElement("div", { "data-testid": "meeting-window", "data-day": day }, client.name) : null) }))
vi.mock("@/components/companies/company-picker", () => ({ CompanyPicker: () => null }))
vi.mock("@/components/sequences/person-sequence-card", () => ({ PersonSequenceCard: () => null }))
vi.mock("@/components/sequences/enroll-in-sequence-dialog", () => ({ EnrollInSequenceDialog: () => null }))
vi.mock("@/components/proactive/active-alerts-panel", () => ({ ActiveAlertsPanel: () => null }))
vi.mock("@/components/signatures/card-signatures", () => ({ CardSignatures: () => null }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
vi.mock("@/components/contracts/company-contracts", () => ({ usePartyContracts: () => ({ rows: [], available: true }), PartyContracts: () => createElement("div", { "data-testid": "party-contracts" }) }))
vi.mock("@/components/contacts/person-document-panel", () => ({ PersonDocumentPanel: () => null }))
vi.mock("@/components/contacts/contact-web-activity", () => ({ ContactWebActivity: () => null }))

import ContactPage from "@/app/(dashboard)/contacts/[id]/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const at = (days: number, hours = 0) => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000).toISOString()
const stages = [["LEAD", "Yeni"], ["PROPOSAL", "Təklif"], ["WON", "Qazanıldı"]].map(([name, label]) => ({ name, label, won: name === "WON" }))
const ALL = { reply: true, deals: true, quotes: true, pay: true, tasks: true, meetings: true, notes: true, contracts: true }
const review = { id: "r1", surveyId: "s1", surveyName: "Dekabr sorğusu", type: "nps", score: 3, max: 10, comment: "Müəllim iki dərsə gəlmədi.", at: at(0, 3) }
const invoice = { id: "i1", number: "INV-1", status: "sent", total: 180, paid: 0, due: 180, currency: "AZN", dueDate: at(4), overdueDays: 4 }
const task = { id: "k1", title: "Proqramı göndər", due: at(1), done: false, late: true }
const full = (): Json => ({
  contact: { id: "c1", name: "Şəbnəm Allahverdiyeva", createdAt: at(100) }, lastTouch: { kind: "message", at: at(0, 2), by: null, channel: "whatsapp", inbound: true },
  mood: { score: 25, level: "bad", reasons: [{ code: "review_low", good: false, points: -30, value: 3 }] },
  steps: [{ code: "review_call", review, previous: 9 }, { code: "reply", conversationId: "t1", channel: "whatsapp", since: at(0, 2), text: "Nə vaxt?" }, { code: "pay", invoice }, { code: "task", task }],
  path: [{ code: "came", at: at(100), tone: "done" }, { code: "review", at: at(0, 3), tone: "bad", score: 3 }], birthday: { inDays: 9, on: "2027-01-02" },
  conversation: { id: "t1", channel: "whatsapp", to: "994502221732", waitingSince: at(0, 2), answerable: true, messages: [{ id: "m1", inbound: true, auto: false, body: "Dərslər nə vaxt əvəz olunacaq?", author: null, at: at(0, 2) }] },
  reviews: [review], money: { currency: "AZN", total: 1240, paid: 1060, due: 180, others: [{ currency: "USD", due: 50 }], invoices: [invoice] },
  quote: { id: "q1", number: "KP-1", amount: 960, currency: "AZN", state: "waiting", sentAt: at(5), viewCount: 3, lastViewedAt: at(1), validUntil: null, dealId: "d1" },
  deals: [{ id: "d1", name: "Yay məktəbi", amount: 960, currency: "AZN", stage: "LEAD", stageLabel: "Yeni", state: "open", days: 9, stages }],
  tasks: [task], meetings: [{ id: "b1", title: "Valideyn görüşü", host: "Kamran", startsAt: at(-4), upcoming: true }], contracts: [{ id: "x1", number: "2026-114", title: "Təhsil", status: "active", startDate: at(10), endDate: at(-10), daysLeft: 10, passed: 50 }],
  loyalty: { accountId: "l1", points: 420, tier: "Gümüş", next: { name: "Pulsuz dərs", cost: 500, missing: 80 } }, tickets: [{ id: "h1", number: "TK-1", subject: "Otaq soyuqdur", status: "open", late: false, at: at(2) }], can: ALL,
})
const empty = (over: Json = {}): Json => ({ ...full(), lastTouch: null, mood: null, steps: [{ code: "first_call" }], path: [{ code: "came", at: at(0), tone: "now" }], birthday: null, conversation: null, reviews: null, money: null, quote: null, deals: null, tasks: null, meetings: null, contracts: null, loyalty: null, tickets: null, ...over })
const row = (id: string, over: Json = {}): Json => ({ id, kind: "note", group: "note", at: at(1), lead: false, tone: "plain", title: id, text: null, href: null, by: null, meta: { type: "note" }, ...over })

describe("the contact's card", () => {
  let root: Root | null = null
  let host: HTMLDivElement
  let sent: Array<{ method: string; url: string; body: Json }> = []
  let card: Json | number
  let page = 200
  let feeds: (group: string | null, before: string | null) => Json | Promise<Json>
  let refuse: Record<string, { status: number; body: Json }> = {}
  const contact = { id: "c1", fullName: "Şəbnəm Allahverdiyeva", phone: "+994 50 222 17 32", phones: [], email: "sebnem@x.test", tags: [], isActive: true, createdAt: at(100) }

  const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const el = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const press = async (target: string | HTMLElement | null) => {
    const node = typeof target === "string" ? el(target) : target
    if (!node) throw new Error(`nothing to press: ${String(target)}`)
    await act(async () => { node.click() })
    await settle()
  }
  const type = async (selector: string, value: string) => {
    const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  }
  const open = async () => {
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root!.render(createElement(ContactPage)) })
    await settle()
  }

  beforeEach(() => {
    sent = []; refuse = {}; page = 200; card = full(); stable.query.value = ""; stable.deal.opened = null
    stable.fields = { isVisible: () => true, isEditable: () => true }
    feeds = () => ({ items: [], next: null, groups: ["talk", "sale", "money", "note"] })
    toast.success.mockReset(); toast.error.mockReset(); stable.router.push.mockReset()
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const answer = (status: number, body: Json) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      if (init.method && init.method !== "GET") {
        sent.push({ method: init.method, url, body: JSON.parse(String(init.body)) })
        const no = refuse[url]
        return no ? answer(no.status, no.body) : answer(200, { success: true, data: { id: "new" } })
      }
      if (url === "/api/v1/contacts/c1/card") return typeof card === "number" ? answer(card, { error: "x" }) : answer(200, { success: true, data: card })
      if (url.startsWith("/api/v1/contacts/c1/timeline")) { const query = new URL(url, "http://x").searchParams; return answer(200, { success: true, data: await feeds(query.get("group"), query.get("before")) }) }
      if (url === "/api/v1/contacts/c1") return page !== 200 ? answer(page, { error: "x" }) : answer(200, { success: true, data: contact })
      return answer(404, { error: "not stubbed" })
    }))
  })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals() })

  it("asks for one thing with the customer's own words and one filled button; the rest wait under it", async () => {
    await open()
    const step = el("card-step")!
    expect(step.dataset.step).toBe("review_call")
    expect(step.textContent).toContain("Sorğuda 10 baldan 3 verib")
    expect(step.textContent).toContain("«Müəllim iki dərsə gəlmədi.»")
    expect(step.textContent).toContain("Əvvəl 9 vermişdi")
    // One light button; the call it makes is not offered a second time beside it.
    expect(host.querySelectorAll('[data-testid="card-head"] [data-crm-button="default"]')).toHaveLength(0)
    expect(el("card-step-go")!.textContent).toBe("Zəng et")
    expect(el("card-act-call")).toBeNull()
    expect(el("card-act-write")).not.toBeNull()
    expect([...step.querySelectorAll('[data-testid^="card-then-"]')].map((chip) => chip.textContent)).toEqual(["Cavab yaz", "Borc: 180 ₼", "Tapşırıq"])
    expect(el("card-last-touch")!.textContent).toContain("WhatsApp mesajı")
  })

  it("gives every widget a name, a picture and a «?» that says what it is", async () => {
    await open()
    const widgets = [...host.querySelectorAll<HTMLElement>('article[id^="card-"]')]
    expect(widgets.map((widget) => widget.id)).toEqual(["card-chat", "card-reviews", "card-tickets", "card-money", "card-quote", "card-deals", "card-tasks", "card-meetings", "card-contracts", "card-loyalty"])
    for (const widget of widgets) {
      expect(widget.querySelector("h3")!.textContent, widget.id).toBeTruthy()
      expect(widget.querySelector('button[aria-label="Bu nədir?"]'), widget.id).not.toBeNull()
      expect(readFileSync(`public${widget.querySelector("img")!.getAttribute("src")}`, "utf8")).toContain("<svg")
    }
    expect(el("card-money")!.textContent).toContain("Həmçinin: 50 $")
    // The tour walks over parts that are on the page.
    for (const stop of TOUR_DEFINITIONS.contactDetail.steps) expect(host.querySelector(`[data-tour-id="${stop.targetId}"]`), stop.targetId).not.toBeNull()
  })

  it("follows a call to its end: what was agreed is pressed, and the talk is written down once", async () => {
    await open()
    await press("card-step-go")
    expect(host.querySelector('[data-testid="card-call"] a')!.getAttribute("href")).toBe("tel:+994502221732")
    await press("card-talked")
    // The outcomes follow the reason of the call: this one was made to somebody unhappy.
    expect([...host.querySelectorAll('[data-testid^="card-out-"]')].map((chip) => chip.textContent)).toEqual(["Üzr istədik", "Düzəldəcəyik", "Hələ də narazıdır", "Pulu geri istəyir"])
    await press("card-out-sorry"); await press("card-out-willFix"); await press("card-out-sorry")
    await type('[data-testid="card-call"] textarea', "Şənbə günü")
    await press("card-talk-save")
    expect(sent).toEqual([{ method: "POST", url: "/api/v1/activities", body: { type: "call", subject: "Düzəldəcəyik", description: "Şənbə günü", contactId: "c1", relatedType: "contact", relatedId: "c1" } }])
    expect(el("card-call")).toBeNull()
  })

  it("nobody picked up: a note, not a talk, and a task that comes back in time", async () => {
    await open()
    await press("card-step-go"); await press("card-missed"); await press("card-back-tomorrow")
    expect(sent.map((one) => one.url)).toEqual(["/api/v1/activities", "/api/v1/tasks"])
    expect(sent[0].body).toMatchObject({ type: "note", subject: "Zəng etdik, götürmədi" })
    expect(sent[1].body).toMatchObject({ title: "Yenidən zəng et: Şəbnəm Allahverdiyeva", relatedType: "contact", relatedId: "c1", assignedTo: "u1" })
    const due = new Date(sent[1].body.dueDate)
    expect([due.getHours(), sent[1].body.remindAt]).toEqual([10, sent[1].body.dueDate])
    sent = []
    await press("card-step-go"); await press("card-missed"); await press("card-back-none")
    expect(sent.map((one) => one.url)).toEqual(["/api/v1/activities"])
  })

  it("answers in the customer's channel; a refused message stays in the field, says why, and goes again as the same one", async () => {
    await open()
    await press([...host.querySelectorAll<HTMLElement>("#card-chat form button")].find((chip) => chip.textContent === "Salam! Dəqiqləşdirib sizə yazacağıq.")!)
    const field = host.querySelector<HTMLTextAreaElement>("#card-answer")!
    expect(field.value).toBe("Salam! Dəqiqləşdirib sizə yazacağıq.")
    refuse["/api/v1/inbox"] = { status: 422, body: { error: "outside_window_no_template" } }
    await press("card-answer-send")
    expect(el("card-chat-refused")!.textContent).toContain("24 saatdan çoxdur yazmayıb")
    expect(field.value).toBe("Salam! Dəqiqləşdirib sizə yazacağıq.")
    refuse = {}
    await press("card-answer-send")
    expect(sent).toHaveLength(2)
    expect(sent[1].body).toMatchObject({ to: "994502221732", channel: "whatsapp", conversationId: "t1", contactId: "c1", body: "Salam! Dəqiqləşdirib sizə yazacağıq." })
    expect(sent[1].body.deliveryIdempotencyKey).toBe(sent[0].body.deliveryIdempotencyKey)
    expect(field.value).toBe("")
    expect(el("card-chat-refused")).toBeNull()
  })

  it("records a payment and sends the invoice again without leaving the card", async () => {
    await open()
    await press("card-pay")
    expect(host.querySelector<HTMLInputElement>("#card-pay-amount")!.value).toBe("180")
    await type("#card-pay-amount", "1 00,50")
    await press("card-money-submit")
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/invoices/i1/payments", body: { amount: 100.5 } })
    expect(sent[0].body.paymentDate).toMatch(/^\d{4}-\d\d-\d\d$/)
    // The step of the debt opens the same form, on the customer's own address.
    await press("card-then-pay")
    expect(host.querySelector<HTMLInputElement>("#card-remind-to")!.value).toBe("sebnem@x.test")
    refuse["/api/v1/invoices/i1/send"] = { status: 409, body: { error: "held" } }
    await press("card-money-submit")
    expect(el("card-money-remind")!.textContent).toContain("Alınmadı")
    expect(sent[1]).toMatchObject({ url: "/api/v1/invoices/i1/send", body: { recipientEmail: "sebnem@x.test" } })
  })

  it("moves a deal by a press; winning is asked first, and a stage's own rules are said", async () => {
    await open()
    await press("card-stage-d1-PROPOSAL")
    expect(sent).toEqual([{ method: "PUT", url: "/api/v1/deals/d1", body: { stage: "PROPOSAL" } }])
    await press("card-stage-d1-WON")
    expect(sent).toHaveLength(1)
    expect(el("card-deal-d1")!.textContent).toContain("Müştəri razılaşdı?")
    refuse["/api/v1/deals/d1"] = { status: 422, body: { success: false, error: "Stage transition blocked", validationErrors: [{ message: "Məbləği yazın." }] } }
    await press("card-won")
    expect(sent[1].body).toEqual({ stage: "WON" })
    expect(el("card-deal-d1")!.querySelector('[role="alert"]')!.textContent).toContain("Məbləği yazın.")
  })

  it("closes a task at once and opens it again when the server refused; a new one gets a day", async () => {
    await open()
    refuse["/api/v1/tasks/k1"] = { status: 500, body: { error: "x" } }
    await press("card-task-k1")
    expect(sent[0]).toEqual({ method: "PATCH", url: "/api/v1/tasks/k1", body: { status: "completed" } })
    expect(el("card-task-k1")!.getAttribute("aria-checked")).toBe("false")
    expect(toast.error).toHaveBeenCalled()
    await type("#card-new-task", "Kamrana zəng et")
    await press([...host.querySelectorAll<HTMLElement>("#card-tasks button")].find((chip) => chip.textContent === "Sabah")!)
    await press("card-task-add")
    const due = new Date(sent[1].body.dueDate)
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1)
    expect([sent[1].body.title, due.getDate(), due.getHours()]).toEqual(["Kamrana zəng et", tomorrow.getDate(), 18])
    expect(sent[1].body).toMatchObject({ relatedType: "contact", relatedId: "c1", assignedTo: "u1" })
  })

  it("opens a meeting on the pressed day and a deal with the customer in it", async () => {
    await open()
    const days = [...host.querySelectorAll<HTMLElement>('[data-testid^="card-day-"]')]
    expect(days).toHaveLength(7)
    await press(days[2])
    expect(`card-day-${el("meeting-window")!.dataset.day}`).toBe(days[2].dataset.testid)
    await press("card-act-deal")
    expect(stable.deal.opened).toMatchObject({ contactId: "c1", contact: { id: "c1", fullName: "Şəbnəm Allahverdiyeva" } })
  })

  it("shows somebody new what to begin with, and what can be added instead of empty boxes", async () => {
    card = empty({ deals: [], tasks: [], meetings: [], reviews: [], contracts: [], tickets: [] })
    await open()
    expect(el("card-step")!.textContent).toContain("hələ heç kim zəng etməyib")
    expect(el("card-mood")!.dataset.level).toBe("unknown")
    expect(host.querySelectorAll('article[id^="card-"]')).toHaveLength(0)
    expect([...host.querySelectorAll('[data-testid^="card-add-"]')].map((chip) => chip.textContent)).toEqual(["Sövdələşmə", "Görüş", "Tapşırıq"])
    await press("card-add-task")
    expect(el("card-tasks")).not.toBeNull()
    // No conversation: the card says where the message will go instead of pretending to send it.
    await press("card-act-write")
    expect([...el("card-write")!.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["https://wa.me/994502221732", "mailto:sebnem@x.test"])
  })

  it("offers nobody what he may not do", async () => {
    card = { ...full(), steps: [], can: Object.fromEntries(Object.keys(ALL).map((key) => [key, false])) }
    await open()
    for (const id of ["card-answer-send", "card-pay", "card-remind", "card-deal-new", "card-task-add", "card-act-deal", "card-act-meet", "card-note-save"]) expect(el(id), id).toBeNull()
    expect(host.querySelectorAll('[data-testid^="card-day-"]')).toHaveLength(0)
    expect((el("card-task-k1") as HTMLButtonElement).disabled).toBe(true)
    expect((el("card-stage-d1-PROPOSAL") as HTMLButtonElement).disabled).toBe(true)
  })

  it("does not show a field hidden from this reader anywhere on the card", async () => {
    stable.fields = { isVisible: (field: string) => !["phone", "email"].includes(field), isEditable: () => true }
    await open()
    expect(host.textContent).not.toContain("222 17 32")
    expect(host.textContent).not.toContain("sebnem@x.test")
    await press("card-step-go")
    expect(el("card-call")!.textContent).toContain("Nömrə yoxdur")
  })

  it("keeps the history when the rest of the card did not open, and reads it again on a press", async () => {
    card = 500
    feeds = () => ({ items: [row("Razılaşdıq")], next: null, groups: ["note"] })
    await open()
    expect(el("card-failed")!.textContent).toContain("Məlumatlar yerindədir")
    expect(el("card-history")!.textContent).toContain("Razılaşdıq")
    card = full()
    await press(el("card-failed")!.querySelector("button"))
    expect(el("card-failed")).toBeNull()
    expect(el("card-step")).not.toBeNull()
  })

  it("keeps one history: kinds as filters, the lead's time marked, rows opening in place, the next page added", async () => {
    const pages: Array<[string | null, string | null]> = []
    feeds = (group, before) => {
      pages.push([group, before])
      if (before) return { items: [row("old", { title: "Ən köhnə", lead: true, at: at(60) })], next: null, groups: ["talk", "note"] }
      if (group === "talk") return { items: [row("c", { kind: "call", group: "talk", title: null, meta: { answered: true, minutes: 6, direction: "outbound" }, by: "Aynur" })], next: null, groups: ["talk", "note"] }
      return { items: [row("d", { kind: "deal", title: "Yay məktəbi", href: "/deals/d1", meta: { amount: 960, currency: "AZN" } }), row("l", { title: "Lid qeydi", lead: true, at: at(50) })], next: "2026-10-01T00:00:00.000Z", groups: ["talk", "note"] }
    }
    await open()
    const rows = () => [...host.querySelectorAll<HTMLElement>('[data-testid="card-feed-row"]')]
    expect(rows()[0].textContent).toContain("Sövdələşmə yaradıldı: Yay məktəbi")
    expect(rows()[0].textContent).toContain("960 ₼")
    expect(rows()[1].querySelector('[data-testid="card-feed-lead"]')).not.toBeNull()
    expect(rows()[0].querySelector("a")).toBeNull()
    await press(rows()[0].querySelector("button"))
    expect(rows()[0].querySelector("a")!.getAttribute("href")).toBe("/deals/d1")
    await press("card-feed-more")
    expect(rows().map((one) => one.textContent).join()).toContain("Ən köhnə")
    expect(host.querySelectorAll('[data-testid="card-feed-lead"]')).toHaveLength(1)
    expect(el("card-feed-more")).toBeNull()
    await press("card-feed-talk")
    expect(rows()).toHaveLength(1)
    expect(rows()[0].textContent).toContain("Zəng, 6 dəqiqə")
    expect(pages).toEqual([[null, null], [null, "2026-10-01T00:00:00.000Z"], ["talk", null]])
  })

  it("has words for every kind of row", async () => {
    const kinds: Array<[string, Json, string]> = [
      ["call", { answered: false, direction: "outbound" }, "Zəng etdik, götürmədi"], ["call", { answered: false, direction: "inbound" }, "Zəng etdi, cavab verilmədi"], ["call", { answered: true, minutes: null }, "Zəng, danışdıq"],
      ["message", { channel: "instagram", direction: "inbound" }, "Instagram: yazdı"], ["message", { channel: "whatsapp", direction: "outbound" }, "WhatsApp: yazdıq"], ["message", { channel: "whatsapp", count: 4 }, "WhatsApp: yazışma, 4 mesaj"],
      ["email", { direction: "inbound" }, "Məktub gəldi"], ["email", { direction: "outbound" }, "Məktub göndərildi"], ["email", { campaign: true }, "Reklam məktubu göndərildi"], ["task", {}, "Tapşırıq: Ad"], ["ticket", { number: "TK-1" }, "Müraciət TK-1"],
      ["quote", { step: "sent" }, "Təklif göndərildi: Ad"], ["quote", { step: "viewed" }, "Təklifi açdı: Ad"], ["quote", { step: "accepted" }, "Təklifi qəbul etdi: Ad"], ["quote", { step: "rejected" }, "Təklifdən imtina etdi: Ad"], ["quote", { step: "question" }, "Təklif haqqında soruşdu: Ad"],
      ["contract", { number: "2026-1" }, "Müqavilə hazırlandı: 2026-1"], ["invoice", { amount: 10, currency: "AZN" }, "Hesab yazıldı: Ad"], ["payment", { amount: 1180.5, currency: "AZN" }, "1 180,5 ₼ ödədi"],
      ["meeting", { status: "completed" }, "Görüş: Ad"], ["meeting", { status: "no_show" }, "Görüşə gəlmədi: Ad"], ["meeting", { status: "cancelled" }, "Görüş ləğv olundu: Ad"], ["event", { status: "attended" }, "Tədbirə gəldi: Ad"], ["event", { status: "registered" }, "Tədbir: Ad"],
      ["review", { score: 9, max: 10 }, "Sorğuda 9 / 10 bal verdi"], ["review", { score: null, max: 10 }, "Sorğuya cavab verdi"], ["form", {}, "Formanı doldurdu"], ["converted", {}, "Lid kontakta çevrildi"],
    ]
    feeds = () => ({ items: kinds.map(([kind, meta], index) => row(`k${index}`, { kind, meta, title: "Ad" })), next: null, groups: ["note"] })
    await open()
    const rows = [...host.querySelectorAll('[data-testid="card-feed-row"]')].map((one) => one.textContent!.replace(/\u00a0/g, " "))
    kinds.forEach(([, , words], index) => expect(rows[index]).toContain(words))
  })

  it("does not let the answer to a left filter cover the new one", async () => {
    let release = () => {}
    feeds = (group) => (group === "sale" ? new Promise<Json>((resolve) => { release = () => resolve({ items: [row("late", { title: "Gecikmiş" })], next: null, groups: ["sale", "money"] }) }) : { items: [row("x", { title: group ?? "hamısı" })], next: null, groups: ["sale", "money"] })
    await open()
    await press("card-feed-sale"); await press("card-feed-money")
    release(); await settle()
    expect(el("card-history")!.textContent).toContain("money")
    expect(el("card-history")!.textContent).not.toContain("Gecikmiş")
  })

  it("writes a note into the history and reads it again", async () => {
    let reads = 0
    feeds = () => { reads += 1; return { items: [], next: null, groups: ["note"] } }
    await open()
    await type("#card-note", "Görüşdük\nCümə günü cavab verəcək")
    await press("card-note-save")
    expect(sent[0]).toEqual({ method: "POST", url: "/api/v1/activities", body: { type: "note", subject: "Görüşdük", description: "Cümə günü cavab verəcək", contactId: "c1", relatedType: "contact", relatedId: "c1" } })
    expect(reads).toBe(2)
  })

  it("offers the call beside another main button, with the outcomes of what it is about", async () => {
    card = { ...full(), steps: [{ code: "pay", invoice }] }
    await open()
    await press("card-act-call"); await press("card-talked")
    expect(el("card-out-willPay")).not.toBeNull()
  })

  it("tells a contact that is not there from one that could not be read, and reads it again on a press", async () => {
    page = 404
    await open()
    expect(el("contact-missing")).not.toBeNull()
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    page = 500
    await open()
    page = 200
    await press(el("contact-failed")!.querySelector("button"))
    expect(el("card-step")).not.toBeNull()
  })

  it("says it when the edit was refused, and opens the contracts a link names", async () => {
    stable.query.value = "tab=contracts"
    await open()
    expect(el("party-contracts")).not.toBeNull()
    refuse["/api/v1/contacts/c1"] = { status: 403, body: { error: "Forbidden", message: "Bu sahə bağlıdır" } }
    await press("contact-edit-open")
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="contact-edit-save"]')!.click() })
    await settle()
    expect(document.body.textContent).toContain("Bu sahə bağlıdır")
  })
})
