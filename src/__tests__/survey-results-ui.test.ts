// @vitest-environment jsdom
/**
 * The answers of a survey on real React, in Azerbaijani, with the network stubbed (owner 2026-12-24, the third screen of
 * docs/mockups/contact-lead-cards). Who is unhappy and who waits for a call is the server's word, proved in
 * marketing-surveys-postgres.test.ts and lib-survey-results.test.ts; here is what the page does with it.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TOUR_DEFINITIONS } from "@/lib/tour-definitions"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Json

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u1", role: "manager", organizationId: "o1", modules: { marketing: true } } } },
  router: { push: vi.fn() },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({ useRouter: () => stable.router, useParams: () => ({ id: "s1" }), usePathname: () => "/surveys/s1", useSearchParams: () => new URLSearchParams() }))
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
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {}, useTour: () => ({ startTour: vi.fn(), resetTour: vi.fn() }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/surveys/send-dialog", () => ({ SurveySendDialog: () => createElement("div", { "data-testid": "send-window" }) }))
vi.mock("@/components/surveys/analytics-dashboard", () => ({ SurveyAnalyticsDashboard: () => createElement("div", { "data-testid": "statistics" }) }))
vi.mock("@/components/surveys/triggers-panel", () => ({ SurveyTriggersPanel: () => createElement("div", { "data-testid": "triggers" }) }))
vi.mock("@/components/surveys/unsubscribes-panel", () => ({ SurveyUnsubscribesPanel: () => null }))
vi.mock("@/components/surveys/question-builder", () => ({ QuestionBuilder: () => null }))

import SurveyPage from "@/app/(dashboard)/surveys/[id]/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
const answer = (id: string, score: number, over: Json = {}): Json => ({ id, score, mood: score <= 6 ? "bad" : score >= 9 ? "good" : "mid", comment: `Rəy ${id}`, at: at(1), channel: "email", person: { id: `c-${id}`, name: `Ad ${id}`, phone: "+994 50 111 22 33", phones: ["+994 50 111 22 33"] }, ticket: null, call: null, answers: [], ...over })
const full = (): Json => ({
  survey: { id: "s1", name: "Dekabr sorğusu", type: "nps", status: "active", question: "Bizi tövsiyə edərdiniz?", min: 0, max: 10 }, total: 5, figure: { kind: "nps", value: -20, change: null }, moods: { good: 1, mid: 1, bad: 3 },
  scores: Array.from({ length: 11 }, (_, score) => ({ score, count: score === 3 ? 2 : [5, 8, 10].includes(score) ? 1 : 0, mood: score <= 6 ? "bad" : score >= 9 ? "good" : "mid" })),
  topics: [{ word: "müəllim", good: 1, bad: 1, total: 2, answers: ["a", "e"] }], sent: { invited: 10, answered: 4, byLink: 1, remind: 6 },
  answers: [answer("a", 3, { call: { state: "waiting" } }), answer("b", 5, { call: { state: "waiting" } }), answer("c", 3, { call: { state: "done", at: at(0), by: "Orxan" }, ticket: { id: "t1", number: "TK-1" } }), answer("d", 8, { person: { id: null, name: null, phone: null, phones: [] }, channel: "link", answers: [{ question: "Filial?", value: "yes" }] }), answer("e", 10)],
  setup: { questions: [], triggers: {} }, can: { call: true, tasks: true, edit: true },
})

describe("the answers of a survey", () => {
  let root: Root | null = null
  let host: HTMLDivElement
  let sent: Array<{ method: string; url: string; body: Json }> = []
  let data: Json | number
  let replies: Record<string, Array<{ status: number; body: Json }>> = {}

  const settle = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const el = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const press = async (id: string) => { const node = el(id); if (!node) throw new Error(`nothing to press: ${id}`); await act(async () => { node.click() }); await settle() }
  const shown = () => [...host.querySelectorAll<HTMLElement>('[data-testid^="survey-answer-"]')].map((card) => card.dataset.testid!.replace("survey-answer-", ""))
  const open = async () => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(createElement(SurveyPage)) }); await settle() }

  beforeEach(() => {
    sent = []; replies = {}; data = full()
    toast.success.mockReset(); toast.error.mockReset()
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const reply = (status: number, body: Json) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      if (init.method && init.method !== "GET") {
        sent.push({ method: init.method, url, body: JSON.parse(String(init.body)) })
        const next = replies[url]?.shift()
        return next ? reply(next.status, next.body) : reply(200, { success: true, data: {} })
      }
      if (url === "/api/v1/surveys/s1/results") return typeof data === "number" ? reply(data, { error: "x" }) : reply(200, { success: true, data })
      return reply(404, { error: "not stubbed" })
    }))
  })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; document.body.innerHTML = ""; vi.unstubAllGlobals() })

  it("begins with those who are unhappy and wait for a call, with one filled button", async () => {
    await open()
    const step = el("card-step")!
    expect(step.textContent).toContain("2 narazı müştəriyə hələ zəng edilməyib")
    expect(step.textContent).toContain("«Rəy a»")
    expect(step.textContent).toContain("Ad a, 3 bal")
    expect(host.querySelectorAll('[data-testid="survey-results"] [data-crm-button="default"]')).toHaveLength(1)
    expect(el("survey-mood")!.textContent).toContain("−20")
    for (const stop of TOUR_DEFINITIONS.surveyDetail.steps) expect(host.querySelector(`[data-tour-id="${stop.targetId}"]`), stop.targetId).not.toBeNull()
  })

  it("follows the call to its end on the page and moves on to the next one", async () => {
    await open()
    await press("card-step-go")
    expect(el("card-call")!.textContent).toContain("Ad a")
    await press("card-talked")
    await press("card-out-sorry")
    data = { ...full(), answers: full().answers.map((one: Json) => (one.id === "a" ? { ...one, call: { state: "done", at: at(0), by: null } } : one)) }
    await press("card-talk-save")
    expect(sent).toEqual([{ method: "POST", url: "/api/v1/activities", body: { type: "call", subject: "Üzr istədik", contactId: "c-a", relatedType: "contact", relatedId: "c-a" } }])
    expect(el("card-step")!.textContent).toContain("1 narazı müştəriyə")
    // From an answer the panel opens in that answer's own place.
    await press("survey-call-b")
    expect(el("survey-answer-b")).toBeNull()
    expect(el("card-call")!.textContent).toContain("Ad b")
  })

  it("a column and a word choose their answers; a second press or «all» brings the rest back", async () => {
    await open()
    await press("survey-score-3")
    expect(shown()).toEqual(["a", "c"])
    expect((el("survey-score-0") as HTMLButtonElement).disabled).toBe(true)
    await press("survey-topic-müəllim")
    expect(shown()).toEqual(["a", "e"])
    expect(el("survey-score-3")!.getAttribute("aria-pressed")).toBe("false")
    await press("survey-topic-müəllim")
    expect(shown()).toHaveLength(5)
    await press("survey-score-10")
    await press("survey-all")
    expect(shown()).toHaveLength(5)
  })

  it("offers each answer what can be done about it", async () => {
    await open()
    const links = (id: string) => [...el(`survey-answer-${id}`)!.querySelectorAll("a")].map((link) => link.getAttribute("href"))
    expect(el("survey-call-c")).toBeNull()
    expect(el("survey-answer-c")!.textContent).toContain("danışılıb")
    expect(links("c")).toEqual(["/contacts/c-c", "/tickets/t1"])
    // The happy are thanked from one's own WhatsApp; nothing is sent by the page.
    expect(links("e")[0]).toMatch(/^https:\/\/wa\.me\/994501112233\?text=Salam/)
    // Somebody who gave no name: nobody to call and no card to open.
    expect(el("survey-answer-d")!.textContent).toContain("Adını yazmayıb")
    expect(links("d")).toEqual([])
    expect(el("survey-answer-d")!.textContent).toContain("Filial?Bəli")
  })

  it("reminds only after a second press, part by part, and stops when nothing moves", async () => {
    replies["/api/v1/surveys/s1/remind"] = [{ status: 200, body: { success: true, data: { sent: 4, failed: 1, refused: 0, remaining: 1 } } }, { status: 200, body: { success: true, data: { sent: 0, failed: 0, refused: 0, remaining: 1 } } }]
    await open()
    await press("survey-remind")
    expect(sent).toEqual([])
    expect(el("survey-remind-ask")!.textContent).toContain("6 nəfərə göndərək?")
    await press("survey-remind-yes")
    expect(sent).toHaveLength(2)
    expect(toast.success).toHaveBeenCalledWith("Xatırlatma getdi: 4. Çatmadı: 1")
    replies["/api/v1/surveys/s1/remind"] = [{ status: 422, body: { code: "MAIL_NOT_CONNECTED" } }]
    await press("survey-remind"); await press("survey-remind-yes")
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("şirkətin poçtunu qoşun"))
  })

  it("a new survey asks to be sent and draws no empty charts", async () => {
    data = { ...full(), total: 0, figure: null, moods: { good: 0, mid: 0, bad: 0 }, topics: [], answers: [], sent: { invited: 0, answered: 0, byLink: 0, remind: 0 } }
    await open()
    expect(el("card-step")!.textContent).toContain("Hələ heç kim cavab verməyib")
    expect(el("card-scores")).toBeNull()
    await press("card-step-go")
    expect(el("send-window")).not.toBeNull()
  })

  it("shows its settings only to those who may change them, and says when nothing opened", async () => {
    await open()
    await press("card-extra-triggers")
    expect(el("triggers")).not.toBeNull()
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    data = { ...full(), setup: null, sent: { invited: 10, answered: 4, byLink: 1, remind: 0 }, can: { call: false, tasks: false, edit: false } }
    await open()
    for (const id of ["card-extra-triggers", "card-extra-questions", "survey-send", "survey-remind", "survey-call-a"]) expect(el(id), id).toBeNull()
    expect(el("card-extra-stats")).not.toBeNull()
    await act(async () => { root!.unmount() }); document.body.innerHTML = ""
    data = 404
    await open()
    expect(el("survey-failed")!.textContent).toContain("Sorğu tapılmadı")
  })
})
