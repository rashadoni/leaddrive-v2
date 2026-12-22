// @vitest-environment jsdom

/**
 * «Söhbət analitikası» as a supervisor reads it (owner 2026-12-20, mockup screens 1 and 2 — «Начать шаг 1»):
 * the real page, queue and call card in the real Azerbaijani catalogue. The server is stood in at `fetch`
 * with the shapes of src/lib/call-quality/store.ts; the routes themselves are checked on a real Postgres in
 * call-quality-postgres.test.ts.
 */
import { act, createElement, type ComponentProps, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
// The page reads its choice from the address; here the address is jsdom's own.
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "manager" } }, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))

import ConversationInsightsPage from "@/app/(dashboard)/voip/insights/page"
import { CallCard } from "@/components/call-quality/call-card"
import { QualityBoard } from "@/components/call-quality/quality-board"
import { noteOpened } from "@/components/call-quality/queue-walk"
import az from "../../messages/az.json"

const signal = (id: string, kind: string, over: Record<string, unknown> = {}) => ({
  id, kind, area: "customer", severity: "warning", speaker: "customer", quote: null, turnIndex: null, status: "open", ...over,
})
const COMPLAINT_SIGNALS = [
  signal("s-complaint", "complaint_intent", { severity: "critical", quote: "Mərkəzi Banka şikayət yazacam.", turnIndex: 5 }),
  signal("s-upset", "left_upset", { severity: "critical", quote: "Sağ olun, çox pis xidmətdir.", turnIndex: 7 }),
  signal("s-passes", "passes_responsibility", { area: "operator", speaker: "operator", quote: "bu bizim problemimiz deyil, filiala gedin.", turnIndex: 4 }),
  signal("s-none", "no_solution", { area: "operator", speaker: null }),
]
const BOARD = {
  days: 7,
  tiles: { readable: 14, analysed: 12, attention: 3, urgent: 1, leftUpset: 2, saved: 1, complaintIntent: 1, operatorConduct: 2 },
  calls: [
    { id: "c-complaint", direction: "inbound", callMode: "ai", customer: "Elçin Məmmədov", contactId: "ct-1", operator: null, durationSeconds: 245, at: "2026-12-20T07:42:00.000Z", summary: "Kart bloklanıb.", moodStart: -1, moodEnd: -2, signals: COMPLAINT_SIGNALS },
    { id: "c-leaving", direction: "outbound", callMode: "human", customer: "+994501112233", contactId: null, operator: "Aysel Həsənova", durationSeconds: 48, at: "2026-12-19T12:05:00.000Z", summary: null, moodStart: 0, moodEnd: -1, signals: [signal("s-leaving", "leaving_intent", { quote: "Əmanəti götürürəm.", turnIndex: 3 })] },
  ],
  more: false,
  trust: [
    { kind: "complaint_intent", confirmed: 11, dismissed: 1, share: 92 },
    { kind: "rude_language", confirmed: 1, dismissed: 1, share: null },
  ],
  mayReview: true,
}
const EMPTY_BOARD = { days: 7, tiles: { readable: 0, analysed: 0, attention: 0, urgent: 0, leftUpset: 0, saved: 0, complaintIntent: 0, operatorConduct: 0 }, calls: [], more: false, trust: [], mayReview: true }

const TURNS = [
  { speaker: "operator", text: "Salam, Nümunə Bank, sizə necə kömək edə bilərəm?" },
  { speaker: "customer", text: "Salam. Kartım yenə bloklanıb, pulumu çıxara bilmirəm." },
  { speaker: "operator", text: "Sistemdə heç nə görünmür, bir az gözləyin." },
  { speaker: "customer", text: "Üçüncü dəfədir zəng edirəm, hər dəfə eyni cavabı alıram!" },
  { speaker: "operator", text: "Mən sizə artıq dedim, bu bizim problemimiz deyil, filiala gedin." },
  { speaker: "customer", text: "Belə olmaz. Həll etməsəniz, Mərkəzi Banka şikayət yazacam." },
  { speaker: "operator", text: "Üzr istəyirəm. Sabah saat on ikiyə qədər özüm sizə zəng edəcəm." },
  { speaker: "customer", text: "Sağ olun, çox pis xidmətdir." },
]
const CARD = {
  id: "c-complaint", direction: "inbound", callMode: "ai", customer: "Elçin Məmmədov", contactId: "ct-1", operator: null, durationSeconds: 245,
  at: "2026-12-20T07:42:00.000Z", hasRecording: true, summary: "Müştərinin kartı bloklanıb, həll olunmadı.", topics: ["kart"],
  state: "analysed", moodStart: -1, moodEnd: -2, moodWorst: -2, outcome: "unresolved",
  result: {
    version: 1, turns: 8,
    moods: [{ turn: 1, mood: -1 }, { turn: 3, mood: -2 }, { turn: 5, mood: -2 }, { turn: 7, mood: -2 }],
    turningPoints: [{ turn: 3, direction: "down", from: -1, to: -2, customerQuote: TURNS[3].text, operatorBefore: { turn: 2, quote: TURNS[2].text } }],
    good: [{ kind: "next_step", turn: 6, quote: "Sabah saat on ikiyə qədər özüm sizə zəng edəcəm." }],
    measured: { customerWords: 29, operatorWords: 35, operatorShare: 55, customerTurns: 4, operatorTurns: 4, longestOperatorWords: 10 },
    hadRequest: true, confidence: "medium",
  },
  transcriptChanged: false, turns: TURNS, signals: COMPLAINT_SIGNALS, mayReview: true,
}

type Reply = { status?: number; body: unknown }

describe("«Söhbət analitikası»", () => {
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
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve() })
  const byTest = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
  const words = (id: string) => (byTest(id)?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ")
  /** A row of the measured table: its label, the operator's number, the customer's. */
  const cells = (id: string) => [...(byTest(id)?.querySelectorAll("th, td") ?? [])].map((cell) => cell.textContent?.trim())
  const button = (name: string, within: ParentNode = container) =>
    [...within.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name) as HTMLButtonElement | undefined
  const click = (element: Element | undefined | null) => act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })) })

  /** The server: each request goes to `answer`, which may answer at once or hand back a promise to resolve later. */
  function serve(answer: (url: string, method: string) => Reply | Promise<Reply>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      requests.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      const reply = await answer(url, method)
      const status = reply.status ?? 200
      return { ok: status >= 200 && status < 300, status, json: async () => reply.body }
    }))
  }
  async function render(node: ReactNode) {
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, children: node } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }

  describe("the queue of calls that need attention", () => {
    it("says how many calls wait and why each one is there — with the words that were said", async () => {
      serve(() => ({ body: { success: true, data: BOARD } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(requests[0].url).toBe("/api/v1/conversation-insights/quality?days=7&filter=attention")
      // The greeting says in plain words what happened — and what went well, not only what went wrong.
      expect(words("quality-sentence")).toBe("Bu dövrdə 12 zəng təhlil edildi3 zəngə baxmağınız yaxşı olar. Onlardan 1 zəng təcilidir.Yaxşı xəbər: 1 zəngdə narazı müştəri razı qaldı.")
      expect(words("quality-tile-analysed")).toContain("86%")
      expect(words("quality-tile-analysed")).toContain("12 / 14 zəng")
      expect(words("quality-tile-attention")).toContain("təcili: 1")
      expect(words("quality-tile-saved")).toContain("narazı başladı, razı bitdi")

      const row = words("quality-call-c-complaint")
      expect(row).toContain("Təcili")
      expect(row).not.toContain("TƏCİLİ")
      expect(row).toContain("Müştəri şikayət edəcəyini dedi")
      expect(row).toContain("«Mərkəzi Banka şikayət yazacam.»")
      expect(row).toContain("Müştəri · replika 6")
      expect(row).toContain("Elçin Məmmədov")
      expect(row).toContain("4 dəq 05 s")
      // A call the AI operator took has no person on the operator's side.
      expect(row).toContain("AI operator")
      expect(byTest("quality-call-c-complaint")!.querySelector('[data-testid="quality-mood"]')?.textContent).toBe("narazıçox narazı")
      // The other signals of the same call, in two or three words each.
      expect(row).toContain("Narazı ayrıldı")
      expect(row).toContain("Məsuliyyəti ötürür")
      expect(byTest("quality-call-c-complaint")!.querySelector('a[href="/voip/insights/c-complaint"]')).not.toBeNull()
      // A person's call names the person.
      expect(words("quality-call-c-leaving")).toContain("Aysel Həsənova")
      expect(words("quality-call-c-leaving")).toContain("48 s")
    })

    it("shows how far each kind of signal can be trusted, and says when too few were checked", async () => {
      serve(() => ({ body: { success: true, data: BOARD } }))
      await render(createElement(QualityBoard, { days: 7 }))
      const trust = words("quality-trust")
      expect(trust).toContain("Şikayət niyyəti92%")
      expect(trust).toContain("Kobud ifadə—")
      expect(trust).toContain("yoxlanıb: 2 / 5")
      expect(words("quality-rules")).toContain("Operator dediklərinə görə qiymətləndirilir, səsinin tonuna görə yox.")
    })

    it("records the supervisor's «Səhvdir», keeps the call in place with «Geri qaytar», and takes only the numbers from the new read", async () => {
      let reads = 0
      serve((url, method) => {
        if (method === "POST") return { body: { success: true } }
        reads += 1
        // After the decision the server no longer lists the call: the queue on screen must not jump.
        return { body: { success: true, data: reads === 1 ? BOARD : { ...EMPTY_BOARD, tiles: { ...BOARD.tiles, attention: 2, urgent: 0 } } } }
      })
      await render(createElement(QualityBoard, { days: 7 }))
      // The supervisor is asked, not told: the AI proposed, a person decides.
      expect(words("quality-call-c-complaint")).toContain("AI düz tapıb?")
      await click(button("Səhvdir", byTest("quality-call-c-complaint")!))
      await settle()
      expect(words("quality-call-c-complaint")).not.toContain("AI düz tapıb?")
      expect(requests.find((request) => request.method === "POST")).toEqual({ url: "/api/v1/conversation-insights/signals/s-complaint", method: "POST", body: { status: "dismissed" } })
      expect(words("quality-call-c-complaint")).toContain("Səhv kimi qeyd edilib")
      expect(words("quality-tile-attention")).toContain("2")
      expect(words("quality-tile-attention")).toContain("təcili yoxdur")
      expect(byTest("quality-call-c-leaving")).not.toBeNull()

      await click(button("Geri qaytar", byTest("quality-call-c-complaint")!))
      await settle()
      expect(requests.filter((request) => request.method === "POST").at(-1)?.body).toEqual({ status: "open" })
      expect(button("Düzdür", byTest("quality-call-c-complaint")!)).toBeDefined()
    })

    it("says so when the decision was not saved, and changes nothing", async () => {
      serve((_url, method) => (method === "POST" ? { status: 403, body: { error: "no" } } : { body: { success: true, data: BOARD } }))
      await render(createElement(QualityBoard, { days: 7 }))
      await click(button("Düzdür", byTest("quality-call-c-complaint")!))
      await settle()
      expect(words("quality-call-c-complaint")).toContain("Yadda saxlamaq alınmadı. Yenidən cəhd edin.")
      expect(words("quality-call-c-complaint")).not.toContain("Təsdiqlənib")
    })

    it("reads the numbers again for what is chosen now, and never in the way of the queue the supervisor moved on to", async () => {
      let saved!: (reply: Reply) => void
      const operatorBoard = { ...BOARD, calls: [BOARD.calls[1]], tiles: { ...BOARD.tiles, attention: 9 } }
      serve((url, method) => {
        if (method === "POST") return new Promise<Reply>((resolve) => { saved = resolve })
        return { body: { success: true, data: url.includes("filter=operator") ? operatorBoard : BOARD } }
      })
      await render(createElement(QualityBoard, { days: 7 }))
      await click(button("Səhvdir", byTest("quality-call-c-complaint")!))
      // The decision is still being saved when the supervisor chooses another filter.
      await click(button("Operator haqqında"))
      await settle()
      expect(byTest("quality-call-c-complaint")).toBeNull()
      await act(async () => saved({ body: { success: true } }))
      await settle()
      // The numbers were read for the filter on screen, and the queue of that filter is still there.
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights/quality?days=7&filter=operator")
      expect(byTest("quality-call-c-leaving")).not.toBeNull()
      expect(byTest("quality-call-c-complaint")).toBeNull()
      expect(words("quality-tile-attention")).toContain("9")
    })

    it("draws no «Düzdür / Səhvdir» and no share of confirmed signals for a person the server would refuse", async () => {
      serve(() => ({ body: { success: true, data: { ...BOARD, mayReview: false, trust: [] } } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(byTest("quality-trust")).toBeNull()
      expect(byTest("quality-rules")).not.toBeNull()
      expect(words("quality-board")).not.toContain("AI düz tapıb?")
      expect(button("Düzdür")).toBeUndefined()
      expect(button("Səhvdir")).toBeUndefined()
      expect(button("Zəngi aç")).toBeUndefined() // a link, not a button
      expect(container.querySelector('a[href="/voip/insights/c-complaint"]')).not.toBeNull()
    })

    it("applies the newest read only: an earlier answer that arrives late does not overwrite the filter chosen after it", async () => {
      let releaseFirst!: (reply: Reply) => void
      serve((url) => {
        if (url.includes("filter=attention")) return new Promise<Reply>((resolve) => { releaseFirst = resolve })
        return { body: { success: true, data: { ...BOARD, calls: [BOARD.calls[1]] } } }
      })
      await render(createElement(QualityBoard, { days: 7 }))
      // Nothing is on screen yet; the page is still loading the first read. Re-render with the board to get the chips.
      await act(async () => releaseFirst({ body: { success: true, data: BOARD } }))
      await settle()
      serve((url) => {
        if (url.includes("filter=good")) return new Promise<Reply>((resolve) => { releaseFirst = resolve })
        return { body: { success: true, data: { ...BOARD, calls: [BOARD.calls[1]] } } }
      })
      await click(button("Yaxşı nümunələr"))
      await click(button("Operator haqqında"))
      await settle()
      expect(byTest("quality-call-c-complaint")).toBeNull()
      await act(async () => releaseFirst({ body: { success: true, data: BOARD } }))
      await settle()
      // The late «good» answer is dropped: the screen still shows what «operator» returned.
      expect(byTest("quality-call-c-complaint")).toBeNull()
      expect(byTest("quality-call-c-leaving")).not.toBeNull()
    })

    it("says honestly why the queue is empty before anything was analysed", async () => {
      serve(() => ({ body: { success: true, data: EMPTY_BOARD } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(words("quality-empty")).toContain("Zənglər buraya belə düşür")
      expect(words("quality-empty")).toContain("AI operator və ya işçi CRM brauzerində müştəri ilə danışır.")
      expect(words("quality-empty")).toContain("Zəng bitəndən bir neçə dəqiqə sonra özü təhlil olunur.")
      // How a company's own staff get here: the switch an administrator turns on, named where it is.
      expect(words("quality-empty")).toContain("İşçilərin zəngləri administrator «Parametrlər → VoIP» bölməsində operator danışıqlarının yazılmasını və təhlilini yandırdıqda təhlil olunur")
      expect(words("quality-trust")).toContain("pay bir növ üzrə 5 yoxlamadan sonra görünəcək")
      // No «all is well» boast when nothing was read at all.
      expect(words("quality-sentence")).toBe("Analitika hazırdır — ilk zəngləri gözləyir")
      expect(words("quality-board")).not.toContain("Hər şey qaydasındadır")
    })

    it("says «all is well» when calls were read and none needs a look, and leads to the good examples", async () => {
      const calm = { ...BOARD, tiles: { ...BOARD.tiles, attention: 0, urgent: 0 }, calls: [] }
      serve((url) => ({ body: { success: true, data: url.includes("filter=good") ? { ...BOARD, calls: [BOARD.calls[1]] } : calm } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(words("quality-sentence")).toContain("Baxılmalı zəng yoxdur — hər şey qaydasındadır.")
      expect(words("quality-empty")).toContain("Hər şey qaydasındadır")
      expect(words("quality-empty")).toContain("Bu dövrdə baxılmalı zəng yoxdur.")
      await click(button("Yaxşı nümunələrə bax", byTest("quality-empty")!))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights/quality?days=7&filter=good")
      expect(byTest("quality-call-c-leaving")).not.toBeNull()
    })

    it("opens exactly the calls a tile counts, and says above the list what is shown", async () => {
      // «Şikayət niyyəti: 1» opens the one call with that signal — not every customer signal.
      serve((url) => ({ body: { success: true, data: url.includes("filter=complaint") ? { ...BOARD, calls: [BOARD.calls[0]] } : BOARD } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(words("quality-shown")).toBe("Baxılmalı · 2 zəng")
      expect(byTest("quality-tile-attention")?.getAttribute("aria-pressed")).toBe("true")

      await click(byTest("quality-tile-complaint"))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights/quality?days=7&filter=complaint")
      expect(words("quality-shown")).toBe("Şikayət niyyəti · 1 zəng")
      expect(byTest("quality-tile-complaint")?.getAttribute("aria-pressed")).toBe("true")
      expect(byTest("quality-tile-attention")?.getAttribute("aria-pressed")).toBe("false")
      // No part of the queue is chosen while a tile's own calls are shown.
      expect([...container.querySelectorAll("[data-crm-filter]")].filter((chip) => chip.getAttribute("aria-pressed") === "true")).toEqual([])
      expect(byTest("quality-call-c-complaint")).not.toBeNull()
      expect(byTest("quality-call-c-leaving")).toBeNull()

      await click(byTest("quality-tile-conduct"))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights/quality?days=7&filter=conduct")
      expect(words("quality-shown")).toBe("Operatorun davranışı · 2 zəng")
      // In a call listed for the operator's conduct the row is about the operator's words.
      expect(words("quality-call-c-complaint")).toContain("Operator müştərinin problemini başqasının üstünə atdı")
      await click(byTest("quality-tile-left-upset"))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights/quality?days=7&filter=left_upset")
      // Tiles that are a part of the queue open that part: its chip is the one pressed.
      await click(byTest("quality-tile-saved"))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights/quality?days=7&filter=good")
      expect(button("Yaxşı nümunələr")?.getAttribute("aria-pressed")).toBe("true")
      await click(byTest("quality-tile-analysed"))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights/quality?days=7&filter=all")
    })

    it("brings the list in front of the person when a tile is pressed and the list is below the screen", async () => {
      serve(() => ({ body: { success: true, data: BOARD } }))
      await render(createElement(QualityBoard, { days: 7 }))
      const moved: unknown[] = []
      Element.prototype.scrollIntoView = function scrollIntoView(options?: unknown) { moved.push(options) }
      const top = vi.spyOn(Element.prototype, "getBoundingClientRect")
      // On a phone the queue starts below the tiles.
      top.mockReturnValue({ top: window.innerHeight + 200 } as DOMRect)
      await click(byTest("quality-tile-conduct"))
      await settle()
      expect(moved).toEqual([{ behavior: "smooth", block: "start" }])
      // On a wide screen it is already there: nothing jumps.
      top.mockReturnValue({ top: 120 } as DOMRect)
      await click(byTest("quality-tile-complaint"))
      await settle()
      expect(moved).toHaveLength(1)
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    })

    it("looks for new calls by itself while the tab is seen — the numbers follow, the rows wait to be asked for", async () => {
      vi.useFakeTimers()
      const grown = {
        ...BOARD,
        tiles: { ...BOARD.tiles, analysed: 13, attention: 4 },
        calls: [{ ...BOARD.calls[1], id: "c-new", customer: "Nigar Əliyeva" }, ...BOARD.calls],
      }
      let now = BOARD
      serve(() => ({ body: { success: true, data: now } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(requests).toHaveLength(1)
      now = grown
      // A tab nobody looks at does not ask.
      const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
      await act(async () => { vi.advanceTimersByTime(60_000) })
      await settle()
      expect(requests).toHaveLength(1)
      seen.mockReturnValue("visible")
      await act(async () => { vi.advanceTimersByTime(60_000) })
      await settle()
      expect(requests).toHaveLength(2)
      expect(requests[1].url).toBe("/api/v1/conversation-insights/quality?days=7&filter=attention")
      expect(words("quality-tile-attention")).toContain("4")
      // The queue under the supervisor's hand did not move.
      expect(byTest("quality-call-c-new")).toBeNull()
      expect(words("quality-shown")).toBe("Baxılmalı · 2 zəng")
      expect(words("quality-fresh").trim()).toBe("1 yeni zəng — göstər")

      await click(byTest("quality-fresh"))
      await settle()
      expect(words("quality-call-c-new")).toContain("Nigar Əliyeva")
      expect(words("quality-shown")).toBe("Baxılmalı · 3 zəng")
      expect(byTest("quality-fresh")).toBeNull()
    })

    it("simply fills an empty queue when the first calls are analysed", async () => {
      vi.useFakeTimers()
      let now: typeof BOARD | typeof EMPTY_BOARD = EMPTY_BOARD
      serve(() => ({ body: { success: true, data: now } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(words("quality-empty")).toContain("Zənglər buraya belə düşür")
      now = BOARD
      await act(async () => { vi.advanceTimersByTime(60_000) })
      await settle()
      expect(byTest("quality-empty")).toBeNull()
      expect(byTest("quality-call-c-complaint")).not.toBeNull()
      expect(byTest("quality-fresh")).toBeNull()
    })

    it("comes back to the call that was open", async () => {
      serve(() => ({ body: { success: true, data: BOARD } }))
      const moved: Element[] = []
      Element.prototype.scrollIntoView = function scrollIntoView() { moved.push(this) }
      noteOpened("c-leaving")
      await render(createElement(QualityBoard, { days: 7 }))
      expect(moved).toEqual([byTest("quality-call-c-leaving")])
      expect(byTest("quality-call-c-leaving")?.hasAttribute("data-returned")).toBe(true)
      expect(byTest("quality-call-c-complaint")?.hasAttribute("data-returned")).toBe(false)
      // Once: choosing another part of the queue does not jump back to it.
      await click(button("Hamısı"))
      await settle()
      expect(moved).toHaveLength(1)
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    })

    it("offers to try again when the board could not be read", async () => {
      let fail = true
      serve(() => (fail ? { status: 500, body: { error: "x" } } : { body: { success: true, data: BOARD } }))
      await render(createElement(QualityBoard, { days: 7 }))
      expect(words("quality-failed")).toContain("Məlumatı yükləmək alınmadı.")
      fail = false
      await click(button("Yenidən cəhd et"))
      await settle()
      expect(byTest("quality-board")).not.toBeNull()
    })
  })

  describe("the page", () => {
    it("opens on the queue and keeps the list of every analysed call under «Bütün zənglər», without the tiles that never held a number", async () => {
      serve((url) => {
        if (url.startsWith("/api/v1/conversation-insights/quality")) return { body: { success: true, data: BOARD } }
        return { body: { calls: [{ id: "c-1", direction: "inbound", fromNumber: "+994501112233", toNumber: "+994125550000", durationSeconds: 61, contactName: "Leyla Kərimova", insightsAt: "2026-12-20T08:00:00Z", createdAt: "2026-12-20T07:58:00Z",
          insight: { sentiment: "negative", summary: "Kredit ödənişi barədə soruşdu.", topics: ["kredit"], actionItemCount: 1, actionItems: [{ text: "Geri zəng etmək", owner: "agent", dueDateHint: "sabah" }] } }], truncated: false, fetchCap: 100 } }
      })
      await render(createElement(ConversationInsightsPage))
      expect(byTest("quality-board")).not.toBeNull()
      expect(container.textContent).toContain("Hər siqnalın sitatı var.")

      await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Bütün zənglər"))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights?days=7")
      expect(words("all-call-c-1")).toContain("Leyla Kərimova")
      expect(words("all-call-c-1")).toContain("Kredit ödənişi barədə soruşdu.")
      expect(byTest("all-call-c-1")!.querySelector('a[href="/voip/insights/c-1"]')).not.toBeNull()
      expect(container.textContent).not.toContain("Rəqib")
      expect(container.textContent).not.toContain("Kouçinq")

      await click(byTest("all-call-c-1")!.querySelector("button"))
      expect(words("all-call-c-1")).toContain("Geri zəng etmək · satıcı — sabah")

      // The period belongs to both tabs.
      await click(button("Son 30 gün"))
      await settle()
      expect(requests.at(-1)?.url).toBe("/api/v1/conversation-insights?days=30")
    })

    it("keeps the period, the tab and the part of the queue in the address, and opens on what the address names", async () => {
      serve((url) => (url.startsWith("/api/v1/conversation-insights/quality") ? { body: { success: true, data: BOARD } } : { body: { calls: [], truncated: false, fetchCap: 100 } }))
      // A supervisor comes back from a call: the address still says what they had chosen.
      window.history.replaceState(null, "", "/voip/insights?days=30&filter=operator")
      await render(createElement(ConversationInsightsPage))
      expect(requests[0].url).toBe("/api/v1/conversation-insights/quality?days=30&filter=operator")
      expect(button("Operator haqqında")?.getAttribute("aria-pressed")).toBe("true")
      expect(button("Son 30 gün")?.getAttribute("aria-pressed")).toBe("true")

      await click(button("Müştəri haqqında"))
      await settle()
      expect(`${window.location.pathname}${window.location.search}`).toBe("/voip/insights?days=30&filter=customer")
      await click(byTest("quality-tile-complaint"))
      await settle()
      expect(window.location.search).toBe("?days=30&filter=complaint")
      await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Bütün zənglər"))
      await settle()
      expect(window.location.search).toBe("?days=30&view=calls&filter=complaint")
      // What the page opens on by default is not written at all.
      await click(button("Son 7 gün"))
      await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Diqqət tələb edənlər"))
      await click(button("Baxılmalı"))
      await settle()
      expect(`${window.location.pathname}${window.location.search}`).toBe("/voip/insights")
    })

    it("opens on the queue itself when the address names something it does not know", async () => {
      serve(() => ({ body: { success: true, data: BOARD } }))
      window.history.replaceState(null, "", "/voip/insights?days=5&filter=everything&view=charts")
      await render(createElement(ConversationInsightsPage))
      expect(requests[0].url).toBe("/api/v1/conversation-insights/quality?days=7&filter=attention")
    })
  })

  describe("going through the queue call by call", () => {
    it("offers the next call of the queue the card was opened from, says the place in it and leads back to the same part of the queue", async () => {
      serve((url) => {
        if (url.startsWith("/api/v1/conversation-insights/quality")) return { body: { success: true, data: BOARD } }
        return { body: { success: true, data: url.endsWith("/c-leaving") ? { ...CARD, id: "c-leaving" } : CARD } }
      })
      window.history.replaceState(null, "", "/voip/insights?days=30&filter=operator")
      await render(createElement(ConversationInsightsPage))

      await render(createElement(CallCard, { callId: "c-complaint" }))
      const walk = byTest("card-walk")!
      expect(walk.textContent).toContain("Siyahıda 1 / 2")
      expect([...walk.querySelectorAll("a")].map((link) => [link.textContent?.trim(), link.getAttribute("href")])).toEqual([["Növbəti zəng", "/voip/insights/c-leaving"]])
      expect(byTest("card-back")?.getAttribute("href")).toBe("/voip/insights?days=30&filter=operator")
      // Below the conversation too: the next call is one press from where the reading ended.
      expect(byTest("card-next")!.querySelector("a")?.getAttribute("href")).toBe("/voip/insights/c-leaving")

      await render(createElement(CallCard, { callId: "c-leaving" }))
      expect([...byTest("card-walk")!.querySelectorAll("a")].map((link) => [link.textContent?.trim(), link.getAttribute("href")])).toEqual([["Əvvəlki", "/voip/insights/c-complaint"]])
      expect(byTest("card-walk")!.textContent).toContain("Siyahıda 2 / 2")
      expect(words("card-next")).toContain("Bu, siyahıdakı sonuncu zəng idi.")
      expect([...byTest("card-next")!.querySelectorAll("a")].map((link) => [link.textContent?.trim(), link.getAttribute("href")])).toEqual([["Siyahıya qayıt", "/voip/insights?days=30&filter=operator"]])
    })

    it("offers no next call to a card that was not opened from the queue", async () => {
      serve(() => ({ body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-complaint" }))
      expect(byTest("card-walk")).toBeNull()
      expect(byTest("card-next")).toBeNull()
      expect(byTest("card-back")?.getAttribute("href")).toBe("/voip/insights")
    })
  })

  describe("one call", () => {
    it("says why the call is here, how the conversation went and what the operator had said before the mood turned", async () => {
      serve(() => ({ body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-complaint" }))
      expect(requests[0].url).toBe("/api/v1/conversation-insights/calls/c-complaint")
      expect(container.querySelector("h1")?.textContent).toBe("Elçin Məmmədov")
      expect(words("card-outcome")).toBe("Həll olunmadı")
      expect(words("card-why").startsWith("TəciliNiyə buradadır:")).toBe(true)
      expect([...byTest("card-why")!.querySelectorAll("li")].map((reason) => reason.textContent)).toEqual([
        "Müştəri şikayət edəcəyini dedi",
        "Müştəri söhbəti narazı bitirdi",
        "Operator müştərinin problemini başqasının üstünə atdı",
        "Söhbət həllsiz və növbəti addımsız bitdi",
      ])
      expect(container.querySelector("audio")?.getAttribute("src")).toBe("/api/v1/calls/c-complaint/recording")

      const turning = words("card-turning-1")
      expect(turning).toContain("Müştərinin əhvalı pisləşdi: narazı → çox narazı")
      expect(turning).toContain("Bundan əvvəl AI operator:«Sistemdə heç nə görünmür, bir az gözləyin.»")
      expect(turning).toContain("«Üçüncü dəfədir zəng edirəm, hər dəfə eyni cavabı alıram!»")
      // A point of the line leads to its place in the conversation; the turning point carries its number.
      expect(byTest("mood-turning-1")?.getAttribute("href")).toBe("#turn-3")
      expect(byTest("mood-point-1")?.getAttribute("href")).toBe("#turn-1")
      expect(container.querySelector("#turn-3")).not.toBeNull()
    })

    it("keeps what was measured, what was said and what the AI judged on three separate shelves", async () => {
      serve(() => ({ body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-complaint" }))
      const measured = words("shelf-measured")
      // The share of the conversation as a bar, with each side's share under it.
      expect(words("card-talk-share")).toBe("Danışıq payıAI operator 55%Müştəri 45%")
      expect(cells("measured-words")).toEqual(["Söz sayı", "35", "29"])
      expect(cells("measured-turns")).toEqual(["Replika sayı", "4", "4"])
      expect(words("measured-longest-turn")).toBe("AI operator: ən uzun replika10 söz")
      // A call with no tracks shows no silence and no interruptions — and says why, instead of a zero.
      expect(measured).toContain("Bu zəngdə sükut və söz kəsmələr ölçülməyib")
      expect(document.querySelector('[data-testid="card-timed"]')).toBeNull()
      expect(measured).not.toContain("şikayət")

      const said = byTest("shelf-said")!
      expect([...said.querySelectorAll("[data-testid^='card-signal-']")].map((node) => node.getAttribute("data-testid"))).toEqual(["card-signal-complaint_intent", "card-signal-passes_responsibility"])
      expect(said.textContent).toContain("«bu bizim problemimiz deyil, filiala gedin.»")

      const judged = byTest("shelf-judged")!
      expect([...judged.querySelectorAll("[data-testid^='card-signal-']")].map((node) => node.getAttribute("data-testid"))).toEqual(["card-signal-left_upset", "card-signal-no_solution"])
      // The customer's mood at the start and at the end, as faces with their words; the worst is not lower than both here.
      expect(words("card-mood-journey")).toBe("Müştərinin əhvalı, sözlərinə görənarazıəvvəldəçox narazısonda")
      expect(words("card-judged-outcome")).toBe("Necə bitdiHəll olunmadı")
      expect(judged.textContent).toContain("Konkret növbəti addım dedi")
      expect(words("card-good-next_step")).toContain("Söhbətdə göstər · replika 7")
      expect(words("card-confidence")).toBe("Əminlik:orta")
    })

    it("marks the quoted words in the conversation itself", async () => {
      serve(() => ({ body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-complaint" }))
      const turn = container.querySelector("#turn-5")!
      expect(turn.querySelector("mark")?.textContent).toBe("Mərkəzi Banka şikayət yazacam.")
      expect(turn.textContent).toContain("Şikayət niyyəti")
      expect(turn.textContent).toContain("çox narazı")
      expect(container.querySelector("#turn-3")!.textContent).toContain("dönüş 1")
      expect(container.querySelector("#turn-6 mark")?.textContent).toBe("Sabah saat on ikiyə qədər özüm sizə zəng edəcəm.")
      expect(container.querySelector("#turn-0")!.textContent).toContain("AI operator")
    })

    it("lets the supervisor decide a signal on the card", async () => {
      serve((_url, method) => (method === "POST" ? { body: { success: true } } : { body: { success: true, data: CARD } }))
      await render(createElement(CallCard, { callId: "c-complaint" }))
      await click(button("Düzdür", byTest("card-signal-complaint_intent")!))
      await settle()
      expect(requests.at(-1)).toEqual({ url: "/api/v1/conversation-insights/signals/s-complaint", method: "POST", body: { status: "confirmed" } })
      expect(words("card-signal-complaint_intent")).toContain("Təsdiqlənib")
      // A dismissed signal no longer says why the call is here.
      await click(button("Səhvdir", byTest("card-signal-left_upset")!))
      await settle()
      expect(words("card-why")).not.toContain("Müştəri söhbəti narazı bitirdi")
    })

    it("says «too little was said» as what it is — not a low mark — and shows no verdict", async () => {
      serve(() => ({ body: { success: true, data: { ...CARD, state: "not_enough", result: null, signals: [], outcome: null, moodStart: null, moodEnd: null, moodWorst: null, turns: TURNS.slice(0, 2) } } }))
      await render(createElement(CallCard, { callId: "c-short" }))
      expect(words("card-state-not_enough")).toContain("Qiymətləndirmək üçün az danışılıb")
      expect(words("card-state-not_enough")).toContain("Bu aşağı qiymət deyil")
      expect(byTest("shelf-judged")).toBeNull()
      expect(byTest("card-why")).toBeNull()
      expect(byTest("card-transcript")).not.toBeNull()
    })

    it("warns when the text grew after the analysis, and says when the call cannot be opened", async () => {
      serve(() => ({ body: { success: true, data: { ...CARD, transcriptChanged: true } } }))
      await render(createElement(CallCard, { callId: "c-complaint" }))
      expect(words("card-transcript-changed")).toContain("Zəngin mətni təhlildən sonra artıb.")
    })

    it("does not promise an analysis to a call the analysis does not take", async () => {
      serve(() => ({ body: { success: true, data: { ...CARD, callMode: "human", operator: "Aysel Həsənova", state: "outside", result: null, signals: [], outcome: null, moodStart: null, moodEnd: null, moodWorst: null } } }))
      await render(createElement(CallCard, { callId: "c-person" }))
      expect(words("card-state-outside")).toContain("Təhlil bu zəngi əhatə etmir")
      expect(words("card-state-outside")).not.toContain("növbədədir")
      expect(container.textContent).toContain("Operator: Aysel Həsənova")
      expect(container.querySelector("#turn-0")!.textContent).toContain("Operator")
    })

    describe("made easy to read (owner 2026-12-21: «эти пункты я не понял… сделай более интуитивно»)", () => {
      const BLOCKS = ["course", "measured", "said", "judged", "transcript"]
      /** jsdom does not scroll: where the card asked to be taken is kept here. */
      function scrolled() {
        const to: string[] = []
        Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
          to.push(this.id)
        }
        return to
      }
      afterEach(() => {
        delete (Element.prototype as Partial<Element>).scrollIntoView
        window.localStorage.clear()
      })

      it("every block says what it is, where it comes from and what one can do — one at a time, or all at once", async () => {
        serve(() => ({ body: { success: true, data: CARD } }))
        await render(createElement(CallCard, { callId: "c-complaint" }))
        for (const block of BLOCKS) {
          expect(byTest(`explain-${block}-toggle`)?.textContent).toBe("Bu nədir?")
          expect(byTest(`explain-${block}`)).toBeNull()
        }

        await click(byTest("explain-said-toggle"))
        const said = words("explain-said")
        expect(said).toContain("Nədir? Söhbətdə deyilmiş vacib sözlər")
        expect(said).toContain("Haradan gəlir? AI tapıb, CRM isə hər sitatı zəngin mətnində axtarıb")
        expect(said).toContain("Nə edə bilərsiniz? «Söhbətdə göstər»")
        expect(byTest("explain-said-toggle")?.getAttribute("aria-expanded")).toBe("true")
        expect(byTest("explain-measured")).toBeNull()
        await click(byTest("explain-said")!.querySelector("button"))
        expect(byTest("explain-said")).toBeNull()

        // «Hər bloku izah et» opens every block this call has; pressed again it closes them.
        await click(byTest("card-explain-all"))
        for (const block of BLOCKS) expect(byTest(`explain-${block}`)).not.toBeNull()
        expect(words("card-explain-all").trim()).toBe("İzahları gizlət")
        await click(byTest("card-explain-all"))
        for (const block of BLOCKS) expect(byTest(`explain-${block}`)).toBeNull()
      })

      it("every block's three lines are written in every language", () => {
        for (const block of [...BLOCKS, "checklist"]) {
          for (const part of ["what", "from", "can"]) {
            expect((az.slice2.callQuality.explain as Record<string, Record<string, string>>)[block][part]).toMatch(/\S/)
          }
        }
      })

      it("says how the page was made in four steps, and remembers that it was hidden", async () => {
        serve(() => ({ body: { success: true, data: CARD } }))
        await render(createElement(CallCard, { callId: "c-complaint" }))
        expect(words("card-guide")).toContain("Bu səhifə necə yaranıb?")
        expect([1, 2, 3, 4].map((n) => byTest(`card-guide-step-${n}`)!.querySelector("p")?.textContent)).toEqual([
          "Zəng bitdi", "AI bir dəfə oxudu", "CRM yoxladı", "Qərar sizindir",
        ])
        expect(words("card-guide-step-3")).toContain("Mətndə olmayan sitat atıldı.")

        await click(byTest("card-guide-hide"))
        expect(byTest("card-guide")).toBeNull()
        expect(words("card-guide-folded")).toContain("Bu səhifə necə yaranıb?")
        expect(window.localStorage.getItem("ld.callCard.guideHidden")).toBe("1")

        // Opened again, the card keeps it folded — and gives it back on a press.
        await act(async () => root.unmount())
        root = createRoot(container)
        await render(createElement(CallCard, { callId: "c-complaint" }))
        expect(byTest("card-guide")).toBeNull()
        await click(byTest("card-guide-show"))
        expect(byTest("card-guide")).not.toBeNull()
        expect(window.localStorage.getItem("ld.callCard.guideHidden")).toBeNull()
      })

      it("«Bu zəngdə» names every block with what is in it and takes the reader there", async () => {
        const to = scrolled()
        serve(() => ({ body: { success: true, data: CARD } }))
        await render(createElement(CallCard, { callId: "c-complaint" }))
        expect([...byTest("card-sections")!.querySelectorAll("a")].map((pill) => pill.textContent)).toEqual([
          "Gediş", "Ölçülüb", "Deyilib2", "AI-nin qiyməti", "Söhbət8",
        ])
        await click(byTest("card-section-judged"))
        expect(to).toEqual(["section-judged"])
        expect(byTest("shelf-judged")!.className).toContain("ring-primary")
      })

      it("«replika N» takes the reader to the turn and lights it up; a signal's mark in the conversation goes back to the signal", async () => {
        const to = scrolled()
        serve(() => ({ body: { success: true, data: CARD } }))
        await render(createElement(CallCard, { callId: "c-complaint" }))

        const show = [...byTest("card-signal-complaint_intent")!.querySelectorAll("a")].find((link) => link.textContent === "Söhbətdə göstər · replika 6")!
        expect(show.getAttribute("href")).toBe("#turn-5")
        await click(show)
        expect(to).toEqual(["turn-5"])
        expect(container.querySelector("#turn-5 p:last-child")!.className).toContain("ring-primary")

        // A point of the line, and a turning point, do the same.
        await click(byTest("mood-turning-1"))
        expect(to.at(-1)).toBe("turn-3")
        expect(container.querySelector("#turn-3 p:last-child")!.className).toContain("ring-primary")
        expect(container.querySelector("#turn-5 p:last-child")!.className).not.toContain("ring-primary")

        await click(button("Şikayət niyyəti", container.querySelector("#turn-5")!))
        expect(to.at(-1)).toBe("signal-s-complaint")
        expect(byTest("card-signal-complaint_intent")!.className).toContain("ring-primary")

        // Why the call is here — each reason goes to its signal.
        await click(button("Operator müştərinin problemini başqasının üstünə atdı", byTest("card-why")!))
        expect(to.at(-1)).toBe("signal-s-passes")
      })

      it("the legend of the conversation says which side is whose and what the colours are", async () => {
        serve(() => ({ body: { success: true, data: CARD } }))
        await render(createElement(CallCard, { callId: "c-complaint" }))
        expect(words("card-transcript-legend")).toBe("Müştəri (solda)AI operator (sağda)siqnalın sitatıyaxşı edilən")
      })
    })

    describe("a person's call that was recorded as two tracks", () => {
      const interrupts = signal("s-interrupts", "operator_interrupts", { area: "operator", speaker: null, turnIndex: 2, measure: { value: 4, atMs: 13_500 } })
      const silence = signal("s-silence", "long_silence", { area: "operator", severity: "info", speaker: null, turnIndex: 6, measure: { value: 28, atMs: 42_000 } })
      const TRACKED = {
        ...CARD, id: "c-tracked", callMode: "human", operator: "Aysel Həsənova",
        signals: [interrupts, silence],
        timings: [[1000, 5000], [6000, 10_000], [12_000, 16_000], [13_500, 18_000], [20_000, 24_000], [21_500, 26_000], [36_000, 42_000], [70_000, 73_000]],
        result: {
          ...CARD.result,
          timed: {
            version: 1, duration: 80_000, customerTalk: 23_000, operatorTalk: 26_000, operatorTalkShare: 53,
            longestSilence: { from: 42_000, ms: 28_000 }, longSilences: 1, operatorInterruptions: 4, customerInterruptions: 1,
            firstOperatorInterruptionAt: 13_500, operatorResponse: 1800,
          },
        },
      }
      /** jsdom has an <audio> and no player behind it: what the page asks of it is kept here. */
      function player() {
        const played: number[] = []
        vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function play(this: HTMLMediaElement) {
          played.push(this.currentTime)
          return Promise.resolve()
        })
        return played
      }

      it("shows what was measured from the recording, and the measured signals as a number with its place — never a quote", async () => {
        serve(() => ({ body: { success: true, data: TRACKED } }))
        await render(createElement(CallCard, { callId: "c-tracked" }))
        expect([...byTest("card-measured-table")!.querySelectorAll("thead th")].map((cell) => cell.textContent)).toEqual(["Ölçülüb", "Aysel Həsənova", "Müştəri"])
        expect(cells("measured-talk-time")).toEqual(["Danışıq vaxtı", "0:26", "0:23"])
        expect(cells("measured-interruptions")).toEqual(["Qarşı tərəf danışarkən sözə başlayıb, dəfə", "4", "1"])
        expect(byTest("card-timed")!.contains(byTest("measured-talk-time"))).toBe(true)
        expect(words("measured-silence")).toBe("Ən uzun sükut28 saniyə · 0:42")
        expect(words("measured-answers-after")).toBe("Aysel Həsənova: cavaba bu qədər sonra başlayır1,8 san")
        const measured = words("shelf-measured")
        // With two tracks the share of the conversation is of the time each spoke (26 s to 23 s), not of the words.
        expect(words("card-talk-share")).toBe("Danışıq payıAysel Həsənova 53%Müştəri 47%")
        expect(measured).toContain("müştəri ilə operatorun ayrı-ayrı cığırlara yazıldığı yazıdan ölçülüb")
        expect(measured).not.toContain("ölçülməyib")

        // On the «measured» shelf, not among what was said and not among the AI's opinions.
        const shelf = byTest("shelf-measured")!
        expect(shelf.querySelector('[data-testid="card-signal-operator_interrupts"]')!.textContent).toContain("Operator tez-tez müştərinin sözünü kəsibMüştəri hələ danışarkən sözə başlayıb: 4 dəfə0:13")
        expect(shelf.querySelector('[data-testid="card-signal-long_silence"]')!.textContent).toContain("Söhbətdə uzun sükut olub28 saniyə heç kim danışmayıb0:42")
        expect(byTest("shelf-said")!.querySelector('[data-testid^="card-signal-"]')).toBeNull()
        expect(byTest("shelf-judged")!.querySelector('[data-testid^="card-signal-"]')).toBeNull()
        expect(shelf.textContent).not.toContain("«")
        // The supervisor still says whether it is right — asked about a measurement, not about the AI.
        expect(button("Düzdür", shelf)).toBeDefined()
        expect(shelf.textContent).toContain("Ölçü düzdür?")
        expect(shelf.textContent).not.toContain("AI düz tapıb?")
        // It is why the call is in the queue.
        expect([...byTest("card-why")!.querySelectorAll("li")].map((reason) => reason.textContent)).toEqual(["Operator tez-tez müştərinin sözünü kəsib"])
      })

      it("every turn has its time, and pressing a time plays the recording from that moment", async () => {
        const played = player()
        serve(() => ({ body: { success: true, data: TRACKED } }))
        await render(createElement(CallCard, { callId: "c-tracked" }))
        expect(TRACKED.timings.map((_, index) => byTest(`turn-time-${index}`)!.textContent)).toEqual(["0:01", "0:06", "0:12", "0:13", "0:20", "0:21", "0:36", "1:10"])
        expect(byTest("turn-time-7")!.getAttribute("aria-label")).toBe("Yazını bu andan dinlə: 1:10")

        await click(byTest("turn-time-7"))
        expect(played).toEqual([70])
        // The place of a measured signal, and of the longest silence, plays too.
        await click(byTest("card-signal-operator_interrupts-at"))
        await click(byTest("card-silence-at"))
        expect(played).toEqual([70, 13.5, 42])
        expect((byTest("card-player") as HTMLAudioElement).getAttribute("src")).toBe("/api/v1/calls/c-tracked/recording")
      })

      it("with no recording to play, a time is only a time", async () => {
        const played = player()
        serve(() => ({ body: { success: true, data: { ...TRACKED, hasRecording: false } } }))
        await render(createElement(CallCard, { callId: "c-tracked" }))
        expect(byTest("turn-time-3")!.tagName).toBe("SPAN")
        expect(byTest("turn-time-3")!.textContent).toBe("0:13")
        await click(byTest("turn-time-3"))
        expect(played).toEqual([])
      })

      it("a call the AI operator took, or one with no times, shows no times and no measures of a recording", async () => {
        serve(() => ({ body: { success: true, data: { ...CARD, timings: null } } }))
        await render(createElement(CallCard, { callId: "c-complaint" }))
        expect(byTest("turn-time-0")).toBeNull()
        expect(byTest("card-timed")).toBeNull()
      })

      it.each([
        ["transcribing", "Yazı mətnə çevrilir", "Söhbət iki cığırla yazılıb."],
        ["untranscribed", "Yazını mətnə çevirmək alınmadı", "Yazını isə dinləmək olar."],
        ["no_speech", "Yazıda heç kim danışmır", "təhlil ediləsi bir şey yoxdur"],
      ])("says where a recorded call is on its way to being read: %s", async (state, title, detail) => {
        serve(() => ({ body: { success: true, data: { ...TRACKED, state, result: null, signals: [], turns: [], timings: null, outcome: null, moodStart: null, moodEnd: null, moodWorst: null } } }))
        await render(createElement(CallCard, { callId: "c-tracked" }))
        expect(words(`card-state-${state}`)).toContain(title)
        expect(words(`card-state-${state}`)).toContain(detail)
        expect(byTest("card-transcript")).toBeNull()
      })

      it("in the queue, a call that is there for a measured signal shows its number where a quote would be", async () => {
        serve(() => ({ body: { success: true, data: { ...BOARD, calls: [{ ...BOARD.calls[1], id: "c-tracked", signals: [interrupts, silence] }] } } }))
        await render(createElement(QualityBoard, { days: 7 }))
        expect(words("quality-measure")).toBe("Müştəri hələ danışarkən sözə başlayıb: 4 dəfə")
        expect(byTest("quality-quote")).toBeNull()
      })
    })

    it("says the call was not found for a call the person may not see", async () => {
      serve(() => ({ status: 404, body: { error: "Call not found" } }))
      await render(createElement(CallCard, { callId: "c-foreign" }))
      expect(words("call-card-problem")).toBe("Zəng tapılmadı və ya ona girişiniz yoxdur.")
    })
  })
})
