// @vitest-environment jsdom

/**
 * «Опросы» as people see them: the client's form and the staff's window, the server stood in at `fetch` with the
 * shapes its routes give (checked on a real Postgres in marketing-surveys-postgres.test.ts).
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const session = vi.hoisted(() => ({ role: "manager" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", organizationId: "o1", role: session.role } }, status: "authenticated" }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
// jsdom has no layout, so a chart draws nothing: the bars' own data stands in for it.
vi.mock("recharts", async () => {
  const react = await import("react")
  const box = ({ children }: { children?: unknown }) => react.createElement("div", null, children as never)
  const none = () => null
  return {
    ResponsiveContainer: box, LineChart: box, PieChart: box, Pie: none, Cell: none, Line: none, Bar: none, XAxis: none, YAxis: none, CartesianGrid: none, Tooltip: none, Legend: none,
    BarChart: ({ data }: { data: Array<{ channel: string; count: number }> }) => react.createElement("ul", { "data-testid": "bars" }, data.map((row) => react.createElement("li", { key: row.channel }, `${row.channel}: ${row.count}`))),
  }
})

import SurveysPage from "@/app/(dashboard)/surveys/page"
import { SurveyForm } from "@/app/s/[slug]/survey-form"
import { SurveyAnalyticsDashboard } from "@/components/surveys/analytics-dashboard"
import { SurveySendDialog } from "@/components/surveys/send-dialog"
import { defaultQuestions, scoreRange, shownQuestions, shownThanks, surveySms } from "@/lib/surveys/survey-texts"
import { invitationToken, readInvitationToken, surveyLink } from "@/lib/surveys/invitations"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"

type Call = { url: string; body: Record<string, unknown> | null }
type Answer = { status?: number; body: unknown }

describe("the surveys' screens", () => {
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
    answer = () => ({ body: { success: true, data: {} } })
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const call = { url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null }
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

  const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)) })
  const render = async (component: ComponentType<never>, props: object = {}, locale: "ru" | "az" = "ru") => {
    await act(async () => root.render(createElement(NextIntlClientProvider, {
      locale, messages: locale === "ru" ? ru : az, timeZone: "Asia/Baku", children: createElement(component as ComponentType<object>, props),
    } as never)))
    await settle()
  }
  const text = () => (document.body.textContent ?? "").replace(/[\u00a0\u202f]/g, " ")
  const button = (name: string) => [...document.querySelectorAll("button")].find((one) => (one.textContent ?? "").trim() === name || (one.textContent ?? "").trim().startsWith(name))
  const press = async (name: string) => {
    const target = button(name)
    if (!target) throw new Error(`no button «${name}»: ${[...document.querySelectorAll("button")].map((one) => one.textContent).join(" | ")}`)
    await act(async () => target.click())
    await settle()
  }
  const set = async (selector: string, value: string) => {
    const field = document.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value)
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
    })
  }

  describe("the client's form", () => {
    const props = { slug: "sv_1", questions: shownQuestions("nps", [{ id: "score", type: "nps", label: "How likely are you to recommend us?" }], "az"), thankYouText: shownThanks("Thank you for your feedback!", "az") }

    it("a survey made in the English days speaks the client's language, and a personal link asks nothing about them", async () => {
      await render(SurveyForm as never, { ...props, invitation: "inv.signed" }, "az")
      expect(text()).toContain("Bizi dostunuza və ya həmkarınıza nə dərəcədə tövsiyə edərdiniz?")
      expect(text()).toContain("Qətiyyən yox")
      expect(text()).not.toMatch(/[Ll]ikely|Submit|optional|comment/)
      expect(document.querySelector('input[type="email"]')).toBeNull()
      await press("9")
      await press("Göndər")
      expect(calls[0]).toEqual({ url: "/api/v1/public/surveys/sv_1", body: { score: 9, invitation: "inv.signed", answers: { score: 9 } } })
      expect(text()).toBe("Rəyiniz üçün təşəkkür edirik!")
    })

    it("an empty answer is not sent; a closed survey is said in words", async () => {
      await render(SurveyForm as never, props, "az")
      await press("Göndər")
      expect(calls).toEqual([])
      expect(text()).toContain("Bal seçin və ya bir neçə söz yazın.")
      await press("0")
      answer = () => ({ status: 404, body: { error: "Survey not available", code: "NOT_AVAILABLE" } })
      await press("Göndər")
      expect(text()).toContain("Bu sorğu bağlıdır.")
      expect(text()).not.toContain("not available")
    })
  })

  it("the answers' chart names the channels in the reader's words", async () => {
    answer = () => ({ body: { success: true, data: {
      range: { days: 30, since: "2026-11-24T00:00:00Z" }, summary: { totalSent: 9, totalResponses: 5, responseRate: 55.6, nps: 40, avgScore: 8.2, promoters: 3, passives: 1, detractors: 1 },
      channels: [{ channel: "email", count: 4 }, { channel: "link", count: 1 }], trend: [], topWords: [],
    } } })
    await render(SurveyAnalyticsDashboard as never, { surveyId: "s1", orgId: "o1", surveyType: "nps" }, "az")
    expect([...document.querySelectorAll("[data-testid='bars'] li")].map((row) => row.textContent)).toEqual(["E-poçt: 4", "Ümumi link: 1"])
  })

  describe("the send window", () => {
    const props = (over: object = {}) => ({ surveyId: "s1", surveyName: "Довольны ли вы?", open: true, onOpenChange: vi.fn(), canConnectMail: true, onSent: vi.fn(), ...over })
    const preview = { willAsk: 30, asked: 4, answered: 2, refused: 1, mailReady: true, from: { name: "Studiya", email: "salam@studiya.az" } }

    it("says who gets it before the button is pressed, then sends in parts of one press", async () => {
      const parts = [{ sent: 24, failed: 1, refused: 0, remaining: 5 }, { sent: 5, failed: 0, refused: 0, remaining: 0 }]
      answer = (call) => {
        if (call.url.startsWith("/api/v1/segments")) return { body: { success: true, data: { segments: [{ id: "seg", name: "VIP" }] } } }
        if (call.body?.preview) return { body: { success: true, data: preview } }
        return { body: { success: true, data: { ...parts.shift(), skipped: { refused: 1, asked: 4, answered: 2 } } } }
      }
      await render(SurveySendDialog as never, props())
      expect((button("Отправить") as HTMLButtonElement).disabled).toBe(true)
      await set("select", "seg")
      await settle()
      expect(text()).toContain("Получат: 30")
      expect(text()).toContain("Спрашивали за последние 90 дней: 4.")
      expect(text()).toContain("Отказались от сообщений: 1.")
      await press("Отправить: 30")
      const sent = calls.filter((call) => call.body && !call.body.preview)
      expect(sent).toHaveLength(2)
      expect(sent[0].body).toMatchObject({ channel: "email", segmentId: "seg" })
      expect(sent[0].body!.batchId).toBeTruthy()
      expect(sent[1].body!.batchId).toBe(sent[0].body!.batchId)
      expect(text()).toContain("Приглашений отправлено: 29.")
      expect(text()).toContain("Не ушло: 1.")
    })

    it("without the company's mail offers to connect it instead of sending", async () => {
      answer = (call) => call.body?.preview ? { body: { success: true, data: { ...preview, mailReady: false, from: null } } } : { body: { success: true, data: { segments: [] } } }
      await render(SurveySendDialog as never, props())
      expect(text()).toContain("Сегментов пока нет.")
      await act(async () => (document.querySelector('input[value="all"]') as HTMLInputElement).click())
      await settle(10)
      expect(text()).toContain("Почта компании не подключена")
      expect(document.querySelector('a[href="/settings/smtp-settings"]')).toBeTruthy()
      expect((button("Отправить") as HTMLButtonElement).disabled).toBe(true)
    })
  })

  it("the list: a satisfaction survey shows its score and not an NPS; a salesperson gets no buttons to write", async () => {
    const survey = { id: "s1", name: "CSAT", description: null, type: "csat", status: "active", publicSlug: "sv_1", channels: [], totalResponses: 2, createdAt: "2026-12-20T10:00:00Z", stats: { total: 2, promoters: 0, detractors: 0, nps: null, avgScore: 4.5 } }
    answer = () => ({ body: { success: true, data: { surveys: [survey] } } })
    await render(SurveysPage as never)
    expect(text()).toContain("4,5 из 5")
    expect(text()).not.toContain("Порекомендуют")
    expect(button("Отправить приглашения")).toBeTruthy()
    expect(button("Удалить")).toBeUndefined()

    await act(async () => root.unmount())
    root = createRoot(container)
    session.role = "viewer"
    await render(SurveysPage as never)
    for (const name of ["Новый опрос", "Поставить на паузу", "Отправить приглашения", "Удалить"]) expect(button(name)).toBeUndefined()
  })
})

describe("the words and the link", () => {
  it("only the ready-made words are translated", () => {
    expect(shownQuestions("csat", [{ id: "a", type: "rating", label: "Наш кофе?", max: 5 }], "az")[0].label).toBe("Наш кофе?")
    expect(shownQuestions("ces", [], "ru")[0]).toMatchObject({ type: "rating", max: 7, label: "Насколько просто вам было с нами?" })
    expect(shownThanks("Дякую!", "az")).toBe("Дякую!")
    expect(defaultQuestions("custom", "ru")).toEqual([])
    expect([scoreRange("nps"), scoreRange("csat"), scoreRange("ces")]).toEqual([{ min: 0, max: 10 }, { min: 1, max: 5 }, { min: 1, max: 7 }])
    expect(surveySms("Довольны?", "https://a.test/s/x", "ru")).toBe("Довольны. Чтобы не получать опросы, ответьте STOP. https://a.test/s/x")
  })
  it("a link is read only as we signed it", () => {
    process.env.NEXTAUTH_SECRET ||= "surveys-ui-test-secret"
    const token = invitationToken("inv1")
    expect(readInvitationToken(token)).toBe("inv1")
    for (const bad of ["inv1", "inv1.", `inv2.${token.split(".")[1]}`, `${token}.x`, "", null]) expect(readInvitationToken(bad)).toBeNull()
    expect(surveyLink({ appUrl: "https://a.test/", slug: "sv_1", invitationId: "inv1", locale: "az" })).toBe(`https://a.test/s/sv_1?i=${token}&lang=az`)
    expect(surveyLink({ appUrl: "https://a.test", slug: "sv_1" })).toBe("https://a.test/s/sv_1")
  })
})
