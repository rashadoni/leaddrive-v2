/**
 * What a person's card says, as rules (src/lib/person-card/model.ts and the folding of feed.ts): the order of what to do,
 * when each thing stops being asked, the number and its reasons, the path, and one history out of many sources.
 */
import { leadSteps, scoreReasons, type LeadStepsInput } from "@/lib/person-card/lead-model"
import { describe, expect, it } from "vitest"
import { cardMood, cardPath, cardSteps, lastTouch, type CardConversation, type CardInvoice, type CardMoney, type CardQuote, type CardReview, type PathPoint, type StepsInput } from "@/lib/person-card/model"
import { FEED_PAGE, foldMessages, foldTalks, mergePage, type FeedItem } from "@/lib/person-card/feed"

const now = new Date("2026-12-24T12:00:00.000Z")
const ago = (days: number, hours = 0) => new Date(now.getTime() - days * 86_400_000 - hours * 3_600_000).toISOString()
const review = (score: number, at: string, type = "nps", max = 10): CardReview => ({ id: `${type}-${score}-${at}`, surveyId: "s", surveyName: "Sorğu", type, score, max, comment: null, at })
const talk = (waitingSince: string | null): CardConversation => ({ id: "t", channel: "whatsapp", to: "1", waitingSince, answerable: true, messages: waitingSince ? [{ id: "m", inbound: true, auto: false, body: "Nə vaxt?", author: null, at: waitingSince }] : [] })
const invoice = (over: Partial<CardInvoice> = {}): CardInvoice => ({ id: "i", number: "INV-1", status: "sent", total: 100, paid: 0, due: 100, currency: "AZN", dueDate: ago(3), overdueDays: 3, ...over })
const money = (...invoices: CardInvoice[]): CardMoney => ({ currency: "AZN", total: 100, paid: 0, due: 100, others: [], invoices })
const quote = (over: Partial<CardQuote> = {}): CardQuote => ({ id: "q", number: "KP-1", amount: 10, currency: "AZN", state: "waiting", sentAt: ago(5), viewCount: 2, lastViewedAt: ago(1), validUntil: null, dealId: null, ...over })
const base = (over: Partial<StepsInput> = {}): StepsInput => ({ now, reviews: [], conversation: null, money: null, quote: null, tickets: [], tasks: [], birthdayIn: null, touched: true, spokeAt: ago(90), hasPhone: true, createdAt: ago(200), dealsEver: 1, can: { reply: true, pay: true, deal: true }, ...over })
const codes = (over: Partial<StepsInput>) => cardSteps(base(over)).map((step) => step.code)

describe("what to do now", () => {
  it("puts an unhappy answer before a question, a late ticket, a debt, a silent quote, a task and a birthday", () => {
    expect(codes({
      reviews: [review(3, ago(0, 3))], conversation: talk(ago(0, 2)), money: money(invoice()), quote: quote(), birthdayIn: 0,
      tickets: [{ id: "x", number: "1", subject: "s", status: "open", late: true, at: ago(2) }], tasks: [{ id: "k", title: "t", due: ago(1), done: false, late: true }],
    })).toEqual(["review_call", "reply", "ticket", "pay", "quote_ask", "task", "birthday"])
  })

  it("stops asking about the answer once somebody has spoken to him, once it is old, and when the newest one is good", () => {
    expect(codes({ reviews: [review(3, ago(2))], spokeAt: ago(1) })).toEqual([])
    expect(codes({ reviews: [review(3, ago(2))], spokeAt: ago(3) })).toEqual(["review_call"])
    expect(codes({ reviews: [review(3, ago(46))] })).toEqual([])
    expect(codes({ reviews: [review(10, ago(1)), review(3, ago(2))] })).toEqual([])
  })

  it("reads a score on its own scale: two of five is unhappy, six of seven is not, and seven of ten neither", () => {
    expect(codes({ reviews: [review(2, ago(1), "csat", 5)] })).toEqual(["review_call"])
    expect(codes({ reviews: [review(3, ago(1), "csat", 5)] })).toEqual([])
    expect(codes({ reviews: [review(3, ago(1), "ces", 7)] })).toEqual(["review_call"])
    expect(codes({ reviews: [review(6, ago(1), "ces", 7)] })).toEqual([])
    expect(codes({ reviews: [review(7, ago(1))] })).toEqual([])
    // The drop is said only against the same kind of question.
    const [step] = cardSteps(base({ reviews: [review(3, ago(1)), review(5, ago(9), "csat", 5), review(9, ago(30))] }))
    expect(step).toMatchObject({ code: "review_call", previous: 9 })
  })

  it("gives the customer five minutes before it says he is waiting, and nobody who may not answer is asked to", () => {
    expect(codes({ conversation: talk(new Date(now.getTime() - 4 * 60_000).toISOString()) })).toEqual([])
    expect(codes({ conversation: talk(ago(0, 1)) })).toEqual(["reply"])
    expect(codes({ conversation: talk(ago(0, 1)), can: { reply: false, pay: true, deal: true } })).toEqual([])
  })

  it("asks about a quote two days after it was sent, not while it was spoken about a day ago", () => {
    expect(codes({ quote: quote({ sentAt: ago(1), lastViewedAt: null }) })).toEqual([])
    expect(codes({ quote: quote() })).toEqual(["quote_ask"])
    expect(codes({ quote: quote(), spokeAt: ago(0, 5) })).toEqual([])
    // He opened it again after the talk: the talk is behind it.
    expect(codes({ quote: quote({ lastViewedAt: ago(0, 1) }), spokeAt: ago(0, 5) })).toEqual(["quote_ask"])
    for (const state of ["draft", "accepted", "rejected", "expired"] as const) expect(codes({ quote: quote({ state }) }), state).toEqual([])
  })

  it("asks for money only past the day, and only from somebody who may record it", () => {
    expect(codes({ money: money(invoice({ overdueDays: 0 })) })).toEqual([])
    expect(codes({ money: money(invoice()), can: { reply: true, pay: false, deal: true } })).toEqual([])
  })

  it("suggests the first call, then the first deal, and neither to an old acquaintance", () => {
    expect(codes({ touched: false, spokeAt: null, createdAt: ago(1), dealsEver: 0 })).toEqual(["first_call"])
    expect(codes({ touched: false, spokeAt: null, createdAt: ago(1), dealsEver: 0, hasPhone: false })).toEqual([])
    expect(codes({ spokeAt: ago(0, 1), createdAt: ago(3), dealsEver: 0 })).toEqual(["first_deal"])
    expect(codes({ spokeAt: ago(0, 1), createdAt: ago(40), dealsEver: 0 })).toEqual([])
    // Whoever does not see deals is not told that there are none.
    expect(codes({ spokeAt: ago(0, 1), createdAt: ago(3), dealsEver: null })).toEqual([])
  })
})

describe("how things stand", () => {
  const mood = (over: Partial<StepsInput> & { lastTouchAt?: string | null; meetingAhead?: boolean }) => cardMood({ ...base(over), lastTouchAt: over.lastTouchAt ?? ago(30), meetingAhead: over.meetingAhead ?? false })

  it("says nothing about somebody nothing is known of", () => {
    expect(cardMood({ ...base({ touched: false }), lastTouchAt: null, meetingAhead: false })).toBeNull()
    expect(mood({})).toMatchObject({ score: 75, level: "good", reasons: [] })
  })

  it("names every part of the number, the heaviest first, and rises when a reason is dealt with", () => {
    const bad = mood({ reviews: [review(3, ago(1))], conversation: talk(ago(0, 2)), money: money(invoice()) })!
    expect(bad).toMatchObject({ score: 15, level: "bad" })
    expect(bad.reasons.map((reason) => reason.code)).toEqual(["review_low", "waiting", "overdue"])
    expect(mood({ reviews: [review(3, ago(1))], spokeAt: ago(0, 1) })!.reasons.map((reason) => reason.code)).toEqual(["review_talked"])
    expect(mood({ reviews: [review(3, ago(1))], spokeAt: ago(0, 1) })!.score).toBe(67)
    expect(mood({ reviews: [review(10, ago(1))], lastTouchAt: ago(1), meetingAhead: true })).toMatchObject({ score: 100, level: "good" })
    expect(mood({ lastTouchAt: ago(80) })).toMatchObject({ score: 60, level: "watch", reasons: [{ code: "silent", value: 80 }] })
  })

  it("never leaves 5 to 100", () => {
    const tickets = [{ id: "x", number: "1", subject: "s", status: "open", late: true, at: ago(2) }]
    expect(mood({ reviews: [review(0, ago(1))], conversation: talk(ago(1)), money: money(invoice()), tickets, lastTouchAt: ago(90) })!.score).toBe(5)
  })
})

describe("the path and the last contact", () => {
  it("keeps the first turn and the latest five, and marks where he stands", () => {
    const points = Array.from({ length: 9 }, (_, index): PathPoint => ({ code: index === 0 ? "came" : "spoke", at: ago(90 - index * 10), tone: "done" }))
    const path = cardPath([...points].reverse())
    expect(path).toHaveLength(6)
    expect(path[0].code).toBe("came")
    expect(path.map((point) => point.tone)).toEqual(["done", "done", "done", "done", "done", "now"])
    expect(cardPath([points[0], { code: "review", at: ago(0), tone: "bad", score: 2 }]).at(-1)!.tone).toBe("bad")
  })

  it("takes the newest contact that has already happened", () => {
    expect(lastTouch([{ kind: "call", at: ago(3), by: null }, { kind: "meeting", at: ago(-2), by: null }, { kind: "message", at: ago(1), by: null }], now)).toMatchObject({ kind: "message" })
    expect(lastTouch([], now)).toBeNull()
  })
})

describe("one history", () => {
  const item = (id: string, at: string, over: Partial<FeedItem> = {}): FeedItem => ({ id, kind: "note", group: "note", at, lead: false, tone: "plain", title: null, text: null, href: null, by: null, meta: {}, ...over })
  const many = (prefix: string, count: number, step: number) => Array.from({ length: count }, (_, index) => item(`${prefix}${index}`, new Date(now.getTime() - index * step).toISOString()))

  it("shows nothing older than a source that may still hold more, so no page skips a row", () => {
    const dense = many("a", FEED_PAGE + 1, 60_000)
    const sparse = [item("b0", ago(0, 0)), item("b1", ago(30))]
    const { items, next } = mergePage([{ items: dense, full: true }, { items: sparse, full: false }], null)
    expect(items.map((one) => one.id)).toContain("b0")
    expect(items.map((one) => one.id)).not.toContain("b1")
    expect(next).not.toBeNull()
    expect(mergePage([{ items: sparse, full: false }], null)).toEqual({ items: sparse, next: null })
  })

  it("keeps rows of the same moment on one page: the next one asks for what is older", () => {
    const same = Array.from({ length: FEED_PAGE + 5 }, (_, index) => item(`s${index}`, ago(1)))
    expect(mergePage([{ items: same, full: false }], null)).toMatchObject({ next: null })
    expect(mergePage([{ items: same, full: false }], null).items).toHaveLength(FEED_PAGE + 5)
  })

  it("folds a chat of one day into one line and leaves another day and another chat alone", () => {
    const message = (id: string, at: string, conversationId: string) => item(id, at, { kind: "message", group: "talk", text: id, meta: { conversationId } })
    const folded = foldMessages([message("m1", ago(0, 1), "t"), message("m2", ago(0, 2), "t"), message("n1", ago(0, 3), "other"), message("m3", ago(1), "t")], (at) => at.slice(0, 10))
    expect(folded.map((one) => [one.id, one.meta.count ?? 1])).toEqual([["m1", 2], ["n1", 1], ["m3", 1]])
  })

  it("makes one row of a call and of what was written down after it", () => {
    const call = item("call:1", ago(0, 2), { kind: "call", group: "talk", by: "Aynur", text: null, meta: { answered: false } })
    const said = item("activity:1", ago(0, 1), { group: "talk", by: "Aynur", title: "Razıdır", text: "Sabah ödəyəcək", meta: { type: "call" } })
    expect(foldTalks([said, call])).toEqual([{ ...call, title: "Razıdır", text: "Sabah ödəyəcək", tone: "good", meta: { answered: true } }])
    // Somebody else's words, words written before the call or long after it are a talk of their own.
    expect(foldTalks([{ ...said, by: "Orxan" }, call])).toHaveLength(2)
    expect(foldTalks([call, { ...said, at: ago(0, 3) }])).toHaveLength(2)
    expect(foldTalks([said, { ...call, at: ago(1) }])).toHaveLength(2)
  })
})

describe("what a lead asks for", () => {
  const now = new Date("2026-12-24T12:00:00Z")
  const hours = (n: number) => new Date(now.getTime() - n * 3_600_000).toISOString()
  const input = (over: Partial<LeadStepsInput> = {}): LeadStepsInput => ({
    now, status: "new", createdAt: hours(3), hasPhone: true, spokeAt: null, conversation: null, tasks: [], tickets: [], meetingAhead: false, meetingHeld: false, deal: null, can: { reply: true, meet: true, convert: true, edit: true }, ...over,
  })
  const codes = (over: Partial<LeadStepsInput> = {}) => leadSteps(input(over)).map((step) => step.code)

  it("goes his way: a call, a meeting, a deal", () => {
    expect(leadSteps(input())).toEqual([{ code: "lead_call", since: hours(3) }])
    expect(codes({ spokeAt: hours(1) })).toEqual(["meet"])
    expect(codes({ spokeAt: hours(1), meetingAhead: true })).toEqual([])
    expect(leadSteps(input({ spokeAt: hours(1), meetingHeld: true }))).toEqual([{ code: "convert", why: "met" }])
    // «Fits» is somebody's word: the deal is offered whether or not a talk is written down.
    expect(codes({ status: "qualified", spokeAt: hours(1) })).toEqual(["convert"])
    // No meetings in the company: a talk leads straight to the deal.
    expect(leadSteps(input({ spokeAt: hours(1), can: { reply: true, meet: false, convert: true, edit: true } }))).toEqual([{ code: "convert", why: "spoken" }])
  })

  it("asks for a number only where he can be reached no other way", () => {
    expect(codes({ hasPhone: false })).toEqual(["add_phone"])
    const conversation = { id: "t", channel: "instagram", to: "1", waitingSince: null, answerable: true, messages: [] }
    expect(codes({ hasPhone: false, conversation })).toEqual([])
    expect(codes({ hasPhone: false, can: { reply: true, meet: true, convert: true, edit: false } })).toEqual([])
  })

  it("a closed lead is not called: the deal is opened, the lost one rests", () => {
    expect(leadSteps(input({ status: "converted", deal: { id: "d", name: "Kurs" } }))).toEqual([{ code: "open_deal", deal: { id: "d", name: "Kurs" } }])
    expect(codes({ status: "converted" })).toEqual([])
    expect(codes({ status: "lost" })).toEqual([])
  })

  it("says why the score is what it is: points that add up to it, the start first, words where there is nothing to add", () => {
    const why = (details: unknown) => scoreReasons(details).lines.map((line) => [line.key, line.word ?? line.value])
    const points = { start: 30, contactCompleteness: 25, person: 5, dealPotential: 8, engagementLevel: null, sourceQuality: null, recency: -5 }
    expect(why({ points, sourceHistory: { leads: 2, deals: 0 } })).toEqual([["start", 30], ["contactCompleteness", 25], ["dealPotential", 8], ["person", 5], ["recency", -5], ["engagementLevel", "notYet"], ["sourceQuality", "sourceNew"]])
    // A source with leads and no deals is not an unknown one, and neither is a fault of the lead.
    expect(why({ points: { ...points, person: 0, dealPotential: null, sourceQuality: 0 }, sourceHistory: { leads: 40, deals: 0 } })).toEqual([["start", 30], ["contactCompleteness", 25], ["recency", -5], ["dealPotential", "empty"], ["engagementLevel", "notYet"], ["sourceQuality", "sourceNoDeals"]])
    expect(why({ points: { ...points, sourceQuality: 0 }, sourceHistory: { leads: 40, deals: 2 } }).at(-2)).toEqual(["recency", -5])
    // A talk whose pluses and minuses met is a nought, not «hələ yox».
    expect(why({ points: { ...points, engagementLevel: 0 } })).toContainEqual(["engagementLevel", 0])
    // One scale for every bar: the longest gave the most.
    expect(scoreReasons({ points }).lines.slice(0, 3).map((line) => line.bar)).toEqual([86, 71, 23])
    expect([scoreReasons({ points }).beyond, scoreReasons({ points: { ...points, engagementLevel: 60 } }).beyond, scoreReasons({ points: { ...points, engagementLevel: -80 } }).beyond]).toEqual([null, "over", "under"])
  })

  it("reads the other scorers too: Da Vinci out of twenty, his silent rules in points, old rows in shares", () => {
    expect(scoreReasons({ aiPowered: true, factors: { recency: 20, dealPotential: 5 } }).lines).toEqual([{ key: "recency", kind: "of20", value: 20, bar: 100 }, { key: "dealPotential", kind: "of20", value: 5, bar: 25 }])
    expect(scoreReasons({ aiPowered: false, factors: { source: 20, email: 15 } }).lines.map((line) => [line.kind, line.value])).toEqual([["points", 20], ["points", 15]])
    expect(scoreReasons({ factors: { recency: 90, sourceQuality: 0, dealPotential: 35 } }).lines.map((line) => [line.key, line.kind, line.word ?? line.value])).toEqual([["recency", "share", 90], ["dealPotential", "share", 35], ["sourceQuality", "share", "sourceNew"]])
    for (const nothing of [null, undefined, "x", {}, { factors: [1] }, { factors: { a: "x" } }, { points: [] }]) expect(scoreReasons(nothing).lines).toEqual([])
  })
})
