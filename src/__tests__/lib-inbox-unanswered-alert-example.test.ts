/**
 * «Canlı nümunə» on the settings screen of «Клиент без ответа N минут» (lib/inbox/unanswered-alert-example):
 * invented customers on a clock where a second is a minute. It decides nothing of its own — the rules are the
 * server's — so what is held here is the story the screen tells with them.
 */
import { describe, expect, it } from "vitest"
import { readUnansweredAlertSettings, type UnansweredAlertSettings } from "@/lib/inbox/unanswered-alert"
import {
  BURST_SIZE,
  EXAMPLE_LAST_MINUTE,
  EXAMPLE_READER,
  answerInExample,
  burstInExample,
  exampleIsOpen,
  exampleRows,
  setExampleHours,
  startExample,
  takeInExample,
  tickExample,
} from "@/lib/inbox/unanswered-alert-example"

const settings = (over: Partial<UnansweredAlertSettings> = {}): UnansweredAlertSettings =>
  ({ ...readUnansweredAlertSettings({ inboxUnansweredAlert: { enabled: true } }), ...over })
const told = (state: ReturnType<typeof startExample>) => state.notices.map((notice) => [notice.minute, notice.type, "customerId" in notice ? notice.customerId : notice.count])
const row = (state: ReturnType<typeof startExample>, s: UnansweredAlertSettings, id: string) => exampleRows(state, s).find((item) => item.id === id)

describe("the live example of the unanswered alert", () => {
  it("nobody has written at the start; each customer appears in his own minute", () => {
    const s = settings()
    expect(exampleRows(startExample(), s).map((item) => item.id)).toEqual(["ex-1"])
    expect(exampleRows(tickExample(startExample(), s, 5), s).map((item) => item.id).sort()).toEqual(["ex-1", "ex-2", "ex-3", "ex-4"])
  })

  it("the tenth minute announces the customer nobody answered — not the ninth", () => {
    const s = settings({ minutes: 10 })
    expect(told(tickExample(startExample(), s, 9))).toEqual([])
    expect(told(tickExample(startExample(), s, 10))).toEqual([[10, "one", "ex-1"]])
    expect(row(tickExample(startExample(), s, 10), s, "ex-1")).toMatchObject({ state: "waiting", minutes: 10, told: 1 })
  })

  it("what the form says counts: the AI's answer, a hand-over, a thank-you", () => {
    const s = settings({ minutes: 10 })
    const state = tickExample(startExample(), s, 20)
    // The one nobody answered at 10; the one the AI handed to a person at 14. The AI's answer and the thank-you: never.
    expect(told(state)).toEqual([[10, "one", "ex-1"], [14, "one", "ex-4"]])
    expect(row(state, s, "ex-2")).toMatchObject({ state: "ai" })
    expect(row(state, s, "ex-3")).toMatchObject({ state: "thanks" })
    expect(row(state, s, "ex-4")).toMatchObject({ state: "waiting", handedOver: true })

    // «Only an employee's reply»: the customer the AI answered is announced too.
    const strict = settings({ minutes: 10, aiCounts: false })
    expect(told(tickExample(startExample(), strict, 20))).toEqual([[10, "one", "ex-1"], [11, "one", "ex-2"], [14, "one", "ex-4"]])
  })

  it("fewer minutes — sooner; switched off — nothing at all", () => {
    expect(told(tickExample(startExample(), settings({ minutes: 5 }), 6))).toEqual([[5, "one", "ex-1"]])
    expect(told(tickExample(startExample(), settings({ enabled: false }), 40))).toEqual([])
  })

  it("an answer ends the wait and is not announced later", () => {
    const s = settings({ minutes: 10 })
    const answered = answerInExample(tickExample(startExample(), s, 6), s, "ex-1")
    expect(row(answered, s, "ex-1")).toMatchObject({ state: "answered" })
    expect(told(tickExample(answered, s, 30)).map((notice) => notice[2])).toEqual(["ex-4"])
  })

  it("the second person once, M minutes after the first notice", () => {
    const s = settings({ minutes: 10, second: { userId: "u2", afterMinutes: 20 } })
    expect(told(tickExample(startExample(), s, 29)).filter((notice) => notice[1] === "second")).toEqual([])
    const state = tickExample(startExample(), s, 40)
    expect(told(state).filter((notice) => notice[1] === "second")).toEqual([[30, "second", "ex-1"], [34, "second", "ex-4"]])
    expect(row(state, s, "ex-1")).toMatchObject({ told: 2 })
  })

  it("twelve at once are one line, and only once", () => {
    const s = settings({ minutes: 10 })
    const burst = burstInExample(tickExample(startExample(), s, 20), s)
    expect(burstInExample(burst, s)).toBe(burst)
    const later = tickExample(burst, s, 31)
    expect(told(later).at(-1)).toEqual([30, "many", BURST_SIZE])
    expect(told(tickExample(later, s, 40)).filter((notice) => notice[1] === "many")).toHaveLength(1)
  })

  it("night holds the notices; morning brings them as one line", () => {
    const s = settings({ minutes: 10 })
    const night = tickExample(setExampleHours(startExample(), s, false), s, 20)
    expect(exampleIsOpen(night)).toBe(false)
    expect(told(night)).toEqual([])
    expect(night.held).toBe(2)
    const morning = setExampleHours(night, s, true)
    expect(told(morning)).toEqual([[20, "off_hours", 2]])
    expect(morning.held).toBe(0)

    // A team that wants to hear at night hears at night.
    const always = settings({ minutes: 10, onlyBusinessHours: false })
    expect(told(tickExample(setExampleHours(startExample(), always, false), always, 10))).toEqual([[10, "one", "ex-1"]])
  })

  it("«Götür» gives the conversation to the reader and leaves the clock running", () => {
    const s = settings({ minutes: 10 })
    const taken = takeInExample(tickExample(startExample(), s, 10), "ex-1")
    expect(row(taken, s, "ex-1")).toMatchObject({ owner: EXAMPLE_READER, state: "waiting" })
    expect(row(tickExample(taken, s, 15), s, "ex-1")).toMatchObject({ minutes: 15 })
  })

  it("the clock stops at its last minute", () => {
    expect(tickExample(startExample(), settings(), EXAMPLE_LAST_MINUTE + 30).minute).toBe(EXAMPLE_LAST_MINUTE)
  })
})
