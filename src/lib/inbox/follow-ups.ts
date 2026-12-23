/**
 * «Susan müştərilər» — reminders to a customer who went silent after our answer: the rules
 * (owner 2026-12-22, plan docs/module-plans/ai-agent-sales-gaps.md, step 3: «Давай так»).
 *
 * A customer asked, we answered, the customer said nothing more. After N hours or days of that
 * silence the company's own words go to the customer again — «if you still have questions, I am
 * here» — up to four times, each later than the one before. The clock belongs to the silence, not
 * to a CRM event: it starts with our last answer, and it must stop the second the customer writes.
 *
 * Pure: the organization's one rule as stored and as sent, what a silence is, which step is due,
 * what the customer is sent and in which language, and the words that mean «do not write to me».
 * The pass over the database is `follow-ups-run.ts`; the screen (the next PR) reads the same
 * functions, so it cannot promise what the pass will not do.
 *
 * What a silence is. The newest thing in the conversation — reminders themselves, failed sends and
 * imported history aside — is OUR ANSWER: the AI's own reply (not the one in which it handed the
 * customer to a person) or a message positively known to be a person's. Anything else on top stops
 * the clock: a customer message of any kind (even «thanks» — the last word is theirs), and any
 * other message of the company (a campaign, an away text, a booking reminder), because then our
 * last word was not an answer and a «still interested?» after it would be about nothing.
 */

import { speakerOf } from "@/lib/inbox/ai-memory"
import { applySnippetVariables } from "@/lib/inbox/snippet-vars"
import { unknownReplyTokens } from "@/lib/inbox/saved-reply-text"
import { writtenIn } from "@/lib/inbox/whatsapp-reply-language"

export const FOLLOW_UPS_SETTINGS_KEY = "inboxFollowUps"

/** Where a reminder can go. E-mail, SMS and the website chat are not conversations of this kind. */
export const FOLLOW_UP_CHANNELS = ["whatsapp", "instagram", "facebook", "telegram", "tiktok"] as const
export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number]

/** Meta takes free words only within 24 hours of the customer's last message; 23 keeps clear of the edge. */
export const META_WINDOW_HOURS = 23
const WINDOWED_CHANNELS: ReadonlySet<string> = new Set(["whatsapp", "instagram", "facebook"])
export const channelHasWindow = (channel: string): boolean => WINDOWED_CHANNELS.has(channel)

/** More reminders than this annoy; the screen says so. */
export const STEPS_MAX = 4
export const AFTER_MIN_MINUTES = 60
export const AFTER_MAX_MINUTES = 30 * 24 * 60
/** Two reminders are never closer than this, in the rule or after a late send. */
export const STEP_GAP_MIN_MINUTES = 60
export const TEXT_MAX = 600
/** A reminder that could not go within this of its moment (night, a stopped job, «AI rejimi» off) is dropped. */
export const LATE_LIMIT_MS = 24 * 60 * 60 * 1000
export const HOURS_DEFAULT = { from: "09:00", to: "21:00" } as const

export type FollowUpLanguage = "az" | "ru" | "en"
export const FOLLOW_UP_LANGUAGES: readonly FollowUpLanguage[] = ["az", "ru", "en"]

/** Azerbaijani is always there; the other two are used when written and the customer writes in them. */
export type FollowUpText = Record<FollowUpLanguage, string>

export type FollowUpStep = {
  /** Minutes of silence, counted from our answer. Whole hours. */
  afterMinutes: number
  kind: "text"
  text: FollowUpText
}

export type FollowUpStops = {
  /** The customer wrote on another channel or called: reminders of this silence stop. */
  otherChannel: boolean
  /** An employee holds the conversation: a task to that employee instead of a message. */
  staff: boolean
  /** The customer's deal was won or lost: nothing more is sent. */
  deal: boolean
}

export type FollowUpRule = {
  enabled: boolean
  /**
   * The channels reminders go on, each with the moment it was switched on (ISO). A silence that began
   * before that moment is never reminded: on the day the rule is switched on, nobody from the old
   * conversations gets anything.
   */
  channels: Partial<Record<FollowUpChannel, string>>
  steps: FollowUpStep[]
  stops: FollowUpStops
  /** Local time of the organization, «HH:MM»; `to` may be «24:00». */
  hours: { from: string; to: string }
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null

const isChannel = (value: unknown): value is FollowUpChannel =>
  typeof value === "string" && (FOLLOW_UP_CHANNELS as readonly string[]).includes(value)

const TIME = /^(?:([01]\d|2[0-3]):([0-5]\d)|24:00)$/

/** «09:30» as minutes of the day; null when it is not a time. */
export function minutesOfTime(value: unknown): number | null {
  if (typeof value !== "string" || !TIME.test(value)) return null
  const [hours, minutes] = value.split(":").map(Number)
  return hours * 60 + minutes
}

const validHours = (from: unknown, to: unknown): boolean => {
  const start = minutesOfTime(from)
  const end = minutesOfTime(to)
  return start !== null && end !== null && start < end && from !== "24:00"
}

const AGENT_TOKEN = /\{\{\s*agent\.name\s*\}\}/i

/**
 * Why this text cannot be a reminder as written, or null. The same words the keyword bot can fill; and a
 * text has to say something besides them — «{{contact.first_name}}!» is a name, not a reminder, and for a
 * customer whose name is unknown it would be nothing at all.
 */
export function followUpTextProblem(text: string): "too_long" | "agent_name" | "unknown_word" | "no_words" | null {
  if (text.length > TEXT_MAX) return "too_long"
  if (AGENT_TOKEN.test(text)) return "agent_name"
  if (unknownReplyTokens(text).length > 0) return "unknown_word"
  if (text && !/[\p{L}\p{N}]/u.test(text.replace(/\{\{[^}]*\}\}/g, ""))) return "no_words"
  return null
}

function readText(value: unknown): FollowUpText {
  const stored = record(value) ?? {}
  const of = (language: FollowUpLanguage) => (typeof stored[language] === "string" ? (stored[language] as string).trim() : "")
  return { az: of("az"), ru: of("ru"), en: of("en") }
}

function readSteps(value: unknown): FollowUpStep[] {
  if (!Array.isArray(value)) return []
  const steps: FollowUpStep[] = []
  let previous = 0
  for (const item of value) {
    const step = record(item)
    const after = step?.afterMinutes
    if (!step || step.kind !== "text" || typeof after !== "number" || !Number.isInteger(after)) return steps
    if (after < AFTER_MIN_MINUTES || after > AFTER_MAX_MINUTES || after - previous < STEP_GAP_MIN_MINUTES) return steps
    const text = readText(step.text)
    if (!text.az || FOLLOW_UP_LANGUAGES.some((language) => followUpTextProblem(text[language]))) return steps
    steps.push({ afterMinutes: after, kind: "text", text })
    previous = after
    if (steps.length === STEPS_MAX) break
  }
  return steps
}

/**
 * The organization's rule as stored in `Organization.settings`. Nothing stored — switched off. A stored
 * rule that does not read (a step this build does not know) keeps the steps before it and no more:
 * a reminder nobody can describe is not sent.
 */
export function readFollowUpRule(settings: unknown): FollowUpRule {
  const stored = record(record(settings)?.[FOLLOW_UPS_SETTINGS_KEY]) ?? {}
  const channels: FollowUpRule["channels"] = {}
  const storedChannels = record(stored.channels) ?? {}
  for (const channel of FOLLOW_UP_CHANNELS) {
    const since = storedChannels[channel]
    if (typeof since === "string" && !Number.isNaN(Date.parse(since))) channels[channel] = since
  }
  const stops = record(stored.stops) ?? {}
  const hours = record(stored.hours)
  const steps = readSteps(stored.steps)
  return {
    enabled: stored.enabled === true && steps.length > 0,
    channels,
    steps,
    stops: { otherChannel: stops.otherChannel !== false, staff: stops.staff !== false, deal: stops.deal !== false },
    hours: hours && validHours(hours.from, hours.to)
      ? { from: hours.from as string, to: hours.to as string }
      : { ...HOURS_DEFAULT },
  }
}

export type FollowUpInputProblem = {
  field: "enabled" | "channels" | "steps" | "stops" | "hours"
  problem: string
  /** Which step, from 1, when the problem is one step's. */
  step?: number
  language?: FollowUpLanguage
}

/**
 * What an administrator sent, checked. Only the keys that were sent change. The moment a channel was
 * switched on is the server's: a channel ticked now — or every channel, when the rule itself goes from
 * off to on — starts from `now`, so nobody already silent is written to the minute somebody saves.
 */
export function mergeFollowUpInput(
  current: FollowUpRule,
  body: unknown,
  now: Date,
): { ok: true; value: FollowUpRule } | { ok: false; error: FollowUpInputProblem } {
  const sent = record(body)
  const refuse = (error: FollowUpInputProblem) => ({ ok: false as const, error })
  if (!sent) return refuse({ field: "enabled", problem: "body" })

  let enabled = current.enabled
  if ("enabled" in sent) {
    if (typeof sent.enabled !== "boolean") return refuse({ field: "enabled", problem: "boolean" })
    enabled = sent.enabled
  }

  let steps = current.steps
  if ("steps" in sent) {
    if (!Array.isArray(sent.steps)) return refuse({ field: "steps", problem: "list" })
    if (sent.steps.length > STEPS_MAX) return refuse({ field: "steps", problem: "too_many" })
    const next: FollowUpStep[] = []
    let previous = 0
    for (const [index, item] of sent.steps.entries()) {
      const at = index + 1
      const step = record(item)
      if (!step) return refuse({ field: "steps", problem: "step", step: at })
      if (step.kind !== "text") return refuse({ field: "steps", problem: "kind", step: at })
      const after = step.afterMinutes
      if (typeof after !== "number" || !Number.isInteger(after) || after % 60 !== 0) return refuse({ field: "steps", problem: "after", step: at })
      if (after < AFTER_MIN_MINUTES || after > AFTER_MAX_MINUTES) return refuse({ field: "steps", problem: "after_range", step: at })
      if (after - previous < STEP_GAP_MIN_MINUTES) return refuse({ field: "steps", problem: "after_order", step: at })
      const raw = record(step.text)
      if (!raw || FOLLOW_UP_LANGUAGES.some((language) => language in raw && typeof raw[language] !== "string")) {
        return refuse({ field: "steps", problem: "text", step: at })
      }
      const text = readText(raw)
      if (!text.az) return refuse({ field: "steps", problem: "text_empty", step: at, language: "az" })
      for (const language of FOLLOW_UP_LANGUAGES) {
        const problem = followUpTextProblem(text[language])
        if (problem) return refuse({ field: "steps", problem: `text_${problem}`, step: at, language })
      }
      next.push({ afterMinutes: after, kind: "text", text })
      previous = after
    }
    steps = next
  }

  let stops = current.stops
  if ("stops" in sent) {
    const raw = record(sent.stops)
    if (!raw) return refuse({ field: "stops", problem: "object" })
    stops = { ...current.stops }
    for (const key of ["otherChannel", "staff", "deal"] as const) {
      if (!(key in raw)) continue
      if (typeof raw[key] !== "boolean") return refuse({ field: "stops", problem: "boolean" })
      stops[key] = raw[key] as boolean
    }
  }

  let hours = current.hours
  if ("hours" in sent) {
    const raw = record(sent.hours)
    if (!raw || !validHours(raw.from, raw.to)) return refuse({ field: "hours", problem: "range" })
    hours = { from: raw.from as string, to: raw.to as string }
  }

  let chosen = Object.keys(current.channels).filter(isChannel)
  if ("channels" in sent) {
    if (!Array.isArray(sent.channels) || sent.channels.some((channel) => !isChannel(channel))) {
      return refuse({ field: "channels", problem: "list" })
    }
    chosen = FOLLOW_UP_CHANNELS.filter((channel) => (sent.channels as unknown[]).includes(channel))
  }

  if (enabled && steps.length === 0) return refuse({ field: "steps", problem: "empty" })

  const stamp = now.toISOString()
  const channels: FollowUpRule["channels"] = {}
  for (const channel of chosen) {
    channels[channel] = current.enabled && enabled && current.channels[channel] ? current.channels[channel] : stamp
  }
  return { ok: true, value: { enabled, channels, steps, stops, hours } }
}

/* ── The clock ── */

/** Minutes of the day at `now` on the organization's clock. */
export function localMinutes(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now)
  const of = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return of("hour") * 60 + of("minute")
}

/** Whether a reminder may go out now. A reminder that falls into the night waits for the morning. */
export function withinSendHours(rule: Pick<FollowUpRule, "hours">, now: Date, timeZone: string): boolean {
  const from = minutesOfTime(rule.hours.from) ?? 0
  const to = minutesOfTime(rule.hours.to) ?? 24 * 60
  const minute = localMinutes(now, timeZone)
  return minute >= from && minute < to
}

export type SentStep = { step: number; at: Date }

export type DueStep = { step: number; dueAt: Date; late: boolean }

/**
 * The reminder that comes next after `anchorAt` — our answer — and when. `sent` are the reminders of THIS
 * silence that already went. Null — all of them went, or the next is not due yet.
 *
 * Each step counts from the answer. After a reminder that left late (it waited for the morning) the next
 * keeps the distance the rule gives the two, so a customer never gets two reminders back to back.
 */
export function dueStep(input: { anchorAt: Date; sent: readonly SentStep[]; steps: readonly FollowUpStep[]; now: Date }): DueStep | null {
  const done = input.sent.reduce((most, row) => Math.max(most, row.step), 0)
  const step = input.steps[done]
  if (!step) return null
  let dueAt = input.anchorAt.getTime() + step.afterMinutes * 60_000
  const previous = input.steps[done - 1]
  const last = input.sent.find((row) => row.step === done)
  if (previous && last) dueAt = Math.max(dueAt, last.at.getTime() + (step.afterMinutes - previous.afterMinutes) * 60_000)
  if (input.now.getTime() < dueAt) return null
  return { step: done + 1, dueAt: new Date(dueAt), late: input.now.getTime() - dueAt > LATE_LIMIT_MS }
}

/** How far back a pass has to look for our answers: the last step, the grace after it and a spare hour. */
export function silenceHorizonMs(rule: Pick<FollowUpRule, "steps">): number {
  const last = rule.steps[rule.steps.length - 1]?.afterMinutes ?? 0
  return last * 60_000 + LATE_LIMIT_MS + 60 * 60_000
}

/* ── What a silence is ── */

export type LastMessage = { id: string; direction: string; status: string | null; metadata: unknown; createdAt: Date }

/** Whether the newest message of a conversation is our answer — the thing a reminder may follow. */
export function isOurAnswer(message: Pick<LastMessage, "direction" | "status" | "metadata">): boolean {
  const speaker = speakerOf(message)
  if (speaker === "employee") return true
  if (speaker !== "ai") return false
  return record(message.metadata)?.escalated !== true
}

/** Whether Meta still takes free words: the customer's last message of their own is recent enough. */
export function windowOpen(channel: string, lastInbound: { createdAt: Date; metadata: unknown } | null, now: Date): boolean {
  if (!channelHasWindow(channel)) return true
  if (!lastInbound) return false
  // A comment under a post opens no Direct window (lib/inbox/meta-reply-window).
  if (record(record(lastInbound.metadata)?.igComment)) return false
  return now.getTime() - lastInbound.createdAt.getTime() < META_WINDOW_HOURS * 60 * 60 * 1000
}

/* ── «Do not write to me» ── */

const AZ_FOLD: Record<string, string> = { ə: "e", ı: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g" }
/** Lower case without Azerbaijani diacritics and without «ё»: «Maraqlı deyil» and «maraqli deyil» are one phrase. */
const fold = (text: string): string =>
  text.replace(/İ/g, "i").toLowerCase().replace(/i̇/g, "i").replace(/[əıöüşçğ]/g, (letter) => AZ_FOLD[letter] ?? letter).replace(/ё/g, "е")

const DECLINES = [
  // az
  "maraqli deyil", "maraqlanmiram", "lazim deyil", "istemirem", "yazmayin", "yazmayin mene", "narahat etmeyin", "bezdirmeyin",
  // ru
  "не интересно", "неинтересно", "не интересует", "не надо", "не нужно", "не пишите", "не беспокойте", "отстаньте", "отпишите меня", "отписаться",
  // en
  "not interested", "no thanks", "no thank you", "do not write", "don t write", "dont write", "stop writing", "leave me alone", "unsubscribe",
] as const
/** A customer who means «no» says it shortly. A long message that contains the words usually asks for something else. */
const DECLINE_WORDS_MAX = 10

/**
 * The customer's last message says «not interested», «don't write» or STOP. Reminders of this silence
 * do not go: the answer that followed it was a goodbye, not an offer.
 */
export function saysNotInterested(body: string | null | undefined): boolean {
  const text = (body ?? "").trim()
  if (!text || text.includes("?")) return false
  const words = fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length === 0 || words.length > DECLINE_WORDS_MAX) return false
  if (words.length === 1 && (words[0] === "stop" || words[0] === "стоп")) return true
  const said = ` ${words.join(" ")} `
  return DECLINES.some((phrase) => said.includes(` ${phrase} `))
}

/* ── What the customer is sent ── */

/** The language of the reminder: the one the customer's last message is written in, when the step has it. */
export function followUpLanguage(step: Pick<FollowUpStep, "text">, customerText: string | null | undefined): FollowUpLanguage {
  const written = customerText ? writtenIn(customerText) : null
  return written && written !== "az" && step.text[written] ? written : "az"
}

/** A name that can be said to a person: it has a letter and is not a phone number or a handle. */
function sayableName(name: string | null | undefined): string | null {
  const value = (name ?? "").trim()
  if (!value || !/\p{L}/u.test(value) || /^[@+\d\s().-]+$/.test(value) || value.includes("@")) return null
  return value
}

/**
 * The words that go out. `{{contact.first_name}}` and the other words of «Hazır cavablar» are filled from
 * the customer's name; with no usable name the greeting that leaned on it goes too — «, sualınız qaldısa»
 * becomes «Sualınız qaldısa», not a sentence that starts with a comma.
 */
export function followUpText(step: Pick<FollowUpStep, "text">, language: FollowUpLanguage, customerName: string | null | undefined): string {
  const template = step.text[language] || step.text.az
  const name = sayableName(customerName)
  const filled = applySnippetVariables(template, { contact: { name, email: null } })
  if (name) return filled.trim()
  const bare = filled
    .replace(/^[\s,.;:!–—-]+/u, "")
    .replace(/\s+([,.;:!?])/gu, "$1")
    // «Salam, {{contact.first_name}}!» without a name is «Salam!», not «Salam,!».
    .replace(/[,;:]+([.!?])/gu, "$1")
    .replace(/ {2,}/g, " ")
    .trim()
  if (!bare) return ""
  const first = [...bare][0]
  return first.toLocaleUpperCase(language === "az" ? "az" : language) + bare.slice(first.length)
}

/* ── What a pass wrote about one reminder ── */

export const RUN_KINDS = ["text", "template", "task"] as const
export const RUN_STATUSES = ["claimed", "sent", "failed", "unknown", "skipped"] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

/**
 * Why a reminder did not reach the customer. Every one of them ends the reminders of that silence:
 * what did not go is not tried again.
 */
export const RUN_REASONS = [
  "too_late",
  "customer_declined",
  "stage_closed",
  "refused",
  "deal_closed",
  "answered_elsewhere",
  "outside_window",
  "no_address",
  "customer_replied",
  "send_failed",
  "send_unknown",
  "task_failed",
] as const
export type RunReason = (typeof RUN_REASONS)[number]

/** Conversation stages that mean the talk is over: nothing is sold by asking again. */
export const CLOSED_CUSTOMER_STAGES: ReadonlySet<string> = new Set(["sold", "not_sold", "no_result"])
/** A deal closed this recently stops reminders, unless the customer has another deal in play. */
export const DEAL_STOP_DAYS = 30

/**
 * What the reminders did over the last days — counted by follow-ups-results from the runs the pass wrote
 * and the conversations' own messages. The shape lives here because the screen reads it too.
 */
export type FollowUpResults = {
  days: number
  answerHours: number
  /** Customers (conversations) a reminder text went to. */
  reminded: number
  /** The reminder messages themselves: one customer may get several steps. */
  messages: number
  /** Of the reminded, those who wrote within `answerHours` after a reminder. */
  answered: number
  /** Reminded less than `answerHours` ago and silent so far: their time has not run out. */
  waiting: number
  /** Tasks given to the employee who holds the conversation, instead of a message. */
  tasks: number
  /** A step that was due and did not go. */
  notSent: {
    /** Meta's 23 hours had passed since the customer's message. */
    outsideWindow: number
    /** More than a day late (the night, or the job stood still). */
    late: number
    /** The channel refused, there was nowhere to write, or the task could not be made. */
    failed: number
  }
  /** The rule held back by itself: the customer declined, wrote elsewhere, the deal is closed… */
  stopped: number
}

/** Whether there is anything to show at all. */
export const hasFollowUpResults = (results: FollowUpResults): boolean =>
  results.reminded + results.tasks + results.stopped + results.notSent.outsideWindow + results.notSent.late + results.notSent.failed > 0
