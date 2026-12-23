import type { Locale } from "@/i18n/routing"
import { renderWizardLetterHtml, type LetterFooter } from "@/lib/campaigns/wizard-letter"
import { formatDateTime, formatTime } from "@/lib/format-date"
import { dateInputValueInTimezone } from "@/lib/timezone"
import { eventEnd } from "./participants"

/**
 * The two letters of an event, in the organization's language and on its clock: the invitation and the
 * confirmation with a calendar file. They wear the campaign letters' coat (`renderWizardLetterHtml`), so
 * a company's mail looks like one company.
 *
 * Until 2026-12-23 both were written in English with the server's clock — Greenwich.
 */

export type LetterEvent = {
  id: string
  name: string
  description?: string | null
  startDate: Date | string
  endDate?: Date | string | null
  location?: string | null
  isOnline?: boolean | null
  meetingUrl?: string | null
}

const DATE_LOCALE: Record<Locale, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

const WORDS: Record<Locale, {
  invitedSubject: (name: string) => string
  invitedText: string
  when: string
  where: string
  online: string
  onlineAfter: string
  signUp: string
  confirmedSubject: (name: string) => string
  confirmedText: string
  calendar: string
  join: string
}> = {
  az: {
    invitedSubject: (name) => `Dəvət: ${name}`,
    invitedText: "Sizi tədbirimizə dəvət edirik. Yerinizi saxlamaq üçün düyməni basın və qeydiyyatdan keçin.",
    when: "Nə vaxt",
    where: "Harada",
    online: "Onlayn",
    onlineAfter: "Onlayn. Qoşulma linkini qeydiyyatdan sonra göndərəcəyik",
    signUp: "Qeydiyyatdan keçmək",
    confirmedSubject: (name) => `İştirakınız təsdiqləndi: ${name}`,
    confirmedText: "Sizi gözləyirik. Yeriniz saxlanılıb.",
    calendar: "Məktuba təqvim faylı əlavə olunub: onu açın, tədbir təqviminizə düşəcək.",
    join: "Tədbirə qoşulmaq",
  },
  ru: {
    invitedSubject: (name) => `Приглашение: ${name}`,
    invitedText: "Приглашаем вас на наше мероприятие. Нажмите кнопку и запишитесь, чтобы мы сохранили за вами место.",
    when: "Когда",
    where: "Где",
    online: "Онлайн",
    onlineAfter: "Онлайн. Ссылку для подключения пришлём после записи",
    signUp: "Записаться",
    confirmedSubject: (name) => `Участие подтверждено: ${name}`,
    confirmedText: "Ждём вас. Место за вами сохранено.",
    calendar: "К письму приложен файл календаря: откройте его, и мероприятие появится в вашем календаре.",
    join: "Подключиться",
  },
  en: {
    invitedSubject: (name) => `Invitation: ${name}`,
    invitedText: "We would like to see you at our event. Press the button and sign up, and we will keep a place for you.",
    when: "When",
    where: "Where",
    online: "Online",
    onlineAfter: "Online. We will send the link to join after you sign up",
    signUp: "Sign up",
    confirmedSubject: (name) => `You are confirmed: ${name}`,
    confirmedText: "We look forward to seeing you. Your place is kept.",
    calendar: "A calendar file is attached: open it and the event will be in your calendar.",
    join: "Join",
  },
}

/** «25 декабря 2026, 19:00–21:00», on the organization's clock; the second day is named when there is one. */
export function eventWhen(event: Pick<LetterEvent, "startDate" | "endDate">, locale: Locale, timeZone: string): string {
  const full: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone }
  const start = formatDateTime(event.startDate, DATE_LOCALE[locale], full)
  if (!event.endDate) return start
  const sameDay = dateInputValueInTimezone(event.startDate, timeZone) === dateInputValueInTimezone(event.endDate, timeZone)
  return sameDay
    ? `${start}–${formatTime(event.endDate, DATE_LOCALE[locale], { hour: "2-digit", minute: "2-digit", timeZone })}`
    : `${start} — ${formatDateTime(event.endDate, DATE_LOCALE[locale], full)}`
}

function facts(event: LetterEvent, locale: Locale, timeZone: string, signedUp: boolean): string {
  const words = WORDS[locale]
  const lines = [`${words.when}: ${eventWhen(event, locale, timeZone)}`]
  if (event.location?.trim()) lines.push(`${words.where}: ${event.location.trim()}`)
  if (event.isOnline) lines.push(signedUp ? words.online : words.onlineAfter)
  return lines.join("\n")
}

export function defaultInvitationSubject(eventName: string, locale: Locale): string {
  return WORDS[locale].invitedSubject(eventName.trim())
}

/**
 * The invitation before it is filled for a guest: `{{greeting}}` stays for `buildCampaignEmail`, which also
 * adds the «unsubscribe» line and headers — an invitation is a mailing like any other.
 */
export function invitationLetter(input: {
  event: LetterEvent
  locale: Locale
  timeZone: string
  footer: LetterFooter
  signUpUrl: string
  subject?: string | null
  message?: string | null
}): { subject: string; html: string; texts: string[] } {
  const { event, locale } = input
  const words = WORDS[locale]
  const subject = input.subject?.trim() || defaultInvitationSubject(event.name, locale)
  const description = event.description?.trim()
  const body = [input.message?.trim() || words.invitedText, facts(event, locale, input.timeZone, false), description].filter(Boolean).join("\n\n")
  return {
    subject,
    html: renderWizardLetterHtml(
      { kind: "invite", heading: event.name, body, buttonText: words.signUp, buttonUrl: input.signUpUrl, preheader: eventWhen(event, locale, input.timeZone) },
      input.footer,
    ),
    texts: [subject, input.message ?? ""],
  }
}

/** The confirmation, `{{greeting}}` still to be filled. */
export function confirmationLetter(input: {
  event: LetterEvent
  locale: Locale
  timeZone: string
  footer: LetterFooter
}): { subject: string; html: string } {
  const { event, locale } = input
  const words = WORDS[locale]
  const joinUrl = event.isOnline ? event.meetingUrl?.trim() || "" : ""
  const body = [words.confirmedText, facts(event, locale, input.timeZone, true), words.calendar].join("\n\n")
  return {
    subject: words.confirmedSubject(event.name.trim()),
    html: renderWizardLetterHtml(
      { kind: "thanks", heading: event.name, body, buttonText: joinUrl ? words.join : "", buttonUrl: joinUrl, preheader: eventWhen(event, locale, input.timeZone) },
      input.footer,
    ),
  }
}

/** Text of a calendar property: RFC 5545 escapes the backslash, comma, semicolon and line break. */
function icsText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n")
}

/** A calendar line is at most 75 bytes; the rest goes on, each time after a space. */
function foldLine(line: string): string {
  const parts: string[] = []
  let current = ""
  let bytes = 0
  for (const character of line) {
    const size = Buffer.byteLength(character)
    if (bytes + size > 73) {
      parts.push(current)
      current = ""
      bytes = 0
    }
    current += character
    bytes += size
  }
  parts.push(current)
  return parts.join("\r\n ")
}

/** The calendar file of an event: opening it puts the event into the guest's calendar, nobody is asked to reply. */
export function eventCalendarFile(event: LetterEvent, options: { host: string; meetingUrl?: boolean; now?: Date } = { host: "app.leaddrivecrm.org" }): string {
  const stamp = (moment: Date) => moment.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")
  const online = options.meetingUrl !== false && event.isOnline ? event.meetingUrl?.trim() : ""
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LeadDrive CRM//Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${event.id}@${options.host}`,
    `DTSTAMP:${stamp(options.now ?? new Date())}`,
    `DTSTART:${stamp(new Date(event.startDate))}`,
    `DTEND:${stamp(eventEnd(event))}`,
    `SUMMARY:${icsText(event.name)}`,
    event.location?.trim() ? `LOCATION:${icsText(event.location.trim())}` : "",
    event.description?.trim() ? `DESCRIPTION:${icsText(event.description.trim().slice(0, 500))}` : "",
    online ? `URL:${online}` : "",
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).map(foldLine).join("\r\n")
}
