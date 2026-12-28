/**
 * Personnel → «Vakansiyalar»: whom the company looks for and who has applied (docs/module-plans/hr.md 4.2; owner 2026-12-28,
 * mock docs/mockups/personnel-hiring — «Давай, строй подбор»). The store is hiring-store.ts, the candidate's page hiring-link.ts.
 *
 *   new → call → meet → offer → hired
 *
 *   new    nobody has talked to them yet;
 *   call   there was no answer, or they think it over: call again;
 *   meet   a day and an hour are named;
 *   offer  the job is offered; `agreedAt` — they said yes and whoever runs Personnel takes them on;
 *   hired  an employee's card was made from them.
 *
 * Whoever does not fit leaves the board from any stage with a reason and can be brought back. A candidate is neither a
 * contact nor a lead. Nobody is sorted or refused by a machine: the program only asks what to do next.
 *
 * Pure — the screen and the server read the same rules.
 */
import { isWholePhoneNumber } from "@/lib/phone-countries"
import { readPay } from "@/lib/mtm/positions"

export const HIRING_STAGES = ["new", "call", "meet", "offer", "hired"] as const
export type HiringStage = (typeof HIRING_STAGES)[number]
/** The mark of the link they opened; `hand` — written in by HR. */
export const HIRING_LINK_SOURCES = ["insta", "site", "wa", "qr", "team"] as const
export const HIRING_SOURCES = [...HIRING_LINK_SOURCES, "hand"] as const
export type HiringSource = (typeof HIRING_SOURCES)[number]
export const REJECT_REASONS = ["experience", "pay", "own", "other"] as const
export type RejectReason = (typeof REJECT_REASONS)[number]
/** What is ready to be ticked for the advertisement; the words are the screen's, in the reader's language. */
export const READY_WANTS = ["experience", "russian", "fulltime", "teach", "licence"] as const
export type ReadyWant = (typeof READY_WANTS)[number]
export const readyWant = (want: string): ReadyWant | null => READY_WANTS.find((one) => want === `ready:${one}`) ?? null

/** A company that does not look for people closes the page (Personnel → Settings); on unless it did. */
export const HIRING_SETTING_KEY = "attendanceHiringEnabled"

export const VACANCY_TITLE_MAX = 100
export const VACANCY_HEADCOUNT_MAX = 999
export const VACANCY_WANTS_MAX = 12
export const VACANCY_WANT_MAX = 120
export const VACANCY_ABOUT_MAX = 2000
export const VACANCY_PLACE_MAX = 150
export const CANDIDATE_NAME_MAX = 100
export const CANDIDATE_NOTE_MAX = 2000
export const RESUME_MAX_BYTES = 5 * 1024 * 1024
/** Candidates and their files are erased this long after the vacancy was closed. */
export const CANDIDATE_KEEP_MONTHS = 6
/** A meeting is not named further ahead than this. */
export const MEETING_AHEAD_DAYS = 180

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const oneLine = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")
const lines = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "")
const idOf = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length <= 191 ? value : null)

export type VacancyProblem = "title:required" | "title:long" | "headcount:range" | "pay:number" | "pay:range" | "pay:order" | "wants:many" | "wants:long" | "about:long" | "place:long" | "lead:unknown" | "position:unknown"
export interface VacancyFields {
  title: string
  positionId: string | null
  headcount: number
  pay: { fromCents: number | null; toCents: number | null } | null
  wants: string[]
  about: string | null
  place: string | null
  leadUserId: string | null
}
export function readVacancy(raw: unknown): { ok: true; fields: VacancyFields } | { ok: false; problem: VacancyProblem } {
  const r = record(raw), title = oneLine(r.title)
  if (!title) return { ok: false, problem: "title:required" }
  if (title.length > VACANCY_TITLE_MAX) return { ok: false, problem: "title:long" }
  if (!Number.isInteger(r.headcount) || (r.headcount as number) < 1 || (r.headcount as number) > VACANCY_HEADCOUNT_MAX) return { ok: false, problem: "headcount:range" }
  let pay: VacancyFields["pay"] = null
  if (r.pay !== null && r.pay !== undefined) {
    const from = readPay(record(r.pay).from), to = readPay(record(r.pay).to)
    if (!from.ok) return { ok: false, problem: `pay:${from.problem}` }
    if (!to.ok) return { ok: false, problem: `pay:${to.problem}` }
    if (from.cents && to.cents && from.cents > to.cents) return { ok: false, problem: "pay:order" }
    // A zero is an empty field, not a job for nothing.
    if (from.cents || to.cents) pay = { fromCents: from.cents || null, toCents: to.cents || null }
  }
  const wants = [...new Set((Array.isArray(r.wants) ? r.wants : []).map(oneLine).filter(Boolean))]
  if (wants.length > VACANCY_WANTS_MAX) return { ok: false, problem: "wants:many" }
  // `ready:` is the program's own; a word of it nobody knows is not printed to a candidate.
  if (wants.some((want) => want.length > VACANCY_WANT_MAX || (want.startsWith("ready:") && !readyWant(want)))) return { ok: false, problem: "wants:long" }
  const about = lines(r.about), place = oneLine(r.place)
  if (about.length > VACANCY_ABOUT_MAX) return { ok: false, problem: "about:long" }
  if (place.length > VACANCY_PLACE_MAX) return { ok: false, problem: "place:long" }
  return { ok: true, fields: { title, positionId: idOf(r.positionId), headcount: r.headcount as number, pay, wants, about: about || null, place: place || null, leadUserId: idOf(r.leadUserId) } }
}

export type CandidateProblem = "name:required" | "name:long" | "phone:required" | "phone:number" | "phone:taken" | "email:format" | "note:long" | "source:required" | "referredBy:unknown" | "consent:required" | "file:type" | "file:large" | "stars:range" | "at:required" | "at:past" | "at:far" | "reason:required" | "hireDate:date" | "position:long"
export interface CandidateFields { name: string; phone: string; email: string | null; source: HiringSource; referredBy: string | null; note: string }
/** «+994 50 123-45-67» → «+994501234567». */
export const plainPhone = (value: unknown) => (typeof value === "string" ? value.replace(/[\s\-()]/g, "") : "")
export function readCandidate(raw: unknown): { ok: true; fields: CandidateFields } | { ok: false; problem: CandidateProblem } {
  const r = record(raw), name = oneLine(r.name), phone = plainPhone(r.phone), email = oneLine(r.email).toLowerCase(), note = lines(r.note)
  if (!/\p{L}.*\p{L}/u.test(name)) return { ok: false, problem: "name:required" }
  if (name.length > CANDIDATE_NAME_MAX) return { ok: false, problem: "name:long" }
  // The field starts with the country's code: nothing more than that is an empty field.
  if (phone.replace(/^\+/, "").length < 5) return { ok: false, problem: "phone:required" }
  if (!isWholePhoneNumber(phone)) return { ok: false, problem: "phone:number" }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return { ok: false, problem: "email:format" }
  if (note.length > CANDIDATE_NOTE_MAX) return { ok: false, problem: "note:long" }
  const source = HIRING_SOURCES.find((one) => one === r.source)
  if (!source) return { ok: false, problem: "source:required" }
  return { ok: true, fields: { name, phone, email: email || null, source, referredBy: source === "team" ? idOf(r.referredBy) : null, note } }
}

export interface CandidateState {
  stage: HiringStage
  meetAt: Date | null
  nextAt: Date | null
  agreedAt: Date | null
  rejectedAt: Date | null
}
export type CandidateEventKind = "applied" | "again" | "added" | "missed" | "meeting" | "offer" | "thinking" | "agreed" | "moved" | "rejected" | "restored" | "hired" | "file"
export type CandidateStep =
  | { action: "missed" } | { action: "meet"; at: Date | null } | { action: "offer" } | { action: "thinking" } | { action: "agreed" }
  | { action: "reject"; reason: unknown } | { action: "restore" } | { action: "move"; stage: unknown }
export type CandidatePatch = Partial<{ stage: HiringStage; meetAt: Date | null; meetToldAt: null; nextAt: Date | null; nextToldAt: null; agreedAt: Date | null; rejectedAt: Date | null; rejectReason: RejectReason | null }>
const NEXT_NONE = { nextAt: null, nextToldAt: null } as const
/** `closed` — the vacancy is closed; `done` — they are hired or refused already; `stage` — not from where they stand. */
export type StepRefusal = "done" | "stage" | CandidateProblem
/** What a press changes and what the history says of it. `tomorrow`, `later` — the hours to come back to them, by the company's clock. */
export function candidateStep(now: CandidateState, step: CandidateStep, clock: { now: Date; tomorrow: Date; later: Date }): { ok: true; patch: CandidatePatch; event: CandidateEventKind; about: string | null } | { ok: false; why: StepRefusal } {
  if (now.stage === "hired") return { ok: false, why: "done" }
  if (step.action === "restore") return now.rejectedAt ? { ok: true, patch: { rejectedAt: null, rejectReason: null }, event: "restored", about: null } : { ok: false, why: "stage" }
  if (now.rejectedAt) return { ok: false, why: "done" }
  switch (step.action) {
    case "missed":
      if (now.stage !== "new" && now.stage !== "call") return { ok: false, why: "stage" }
      return { ok: true, patch: { stage: "call", nextAt: clock.tomorrow, nextToldAt: null }, event: "missed", about: null }
    case "meet": {
      if (now.stage === "offer") return { ok: false, why: "stage" }
      if (!step.at || Number.isNaN(step.at.getTime())) return { ok: false, why: "at:required" }
      if (step.at <= clock.now) return { ok: false, why: "at:past" }
      if (step.at.getTime() - clock.now.getTime() > MEETING_AHEAD_DAYS * 86_400_000) return { ok: false, why: "at:far" }
      return { ok: true, patch: { stage: "meet", meetAt: step.at, meetToldAt: null, ...NEXT_NONE }, event: "meeting", about: step.at.toISOString() }
    }
    case "offer":
      if (now.stage === "offer") return { ok: false, why: "stage" }
      return { ok: true, patch: { stage: "offer", agreedAt: null, nextAt: clock.later, nextToldAt: null }, event: "offer", about: null }
    case "thinking":
      if (now.stage !== "offer") return { ok: false, why: "stage" }
      return { ok: true, patch: { agreedAt: null, nextAt: clock.later, nextToldAt: null }, event: "thinking", about: null }
    case "agreed":
      if (now.stage !== "offer" || now.agreedAt) return { ok: false, why: "stage" }
      return { ok: true, patch: { agreedAt: clock.now, ...NEXT_NONE }, event: "agreed", about: null }
    case "reject": {
      const reason = REJECT_REASONS.find((one) => one === step.reason)
      if (!reason) return { ok: false, why: "reason:required" }
      return { ok: true, patch: { rejectedAt: clock.now, rejectReason: reason, ...NEXT_NONE }, event: "rejected", about: reason }
    }
    case "move": {
      const stage = HIRING_STAGES.find((one) => one === step.stage)
      // Hired is not a place on the board to be dropped on: an employee's card is made first.
      if (!stage || stage === "hired" || stage === now.stage) return { ok: false, why: "stage" }
      if (stage === "meet" && !now.meetAt) return { ok: false, why: "at:required" }
      return { ok: true, patch: { stage, agreedAt: null, ...(stage === "offer" ? { nextAt: clock.later, nextToldAt: null } : NEXT_NONE) }, event: "moved", about: stage }
    }
  }
}

/** What a candidate waits for, in one word: the line of their card and the question of their page. */
export type CandidateTodo = "call" | "recall" | "later" | "meeting" | "met" | "answer" | "agreed" | "hired" | "rejected"
export function candidateTodo(one: CandidateState, now: Date): CandidateTodo {
  if (one.stage === "hired") return "hired"
  if (one.rejectedAt) return "rejected"
  if (one.stage === "new") return "call"
  if (one.stage === "call") return one.nextAt && one.nextAt > now ? "later" : "recall"
  if (one.stage === "meet") return one.meetAt && one.meetAt > now ? "meeting" : "met"
  return one.agreedAt ? "agreed" : "answer"
}

/** «Bu gün kim gözləyir»: agreed people first, then today's meetings, calls and unanswered offers. */
export const WAITING_KINDS = ["agreed", "meeting", "call", "answer"] as const
export type WaitingKind = (typeof WAITING_KINDS)[number]
export interface Waiting<T> { kind: WaitingKind; first: T; count: number }
export function waitingToday<T extends CandidateState & { createdAt: Date }>(list: readonly T[], clock: { now: Date; endOfToday: Date }): Waiting<T>[] {
  const of = (kind: WaitingKind, own: (one: T, todo: CandidateTodo) => boolean, by: (one: T) => number): Waiting<T> | null => {
    const found = list.filter((one) => own(one, candidateTodo(one, clock.now))).sort((a, b) => by(a) - by(b))
    return found.length ? { kind, first: found[0], count: found.length } : null
  }
  return [
    of("agreed", (_, todo) => todo === "agreed", (one) => one.agreedAt!.getTime()),
    of("meeting", (one, todo) => todo === "met" || (todo === "meeting" && one.meetAt! <= clock.endOfToday), (one) => one.meetAt!.getTime()),
    of("call", (one, todo) => todo === "call" || todo === "recall" || (todo === "later" && one.nextAt! <= clock.endOfToday), (one) => one.createdAt.getTime()),
    of("answer", (_, todo) => todo === "answer", (one) => (one.nextAt ?? one.createdAt).getTime()),
  ].filter((one): one is Waiting<T> => one !== null)
}

/** Hours a meeting is offered at, by the company's clock: the next working day in the morning and in the afternoon, the day after, Monday next. */
export function meetingSlots(today: string): string[] {
  const at = (from: string, days: number) => { const day = new Date(`${from}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + days); return day.toISOString().slice(0, 10) }
  const weekday = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay()
  const next = (from: string) => { let day = at(from, 1); while (weekday(day) === 0 || weekday(day) === 6) day = at(day, 1); return day }
  const first = next(today), second = next(first)
  let monday = next(second)
  while (weekday(monday) !== 1) monday = at(monday, 1)
  return [`${first}T11:00`, `${first}T16:00`, `${second}T15:00`, `${monday}T10:00`]
}

/** The day the candidates of a closed vacancy are erased on: six months later, the last day of a shorter month. */
export function eraseOn(closedAt: Date): Date {
  const day = new Date(closedAt), date = day.getUTCDate()
  day.setUTCDate(1); day.setUTCMonth(day.getUTCMonth() + CANDIDATE_KEEP_MONTHS)
  day.setUTCDate(Math.min(date, new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate()))
  return day
}

export const RESUME_TYPES = {
  pdf: "application/pdf", jpg: "image/jpeg", png: "image/png", webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc: "application/msword",
} as const
export type ResumeExtension = keyof typeof RESUME_TYPES
/** Shown beside the questions; a Word file is only saved. */
export const resumeShown = (mime: string | null) => mime !== null && mime !== RESUME_TYPES.docx && mime !== RESUME_TYPES.doc
/** A drawing for the vacancy's tile, by the word of its title; a briefcase for the rest. Only a picture: nothing is decided by it. */
export type VacancyPicture = "sale" | "drive" | "books" | "till" | "store" | "work"
const PICTURES: ReadonlyArray<[VacancyPicture, RegExp]> = [
  ["till", /kass[iı]r|касс|cashier/iu], ["books", /mühasib|muhasib|бухгалт|account(ant|ing)/iu], ["drive", /sür[uü]c[uü]|suruc|ekspeditor|kuryer|водител|экспедит|курьер|driver|courier/iu],
  ["store", /anbar|fəhlə|fehle|склад|кладов|грузч|warehouse|storekeep/iu], ["sale", /sat[ıi]ş|satis|satıcı|продав|продаж|sales|seller/iu],
]
export const vacancyPicture = (title: string): VacancyPicture => PICTURES.find(([, words]) => words.test(title))?.[0] ?? "work"
