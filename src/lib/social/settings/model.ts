/**
 * «Parametrlər» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): who is told of a complaint, and how
 * the replies the AI prepares should sound. Pure: what is stored, what was sent, when a notice is due.
 */
import { REPORT_PEOPLE_MAX } from "@/lib/call-quality/weekly-report"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { NOTICE_TIMES, REPLY_TONES, type NoticeTime, type ReplyTone } from "./options"

/** From nine; the pass goes on until one, so a restart at nine costs nobody the notice. */
const MORNING = { from: 9, to: 13 }

export interface ComplaintNotice {
  enabled: boolean
  /** When it was last switched on (ISO): what was found before is not news. */
  since: string | null
  /** Empty — the managers and administrators. */
  people: string[]
  mail: boolean
  when: NoticeTime
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {})
const ids = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((id) => typeof id === "string" && id.trim()) ? [...new Set(value.map((id: string) => id.trim()))] : null
const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null => list.find((one) => one === value) ?? null

/** `Organization.settings.socialComplaintNotice`; nothing stored — switched off. */
export function readComplaintNotice(settings: unknown): ComplaintNotice {
  const stored = record(record(settings).socialComplaintNotice)
  return {
    enabled: stored.enabled === true,
    since: typeof stored.since === "string" && !Number.isNaN(Date.parse(stored.since)) ? stored.since : null,
    people: (ids(stored.people) ?? []).slice(0, REPORT_PEOPLE_MAX),
    mail: stored.mail === true,
    when: oneOf(NOTICE_TIMES, stored.when) ?? "now",
  }
}

/** `null` — the AI chooses by the post itself, as it did before the company could say. */
export const readReplyTone = (settings: unknown): ReplyTone | null => oneOf(REPLY_TONES, record(settings).socialReplyTone)

/** Only what was sent changes; `null` — not a setting of ours. */
export function mergeComplaintNotice(current: ComplaintNotice, body: unknown, now: Date): ComplaintNotice | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null
  const sent = body as Record<string, unknown>
  if (Object.keys(sent).some((key) => !["enabled", "people", "mail", "when"].includes(key))) return null
  const next = { ...current }
  for (const key of ["enabled", "mail"] as const) {
    if (!(key in sent)) continue
    if (typeof sent[key] !== "boolean") return null
    next[key] = sent[key]
  }
  if ("when" in sent) {
    const when = oneOf(NOTICE_TIMES, sent.when)
    if (!when) return null
    next.when = when
  }
  if ("people" in sent) {
    const people = ids(sent.people)
    if (!people || people.length > REPORT_PEOPLE_MAX) return null
    next.people = people
  }
  if (next.enabled && !current.enabled) next.since = now.toISOString()
  return next
}

export function noticeIsDue(notice: ComplaintNotice, now: Date, zone: string): boolean {
  if (!notice.enabled || !notice.since) return false
  if (notice.when === "now") return true
  const { hour } = zoneDay(now, zone)
  return hour >= MORNING.from && hour < MORNING.to
}
