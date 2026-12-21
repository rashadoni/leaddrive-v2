/**
 * «Elanlar və ad günləri» (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA», step 6; «потом делай шаг 6»
 * 2026-12-21): HR writes a short announcement for the whole company or one department, pins what must stay on top,
 * and every employee reads it on the kabinet panel and in Time; next to it, the colleagues whose birthday comes in
 * the next two weeks — the day and the month, never the year.
 *
 * The rules here are one for the HR page, the server and the kabinet: what an announcement may be, which ones a
 * person sees today, and when a birthday falls.
 */
import { z } from "zod"

export const ANNOUNCEMENT_TITLE_MAX = 120
export const ANNOUNCEMENT_BODY_MAX = 2000
/** As many as a company keeps at once: older ones go when HR deletes them, the page says so. */
export const ANNOUNCEMENTS_MAX = 200
/** The panel shows the first few; «Bütün elanlar» opens the rest. */
export const ANNOUNCEMENTS_ON_PANEL = 3
/** Birthdays in the next two weeks, today included. */
export const BIRTHDAY_DAYS_AHEAD = 14
export const BIRTHDAYS_SHOWN_MAX = 12
/** The company switch: on until HR turns it off (the approved mock shows birthdays). */
export const ATTENDANCE_BIRTHDAYS_SETTING_KEY = "attendanceBirthdaysShown"

const tidy = (value: string) => value.trim().replace(/[ \t]+/g, " ")
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const announcementInput = z.object({
  title: z.string().max(ANNOUNCEMENT_TITLE_MAX * 2).transform(tidy),
  body: z.string().max(ANNOUNCEMENT_BODY_MAX * 2).optional().default("").transform((value) => value.trim().replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n")),
  pinned: z.boolean().optional().default(false),
  /** Null — the whole company. */
  departmentId: z.string().min(1).max(191).nullable().optional().default(null),
  /** The last day it is shown; null — until HR deletes it. */
  showUntil: dayKey.nullable().optional().default(null),
  /** A push to everyone it is for, when it is first published. */
  notify: z.boolean().optional().default(false),
  /** The version the page read, when it changes one already kept. */
  expectedUpdatedAt: z.string().max(40).optional(),
}).strict()
export type AnnouncementInput = z.infer<typeof announcementInput>

export type AnnouncementField = "title" | "body" | "showUntil" | "departmentId"
export interface AnnouncementProblem { field: AnnouncementField; problem: "EMPTY" | "TOO_LONG" | "PAST" | "INVALID" }

/** What the form may not keep as sent, named by the field to show it at — the page and the server ask the same. */
export function announcementProblem(input: Pick<AnnouncementInput, "title" | "body" | "showUntil">, today: string): AnnouncementProblem | null {
  if (!input.title) return { field: "title", problem: "EMPTY" }
  if (input.title.length > ANNOUNCEMENT_TITLE_MAX) return { field: "title", problem: "TOO_LONG" }
  if (input.body.length > ANNOUNCEMENT_BODY_MAX) return { field: "body", problem: "TOO_LONG" }
  if (input.showUntil !== null && !validDay(input.showUntil)) return { field: "showUntil", problem: "INVALID" }
  if (input.showUntil !== null && input.showUntil < today) return { field: "showUntil", problem: "PAST" }
  return null
}

function validDay(key: string): boolean {
  const date = new Date(`${key}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === key
}

/** Seen today: not past its last day. */
export const announcementShownOn = (row: { showUntil: string | null }, today: string) => row.showUntil === null || row.showUntil >= today

/** Pinned first, then the newest. */
export function announcementOrder<T extends { pinned: boolean; publishedAt: string; id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.publishedAt.localeCompare(a.publishedAt) || b.id.localeCompare(a.id))
}

// ── Birthdays ───────────────────────────────────────────────────────────────────────────────────────────────

/** `MM-DD` of a birth date `YYYY-MM-DD`; nothing else leaves the sealed file. */
export function birthdayOf(birthDate: string | null | undefined): string | null {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || !validDay(birthDate)) return null
  return birthDate.slice(5)
}

const leap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/** The day `MM-DD` falls on in `year`: the 29th of February is kept on the 28th in a year without it. */
function dayIn(md: string, year: number): string {
  return md === "02-29" && !leap(year) ? `${year}-02-28` : `${year}-${md}`
}

/** The next birthday on or after `today`, and how many days away it is. */
export function nextBirthday(md: string, today: string): { date: string; inDays: number } {
  const year = Number(today.slice(0, 4))
  let date = dayIn(md, year)
  if (date < today) date = dayIn(md, year + 1)
  const inDays = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  return { date, inDays }
}

export interface UpcomingBirthday { agentId: string; name: string; position: string | null; department: string | null; date: string; inDays: number; me: boolean }

/** Who has a birthday from today to `days` ahead: the nearest first, then by name. */
export function upcomingBirthdays(
  people: Array<{ agentId: string; name: string; position: string | null; department: string | null; birthday: string }>,
  today: string, meId: string | null, days = BIRTHDAY_DAYS_AHEAD, max = BIRTHDAYS_SHOWN_MAX,
): UpcomingBirthday[] {
  return people
    .map((person) => ({ ...person, ...nextBirthday(person.birthday, today) }))
    .filter((person) => person.inDays <= days)
    .sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name) || a.agentId.localeCompare(b.agentId))
    .slice(0, max)
    .map(({ agentId, name, position, department, date, inDays }) => ({ agentId, name, position, department, date, inDays, me: agentId === meId }))
}
