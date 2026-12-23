/**
 * «Susan müştərilər» — the rules of reminders to a customer who went silent after our answer
 * (src/lib/inbox/follow-ups). Pure: the rule as stored and as sent, the clock, what an answer is, the
 * window Meta keeps, «do not write to me», and the words that go out. The pass over the database is
 * held on a real Postgres in inbox-follow-ups-postgres.test.ts.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  AFTER_MAX_MINUTES,
  FOLLOW_UPS_SETTINGS_KEY,
  LATE_LIMIT_MS,
  META_WINDOW_HOURS,
  RUN_KINDS,
  RUN_STATUSES,
  STEPS_MAX,
  TEXT_MAX,
  dueStep,
  followUpLanguage,
  followUpText,
  followUpTextProblem,
  isOurAnswer,
  mergeFollowUpInput,
  minutesOfTime,
  readFollowUpRule,
  saysNotInterested,
  silenceHorizonMs,
  windowOpen,
  withinSendHours,
  type FollowUpRule,
  type FollowUpStep,
} from "@/lib/inbox/follow-ups"

const T = new Date("2027-01-12T06:00:00.000Z") // a Tuesday; 10:00 in Baku
const at = (minutes: number) => new Date(T.getTime() + minutes * 60_000)
const HOUR = 60
const DAY = 24 * 60

const text = (az: string, ru = "", en = "") => ({ az, ru, en })
const step = (afterMinutes: number, az = "Sualınız qaldısa, buradayam.", ru = "", en = ""): FollowUpStep => ({ afterMinutes, kind: "text", text: text(az, ru, en) })
const OFF = readFollowUpRule({})

function merged(current: FollowUpRule, body: unknown, now = T): FollowUpRule {
  const result = mergeFollowUpInput(current, body, now)
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`)
  return result.value
}
function refused(current: FollowUpRule, body: unknown) {
  const result = mergeFollowUpInput(current, body, T)
  if (result.ok) throw new Error("accepted")
  return result.error
}

describe("the organization's rule", () => {
  it("is switched off, with the usual hours and every stop, until somebody saves one", () => {
    expect(OFF).toEqual({
      enabled: false, channels: {}, steps: [],
      stops: { otherChannel: true, staff: true, deal: true },
      hours: { from: "09:00", to: "21:00" },
    })
    expect(readFollowUpRule(null)).toEqual(OFF)
    expect(readFollowUpRule({ [FOLLOW_UPS_SETTINGS_KEY]: "on" })).toEqual(OFF)
  })

  it("reads back exactly what was saved", () => {
    const saved = merged(OFF, {
      enabled: true, channels: ["telegram", "whatsapp"],
      steps: [step(3 * HOUR, "{{contact.first_name}}, sualınız qaldısa, buradayam.", "Если остались вопросы — я на связи."), step(DAY)],
      stops: { staff: false }, hours: { from: "10:00", to: "24:00" },
    })
    expect(saved.channels).toEqual({ whatsapp: T.toISOString(), telegram: T.toISOString() })
    expect(saved.stops).toEqual({ otherChannel: true, staff: false, deal: true })
    expect(readFollowUpRule({ [FOLLOW_UPS_SETTINGS_KEY]: JSON.parse(JSON.stringify(saved)) })).toEqual(saved)
  })

  it("keeps the steps it can describe and sends no step it cannot", () => {
    const stored = {
      enabled: true, channels: { whatsapp: T.toISOString(), fax: T.toISOString(), telegram: "yesterday" },
      steps: [step(3 * HOUR), { afterMinutes: DAY, kind: "template", text: text("x") }, step(3 * DAY)],
    }
    const rule = readFollowUpRule({ [FOLLOW_UPS_SETTINGS_KEY]: stored })
    expect(rule.steps).toEqual([step(3 * HOUR)])
    expect(rule.channels).toEqual({ whatsapp: T.toISOString() })
    // Switched on with nothing it can send is switched off.
    expect(readFollowUpRule({ [FOLLOW_UPS_SETTINGS_KEY]: { enabled: true, steps: [{ afterMinutes: 30, kind: "text", text: text("x") }] } }).enabled).toBe(false)
  })

  it("starts each channel from the moment it was ticked — and every channel anew when the rule is switched on again", () => {
    const first = merged(OFF, { enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR)] }, at(0))
    const second = merged(first, { channels: ["whatsapp", "instagram"] }, at(600))
    expect(second.channels).toEqual({ whatsapp: at(0).toISOString(), instagram: at(600).toISOString() })
    // An edit of the text moves nothing.
    expect(merged(second, { steps: [step(4 * HOUR)] }, at(700)).channels).toEqual(second.channels)
    const off = merged(second, { enabled: false }, at(800))
    expect(Object.keys(off.channels)).toEqual(["whatsapp", "instagram"])
    const on = merged(off, { enabled: true }, at(900))
    expect(on.channels).toEqual({ whatsapp: at(900).toISOString(), instagram: at(900).toISOString() })
    // A channel taken away and ticked again starts anew as well.
    const without = merged(on, { channels: ["instagram"] }, at(950))
    expect(merged(without, { channels: ["instagram", "whatsapp"] }, at(1000)).channels).toEqual({ whatsapp: at(1000).toISOString(), instagram: at(900).toISOString() })
  })

  it("changes only what was sent", () => {
    const rule = merged(OFF, { enabled: true, channels: ["telegram"], steps: [step(3 * HOUR)], hours: { from: "08:00", to: "20:00" } })
    expect(merged(rule, {})).toEqual(rule)
    expect(merged(rule, { stops: { deal: false } })).toEqual({ ...rule, stops: { otherChannel: true, staff: true, deal: false } })
  })

  it("refuses what cannot be a rule, and says where", () => {
    const base = merged(OFF, { channels: ["whatsapp"], steps: [step(3 * HOUR)] })
    expect(refused(OFF, null)).toEqual({ field: "enabled", problem: "body" })
    expect(refused(OFF, { enabled: "yes" })).toEqual({ field: "enabled", problem: "boolean" })
    expect(refused(OFF, { enabled: true })).toEqual({ field: "steps", problem: "empty" })
    expect(refused(base, { enabled: true, steps: [] })).toEqual({ field: "steps", problem: "empty" })
    expect(refused(OFF, { channels: ["whatsapp", "email"] })).toEqual({ field: "channels", problem: "list" })
    expect(refused(OFF, { steps: "three" })).toEqual({ field: "steps", problem: "list" })
    expect(refused(OFF, { steps: Array.from({ length: STEPS_MAX + 1 }, (_, i) => step((i + 1) * DAY)) })).toEqual({ field: "steps", problem: "too_many" })
    expect(refused(OFF, { steps: [{ ...step(DAY), kind: "template" }] })).toEqual({ field: "steps", problem: "kind", step: 1 })
    expect(refused(OFF, { steps: [step(90)] })).toEqual({ field: "steps", problem: "after", step: 1 })
    expect(refused(OFF, { steps: [step(0)] })).toEqual({ field: "steps", problem: "after_range", step: 1 })
    expect(refused(OFF, { steps: [step(AFTER_MAX_MINUTES + 60)] })).toEqual({ field: "steps", problem: "after_range", step: 1 })
    expect(refused(OFF, { steps: [step(DAY), step(DAY)] })).toEqual({ field: "steps", problem: "after_order", step: 2 })
    expect(refused(OFF, { steps: [step(DAY), step(3 * HOUR)] })).toEqual({ field: "steps", problem: "after_order", step: 2 })
    expect(refused(OFF, { steps: [{ afterMinutes: DAY, kind: "text", text: "Salam" }] })).toEqual({ field: "steps", problem: "text", step: 1 })
    expect(refused(OFF, { steps: [step(DAY, "  ", "Привет")] })).toEqual({ field: "steps", problem: "text_empty", step: 1, language: "az" })
    expect(refused(OFF, { steps: [step(DAY, "a".repeat(TEXT_MAX + 1))] })).toEqual({ field: "steps", problem: "text_too_long", step: 1, language: "az" })
    expect(refused(OFF, { steps: [step(DAY, "Salam", "Меня зовут {{agent.name}}")] })).toEqual({ field: "steps", problem: "text_agent_name", step: 1, language: "ru" })
    expect(refused(OFF, { steps: [step(DAY, "Salam", "", "Dear {{customer}}")] })).toEqual({ field: "steps", problem: "text_unknown_word", step: 1, language: "en" })
    expect(refused(OFF, { steps: [step(DAY, "{{contact.first_name}}!")] })).toEqual({ field: "steps", problem: "text_no_words", step: 1, language: "az" })
    expect(refused(OFF, { stops: { staff: "no" } })).toEqual({ field: "stops", problem: "boolean" })
    for (const hours of [{ from: "21:00", to: "09:00" }, { from: "9:00", to: "21:00" }, { from: "09:00", to: "25:00" }, { from: "24:00", to: "24:00" }, { from: "09:00" }, "always"]) {
      expect(refused(OFF, { hours })).toEqual({ field: "hours", problem: "range" })
    }
  })

  it("names the same problems a text has when the screen asks", () => {
    expect(followUpTextProblem("Sualınız qaldısa, buradayam.")).toBeNull()
    expect(followUpTextProblem("{{contact.first_name}}, sualınız qaldı?")).toBeNull()
    expect(followUpTextProblem("")).toBeNull() // an optional language left empty
    expect(followUpTextProblem("{{ contact.name }} 👋")).toBe("no_words")
  })
})

describe("the clock", () => {
  it("reads a time of the day", () => {
    expect(minutesOfTime("09:30")).toBe(570)
    expect(minutesOfTime("24:00")).toBe(1440)
    for (const bad of ["9:30", "24:01", "ab:cd", "", null, 9]) expect(minutesOfTime(bad)).toBeNull()
  })

  it("sends inside the organization's hours on the organization's clock, and not a minute outside", () => {
    const rule = { hours: { from: "09:00", to: "21:00" } }
    // Baku is UTC+4 the year round.
    expect(withinSendHours(rule, new Date("2027-01-12T04:59:00Z"), "Asia/Baku")).toBe(false)
    expect(withinSendHours(rule, new Date("2027-01-12T05:00:00Z"), "Asia/Baku")).toBe(true)
    expect(withinSendHours(rule, new Date("2027-01-12T16:59:00Z"), "Asia/Baku")).toBe(true)
    expect(withinSendHours(rule, new Date("2027-01-12T17:00:00Z"), "Asia/Baku")).toBe(false)
    // The same moment is morning somewhere else.
    expect(withinSendHours(rule, new Date("2027-01-12T17:00:00Z"), "America/New_York")).toBe(true)
    expect(withinSendHours({ hours: { from: "00:00", to: "24:00" } }, new Date("2027-01-12T23:59:00Z"), "Asia/Baku")).toBe(true)
  })

  const steps = [step(3 * HOUR), step(DAY), step(3 * DAY)]

  it("brings the first step due after its hours of silence and not a minute before", () => {
    expect(dueStep({ anchorAt: at(0), sent: [], steps, now: at(3 * HOUR - 1) })).toBeNull()
    expect(dueStep({ anchorAt: at(0), sent: [], steps, now: at(3 * HOUR) })).toEqual({ step: 1, dueAt: at(3 * HOUR), late: false })
  })

  it("counts every step from our answer, one after another", () => {
    const sent = [{ step: 1, at: at(3 * HOUR) }]
    expect(dueStep({ anchorAt: at(0), sent, steps, now: at(DAY - 1) })).toBeNull()
    expect(dueStep({ anchorAt: at(0), sent, steps, now: at(DAY) })).toEqual({ step: 2, dueAt: at(DAY), late: false })
    const two = [...sent, { step: 2, at: at(DAY) }]
    expect(dueStep({ anchorAt: at(0), sent: two, steps, now: at(3 * DAY) })?.step).toBe(3)
    expect(dueStep({ anchorAt: at(0), sent: [...two, { step: 3, at: at(3 * DAY) }], steps, now: at(30 * DAY) })).toBeNull()
  })

  it("keeps the distance between two reminders after one that left late", () => {
    // The first reminder was due in the night and left 18 hours late; the second is 21 hours after the first by the rule.
    const sent = [{ step: 1, at: at(21 * HOUR) }]
    expect(dueStep({ anchorAt: at(0), sent, steps, now: at(DAY) })).toBeNull()
    expect(dueStep({ anchorAt: at(0), sent, steps, now: at(42 * HOUR) })).toEqual({ step: 2, dueAt: at(42 * HOUR), late: false })
  })

  it("marks a reminder that could not go within a day of its moment", () => {
    const late = dueStep({ anchorAt: at(0), sent: [], steps, now: new Date(at(3 * HOUR).getTime() + LATE_LIMIT_MS + 60_000) })
    expect(late).toMatchObject({ step: 1, late: true })
    expect(dueStep({ anchorAt: at(0), sent: [], steps, now: new Date(at(3 * HOUR).getTime() + LATE_LIMIT_MS) })?.late).toBe(false)
  })

  it("looks back as far as the last step can still go", () => {
    expect(silenceHorizonMs({ steps })).toBe(3 * DAY * 60_000 + LATE_LIMIT_MS + 60 * 60_000)
  })
})

describe("what our answer is", () => {
  const out = (metadata: Record<string, unknown>, status = "delivered") => ({ direction: "outbound", status, metadata })

  it("is a person's message or the AI's own reply", () => {
    expect(isOurAnswer(out({ authorType: "operator", authorName: "Aynur" }))).toBe(true)
    expect(isOurAnswer(out({ source: "business_app" }))).toBe(true)
    expect(isOurAnswer(out({ aiDraftApproved: true, approvedBy: "user-1", aiGenerated: true }))).toBe(true)
    expect(isOurAnswer(out({ aiAutoReply: true }))).toBe(true)
    expect(isOurAnswer(out({ bookingAgent: true }))).toBe(true)
  })

  it("is not the AI handing over, a canned text, a reminder, a message of no known author, or one that never left", () => {
    expect(isOurAnswer(out({ aiAutoReply: true, escalated: true }))).toBe(false)
    expect(isOurAnswer(out({ autoReply: true, keywordAutoReply: true }))).toBe(false)
    expect(isOurAnswer(out({ followUp: true }))).toBe(false)
    expect(isOurAnswer(out({}))).toBe(false) // a campaign, a booking reminder, a loyalty notice
    expect(isOurAnswer(out({ authorType: "operator" }, "failed"))).toBe(false)
    expect(isOurAnswer({ direction: "inbound", status: "delivered", metadata: {} })).toBe(false)
  })
})

describe("the window Meta keeps", () => {
  const wrote = (minutesAgo: number, metadata: unknown = {}) => ({ createdAt: at(-minutesAgo), metadata })

  it("keeps the same margin as the WhatsApp sender itself", () => {
    const sender = readFileSync(path.join(process.cwd(), "src/lib/whatsapp.ts"), "utf8")
    expect(sender).toMatch(new RegExp(`const SESSION_WINDOW_HOURS = ${META_WINDOW_HOURS}\\b`))
  })

  it("is open for free words until the twenty-third hour after the customer's own message", () => {
    for (const channel of ["whatsapp", "instagram", "facebook"]) {
      expect(windowOpen(channel, wrote(META_WINDOW_HOURS * 60 - 1), T)).toBe(true)
      expect(windowOpen(channel, wrote(META_WINDOW_HOURS * 60), T)).toBe(false)
      expect(windowOpen(channel, null, T)).toBe(false)
    }
  })

  it("is not opened by a comment under a post, and does not exist on Telegram and TikTok", () => {
    expect(windowOpen("instagram", wrote(10, { igComment: { commentId: "c1" } }), T)).toBe(false)
    expect(windowOpen("telegram", wrote(30 * DAY), T)).toBe(true)
    expect(windowOpen("tiktok", null, T)).toBe(true)
  })
})

describe("«do not write to me»", () => {
  it("hears a short refusal in three languages, with or without the diacritics", () => {
    for (const said of [
      "Maraqlı deyil", "maraqli deyil, sağ olun", "Lazım deyil", "Yazmayın mənə", "narahat etməyin",
      "Не интересно", "Спасибо, не надо", "неинтересно", "Не пишите мне больше", "Мне это не нужно",
      "Not interested, thanks", "No thanks", "Please don't write to me", "STOP", "стоп", "unsubscribe",
    ]) expect(saysNotInterested(said), said).toBe(true)
  })

  it("does not take a question, a long message or an ordinary one for a refusal", () => {
    for (const said of [
      "Qiymət maraqlıdır", "3 otaqlı variant varmı?", "Не интересно?", "ok", "Спасибо!", "", null,
      "Stop by tomorrow at ten", "Bu layihə mənə maraqlı deyil, amma ikinci binadakı üç otaqlı mənzil haqqında daha ətraflı yazın zəhmət olmasa",
      "Мне не нужно три комнаты, мне нужны две, в том же доме и на том же этаже, если есть",
    ]) expect(saysNotInterested(said), String(said)).toBe(false)
  })
})

describe("the words that go out", () => {
  const both = step(DAY, "{{contact.first_name}}, sualınız qaldısa, buradayam.", "{{contact.first_name}}, если остались вопросы — я на связи.")

  it("go in the language of the customer's last message, when the step has it", () => {
    expect(followUpLanguage(both, "Сколько стоит трёхкомнатная?")).toBe("ru")
    expect(followUpLanguage(both, "3 otaqlı neçəyədir?")).toBe("az")
    expect(followUpLanguage(both, "How much is the three-room flat?")).toBe("az") // no English text in this step
    expect(followUpLanguage(step(DAY, "Salam", "", "If you still have questions, I am here."), "How much is the three-room flat?")).toBe("en")
    expect(followUpLanguage(both, "👍")).toBe("az")
    expect(followUpLanguage(both, null)).toBe("az")
  })

  it("carry the customer's first name", () => {
    expect(followUpText(both, "az", "Orxan Həsənov")).toBe("Orxan, sualınız qaldısa, buradayam.")
    expect(followUpText(both, "ru", "Орхан")).toBe("Орхан, если остались вопросы — я на связи.")
    // A language the step does not have falls back to Azerbaijani.
    expect(followUpText(both, "en", "Orxan")).toBe("Orxan, sualınız qaldısa, buradayam.")
  })

  it("lose the greeting, not the sentence, when there is no name to say", () => {
    for (const name of [null, "", "  ", "+994 50 111 22 33", "@orxan_1990", "994501112233", "🔥🔥"]) {
      expect(followUpText(both, "az", name), String(name)).toBe("Sualınız qaldısa, buradayam.")
    }
    expect(followUpText(both, "ru", null)).toBe("Если остались вопросы — я на связи.")
    // Azerbaijani capitals: «i» becomes «İ».
    expect(followUpText(step(DAY, "{{contact.first_name}}, işiniz necədir?"), "az", null)).toBe("İşiniz necədir?")
    expect(followUpText(step(DAY, "Salam, {{contact.first_name}}! Sualınız qaldı?"), "az", null)).toBe("Salam! Sualınız qaldı?")
  })
})

describe("what a pass may write", () => {
  it("is exactly what the table accepts", () => {
    const migration = readFileSync(path.join(process.cwd(), "prisma/migrations/20270314090000_inbox_follow_up_runs/migration.sql"), "utf8")
    const listed = (constraint: string) => [...(migration.match(new RegExp(`"${constraint}" CHECK \\("\\w+" IN \\(([^)]+)\\)\\)`))?.[1] ?? "").matchAll(/'(\w+)'/g)].map((m) => m[1])
    expect(listed("inbox_follow_up_runs_kind_check")).toEqual([...RUN_KINDS])
    expect(listed("inbox_follow_up_runs_status_check")).toEqual([...RUN_STATUSES])
  })
})
