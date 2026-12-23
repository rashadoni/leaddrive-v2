// @vitest-environment jsdom

/**
 * «Мероприятия» as people see them: the real screens in the real catalogues, the server stood in at `fetch` with
 * the shapes its routes give (checked on a real Postgres in marketing-events-postgres.test.ts).
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const session = vi.hoisted(() => ({ role: "manager" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", organizationId: "o1", role: session.role } }, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "e1" }), useRouter: () => ({ push: vi.fn() }), usePathname: () => "/events", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))

import EventDetailPage from "@/app/(dashboard)/events/[id]/page"
import EventRegistrationPage from "@/app/(public)/events/[id]/register/page"
import { EventForm } from "@/components/event-form"
import { EventsReportPanel } from "@/components/events/events-report"
import { InviteDialog } from "@/components/events/invite-dialog"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"

type Call = { url: string; method: string; body: Record<string, unknown> | null }
type Answer = { status?: number; body: unknown }

describe("the events' screens", () => {
  let container: HTMLDivElement
  let root: Root
  let calls: Call[]
  let answer: (call: Call) => Answer

  beforeEach(() => {
    session.role = "manager"
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    calls = []
    answer = () => ({ body: { success: true, data: null } })
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const call = { url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null }
      calls.push(call)
      const { status = 200, body } = answer(call)
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    }))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    document.body.innerHTML = ""
    vi.unstubAllGlobals()
  })

  const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)) })
  const render = async (component: ComponentType<never>, props: object = {}, locale: "ru" | "az" = "ru") => {
    await act(async () => root.render(createElement(NextIntlClientProvider, {
      locale, messages: locale === "ru" ? ru : az, timeZone: "Asia/Baku", children: createElement(component as ComponentType<object>, props),
    } as never)))
    await settle()
  }
  const text = () => (document.body.textContent ?? "").replace(/[\u00a0\u202f]/g, " ")
  const button = (name: string) => [...document.querySelectorAll("button")].find((one) => (one.textContent ?? "").trim().startsWith(name))
  const press = async (name: string) => {
    const target = button(name)
    if (!target) throw new Error(`no button «${name}»: ${[...document.querySelectorAll("button")].map((one) => one.textContent).join(" | ")}`)
    await act(async () => target.click())
    await settle()
  }
  const type = async (selector: string, value: string) => {
    const field = document.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value)
      field.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }

  describe("the invitation window", () => {
    const ready = { mailReady: true, fromName: "Studiya", fromEmail: "salam@studiya.az", subject: "Приглашение: День открытых дверей" }
    const props = (over: object = {}) => ({ eventId: "e1", open: true, onOpenChange: vi.fn(), waiting: ["g1", "g2"], invitation: ready, canConnectMail: true, onChanged: vi.fn(), ...over })

    it("without the company's mail offers to connect it, and there is nothing to send with", async () => {
      await render(InviteDialog as never, props({ invitation: { ...ready, mailReady: false, fromEmail: null } }))
      expect(text()).toContain("Почта компании не подключена")
      expect(document.querySelector('a[href="/settings/smtp-settings"]')).toBeTruthy()
      expect(button("Отправить")).toBeUndefined()

      await render(InviteDialog as never, props({ invitation: { ...ready, mailReady: false, fromEmail: null }, canConnectMail: false }))
      expect(document.querySelector('a[href="/settings/smtp-settings"]')).toBeNull()
      expect(text()).toContain("Почту подключает администратор.")
    })

    it("sends to the waiting guests and to the typed addresses, with the typed subject and words, and says what happened", async () => {
      answer = (call) => call.method === "POST"
        ? { status: 201, body: { success: true, data: [{ id: "g3" }], refused: [{ guest: "aynur@x.az", code: "ALREADY_ON_LIST" }, { guest: "nobody", code: "EMAIL_INVALID" }] } }
        : { body: { success: true, data: { sent: 2, refused: 1, failed: 0, noEmail: 0 } } }
      await render(InviteDialog as never, props())
      expect(text()).toContain("Studiya, salam@studiya.az")
      await type("#invite-addresses", "orxan@x.az, aynur@x.az nobody")
      await type("#invite-message", "Ждём вас!")
      await press("Отправить: 5")

      const sent = calls.find((call) => call.method === "PATCH")!
      expect(sent.body).toEqual({ action: "send_invites", participantIds: ["g1", "g2", "g3"], subject: ready.subject, message: "Ждём вас!" })
      expect(text()).toContain("Приглашений отправлено: 2. Отказались от писем: 1.")
      expect(text()).toContain("Уже в списке гостей: aynur@x.az.")
      expect(text()).toContain("пропущены: nobody.")
    })

    it("typed addresses that lead nowhere never turn into «invite everybody»", async () => {
      answer = () => ({ status: 400, body: { success: false, code: "EMAIL_INVALID", refused: [{ guest: "nobody", code: "EMAIL_INVALID" }] } })
      await render(InviteDialog as never, props({ waiting: [] }))
      await type("#invite-addresses", "nobody")
      await press("Отправить: 1")
      expect(calls.some((call) => call.method === "PATCH")).toBe(false)
      expect(text()).toContain("Новых адресов нет, письма не отправлены.")
    })

    it("a hundred guests go in parts, and a refusal is said in words", async () => {
      answer = () => ({ body: { success: true, data: { sent: 25, refused: 0, failed: 0, noEmail: 0 } } })
      await render(InviteDialog as never, props({ waiting: Array.from({ length: 60 }, (_, index) => `g${index}`) }))
      await press("Отправить: 60")
      expect(calls.map((call) => (call.body!.participantIds as string[]).length)).toEqual([25, 25, 10])

      answer = () => ({ status: 422, body: { code: "UNFILLED_FIELDS", fields: ["promo"] } })
      await act(async () => root.unmount())
      root = createRoot(container)
      await render(InviteDialog as never, props())
      await press("Отправить: 2")
      expect(text()).toContain("{{promo}}")
    })
  })

  describe("the report", () => {
    const row = { id: "e1", name: "Marked", startDate: "2026-12-10T15:00:00Z", invited: 10, notInvited: 0, signedUp: 8, attended: 6 as number | null, maxParticipants: null, budget: 0, cost: 300, revenue: 1500 }
    it("shows a dash and says why, where nobody was marked and no money is written", async () => {
      answer = () => ({ body: { success: true, data: { period: 365, totals: { held: 1, invited: 0, signedUp: 3, attended: 0, attendancePercent: null, unmarked: 1, cost: 0, revenue: 0, withoutMoney: 1 }, upcoming: [], held: [{ ...row, attended: null, cost: 0, revenue: 0 }] } } })
      await render(EventsReportPanel as never)
      expect(document.querySelector('[data-testid="report-attended"]')?.textContent).toContain("—")
      expect(document.querySelector('[data-testid="report-money"]')?.textContent).toContain("расходы и доход не заполнены")
      expect(text()).toContain("не отмечено")
      expect(text()).not.toMatch(/261|NaN|undefined/)
    })
    it("counts the period asked for", async () => {
      answer = () => ({ body: { success: true, data: { period: 90, totals: { held: 1, invited: 10, signedUp: 8, attended: 6, attendancePercent: 75, unmarked: 0, cost: 300, revenue: 1500, withoutMoney: 0 }, upcoming: [], held: [row] } } })
      await render(EventsReportPanel as never, {}, "az")
      await press("90 gün")
      expect(calls.at(-1)?.url).toBe("/api/v1/events/report?days=90")
      expect(document.querySelector('[data-testid="report-attended"]')?.textContent).toContain("yazılanların 75%-i")
      expect(document.querySelector('[data-testid="report-money"]')?.textContent?.replace(/\s/g, " ")).toContain("1 200")
    })
  })

  describe("the form", () => {
    it("sends the instant the person sees, no limit as null, and a whole address", async () => {
      const onSaved = vi.fn()
      await render(EventForm as never, { open: true, onOpenChange: vi.fn(), onSaved })
      await type("#event-name", "День открытых дверей")
      await press("Место и время")
      await type("#event-start", "2027-01-20T19:00")
      await press("Бюджет и теги")
      await press("Создать")
      const { body } = calls.find((call) => call.method === "POST")!
      expect(body).toMatchObject({ name: "День открытых дверей", startDate: new Date("2027-01-20T19:00").toISOString(), endDate: null, maxParticipants: null, budget: 0 })
      expect(onSaved).toHaveBeenCalledOnce()
    })
    it("leads back to what is missing and words the server's refusal", async () => {
      await render(EventForm as never, { open: true, onOpenChange: vi.fn(), onSaved: vi.fn() })
      await press("Бюджет и теги")
      await press("Создать")
      expect(text()).toContain("Напишите название мероприятия.")
      expect(calls).toEqual([])
      await type("#event-name", "X")
      await press("Место и время")
      await type("#event-start", "2027-01-20T19:00")
      await press("Бюджет и теги")
      answer = () => ({ status: 400, body: { error: "The event ends before it starts", code: "END_BEFORE_START" } })
      await press("Создать")
      expect(text()).toContain("Окончание раньше начала.")
      expect(document.querySelector("#event-end")).toBeTruthy()
    })
  })

  describe("the event's page", () => {
    const guest = { id: "g1", name: "Aynur", email: "aynur@x.az", phone: null, role: "attendee", status: "invited", inviteStatus: "not_sent", invitedAt: null, registeredAt: "2026-12-20T10:00:00Z", contactId: null, leadId: "l1" }
    const card = {
      id: "e1", name: "День открытых дверей", description: null, type: "conference", status: "planned", startDate: "2099-01-20T15:00:00Z", endDate: null, location: "Nizami 10", isOnline: false, meetingUrl: null,
      budget: 0, expectedRevenue: 0, actualCost: 0, actualRevenue: 0, maxParticipants: 50, registeredCount: 1, attendedCount: 0, tags: [], createdAt: "2026-12-20T10:00:00Z", takesRegistrations: true,
      invitation: { mailReady: true, fromName: "Studiya", fromEmail: "salam@studiya.az", subject: "Приглашение" },
      participants: [guest, { ...guest, id: "g2", name: "Orxan", email: "orxan@x.az", status: "registered", leadId: null, contactId: "c1" }],
    }
    const openGuests = async () => {
      const tab = [...document.querySelectorAll('[role="tab"]')].at(-1) as HTMLElement
      await act(async () => { tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); tab.click() })
      await settle()
    }

    it("a manager invites and confirms; the guest's card is one press away; nobody marked — no percentage", async () => {
      let left = 1
      answer = (call) => call.url.endsWith("/confirm-all") ? { body: { success: true, data: { confirmed: 1, emailed: 1, remaining: left-- } } } : { body: { success: true, data: card } }
      await render(EventDetailPage as never)
      expect(text()).not.toContain("0%")
      expect(button("Удалить")).toBeUndefined()
      await openGuests()
      expect(document.querySelector('a[href="/leads/l1"]')).toBeTruthy()
      expect(document.querySelector('a[href="/contacts/c1"]')).toBeTruthy()
      expect(text()).toContain("ещё без приглашения: 1")

      await press("Подтвердить записавшихся: 1")
      expect(calls.some((call) => call.url.endsWith("/confirm-all"))).toBe(false)
      await act(async () => ([...document.querySelectorAll('[role="dialog"] button')].at(-1) as HTMLElement).click())
      await settle()
      // Asked again while somebody was left.
      expect(calls.filter((call) => call.url.endsWith("/confirm-all"))).toHaveLength(2)
      expect(text()).toContain("Подтверждено: 2. Писем ушло: 2.")
    })

    it("a salesperson reads the list and gets no buttons the server would refuse", async () => {
      session.role = "sales"
      answer = () => ({ body: { success: true, data: card } })
      await render(EventDetailPage as never)
      await openGuests()
      expect(text()).toContain("Aynur")
      for (const name of ["Редактировать", "Удалить", "Добавить гостя", "Отправить приглашения", "Подтвердить", "Пригласить"]) expect(button(name)).toBeUndefined()
      expect([...document.querySelectorAll("table select")].every((select) => (select as HTMLSelectElement).disabled)).toBe(true)
    })
  })

  describe("the guest's page", () => {
    const event = { name: "Açıq qapı günü", description: null, type: "conference", startDate: "2099-01-20T15:00:00Z", endDate: "2099-01-20T17:00:00Z", location: "Nizami 10", isOnline: true, maxParticipants: 50, registeredCount: 12, tags: [], organizer: "Studiya", timezone: "Asia/Baku", canRegister: true, isFull: false }
    const fill = async () => {
      await type('input[type="text"]', "Rauf Quliyev")
      await type('input[type="email"]', "rauf@x.az")
      await act(async () => (document.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
      await settle()
    }

    it("speaks one language, on the organizer's clock, and promises a letter only when it left", async () => {
      answer = (call) => call.method === "GET" ? { body: { success: true, data: event } } : { status: 201, body: { success: true, data: { id: "g1", emailed: false, meetingUrl: "https://meet.test/room" } } }
      await render(EventRegistrationPage as never, {}, "az")
      expect(text()).toContain("20 yanvar 2099, 19:00")
      expect(text()).toContain("Təşkilatçı: Studiya")
      expect(text()).not.toMatch(/Online|\bto\b|max|M01/)
      await fill()
      expect(text()).not.toContain("Poçtunuzu yoxlayın")
      expect(text()).toContain("təsdiq məktubunu indi göndərə bilmədik")
      expect(document.querySelector('a[href="https://meet.test/room"]')).toBeTruthy()
    })

    it("words a refusal instead of printing the server's English", async () => {
      answer = (call) => call.method === "GET" ? { body: { success: true, data: event } } : { status: 409, body: { error: "You are already registered for this event", code: "ALREADY_REGISTERED" } }
      await render(EventRegistrationPage as never, {}, "az")
      await fill()
      expect(text()).toContain("Siz bu tədbirə artıq yazılmısınız.")
      expect(text()).not.toContain("already registered")
    })
  })
})
