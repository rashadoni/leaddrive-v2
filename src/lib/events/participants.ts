/**
 * Who is on an event's guest list, who takes a seat, and whether the event still takes registrations —
 * one rule for the CRM's screens, the public page and the report.
 *
 * Until 2026-12-23 a person merely invited was stored as `registered` and took a seat: an event with
 * 50 seats that invited 100 people answered «full» to every one of them. Now a guest is `invited`
 * until they answer.
 */

export const PARTICIPANT_STATUSES = ["invited", "registered", "confirmed", "attended", "cancelled", "no_show"] as const
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number]

export const PARTICIPANT_ROLES = ["attendee", "speaker", "sponsor", "organizer", "vip"] as const
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number]

/** Everybody who said yes, whether they came or not. */
export const SIGNED_UP_STATUSES: readonly ParticipantStatus[] = ["registered", "confirmed", "attended", "no_show"]

export const EVENT_STATUSES = ["planned", "registration_open", "in_progress", "completed", "cancelled"] as const

export function hasSignedUp(status: string): boolean {
  return (SIGNED_UP_STATUSES as readonly string[]).includes(status)
}

const HOUR = 60 * 60 * 1000
/** An event saved without an end is taken to last two hours, as its calendar file says. */
export const DEFAULT_EVENT_HOURS = 2

export function eventEnd(event: { startDate: Date | string; endDate?: Date | string | null }): Date {
  if (event.endDate) return new Date(event.endDate)
  return new Date(new Date(event.startDate).getTime() + DEFAULT_EVENT_HOURS * HOUR)
}

/** Registration is open while the event is ahead: not started by hand, not finished, not cancelled, not in the past. */
export function takesRegistrations(
  event: { status: string; startDate: Date | string; endDate?: Date | string | null },
  now: Date = new Date(),
): boolean {
  return (event.status === "planned" || event.status === "registration_open") && eventEnd(event).getTime() > now.getTime()
}

/** The address a letter goes to, exactly as it was given; two spellings of one address are compared without case. */
export function guestEmail(value: string | null | undefined): string | null {
  return (value ?? "").trim() || null
}

/** Letters of one request: a hundred of them would outlast it. The screen asks again for the rest. */
export const LETTERS_PER_CALL = 25
/** A letter that has been «sending» for longer than this belongs to a request that died; it may be sent again. */
export const SENDING_STALE_MS = 10 * 60 * 1000

/** Whether a letter to this guest is still to go: never sent, not taken by the mail, or lost with its request. */
export function awaitsInvitation(guest: { status: string; email?: string | null; inviteStatus: string; invitedAt?: Date | string | null }, now: Date = new Date()): boolean {
  if (guest.status !== "invited" || !guestEmail(guest.email)) return false
  if (guest.inviteStatus === "not_sent" || guest.inviteStatus === "failed") return true
  return guest.inviteStatus === "sending" && Boolean(guest.invitedAt) && now.getTime() - new Date(guest.invitedAt!).getTime() >= SENDING_STALE_MS
}
