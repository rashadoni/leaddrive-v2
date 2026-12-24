/**
 * The answers of one survey as a place to work (owner 2026-12-24, the third screen of docs/mockups/contact-lead-cards):
 * who is unhappy and has not been called yet, how many gave which score, what they speak about, and each answer with its
 * person. The rules are pure functions; `readSurveyResults` reads for them. «Unhappy», «happy» and «not called yet» are
 * the contact card's own (person-card/model.ts), so the card and this screen never disagree about one person.
 */
import { prisma } from "@/lib/prisma"
import type { Locale } from "@/i18n/routing"
import { customerPhonesHiddenFrom } from "@/lib/customer-phone-privacy"
import { getFieldPermissions, isFieldVisible } from "@/lib/field-filter"
import { highScore, lowScore, REVIEW_FRESH_DAYS } from "@/lib/person-card/model"
import { talksSince } from "@/lib/person-card/talks"
import type { CardViewer } from "@/lib/person-card/viewer"
import { countRemindable } from "./reminders"
import { scoreRange, shownQuestion } from "./survey-texts"
import { surveyTopics, type AnswerMood, type SurveyTopic } from "./topics"

/** The newest answers the screen lists; the figures above are of all of them. */
export const ANSWERS_LISTED = 500
const COUNTED = 5000
const DAY = 86_400_000

export interface SurveyAnswer {
  id: string
  score: number | null
  mood: AnswerMood | null
  comment: string | null
  at: string
  channel: string | null
  person: { id: string | null; name: string | null; phone: string | null; phones: string[] }
  ticket: { id: string; number: string } | null
  /** An unhappy answer somebody has to call about, or has already spoken about; null — nothing to do. */
  call: { state: "waiting" } | { state: "done"; at: string; by: string | null } | null
  /** The other questions, in the reader's words where they are the ready ones. */
  answers: Array<{ question: string | null; value: string }>
}

export interface SurveyResults {
  survey: { id: string; name: string; type: string; status: string; question: string | null; min: number; max: number }
  total: number
  /** NPS for the recommendation question, the average for the others; null while nobody has given a score. */
  figure: { kind: "nps"; value: number; change: number | null } | { kind: "average"; value: number; change: number | null } | null
  moods: { good: number; mid: number; bad: number }
  scores: Array<{ score: number; count: number; mood: AnswerMood }>
  topics: SurveyTopic[]
  sent: { invited: number; answered: number; byLink: number; remind: number }
  answers: SurveyAnswer[]
  /** What the settings below the answers change; only for those who may. */
  setup: { questions: unknown; triggers: unknown } | null
  can: { call: boolean; tasks: boolean; edit: boolean }
}

export function moodOf(type: string, score: number | null): AnswerMood | null {
  if (score === null) return null
  const review = { type, score, max: scoreRange(type).max }
  return lowScore(review) ? "bad" : highScore(review) ? "good" : "mid"
}

export function surveyFigure(type: string, rows: ReadonlyArray<{ score: number | null; at: Date }>, now: Date): SurveyResults["figure"] {
  const value = (part: ReadonlyArray<{ score: number | null }>): number | null => {
    const scored = part.filter((row): row is { score: number } => row.score !== null)
    if (scored.length === 0) return null
    if (type !== "nps") return Math.round((scored.reduce((sum, row) => sum + row.score, 0) / scored.length) * 10) / 10
    const share = (mood: AnswerMood) => scored.filter((row) => moodOf(type, row.score) === mood).length / scored.length
    return Math.round((share("good") - share("bad")) * 100)
  }
  const all = value(rows)
  if (all === null) return null
  // A month against the month before it — only where each has enough answers for the difference to mean anything.
  const within = (from: number, to: number) => rows.filter((row) => row.score !== null && row.at.getTime() > now.getTime() - from * DAY && row.at.getTime() <= now.getTime() - to * DAY)
  const recent = within(30, 0); const before = within(60, 30)
  const change = recent.length >= 5 && before.length >= 5 ? Math.round((value(recent)! - value(before)!) * 10) / 10 : null
  return { kind: type === "nps" ? "nps" : "average", value: all, change }
}

/** Waiting first — the unhappiest and the longest waiting of them — then the newest. */
export function inOrder(answers: readonly SurveyAnswer[]): SurveyAnswer[] {
  const waits = (answer: SurveyAnswer) => answer.call?.state === "waiting"
  return [...answers].sort((a, b) => Number(waits(b)) - Number(waits(a)) || (waits(a) ? (a.score ?? 0) - (b.score ?? 0) || a.at.localeCompare(b.at) : b.at.localeCompare(a.at)))
}

interface Row {
  id: string; score: number | null; comment: string | null; completedAt: Date; channel: string | null; answers: unknown
  contactId: string | null; ticketId: string | null; email: string | null; phone: string | null
}

const said = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null
  return Array.isArray(value) ? value.map(String).join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value)
}

export async function readSurveyResults(viewer: CardViewer, surveyId: string, options: { locale: Locale; now?: Date }): Promise<SurveyResults | null> {
  const now = options.now ?? new Date()
  const { orgId } = viewer
  const survey = (await prisma.survey.findFirst({ where: { id: surveyId, organizationId: orgId }, select: { id: true, name: true, type: true, status: true, questions: true, triggers: true, totalSent: true } })) as
    { id: string; name: string; type: string; status: string; questions: unknown; triggers: unknown; totalSent: number } | null
  if (!survey) return null
  const mine = { organizationId: orgId, surveyId }
  const [rows, total, byLink, access, remind] = (await Promise.all([
    prisma.surveyResponse.findMany({ where: mine, orderBy: { completedAt: "desc" }, take: COUNTED, select: { id: true, score: true, comment: true, completedAt: true, channel: true, answers: true, contactId: true, ticketId: true, email: true, phone: true } }),
    prisma.surveyResponse.count({ where: mine }),
    prisma.surveyResponse.count({ where: { ...mine, OR: [{ channel: "link" }, { channel: null }] } }),
    getFieldPermissions(orgId, viewer.role, "contact"),
    survey.status === "active" && viewer.can("campaigns", "write") ? countRemindable(orgId, surveyId, now) : 0,
  ])) as [Row[], number, number, Record<string, string>, number]
  const listed = rows.slice(0, ANSWERS_LISTED)
  const ids = (pick: (row: Row) => string | null) => [...new Set(listed.map(pick).filter((id): id is string => id !== null))]
  const seesContacts = viewer.can("contacts")
  const [contacts, tickets] = (await Promise.all([
    prisma.contact.findMany({ where: { organizationId: orgId, id: { in: ids((row) => row.contactId) } }, select: { id: true, fullName: true, phone: true, phones: true } }),
    prisma.ticket.findMany({ where: { organizationId: orgId, id: { in: ids((row) => row.ticketId) } }, select: { id: true, ticketNumber: true } }),
  ])) as [Array<{ id: string; fullName: string; phone: string | null; phones: string[] }>, Array<{ id: string; ticketNumber: string }>]
  const contactOf = new Map(contacts.map((row) => [row.id, row]))
  const ticketOf = new Map(tickets.map((row) => [row.id, row]))

  // Only the newest answer of a person can ask for a call, and only while it is fresh; a talk after it settles it.
  const fresh = new Date(now.getTime() - REVIEW_FRESH_DAYS * DAY)
  const unhappy = listed.filter((row) => row.contactId !== null && contactOf.has(row.contactId) && moodOf(survey.type, row.score) === "bad" && row.completedAt >= fresh)
  const people = [...new Set(unhappy.map((row) => row.contactId!))]
  const [talks, later] = await Promise.all([
    talksSince(orgId, people, fresh, now),
    (people.length ? prisma.surveyResponse.findMany({ where: { organizationId: orgId, contactId: { in: people }, score: { not: null }, completedAt: { gte: fresh } }, orderBy: { completedAt: "desc" }, select: { id: true, contactId: true } }) : []) as Promise<Array<{ id: string; contactId: string }>>,
  ])
  const newest = new Map<string, string>()
  for (const row of later) if (!newest.has(row.contactId)) newest.set(row.contactId, row.id)
  const speakers = [...new Set([...talks.values()].map((talk) => talk.by).filter((id): id is string => id !== null))]
  const names = new Map(((speakers.length ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: speakers } }, select: { id: true, name: true } }) : []) as Array<{ id: string; name: string | null }>).map((row) => [row.id, row.name]))
  const waitsFor = new Set(unhappy.map((row) => row.id))
  const callOf = (row: Row): SurveyAnswer["call"] => {
    if (!waitsFor.has(row.id)) return null
    const talk = talks.get(row.contactId!)
    if (talk && talk.at > row.completedAt) return { state: "done", at: talk.at.toISOString(), by: talk.by ? names.get(talk.by) ?? null : null }
    return newest.get(row.contactId!) === row.id ? { state: "waiting" } : null
  }

  const phoneShown = seesContacts && !customerPhonesHiddenFrom(viewer.auth) && isFieldVisible(access, viewer.role, "phone")
  const questions = (Array.isArray(survey.questions) ? survey.questions : []) as Array<{ id?: string; type?: string; label?: string }>
  const labelOf = new Map(questions.map((question) => [question.id, shownQuestion(question.label ?? "", options.locale)]))
  const main = questions.find((question) => question.type === survey.type) ?? questions[0]
  const answers = listed.map((row): SurveyAnswer => {
    const contact = row.contactId ? contactOf.get(row.contactId) ?? null : null
    const ticket = row.ticketId ? ticketOf.get(row.ticketId) ?? null : null
    const given = row.answers && typeof row.answers === "object" && !Array.isArray(row.answers) ? Object.entries(row.answers as Record<string, unknown>) : []
    return {
      id: row.id, score: row.score, mood: moodOf(survey.type, row.score), comment: row.comment?.trim() || null, at: row.completedAt.toISOString(), channel: row.channel,
      person: {
        id: contact && seesContacts ? contact.id : null, name: contact?.fullName ?? row.email ?? (phoneShown ? row.phone : null),
        phone: phoneShown ? contact?.phone ?? null : null, phones: phoneShown ? [contact?.phone, ...(contact?.phones ?? [])].filter((phone): phone is string => Boolean(phone?.trim())) : [],
      },
      ticket: ticket ? { id: ticket.id, number: ticket.ticketNumber } : null,
      call: callOf(row),
      // The score and the comment stand on the card already.
      answers: given.flatMap(([id, value]) => {
        const text = said(value)
        return text === null || id === main?.id || text === row.comment?.trim() ? [] : [{ question: labelOf.get(id) ?? null, value: text }]
      }),
    }
  })

  const range = scoreRange(survey.type)
  const moods = { good: 0, mid: 0, bad: 0 }
  const counts = new Map<number, number>()
  for (const row of rows) {
    const mood = moodOf(survey.type, row.score)
    if (mood === null) continue
    moods[mood] += 1
    counts.set(row.score!, (counts.get(row.score!) ?? 0) + 1)
  }
  return {
    survey: { id: survey.id, name: survey.name, type: survey.type, status: survey.status, question: main ? shownQuestion(main.label ?? "", options.locale) || null : null, min: range.min, max: range.max },
    total,
    figure: surveyFigure(survey.type, rows.map((row) => ({ score: row.score, at: row.completedAt })), now),
    moods,
    scores: Array.from({ length: range.max - range.min + 1 }, (_, i) => range.min + i).map((score) => ({ score, count: counts.get(score) ?? 0, mood: moodOf(survey.type, score)! })),
    topics: surveyTopics(answers),
    sent: { invited: survey.totalSent, answered: total - byLink, byLink, remind },
    answers: inOrder(answers),
    setup: viewer.can("campaigns", "write") ? { questions: survey.questions, triggers: survey.triggers } : null,
    can: { call: viewer.can("contacts", "write"), tasks: viewer.can("tasks", "write"), edit: viewer.can("campaigns", "write") },
  }
}
