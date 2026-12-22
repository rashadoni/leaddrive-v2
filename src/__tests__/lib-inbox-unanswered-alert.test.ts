/**
 * «Клиент без ответа N минут» — the rules (src/lib/inbox/unanswered-alert): the stored setting, what
 * counts as an answer, when a waiting episode begins, which rung is due and what one person is told.
 * The pass over a real database is inbox-unanswered-alert-postgres.
 */
import { describe, expect, it } from "vitest"
import {
  EPISODE_MAX_AGE_MS,
  MINUTES_DEFAULT,
  dueLevel,
  isClosingMessage,
  mergeUnansweredAlertInput,
  narrowWindowMs,
  noticesForPerson,
  outboundKind,
  readUnansweredAlertSettings,
  waitedMinutes,
  waitingEpisode,
  type AlertMessage,
  type DueConversation,
  type UnansweredAlertSettings,
} from "@/lib/inbox/unanswered-alert"

const T0 = new Date("2026-12-22T10:00:00.000Z")
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)

let seq = 0
const inbound = (minutes: number, body = "3 otaqlı variant varmı?", extra: Partial<AlertMessage> = {}): AlertMessage =>
  ({ id: `in-${++seq}`, direction: "inbound", body, status: "delivered", messageType: "text", metadata: {}, createdAt: at(minutes), ...extra })
const outbound = (minutes: number, metadata: Record<string, unknown> = { authorType: "operator", authorName: "Aynur" }, body = "Bəli, var.", status = "delivered"): AlertMessage =>
  ({ id: `out-${++seq}`, direction: "outbound", body, status, messageType: "text", metadata, createdAt: at(minutes) })

const AI = { autoReply: true, aiAutoReply: true }
const settings = (over: Partial<UnansweredAlertSettings> = {}): UnansweredAlertSettings =>
  ({ ...readUnansweredAlertSettings({ inboxUnansweredAlert: { enabled: true } }), ...over })

describe("the stored setting", () => {
  it("nothing stored is switched off, with the defaults an administrator would first see", () => {
    expect(readUnansweredAlertSettings(null)).toEqual({
      enabled: false, enabledAt: null, minutes: MINUTES_DEFAULT, people: [], push: true, onlyBusinessHours: true, second: null, aiCounts: true,
    })
    expect(readUnansweredAlertSettings({ inboxUnansweredAlert: "yes" }).enabled).toBe(false)
  })

  it("a stored value out of range reads as the default, never as a broken number", () => {
    const read = readUnansweredAlertSettings({ inboxUnansweredAlert: { enabled: true, minutes: 0, people: ["u1", "u1", " ", 7], second: { userId: "u2", afterMinutes: 9000 }, enabledAt: "not a date" } })
    expect(read.minutes).toBe(MINUTES_DEFAULT)
    expect(read.people).toEqual(["u1"])
    expect(read.second).toEqual({ userId: "u2", afterMinutes: 20 })
    expect(read.enabledAt).toBeNull()
  })

  it("a save changes only what it names", () => {
    const current = settings({ minutes: 15, people: ["u1"], second: { userId: "u2", afterMinutes: 30 } })
    const merged = mergeUnansweredAlertInput(current, { aiCounts: false }, T0)
    expect(merged).toEqual({ ok: true, value: { ...current, aiCounts: false } })
  })

  it("switching it on stamps the moment; saving it while on does not move the stamp", () => {
    const off = readUnansweredAlertSettings(null)
    const on = mergeUnansweredAlertInput(off, { enabled: true }, T0)
    expect(on.ok && on.value.enabledAt).toBe(T0.toISOString())
    const again = mergeUnansweredAlertInput(on.ok ? on.value : off, { enabled: true, minutes: 5 }, at(90))
    expect(again.ok && again.value.enabledAt).toBe(T0.toISOString())
    const back = mergeUnansweredAlertInput({ ...(again.ok ? again.value : off), enabled: false }, { enabled: true }, at(200))
    expect(back.ok && back.value.enabledAt).toBe(at(200).toISOString())
  })

  it.each([
    [{ minutes: 1 }, "minutes"], [{ minutes: 121 }, "minutes"], [{ minutes: 7.5 }, "minutes"], [{ minutes: "10" }, "minutes"],
    [{ enabled: "yes" }, "enabled"], [{ people: "u1" }, "people"], [{ people: ["u1", ""] }, "people"],
    [{ people: Array.from({ length: 21 }, (_, i) => `u${i}`) }, "people"],
    [{ second: { userId: "", afterMinutes: 20 } }, "second"], [{ second: { userId: "u2", afterMinutes: 2 } }, "second"],
    [{ aiCounts: 1 }, "aiCounts"],
  ])("refuses %j and names the field", (body, field) => {
    const merged = mergeUnansweredAlertInput(settings(), body, T0)
    expect(merged.ok).toBe(false)
    expect(!merged.ok && merged.error.field).toBe(field)
  })

  it("the second person is removed with null", () => {
    const merged = mergeUnansweredAlertInput(settings({ second: { userId: "u2", afterMinutes: 20 } }), { second: null }, T0)
    expect(merged.ok && merged.value.second).toBeNull()
  })
})

describe("what an answer is", () => {
  it("a person, the AI, the AI handing over, a canned message — and a failed send is nobody's answer", () => {
    expect(outboundKind(outbound(1))).toBe("person")
    expect(outboundKind(outbound(1, { source: "business_app" }))).toBe("person")
    expect(outboundKind(outbound(1, {}))).toBe("person")
    expect(outboundKind(outbound(1, AI))).toBe("ai")
    expect(outboundKind(outbound(1, { aiAutoReply: true, bookingAgent: true }))).toBe("ai")
    expect(outboundKind(outbound(1, { ...AI, escalated: true }))).toBe("ai_handoff")
    expect(outboundKind(outbound(1, { autoReply: true, chatbotRuleId: "r1" }))).toBe("canned")
    expect(outboundKind(outbound(1, { autoReply: true, followUp: true }))).toBe("canned")
    expect(outboundKind(outbound(1, undefined, "Bəli", "failed"))).toBeNull()
    expect(outboundKind(inbound(1))).toBeNull()
  })

  it("an AI draft a person sent is that person's answer, edited or not", () => {
    expect(outboundKind(outbound(1, { ...AI, aiDraftApproved: true, approvedBy: "u1" }))).toBe("person")
    expect(outboundKind(outbound(1, { autoReply: true, aiAutoReply: false, aiDraftApproved: true, approvedBy: "u1", authorType: "operator" }))).toBe("person")
  })
})

describe("a thank-you asks for nothing", () => {
  it.each(["Təşəkkürlər", "Çox sağ olun!", "sag olun", "Спасибо большое", "ok", "Thanks", "👍", "🙏🙏", "Понятно, спасибо"])("%s", (body) => {
    expect(isClosingMessage({ body, messageType: "text" })).toBe(true)
  })
  it.each(["Bəli", "Göndərin", "Təşəkkürlər, bəs qiymət?", "Спасибо, а когда можно прийти", "ok?", ".", "", "Sağ olun, sabah gələcəm baxmağa mütləq"])("not «%s»", (body) => {
    expect(isClosingMessage({ body, messageType: "text" })).toBe(false)
  })
  it("a photo with a thankful caption is still a photo", () => {
    expect(isClosingMessage({ body: "Təşəkkürlər", messageType: "image" })).toBe(false)
  })
})

describe("the waiting episode", () => {
  const read = (messages: AlertMessage[], opts: Partial<{ aiCounts: boolean; since: Date | null }> = {}) =>
    waitingEpisode(messages, { aiCounts: true, since: null, ...opts })

  it("begins at the first message nobody answered, not at the latest one", () => {
    const first = inbound(0)
    expect(read([first, inbound(3, "Alo?"), inbound(7, "Kimsə var?")])).toEqual({ messageId: first.id, since: at(0) })
  })

  it("a person's answer ends it; the next message begins a new one", () => {
    expect(read([inbound(0), outbound(4)])).toBeNull()
    const next = inbound(9, "Qiyməti neçədir?")
    expect(read([inbound(0), outbound(4), next])).toEqual({ messageId: next.id, since: at(9) })
  })

  it("the AI's answer ends it only where the organization says so", () => {
    const first = inbound(0)
    const thread = [first, outbound(1, AI)]
    expect(read(thread, { aiCounts: true })).toBeNull()
    expect(read(thread, { aiCounts: false })).toEqual({ messageId: first.id, since: at(0) })
  })

  it("the reply in which the AI hands the customer to a person does not end it", () => {
    const first = inbound(0)
    expect(read([first, outbound(1, { ...AI, escalated: true }, "Sizi menecerə yönləndirirəm.")])).toEqual({ messageId: first.id, since: at(0) })
  })

  it("a keyword rule, an away text and a follow-up nudge do not end it", () => {
    const first = inbound(0)
    expect(read([first, outbound(1, { autoReply: true, chatbotRuleId: "r1" }), outbound(2, { autoReply: true, followUp: true })])).toEqual({ messageId: first.id, since: at(0) })
  })

  it("a failed send answered nobody", () => {
    const first = inbound(0)
    expect(read([first, outbound(2, undefined, "Bəli", "failed")])).toEqual({ messageId: first.id, since: at(0) })
  })

  it("imported history, a public comment and a stale re-read begin nothing", () => {
    expect(read([
      inbound(0, "köhnə", { historyImportedAt: at(0) }),
      inbound(1, "köhnə", { metadata: { historyImport: true } }),
      inbound(2, "+", { metadata: { igComment: { id: "c1" } } }),
      inbound(3, "gecikmiş", { metadata: { chatwootPollingAutomationSuppressed: "source-too-old" } }),
    ])).toBeNull()
  })

  it("what was written before the alert was switched on begins nothing — the next message does", () => {
    const later = inbound(30, "Hələ də gözləyirəm")
    expect(read([inbound(0)], { since: at(10) })).toBeNull()
    expect(read([inbound(0), later], { since: at(10) })).toEqual({ messageId: later.id, since: at(30) })
  })

  it("a thank-you after an answer that asked nothing begins none", () => {
    expect(read([inbound(0), outbound(2, undefined, "Bəli, 3 otaqlı var."), inbound(3, "Çox sağ olun!")])).toBeNull()
  })

  it("after our own question even «ok» is the customer's turn", () => {
    const ok = inbound(3, "ok")
    expect(read([inbound(0), outbound(2, undefined, "Planı göndərim?"), ok])).toEqual({ messageId: ok.id, since: at(3) })
  })

  it("a thank-you with nothing before it is a message like any other", () => {
    const lone = inbound(0, "Təşəkkürlər")
    expect(read([lone])).toEqual({ messageId: lone.id, since: at(0) })
  })

  it("a question after a thank-you begins at the question", () => {
    const question = inbound(6, "Bəs ipoteka ilə olur?")
    expect(read([inbound(0), outbound(2, undefined, "Bəli, var."), inbound(3, "Təşəkkürlər"), question])).toEqual({ messageId: question.id, since: at(6) })
  })
})

describe("which rung is due", () => {
  const episode = { messageId: "m1", since: at(0) }
  const none = { messageId: null, level: null, at: null }

  it("nothing before N minutes, the first notice from the N-th", () => {
    expect(dueLevel(episode, none, settings({ minutes: 10 }), at(9))).toBe(0)
    expect(dueLevel(episode, none, settings({ minutes: 10 }), at(10))).toBe(1)
  })

  it("an episode already announced is not announced again", () => {
    expect(dueLevel(episode, { messageId: "m1", level: 1, at: at(10) }, settings({ minutes: 10 }), at(55))).toBe(0)
  })

  it("the stamp of an earlier episode does not hide a new one", () => {
    expect(dueLevel({ messageId: "m2", since: at(40) }, { messageId: "m1", level: 2, at: at(30) }, settings({ minutes: 10 }), at(51))).toBe(1)
  })

  it("the second person is told M minutes after the first notice went out — not after the customer wrote", () => {
    const withSecond = settings({ minutes: 10, second: { userId: "u2", afterMinutes: 20 } })
    // The customer wrote at night; the first notice went out 600 minutes later, in the morning.
    const stamp = { messageId: "m1", level: 1, at: at(600) }
    expect(dueLevel(episode, stamp, withSecond, at(601))).toBe(0)
    expect(dueLevel(episode, stamp, withSecond, at(619))).toBe(0)
    expect(dueLevel(episode, stamp, withSecond, at(620))).toBe(2)
    expect(dueLevel(episode, { ...stamp, level: 2 }, withSecond, at(700))).toBe(0)
  })

  it("without a second person there is no second rung", () => {
    expect(dueLevel(episode, { messageId: "m1", level: 1, at: at(10) }, settings({ minutes: 10 }), at(500))).toBe(0)
  })

  it("a wait older than four days is old news", () => {
    expect(dueLevel(episode, none, settings(), new Date(T0.getTime() + EPISODE_MAX_AGE_MS + 60_000))).toBe(0)
  })

  it("the notice says whole minutes, never zero", () => {
    expect(waitedMinutes(episode, at(12))).toBe(12)
    expect(waitedMinutes(episode, new Date(T0.getTime() + 20_000))).toBe(1)
  })

  it("the minute pass looks back as far as either rung can newly come due", () => {
    expect(narrowWindowMs(settings({ minutes: 10 }))).toBe(20 * 60_000)
    expect(narrowWindowMs(settings({ minutes: 10, second: { userId: "u2", afterMinutes: 20 } }))).toBe(40 * 60_000)
  })
})

describe("what one person is told", () => {
  const due = (id: string, offHours = false): DueConversation => ({ conversationId: id, messageId: `m-${id}`, channelConfigId: null, minutes: 12, offHours })

  it("up to three customers are a notice each", () => {
    expect(noticesForPerson([due("a"), due("b"), due("c")]).map((notice) => notice.type)).toEqual(["one", "one", "one"])
  })

  it("more than three are one line", () => {
    const notices = noticesForPerson([due("a"), due("b"), due("c"), due("d")])
    expect(notices).toHaveLength(1)
    expect(notices[0].type).toBe("many")
    expect(notices[0].type === "many" && notices[0].items.map((item) => item.conversationId)).toEqual(["a", "b", "c", "d"])
  })

  it("those who waited through closed hours are one line, apart from the day's", () => {
    const notices = noticesForPerson([due("n1", true), due("n2", true), due("n3", true), due("d1")])
    expect(notices.map((notice) => notice.type)).toEqual(["off_hours", "one"])
    expect(notices[0].type === "off_hours" && notices[0].items).toHaveLength(3)
  })

  it("one customer of the night is named like any other", () => {
    expect(noticesForPerson([due("n1", true)]).map((notice) => notice.type)).toEqual(["one"])
  })

  it("nobody due — nothing said", () => {
    expect(noticesForPerson([])).toEqual([])
  })
})
