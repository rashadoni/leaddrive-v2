/**
 * «İlk addımlar» — the four things a new organisation does before its first
 * client can book: its own services, its hours, the link sent out, and
 * (optionally) the WhatsApp bot.
 *
 * The owner saw a competitor's reel («В профиль, добавь услуги, укажи
 * доступное время…») and asked whether the module had a setup wizard. It did
 * not: a new organisation opened «Görüşlər» on an empty day and a sentence
 * about services one screen away. The card is the answer (mockup approved
 * 2026-12-02 with «Давай»).
 *
 * Two rules keep the card honest rather than a checklist people tick to make
 * it go away:
 *
 *   1. **A step is done when the thing exists**, wherever it was done — a
 *      service saved on the services screen counts, a WhatsApp number switched
 *      on in its own section counts. Only what leaves no trace of its own
 *      (the link was sent, hours that happen to equal the default were
 *      confirmed, «we do not need WhatsApp») is a mark in the settings.
 *   2. **The services are the organisation's own.** No list of a salon's or a
 *      clinic's services to pick from: the owner, 2026-12-02 — «не выбирать
 *      из списка а заполнять самому». Name, length, and a price only if they
 *      want one.
 *
 * Pure: the route reads the rows and passes them in.
 */
import { WEEKDAYS, defaultWeeklyHours, minutesOfDay, parseWeeklyHours, type Weekday, type WeeklyHours } from "./availability"

/** Key in `organizations.settings`: the marks the steps leave where nothing else does. */
export const FIRST_STEPS_SETTING = "bookingFirstSteps"

export interface FirstStepsMarks {
  /** The administrator confirmed the hours in the card — even if they equal the default. */
  hoursAt: string | null
  /** «Paylaşdım»: the link went out. A client booking through it says the same. */
  sharedAt: string | null
  /** «Lazım deyil»: the organisation does not book on WhatsApp. */
  whatsappSkippedAt: string | null
}

function stamp(value: unknown): string | null {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null
}

export function readFirstStepsMarks(settings: unknown): FirstStepsMarks {
  const raw = settings && typeof settings === "object" ? (settings as Record<string, unknown>)[FIRST_STEPS_SETTING] : null
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  return { hoursAt: stamp(value.hoursAt), sharedAt: stamp(value.sharedAt), whatsappSkippedAt: stamp(value.whatsappSkippedAt) }
}

export type WhatsAppStep = "on" | "skipped" | null

export interface FirstStepsFacts {
  /** Active services a client could book (with somebody, or something, to book on). */
  services: number
  /** The weekly hours of every active service. */
  weeklies: unknown[]
  marks: FirstStepsMarks
  /** A client — not staff — has booked at least once, through any channel. */
  clientBooked: boolean
  whatsappOn: boolean
}

export interface FirstStepsState {
  services: boolean
  hours: boolean
  shared: boolean
  whatsapp: WhatsAppStep
  done: number
  total: number
  /** Whether the card is drawn at all. */
  show: boolean
}

/** Whether these hours say anything the default does not. */
export function hoursDiffer(weekly: unknown): boolean {
  const parsed = parseWeeklyHours(weekly)
  if (!parsed) return false
  return JSON.stringify(parsed) !== JSON.stringify(defaultWeeklyHours())
}

export function firstStepsState(facts: FirstStepsFacts): FirstStepsState {
  const services = facts.services > 0
  // Hours belong to services: with none there is nothing to set them on, so
  // the step cannot be done before the first one.
  const hours = services && (Boolean(facts.marks.hoursAt) || facts.weeklies.some(hoursDiffer))
  const shared = services && (Boolean(facts.marks.sharedAt) || facts.clientBooked)
  const whatsapp: WhatsAppStep = facts.whatsappOn ? "on" : facts.marks.whatsappSkippedAt ? "skipped" : null
  const done = [services, hours, shared, whatsapp !== null].filter(Boolean).length
  return {
    services, hours, shared, whatsapp, done, total: 4,
    // A client has already booked: the organisation is past its first steps,
    // whatever it never clicked. The card is for the empty start, not a
    // reminder to people who are working.
    show: done < 4 && !facts.clientBooked,
  }
}

/**
 * One working day for the week, the way the card asks for it: which days,
 * from when to when, and one break. A schedule that really differs per day is
 * edited on the service itself; the card only offers what most places have.
 */
export interface HoursForm {
  days: Weekday[]
  start: string
  end: string
  breakStart: string | null
  breakEnd: string | null
}

/** The form a schedule reads back as — the first open day speaks for the week. */
export function hoursFormOf(weekly: unknown): HoursForm {
  const parsed = parseWeeklyHours(weekly) ?? defaultWeeklyHours()
  const days = WEEKDAYS.filter((day) => parsed[day].length > 0)
  const first = days.length ? parsed[days[0]] : defaultWeeklyHours()["1"]
  const start = first[0].start
  const end = first[first.length - 1].end
  const gap = first.length === 2 ? { breakStart: first[0].end, breakEnd: first[1].start } : { breakStart: null, breakEnd: null }
  return { days, start, end, ...gap }
}

/** The schedule a form means, or null when it cannot be a working day. */
export function weeklyFromHoursForm(form: HoursForm): WeeklyHours | null {
  if (form.days.length === 0) return null
  const from = minutesOfDay(form.start)
  const to = minutesOfDay(form.end)
  if (from === null || to === null || from >= to) return null
  let intervals = [{ start: form.start, end: form.end }]
  if (form.breakStart || form.breakEnd) {
    const breakFrom = form.breakStart ? minutesOfDay(form.breakStart) : null
    const breakTo = form.breakEnd ? minutesOfDay(form.breakEnd) : null
    // A break must sit inside the day and leave work on both sides of it.
    if (breakFrom === null || breakTo === null || breakFrom <= from || breakTo >= to || breakFrom >= breakTo) return null
    intervals = [{ start: form.start, end: form.breakStart! }, { start: form.breakEnd!, end: form.end }]
  }
  const weekly = {} as WeeklyHours
  for (const day of WEEKDAYS) weekly[day] = form.days.includes(day) ? intervals.map((interval) => ({ ...interval })) : []
  return parseWeeklyHours(weekly)
}

/** Monday first, as people write a working week. */
export const FIRST_STEPS_WEEK: Weekday[] = [...WEEKDAYS.slice(1), WEEKDAYS[0]]

/** «B.e–Ş, 10:00–20:00» — a run of three days or more is a range. */
export function hoursSummary(form: HoursForm, name: (day: Weekday) => string): string {
  const open = FIRST_STEPS_WEEK.filter((day) => form.days.includes(day))
  const runs: Weekday[][] = []
  for (const day of open) {
    const run = runs.at(-1)
    if (run && FIRST_STEPS_WEEK.indexOf(day) === FIRST_STEPS_WEEK.indexOf(run[run.length - 1]) + 1) run.push(day)
    else runs.push([day])
  }
  const days = runs.flatMap((run) => run.length >= 3 ? [`${name(run[0])}–${name(run[run.length - 1])}`] : run.map(name)).join(", ")
  return `${days}, ${form.start}–${form.end}`
}

/**
 * A link that is free for this name: the name as letters, then «-2», «-3»…
 * `taken` answers for the whole platform — links name no organisation.
 */
export async function freeBookingSlug(base: string, taken: (slug: string) => Promise<boolean>, random: () => string): Promise<string> {
  const root = base.slice(0, 54).replace(/-+$/, "") || "xidmet"
  if (!await taken(root)) return root
  for (let suffix = 2; suffix <= 20; suffix += 1) {
    const slug = `${root}-${suffix}`
    if (!await taken(slug)) return slug
  }
  return `${root}-${random()}`
}
