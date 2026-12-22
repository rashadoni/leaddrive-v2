// @vitest-environment jsdom

/**
 * Step 2 of «Söhbət analitikası» as its people read it (owner 2026-12-20, «Шаг 2 плана»; mockup screens 2–4):
 * the checklist on the real call card, the real «Operatorlar» and «Keyfiyyət siyahısı» tabs, in the real
 * Azerbaijani catalogue — once as a supervisor and once as the operator, who must never be drawn a button the
 * server would refuse. The server is stood in at `fetch` with the shapes of src/lib/call-quality/store.ts and
 * checklist-store.ts; the routes themselves are checked on a real Postgres in
 * call-quality-checklist-postgres.test.ts.
 */
import { act, createElement, type ComponentProps, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "manager" } }, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))

import ConversationInsightsPage from "@/app/(dashboard)/voip/insights/page"
import { CallCard } from "@/components/call-quality/call-card"
import { ChecklistSettings } from "@/components/call-quality/checklist-settings"
import { PeopleBoard } from "@/components/call-quality/people-board"
import { READY_CHECKLIST } from "@/lib/call-quality/checklist"
import az from "../../messages/az.json"

const TURNS = [
  { speaker: "operator", text: "Salam, Nümunə Mebel, mən Aysel, buyurun." },
  { speaker: "customer", text: "Salam. Sifarişim iki həftədir gəlmir, bu nə münasibətdir?" },
  { speaker: "operator", text: "Üzr istəyirəm, haqlısınız. Sifarişin nömrəsini deyə bilərsiniz?" },
  { speaker: "customer", text: "On iki min dörd yüz. Neçənci dəfədir zəng edirəm!" },
  { speaker: "operator", text: "Sabah saat on ikiyə qədər özüm sizə zəng edəcəm." },
  { speaker: "customer", text: "Yaxşı, gözləyirəm." },
]
const answer = (id: string, readyKey: string | null, value: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, questionId: readyKey ? `ready:${readyKey}` : id, readyKey, text: "", from: "said", answer: value, aiAnswer: value,
  quote: null, turnIndex: null, measure: null, changed: null, dispute: null, ...over,
})
const ANSWERS = [
  answer("a-greeting", "greeting", "yes", { quote: "Salam, Nümunə Mebel, mən Aysel", turnIndex: 0 }),
  answer("a-interrupt", "no_interrupting", "no", { from: "measured", measure: 6 }),
  answer("a-empathy", "empathy", "yes", { quote: "Üzr istəyirəm, haqlısınız.", turnIndex: 2 }),
  answer("a-hold", "hold_warning", "na"),
  answer("a-farewell", "farewell", "unknown"),
  answer("a-own", null, "no", { text: "Çatdırılma tarixini dedi" }),
  answer("a-step", "next_step", "yes", { aiAnswer: "no", changed: { at: "2026-12-21T09:00:00.000Z", by: "Rəhbər Nərgiz" } }),
]
const CHECKLIST = { answers: ANSWERS, yes: 3, no: 2, reviewed: null, mayChange: true, mayDispute: false }
const CARD = {
  id: "c-aysel", direction: "inbound", callMode: "human", customer: "Elçin Məmmədov", contactId: null, operator: "Aysel Həsənova", durationSeconds: 240,
  at: "2026-12-21T07:42:00.000Z", hasRecording: false, summary: null, topics: [], state: "analysed", timings: null,
  moodStart: -1, moodEnd: 0, moodWorst: -2, outcome: "next_step",
  result: {
    version: 1, turns: 6, moods: [{ turn: 1, mood: -1 }, { turn: 3, mood: -2 }, { turn: 5, mood: 0 }], turningPoints: [], good: [],
    measured: { customerWords: 20, operatorWords: 25, operatorShare: 56, customerTurns: 3, operatorTurns: 3, longestOperatorWords: 9 },
    hadRequest: true, confidence: "high",
  },
  transcriptChanged: false, turns: TURNS, signals: [], mayReview: true, checklist: CHECKLIST, example: false, mine: false,
}
const asOperator = (card: typeof CARD, answers = ANSWERS) => ({ ...card, mayReview: false, mine: true, checklist: { ...card.checklist, answers, mayChange: false, mayDispute: true } })

const row = (key: string, name: string | null, over: Record<string, unknown> = {}) => ({
  key, name, calls: 7, checkedCalls: 6, yes: 27, no: 1, share: 96, enough: true, difficultShare: 86, leftUpsetShare: 14, saved: 2, abusive: 0,
  interruptionsPerCall: 0.9, disputes: { open: 0, accepted: 0, declined: 0 }, ...over,
})
const stat = (readyKey: string | null, over: Record<string, unknown> = {}) => ({ questionId: readyKey ? `ready:${readyKey}` : "q_own", readyKey, text: "Çatdırılma tarixini dedi", yes: 5, no: 0, share: 100, teamShare: 50, ...over })
const PEOPLE = {
  days: 30, whole: true, mine: null, capped: false,
  rows: [
    row("u-aysel", "Aysel Həsənova", { abusive: 1 }),
    row("u-rauf", "Rauf Qasımov", { calls: 5, checkedCalls: 5, yes: 10, no: 20, share: 33, difficultShare: 100, leftUpsetShare: 0, saved: 0, interruptionsPerCall: 3.5, disputes: { open: 1, accepted: 1, declined: 0 } }),
    row("ai", null, { calls: 1, checkedCalls: 1, yes: 2, no: 0, share: null, enough: false, difficultShare: 0, leftUpsetShare: 0, saved: 0, interruptionsPerCall: null }),
    row("unknown", null, { calls: 1, checkedCalls: 0, yes: 0, no: 0, share: null, enough: false, difficultShare: 0, leftUpsetShare: 0, saved: 0, interruptionsPerCall: null }),
  ],
  // The team's line as the server sends it: what the table shows of it, and no counts beside.
  team: { calls: 14, share: 67, enough: true, difficultShare: 79, leftUpsetShare: 7, saved: 2, interruptionsPerCall: 1.2 } as { calls: number; share: number | null; enough: boolean; difficultShare: number; leftUpsetShare: number; saved: number; interruptionsPerCall: number | null } | null,
  examples: [] as Array<{ callId: string; operator: string | null; ai: boolean; at: string }>,
  disputesOpen: 1,
  cards: {
    "u-aysel": { key: "u-aysel", strengths: [stat("next_step")], workOn: [], signals: [], interruptions: null, ownCall: { callId: "c-aysel-1", no: 1, at: Date.parse("2026-12-19T08:00:00.000Z") }, examples: [] },
    "u-rauf": {
      key: "u-rauf",
      strengths: [stat("greeting", { teamShare: 100 })],
      workOn: [stat("next_step", { yes: 0, no: 5, share: 0 }), stat(null, { yes: 1, no: 4, share: 20, teamShare: null })],
      signals: [{ kind: "rude_language", calls: 2 }],
      interruptions: { own: 3.5, team: 1.2 },
      ownCall: { callId: "c-rauf-3", no: 4, at: Date.parse("2026-12-18T08:00:00.000Z") },
      examples: [{ callId: "c-aysel-2", operator: "Aysel Həsənova", ai: false, at: "2026-12-17T08:00:00.000Z" }, { callId: "c-ai-1", operator: null, ai: true, at: "2026-12-16T08:00:00.000Z" }],
    },
    ai: { key: "ai", strengths: [], workOn: [], signals: [], interruptions: null, ownCall: null, examples: [] },
    unknown: { key: "unknown", strengths: [], workOn: [], signals: [], interruptions: null, ownCall: null, examples: [] },
  },
  disputes: [{ answerId: "a-9", callId: "c-rauf-3", operator: "Rauf Qasımov", readyKey: "next_step", text: "", note: "Addımı demişdim.", status: "open", reply: null, at: "2026-12-20T08:00:00.000Z" }],
}
const OWN_PEOPLE = {
  ...PEOPLE, whole: false, mine: "u-rauf", rows: [PEOPLE.rows[1]], cards: { "u-rauf": PEOPLE.cards["u-rauf"] },
  disputes: [{ ...PEOPLE.disputes[0], status: "accepted", reply: "Yazıya qulaq asdım, haqlısınız." }],
}

const LIST = { questions: READY_CHECKLIST, own: false, max: 12, mayEdit: true, agreement: { calls: 1, answers: 6, same: 5, share: null } }

type Reply = { status?: number; body: unknown }

describe("«Söhbət analitikası», step 2", () => {
  let container: HTMLDivElement
  let root: Root
  let requests: Array<{ url: string; method: string; body: unknown }>

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    requests = []
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    window.history.replaceState(null, "", "/voip/insights")
    window.sessionStorage.clear()
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve() })
  const byTest = (id: string, within: ParentNode = container) => within.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
  const words = (id: string) => (byTest(id)?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ")
  const button = (name: string, within: ParentNode = container) =>
    [...within.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name) as HTMLButtonElement | undefined
  const click = (element: Element | undefined | null) => act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })) })
  const type = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
  const sent = (method: string) => requests.filter((request) => request.method === method)

  function serve(reply: (url: string, method: string, body: unknown) => Reply | Promise<Reply>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      requests.push({ url, method, body })
      const answered = await reply(url, method, body)
      const status = answered.status ?? 200
      return { ok: status >= 200 && status < 300, status, json: async () => answered.body }
    }))
  }
  async function render(node: ReactNode) {
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, children: node } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }

  describe("the checklist on a call's card", () => {
    it("shows every question with its answer and what the answer stands on", async () => {
      serve(() => ({ body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      const block = words("card-checklist")
      expect(block).toContain("Keyfiyyət siyahısı")
      // «Yes» of what could be answered: neither «no occasion» nor «no answer» is in the count.
      expect(words("card-checklist-score")).toBe("3 / 5")
      // What «3 / 5» means, said in words, and how all the answers split.
      expect(words("card-checklist-split")).toContain("Cavablanmış 5 sualdan «Bəli» — 3")
      expect(words("card-checklist-split")).toContain("Bəli 3")
      expect(words("card-checklist-split")).toContain("Xeyr 2")

      expect(words("answer-ready:greeting")).toContain("Salamlaşdı və özünü təqdim etdi")
      expect(words("answer-ready:greeting")).toContain("Bəli")
      expect(words("answer-ready:greeting")).toContain("replika 1")
      expect(words("answer-ready:greeting")).toContain("«Salam, Nümunə Mebel, mən Aysel»")
      // Measured, not judged: its number instead of a quote.
      expect(words("answer-ready:no_interrupting")).toContain("ölçülür")
      expect(words("answer-ready:no_interrupting")).toContain("Ölçülüb: müştərinin sözünü 6 dəfə kəsib")
      expect(words("answer-ready:hold_warning")).toContain("Səbəb olmayıb")
      expect(words("answer-ready:hold_warning")).toContain("Söhbətdə buna səbəb olmayıb.")
      expect(words("answer-ready:farewell")).toContain("Cavab yoxdur")
      expect(words("answer-ready:farewell")).toContain("AI cavab üçün söz tapmadı. Rəhbər cavablaya bilər.")
      // A question the company wrote is shown as it was written.
      expect(words("answer-a-own")).toContain("Çatdırılma tarixini dedi")
      expect(words("answer-a-own")).toContain("Söhbətdə tapılmadı.")
      // A supervisor's answer says whose it is, and what the AI had said.
      expect(words("answer-ready:next_step-changed")).toBe("Rəhbər Nərgiz dəyişib")
      expect(words("answer-ready:next_step")).toContain("AI-nin cavabı belə idi: Xeyr")
      expect(words("answer-ready:next_step")).toContain("Sitat yoxdur: bu cavabı rəhbər qoyub.")
      expect(block).toContain("Operator bu cavabları görür və razılaşmaya bilər.")
      expect(block).toContain("Dəyişmədiyiniz cavablar təsdiqlənmiş sayılır.")
    })

    it("has no checklist block for a call that was analysed without one", async () => {
      serve(() => ({ body: { success: true, data: { ...CARD, checklist: null } } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      expect(byTest("call-card")).not.toBeNull()
      expect(byTest("card-checklist")).toBeNull()
    })

    it("lets a supervisor change an answer and reads the call again without blanking the card", async () => {
      let changed = false
      let release: (() => void) | null = null
      serve(async (_url, method) => {
        if (method === "POST") {
          changed = true
          return { body: { success: true, data: { id: "a-farewell" } } }
        }
        if (changed) await new Promise<void>((resolve) => { release = resolve })
        const answers = changed ? ANSWERS.map((item) => (item.id === "a-farewell" ? { ...item, answer: "yes", changed: { at: "2026-12-21T10:00:00.000Z", by: "Rəhbər Nərgiz" } } : item)) : ANSWERS
        return { body: { success: true, data: { ...CARD, checklist: { ...CHECKLIST, answers, yes: changed ? 4 : 3 } } } }
      })
      await render(createElement(CallCard, { callId: "c-aysel" }))
      await click(byTest("answer-ready:farewell-change"))
      const panel = byTest("answer-ready:farewell-change-panel")!
      expect([...panel.querySelectorAll("button")].map((item) => item.textContent?.trim())).toEqual(["Bəli", "Xeyr", "Səbəb olmayıb", "Ləğv et"])
      await click(button("Bəli", panel))
      expect(sent("POST")).toEqual([{ url: "/api/v1/conversation-insights/answers/a-farewell", method: "POST", body: { action: "change", answer: "yes" } }])
      // The new read is on its way: the card and its list are still on screen, not a spinner.
      expect(byTest("card-checklist")).not.toBeNull()
      expect(byTest("card-transcript")).not.toBeNull()
      await act(async () => release?.())
      await settle()
      expect(words("card-checklist-score")).toBe("4 / 6")
      expect(words("answer-ready:farewell-changed")).toBe("Rəhbər Nərgiz dəyişib")
      // One changed answer is not «I went through the list»: that stays to be said.
      expect(byTest("card-checklist-reviewed")).not.toBeNull()
      expect(byTest("answer-ready:farewell-change-panel")).toBeNull()
    })

    it("offers «no answer» only to give the AI's own «no answer» back", async () => {
      const answers = ANSWERS.map((item) => (item.id === "a-farewell" ? { ...item, answer: "no", changed: { at: "2026-12-21T10:00:00.000Z", by: "Rəhbər Nərgiz" } } : item))
      serve((_url, method) => (method === "POST" ? { body: { success: true, data: {} } } : { body: { success: true, data: { ...CARD, checklist: { ...CHECKLIST, answers } } } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      // The AI had answered «yes» here: a person chooses among the three.
      await click(byTest("answer-ready:greeting-change"))
      expect([...byTest("answer-ready:greeting-change-panel")!.querySelectorAll('[data-testid^="answer-a-greeting-set-"]')].map((item) => item.textContent?.trim())).toEqual(["Bəli", "Xeyr", "Səbəb olmayıb"])
      // The AI had found no words here and a supervisor answered: the mis-click can be undone.
      await click(byTest("answer-ready:farewell-change"))
      const panel = byTest("answer-ready:farewell-change-panel")!
      expect([...panel.querySelectorAll('[data-testid^="answer-a-farewell-set-"]')].map((item) => item.textContent?.trim())).toEqual(["Bəli", "Xeyr", "Səbəb olmayıb", "Cavab yoxdur"])
      await click(button("Cavab yoxdur", panel))
      expect(sent("POST")[0].body).toEqual({ action: "change", answer: "unknown" })
    })

    it("shows the latest of two reads, whichever arrives last", async () => {
      // Two answers changed one after the other; the read after the first change arrives after the read after the second.
      const state = { farewell: "unknown", own: "no" }
      const held: Array<() => void> = []
      serve(async (url, method, body) => {
        if (method === "POST") {
          if (url.endsWith("/a-farewell")) state.farewell = (body as { answer: string }).answer
          else state.own = (body as { answer: string }).answer
          return { body: { success: true, data: {} } }
        }
        // What this read saw of the database, answered when the test lets it go.
        const seen = { ...state }
        if (requests.filter((request) => request.method === "GET").length > 1) await new Promise<void>((resolve) => { held.push(resolve) })
        const answers = ANSWERS.map((item) => (item.id === "a-farewell" ? { ...item, answer: seen.farewell } : item.id === "a-own" ? { ...item, answer: seen.own } : item))
        return { body: { success: true, data: { ...CARD, checklist: { ...CHECKLIST, answers } } } }
      })
      await render(createElement(CallCard, { callId: "c-aysel" }))
      await click(byTest("answer-ready:farewell-change"))
      await click(button("Bəli", byTest("answer-ready:farewell-change-panel")!))
      await settle()
      await click(byTest("answer-a-own-change"))
      await click(button("Bəli", byTest("answer-a-own-change-panel")!))
      await settle()
      expect(held).toHaveLength(2)
      // The later read first, then the earlier one — which knows only of the first change.
      await act(async () => held[1]())
      await settle()
      await act(async () => held[0]())
      await settle()
      expect(byTest("answer-ready:farewell")!.getAttribute("data-answer")).toBe("yes")
      expect(byTest("answer-a-own")!.getAttribute("data-answer")).toBe("yes")
    })

    it("reads the call again and says so when somebody else changed the answer meanwhile", async () => {
      let moved = false
      serve((_url, method) => {
        if (method === "POST") {
          moved = true
          return { status: 409, body: { error: "The answer was changed meanwhile", code: "ANSWER_MOVED" } }
        }
        const answers = moved ? ANSWERS.map((item) => (item.id === "a-farewell" ? { ...item, answer: "na", changed: { at: "2026-12-21T10:00:00.000Z", by: "Başqa Rəhbər" } } : item)) : ANSWERS
        return { body: { success: true, data: { ...CARD, checklist: { ...CHECKLIST, answers } } } }
      })
      await render(createElement(CallCard, { callId: "c-aysel" }))
      await click(byTest("answer-ready:farewell-change"))
      await click(button("Bəli", byTest("answer-ready:farewell-change-panel")!))
      await settle()
      expect(words("answer-ready:farewell-moved")).toBe("Cavab bu arada dəyişib. Yenidən baxın.")
      // What stands now is on screen, with whose answer it is.
      expect(byTest("answer-ready:farewell")!.getAttribute("data-answer")).toBe("na")
      expect(words("answer-ready:farewell-changed")).toBe("Başqa Rəhbər dəyişib")
      expect(byTest("answer-ready:farewell-change-panel")).toBeNull()
    })

    it("says nothing about an operator who may disagree under the AI operator's call", async () => {
      serve(() => ({ body: { success: true, data: { ...CARD, callMode: "ai", operator: null } } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      expect(byTest("card-checklist")).not.toBeNull()
      expect(words("card-checklist")).not.toContain("Operator bu cavabları görür və razılaşmaya bilər.")
    })

    it("says so when a change was not saved, and keeps the choice open", async () => {
      serve((_url, method) => (method === "POST" ? { status: 500, body: { error: "x" } } : { body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      await click(byTest("answer-ready:farewell-change"))
      await click(button("Xeyr", byTest("answer-ready:farewell-change-panel")!))
      expect(words("answer-ready:farewell")).toContain("Yadda saxlamaq alınmadı")
      expect(byTest("answer-ready:farewell-change-panel")).not.toBeNull()
      expect(sent("GET")).toHaveLength(1)
    })

    it("marks the list as checked — and takes it back", async () => {
      let reviewed = false
      serve((_url, method, body) => {
        if (method === "POST") reviewed = (body as { reviewed: boolean }).reviewed
        return { body: { success: true, data: { ...CARD, checklist: { ...CHECKLIST, reviewed: reviewed ? { at: "2026-12-21T10:00:00.000Z", by: "Rəhbər Nərgiz" } : null } } } }
      })
      await render(createElement(CallCard, { callId: "c-aysel" }))
      await click(byTest("card-checklist-reviewed"))
      await settle()
      expect(sent("POST")[0]).toEqual({ url: "/api/v1/conversation-insights/calls/c-aysel", method: "POST", body: { reviewed: true } })
      expect(words("card-checklist-review")).toContain("Yoxlayıb: Rəhbər Nərgiz")
      await click(button("Geri qaytar", byTest("card-checklist-review")!))
      await settle()
      expect(sent("POST")[1].body).toEqual({ reviewed: false })
      expect(byTest("card-checklist-reviewed")).not.toBeNull()
    })

    it("draws the operator no button a supervisor has, and lets them disagree once in their own words", async () => {
      let disputed = false
      serve((_url, method) => {
        if (method === "POST") disputed = true
        const answers = disputed ? ANSWERS.map((item) => (item.id === "a-own" ? { ...item, dispute: { status: "open", note: "Tarixi demişdim, yazıda yoxdur.", reply: null, at: "2026-12-21T10:00:00.000Z" } } : item)) : ANSWERS
        return { body: { success: true, data: asOperator(CARD, answers) } }
      })
      await render(createElement(CallCard, { callId: "c-aysel" }))
      expect(container.querySelectorAll('[data-testid$="-change"]')).toHaveLength(0)
      expect(byTest("card-checklist-reviewed")).toBeNull()
      expect(byTest("card-example-toggle")).toBeNull()
      expect(words("card-checklist")).toContain("Rəhbəriniz bu cavabları görür. Səhv olanı varsa, deyin — «Razı deyiləm».")

      await click(byTest("answer-a-own-disagree"))
      const panel = byTest("answer-a-own-dispute-panel")!
      const send = byTest("answer-a-own-dispute-send") as HTMLButtonElement
      expect(send.disabled).toBe(true)
      await type(panel.querySelector("textarea")!, "  Tarixi demişdim, yazıda yoxdur. ")
      expect(send.disabled).toBe(false)
      await click(send)
      await settle()
      expect(sent("POST")).toEqual([{ url: "/api/v1/conversation-insights/answers/a-own", method: "POST", body: { action: "dispute", note: "Tarixi demişdim, yazıda yoxdur." } }])
      expect(words("answer-a-own-dispute")).toContain("Siz razılaşmamısınız")
      expect(words("answer-a-own-dispute")).toContain("qərar gözləyir")
      expect(words("answer-a-own-dispute")).toContain("«Tarixi demişdim, yazıda yoxdur.»")
      // Once: the answer that was disputed offers it no more; the others still do.
      expect(byTest("answer-a-own-disagree")).toBeNull()
      expect(byTest("answer-ready:greeting-disagree")).not.toBeNull()
      // The operator does not decide their own disagreement.
      expect(byTest("answer-a-own-decide")).toBeNull()
    })

    it("lets a supervisor accept a disagreement by naming another answer, or decline it", async () => {
      const disputed = ANSWERS.map((item) => (item.id === "a-own" ? { ...item, dispute: { status: "open", note: "Tarixi demişdim.", reply: null, at: "2026-12-21T10:00:00.000Z" } } : item))
      serve(() => ({ body: { success: true, data: { ...CARD, checklist: { ...CHECKLIST, answers: disputed } } } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      expect(words("answer-a-own-dispute")).toContain("Operator razı deyil")
      // While it waits it is decided, for or against — there is no «Dəyiş» to walk around it. The others have theirs.
      expect(byTest("answer-a-own-change")).toBeNull()
      expect(byTest("answer-ready:greeting-change")).not.toBeNull()
      await click(byTest("answer-a-own-decide"))
      const panel = byTest("answer-a-own-decide-panel")!
      // Accepting names another answer: the one that stands is not offered.
      expect([...panel.querySelectorAll('[data-testid^="answer-a-own-set-"]')].map((item) => item.textContent?.trim())).toEqual(["Bəli", "Səbəb olmayıb"])
      await type(panel.querySelector("input")!, "Yazıya qulaq asdım.")
      await click(button("Bəli", panel))
      await settle()
      expect(sent("POST")[0].body).toEqual({ action: "decide", accept: true, answer: "yes", reply: "Yazıya qulaq asdım." })

      await click(byTest("answer-a-own-decide"))
      await click(byTest("answer-a-own-decline"))
      await settle()
      expect(sent("POST")[1].body).toEqual({ action: "decide", accept: false, reply: null })
    })

    it("keeps a call as an example for the team, and shows a visitor that it is one", async () => {
      serve((_url, method) => (method === "POST" ? { body: { success: true, data: {} } } : { body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      expect(byTest("card-example")).toBeNull()
      await click(button("Nümunə kimi saxla"))
      expect(sent("POST")[0]).toEqual({ url: "/api/v1/conversation-insights/calls/c-aysel", method: "POST", body: { example: true } })
      expect(words("card-example")).toBe("Nümunə zəng")
      await click(button("Nümunələrdən çıxar"))
      expect(sent("POST")[1].body).toEqual({ example: false })
      expect(byTest("card-example")).toBeNull()
    })

    it("shows a colleague's example without anything to press", async () => {
      serve(() => ({ body: { success: true, data: { ...CARD, example: true, mayReview: false, mine: false, checklist: { ...CHECKLIST, mayChange: false, mayDispute: false } } } }))
      await render(createElement(CallCard, { callId: "c-aysel" }))
      expect(words("card-example")).toBe("Nümunə zəng")
      expect(byTest("card-example-toggle")).toBeNull()
      // «Bu nədir?» only explains; nothing on the list changes anything.
      expect(byTest("card-checklist")!.querySelectorAll('button:not([data-testid="explain-checklist-toggle"])')).toHaveLength(0)
    })
  })

  describe("operators next to their team", () => {
    it("shows a supervisor every line with the mark beside the team's, and no mark for too few calls", async () => {
      serve(() => ({ body: { success: true, data: PEOPLE } }))
      await render(createElement(PeopleBoard, { days: 30 }))
      expect(requests[0].url).toBe("/api/v1/conversation-insights/people?days=30")
      const aysel = words("people-row-u-aysel")
      expect(aysel).toContain("Aysel Həsənova")
      expect(aysel).toContain("96%")
      // Twenty-nine points above the team, thirty-four below it: the comparison the page is about.
      expect(aysel).toContain("+29")
      expect(aysel).toContain("86%")
      expect(aysel).toContain("0,9")
      expect(words("people-row-u-rauf")).toContain("33%")
      expect(words("people-row-u-rauf")).toContain("−34")
      // The AI operator is a line like any other; one call is not a mark.
      expect(words("people-row-ai")).toContain("AI operator")
      expect(words("people-row-ai")).toContain("zəng azdır")
      expect(words("people-row-ai")).not.toContain("%0")
      expect(words("people-row-unknown")).toContain("Operator göstərilməyib")
      expect(words("people-team")).toContain("Komanda üzrə")
      expect(words("people-team")).toContain("67%")
      expect(words("people-team")).toContain("1,2")
      expect(words("people-fair")).toContain("Müştərinin operatoru təhqir etdiyi zəng bala təsir etmir.")
      // Nobody is chosen for the supervisor: the card asks.
      expect(words("people-card-empty")).toContain("operator seçin")
    })

    it("says for the chosen operator what goes well, what to work on and which calls to hear", async () => {
      serve(() => ({ body: { success: true, data: PEOPLE } }))
      await render(createElement(PeopleBoard, { days: 30 }))
      await click(byTest("people-row-u-rauf"))
      const card = words("people-card")
      expect(card).toContain("Rauf Qasımov")
      expect(card).toContain("5 zəng · 30 gün")
      expect(words("people-strength-ready:greeting")).toBe("Salamlaşdı və özünü təqdim etdi100% · komanda 100%")
      expect(words("people-work-ready:next_step")).toBe("Konkret növbəti addım və ya vaxt dedi0% · 5 zəngdə edilməyib · komanda 50%")
      // The company's own question by its own words; no team number where the team has too few answers.
      expect(words("people-work-q_own")).toBe("Çatdırılma tarixini dedi20% · 4 zəngdə edilməyib")
      expect(words("people-card-interruptions")).toBe("Müştərinin sözünü kəsirzəng başına 3,5 · komanda 1,2")
      expect(words("people-card-signals")).toBe("Kobud ifadə · 2 zəng")
      expect(byTest("people-card-own-call")!.getAttribute("href")).toBe("/voip/insights/c-rauf-3")
      expect(card).toContain("4 sual yerinə yetirilməyib")
      expect(words("people-card-example-c-aysel-2")).toContain("Nümunə: Aysel Həsənova")
      expect(words("people-card-example-c-ai-1")).toContain("Nümunə: AI operator")
      expect(words("people-card-disputes")).toBe("Etirazlar: 2 · qəbul olunub: 1 · gözləyir: 1")

      await click(byTest("people-row-u-aysel"))
      expect(words("people-card")).toContain("1 zəngdə müştəri operatoru təhqir edib — bala daxil deyil.")
      await click(byTest("people-row-ai"))
      expect(words("people-card-few")).toBe("Bal üçün 5 yoxlanmış zəng lazımdır; hələ 1 var.")
    })

    it("puts the disagreements that wait for a decision in front of the supervisor", async () => {
      serve(() => ({ body: { success: true, data: PEOPLE } }))
      await render(createElement(PeopleBoard, { days: 30 }))
      const strip = words("people-disputes")
      expect(strip).toContain("Operatorların 1 etirazı qərarınızı gözləyir")
      // The heading counts all that wait, not only those the list has room for.
      serve(() => ({ body: { success: true, data: { ...PEOPLE, disputesOpen: 37 } } }))
      await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, children: createElement(PeopleBoard, { days: 7 }) } as ComponentProps<typeof NextIntlClientProvider>)))
      await settle()
      expect(words("people-disputes")).toContain("Operatorların 37 etirazı qərarınızı gözləyir")
      expect(strip).toContain("Rauf Qasımov · Konkret növbəti addım və ya vaxt dedi")
      expect(strip).toContain("«Addımı demişdim.»")
      expect(byTest("people-dispute-a-9")!.querySelector("a")!.getAttribute("href")).toBe("/voip/insights/c-rauf-3")
    })

    it("shows an operator their own line next to the team's, opened for them, and what became of their disagreements", async () => {
      serve(() => ({ body: { success: true, data: OWN_PEOPLE } }))
      await render(createElement(PeopleBoard, { days: 30 }))
      expect(container.querySelectorAll('[data-testid^="people-row-"]')).toHaveLength(1)
      expect(words("people-row-u-rauf")).toContain("siz")
      expect(words("people-table")).toContain("Sizin zəngləriniz komandanın zəngləri ilə yanaşı.")
      expect(words("people-team")).toContain("67%")
      // Their own card, without a click.
      expect(words("people-card")).toContain("Üzərində işləmək")
      const mine = words("people-disputes")
      expect(mine).toContain("Etirazlarınız")
      expect(mine).toContain("qəbul olunub")
      expect(mine).toContain("Rəhbərin cavabı: Yazıya qulaq asdım, haqlısınız.")
      // Their own disagreement is not named by an operator's name: it is theirs.
      expect(mine).not.toContain("Rauf Qasımov ·")
    })

    it("shows no team line where the server sent none, and the operator's own numbers without the team's beside them", async () => {
      const card = PEOPLE.cards["u-rauf"]
      const alone = {
        ...OWN_PEOPLE, team: null,
        cards: { "u-rauf": { ...card, strengths: card.strengths.map((item) => ({ ...item, teamShare: null })), workOn: card.workOn.map((item) => ({ ...item, teamShare: null })), interruptions: { own: 3.5, team: null } } },
      }
      serve(() => ({ body: { success: true, data: alone } }))
      await render(createElement(PeopleBoard, { days: 30 }))
      expect(byTest("people-team")).toBeNull()
      expect(words("people-team-small")).toBe("Komanda sətri ən azı üç operator olanda göstərilir.")
      // The mark with no «+» or «−» from a team, the question with no team number, the interruptions with their own.
      expect(words("people-row-u-rauf")).toContain("33%")
      expect(words("people-row-u-rauf")).not.toMatch(/[+−]\d/u)
      expect(words("people-work-ready:next_step")).toBe("Konkret növbəti addım və ya vaxt dedi0% · 5 zəngdə edilməyib")
      expect(words("people-card-interruptions")).toBe("Müştərinin sözünü kəsirzəng başına 3,5")
    })

    it("gives somebody with no call of their own the examples to hear", async () => {
      const newcomer = { ...PEOPLE, whole: false, mine: null, rows: [], cards: {}, disputes: [], disputesOpen: 0, examples: [{ callId: "c-aysel-2", operator: "Aysel Həsənova", ai: false, at: "2026-12-17T08:00:00.000Z" }] }
      serve(() => ({ body: { success: true, data: newcomer } }))
      await render(createElement(PeopleBoard, { days: 7 }))
      expect(byTest("people-empty")).toBeNull()
      expect(words("people-card-empty")).toContain("Bu dövrdə sizin heç bir zənginiz təhlil olunmayıb.")
      expect(words("people-card-empty")).toContain("Dinləmək üçün")
      expect(byTest("people-card-example-c-aysel-2")!.getAttribute("href")).toBe("/voip/insights/c-aysel-2")
      // The team is there to stand next to, even before the first call of one's own.
      expect(words("people-team")).toContain("67%")
    })

    it("says calmly when there is nothing to show, and offers to try again when the read failed", async () => {
      const empty = { ...PEOPLE, rows: [], cards: {}, disputes: [], disputesOpen: 0, team: { calls: 0, share: null, enough: false, difficultShare: 0, leftUpsetShare: 0, saved: 0, interruptionsPerCall: null } }
      let fail = false
      serve(() => (fail ? { status: 500, body: {} } : { body: { success: true, data: empty } }))
      await render(createElement(PeopleBoard, { days: 7 }))
      expect(words("people-empty")).toContain("Bu dövrdə təhlil olunmuş zəng yoxdur")
      fail = true
      await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, children: createElement(PeopleBoard, { days: 30 }) } as ComponentProps<typeof NextIntlClientProvider>)))
      await settle()
      expect(words("people-problem")).toContain("Yenidən cəhd et")
    })
  })

  describe("the company's own questions", () => {
    it("shows the ready list in the reader's language and saves the list a manager makes of it", async () => {
      serve((_url, method, body) => {
        if (method !== "PUT") return { body: { success: true, data: LIST } }
        const questions = (body as { questions: Array<{ readyKey?: string; text?: string }> }).questions.map((question, index) =>
          question.readyKey ? { id: `ready:${question.readyKey}`, text: "", readyKey: question.readyKey } : { id: `q_saved${index}`, text: question.text, readyKey: null })
        return { body: { success: true, data: { questions, own: true } } }
      })
      await render(createElement(ChecklistSettings))
      expect(words("checklist-ready-note")).toContain("Bu, hazır siyahıdır.")
      expect(words("checklist-question-0")).toContain("Salamlaşdı və özünü təqdim etdi")
      expect(words("checklist-question-0")).toContain("hazır sual")
      expect(words("checklist-question-2")).toContain("Müştərinin sözünü kəsmədi")
      expect(words("checklist-question-2")).toContain("ölçülür")
      const save = byTest("checklist-save") as HTMLButtonElement
      // Nothing changed: nothing to save.
      expect(save.disabled).toBe(true)

      // A question of the company's own, the last ready one removed, and the first two swapped.
      await click(byTest("checklist-add"))
      await type(byTest("checklist-question-7")!.querySelector("input")!, "Çatdırılma tarixini dedi")
      await click(byTest("checklist-remove-6"))
      await click(byTest("checklist-question-0")!.querySelector('[aria-label="Aşağı"]'))
      expect(words("checklist-state")).toBe("Hələ yadda saxlanmayıb")
      expect(save.disabled).toBe(false)
      expect(sent("PUT")).toHaveLength(0)

      await click(save)
      await settle()
      expect(sent("PUT")).toHaveLength(1)
      expect(sent("PUT")[0].url).toBe("/api/v1/conversation-insights/checklist")
      const saved = (sent("PUT")[0].body as { questions: Array<{ readyKey?: string; text?: string; id?: string }> }).questions
      expect(saved.map((question) => question.readyKey ?? question.text)).toEqual(["clarified", "greeting", "no_interrupting", "empathy", "hold_warning", "next_step", "Çatdırılma tarixini dedi"])
      // A new question is sent without an id: the server gives it one.
      expect(saved[6]).toEqual({ text: "Çatdırılma tarixini dedi" })
      expect(words("checklist-state")).toBe("Yadda saxlandı")
      expect(words("checklist-question-6")).toContain("sizin sual")
      expect(byTest("checklist-ready-note")).toBeNull()
      expect(byTest("checklist-restore")).not.toBeNull()
    })

    it("turns a ready question that is reworded into the company's own, starting from its words — but not the measured one", async () => {
      serve((_url, method) => (method === "PUT" ? { body: { success: true, data: { questions: [], own: true } } } : { body: { success: true, data: LIST } }))
      await render(createElement(ChecklistSettings))
      // The measured question is answered by the recording, not by its words: there is nothing to reword.
      expect(byTest("checklist-edit-2")).toBeNull()
      await click(byTest("checklist-edit-6"))
      const input = byTest("checklist-question-6")!.querySelector("input")!
      expect(input.value).toBe("Sağollaşdı")
      await type(input, "Sağollaşdı və təşəkkür etdi")
      await click(byTest("checklist-save"))
      const saved = (sent("PUT")[0].body as { questions: Array<Record<string, unknown>> }).questions
      expect(saved[6]).toEqual({ text: "Sağollaşdı və təşəkkür etdi" })
      expect(saved[0]).toEqual({ readyKey: "greeting" })
    })

    it("says under the question what the server refused, and loses nothing that was typed", async () => {
      serve((_url, method) => (method === "PUT"
        ? { status: 400, body: { error: "x", code: "CHECKLIST_TEXT_SHORT", index: 7 } }
        : { body: { success: true, data: LIST } }))
      await render(createElement(ChecklistSettings))
      await click(byTest("checklist-add"))
      await type(byTest("checklist-question-7")!.querySelector("input")!, "ab")
      await click(byTest("checklist-save"))
      await settle()
      expect(words("checklist-row-problem")).toBe("Sual çox qısadır — ən azı 3 işarə.")
      expect(byTest("checklist-question-7")!.querySelector("input")!.value).toBe("ab")
      expect(words("checklist-state")).toBe("Hələ yadda saxlanmayıb")
    })

    it("returns the ready list on request", async () => {
      let own = true
      serve((_url, method, body) => {
        if (method === "PUT") {
          own = (body as { questions: unknown }).questions !== null
          return { body: { success: true, data: { questions: READY_CHECKLIST, own } } }
        }
        return { body: { success: true, data: { ...LIST, own: true, questions: [{ id: "q_abc123def456", text: "Öz sualımız", readyKey: null }] } } }
      })
      await render(createElement(ChecklistSettings))
      expect(words("checklist-question-0")).toContain("Öz sualımız")
      // The ready questions that are not in the list are offered one press away.
      expect(byTest("checklist-add-greeting")).not.toBeNull()
      await click(byTest("checklist-restore"))
      await settle()
      expect(sent("PUT")[0].body).toEqual({ questions: null })
      expect(words("checklist-question-0")).toContain("Salamlaşdı və özünü təqdim etdi")
      expect(words("checklist-ready-note")).toContain("hazır siyahıdır")
    })

    it("shows how often the AI's answers stood — once enough of them were looked at", async () => {
      serve(() => ({ body: { success: true, data: LIST } }))
      await render(createElement(ChecklistSettings))
      expect(words("checklist-agreement")).toContain("Hələ yoxlanmış cavab: 6 / 20.")
      await act(async () => root.unmount())
      root = createRoot(container)
      serve(() => ({ body: { success: true, data: { ...LIST, agreement: { calls: 20, answers: 120, same: 104, share: 87 } } } }))
      await render(createElement(ChecklistSettings))
      expect(words("checklist-agreement")).toContain("87%")
      expect(words("checklist-agreement")).toContain("20 yoxlanmış zəng, 120 cavab")
    })

    it("lets an operator read the list their calls are checked by, with nothing to press", async () => {
      serve(() => ({ body: { success: true, data: { ...LIST, mayEdit: false, agreement: null } } }))
      await render(createElement(ChecklistSettings))
      expect(words("checklist-question-0")).toContain("Salamlaşdı və özünü təqdim etdi")
      expect(words("checklist-readonly")).toContain("Siyahını menecer və ya administrator yazır.")
      expect(byTest("checklist-settings")!.querySelectorAll("button")).toHaveLength(0)
      expect(byTest("checklist-agreement")).toBeNull()
      expect(words("checklist-rules")).toContain("AI təklif edir, qərarı insan verir.")
    })
  })

  describe("the page's tabs", () => {
    it("opens on the tab the address names and keeps the tab in the address", async () => {
      window.history.replaceState(null, "", "/voip/insights?view=people&days=30")
      serve((url) => (url.includes("/people") ? { body: { success: true, data: PEOPLE } } : { body: { success: true, data: LIST } }))
      await render(createElement(ConversationInsightsPage))
      expect(requests[0].url).toBe("/api/v1/conversation-insights/people?days=30")
      expect([...container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.replace(/Yeni$/, "").trim())).toEqual(["Diqqət tələb edənlər", "Operatorlar", "Bütün zənglər", "Keyfiyyət siyahısı", "Həftəlik hesabat"])
      expect(byTest("insights-tab-people")!.getAttribute("aria-selected")).toBe("true")

      await click(byTest("insights-tab-checklist"))
      await settle()
      expect(window.location.search).toBe("?days=30&view=checklist")
      expect(byTest("checklist-settings")).not.toBeNull()
      // The list is the company's, not a period's numbers: the period is not offered beside it.
      expect(button("Son 30 gün")!.closest("div")!.className).toContain("invisible")
    })

    it("keeps a list that was typed and not saved through a look at another tab, and says on the tab that it waits", async () => {
      window.history.replaceState(null, "", "/voip/insights?view=checklist")
      serve((url) => (url.includes("/people") ? { body: { success: true, data: PEOPLE } } : { body: { success: true, data: LIST } }))
      await render(createElement(ConversationInsightsPage))
      expect(byTest("insights-tab-unsaved")).toBeNull()
      await click(byTest("checklist-add"))
      await type(byTest("checklist-question-7")!.querySelector("input")!, "Çatdırılma tarixini dedi")
      expect(byTest("insights-tab-unsaved")).not.toBeNull()

      await click(byTest("insights-tab-people"))
      await settle()
      expect(byTest("people-board")).not.toBeNull()
      // Out of sight, and still marked on its tab.
      expect(byTest("checklist-settings")!.closest("[hidden]")).not.toBeNull()
      expect(words("insights-tab-checklist")).toContain("Hələ yadda saxlanmayıb")

      await click(byTest("insights-tab-checklist"))
      await settle()
      expect(byTest("checklist-settings")!.closest("[hidden]")).toBeNull()
      expect((byTest("checklist-question-7")!.querySelector("input") as HTMLInputElement).value).toBe("Çatdırılma tarixini dedi")
      // The list was read once: coming back did not read it again over what was typed.
      expect(requests.filter((request) => request.url.endsWith("/checklist"))).toHaveLength(1)
      expect(sent("PUT")).toHaveLength(0)
    })
  })
})
