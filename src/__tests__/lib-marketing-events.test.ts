/** «Мероприятия»: the rules and the letters by themselves; the routes run in marketing-events-postgres.test.ts. */
import { describe, expect, it } from "vitest"
import { confirmationLetter, eventCalendarFile, eventWhen, invitationLetter } from "@/lib/events/event-letters"
import { awaitsInvitation, eventEnd, hasSignedUp, takesRegistrations } from "@/lib/events/participants"
import { fromDateTimeInput, parseEventTime, toDateTimeInput } from "@/lib/events/event-time"
import { buildEventsReport, readReportPeriod, type ReportEventInput } from "@/lib/events/report"
import { splitAddresses } from "@/components/events/invite-dialog"

const NOW = new Date("2026-12-23T10:00:00Z")
const event = { id: "e1", name: "Açıq qapı günü", startDate: "2026-12-25T15:00:00Z", endDate: "2026-12-25T17:00:00Z", location: "Nizami 10", isOnline: false, description: null, meetingUrl: null }
const footer = { companyName: "Studiya", address: "Bakı" } as Parameters<typeof invitationLetter>[0]["footer"]

describe("who takes a seat and whether the event takes people", () => {
  it("an invited guest and one who declined take none", () => {
    expect(["invited", "registered", "confirmed", "attended", "no_show", "cancelled"].filter(hasSignedUp)).toEqual(["registered", "confirmed", "attended", "no_show"])
  })
  it("sign-up closes when the event is over, cancelled or already running", () => {
    expect(takesRegistrations({ status: "planned", startDate: "2026-12-25T15:00:00Z" }, NOW)).toBe(true)
    expect(takesRegistrations({ status: "cancelled", startDate: "2026-12-25T15:00:00Z" }, NOW)).toBe(false)
    expect(takesRegistrations({ status: "in_progress", startDate: "2026-12-25T15:00:00Z" }, NOW)).toBe(false)
    // Began at 07:00 and has no end: two hours are taken for it.
    expect(eventEnd({ startDate: "2026-12-23T07:00:00Z" }).toISOString()).toBe("2026-12-23T09:00:00.000Z")
    expect(takesRegistrations({ status: "registration_open", startDate: "2026-12-23T07:00:00Z" }, NOW)).toBe(false)
  })
  it("a letter still to go: never sent, not taken, or lost with its request", () => {
    const guest = { status: "invited", email: "a@x.test", inviteStatus: "not_sent", invitedAt: null as string | null }
    expect(awaitsInvitation(guest, NOW)).toBe(true)
    expect(awaitsInvitation({ ...guest, inviteStatus: "failed" }, NOW)).toBe(true)
    expect(awaitsInvitation({ ...guest, inviteStatus: "sent" }, NOW)).toBe(false)
    expect(awaitsInvitation({ ...guest, inviteStatus: "refused" }, NOW)).toBe(false)
    expect(awaitsInvitation({ ...guest, email: " " }, NOW)).toBe(false)
    expect(awaitsInvitation({ ...guest, status: "confirmed" }, NOW)).toBe(false)
    expect(awaitsInvitation({ ...guest, inviteStatus: "sending", invitedAt: "2026-12-23T09:58:00Z" }, NOW)).toBe(false)
    expect(awaitsInvitation({ ...guest, inviteStatus: "sending", invitedAt: "2026-12-23T09:40:00Z" }, NOW)).toBe(true)
  })
})

describe("the event's hour", () => {
  it("a value without an offset is the organization's clock, an instant stays an instant", () => {
    expect(parseEventTime("2026-12-25T19:00", "Asia/Baku")?.toISOString()).toBe("2026-12-25T15:00:00.000Z")
    expect(parseEventTime("2026-12-25", "Asia/Baku")?.toISOString()).toBe("2026-12-24T20:00:00.000Z")
    expect(parseEventTime("2026-12-25T15:00:00.000Z", "Asia/Baku")?.toISOString()).toBe("2026-12-25T15:00:00.000Z")
    expect(parseEventTime("tomorrow", "Asia/Baku")).toBeNull()
  })
  it("the form gives back the hour it was given", () => {
    expect(fromDateTimeInput(toDateTimeInput("2026-12-25T15:00:00.000Z"))).toBe("2026-12-25T15:00:00.000Z")
    expect(toDateTimeInput(null)).toBe("")
    expect(fromDateTimeInput("")).toBe("")
  })
  it("is written in the reader's language on the organization's clock", () => {
    expect(eventWhen(event, "az", "Asia/Baku")).toBe("25 dekabr 2026, 19:00–21:00")
    expect(eventWhen(event, "ru", "Asia/Baku")).toMatch(/25 декабря 2026.*19:00–21:00/)
    expect(eventWhen({ ...event, endDate: "2026-12-26T17:00:00Z" }, "az", "Asia/Baku")).toContain("26 dekabr 2026")
  })
})

describe("the letters", () => {
  it("an invitation carries the company's words, the facts and the sign-up button, in every language", () => {
    for (const [locale, button] of [["az", "Qeydiyyatdan keçmək"], ["ru", "Записаться"], ["en", "Sign up"]] as const) {
      const letter = invitationLetter({ event, locale, timeZone: "Asia/Baku", footer, signUpUrl: "https://app.test/events/e1/register", message: "Наш <b>текст</b>" })
      expect(letter.html).toContain(button)
      expect(letter.html).toContain("Nizami 10")
      expect(letter.html).toContain("19:00")
      // What a person typed is text, never markup.
      expect(letter.html).not.toContain("<b>текст</b>")
      expect(letter.subject).toContain("Açıq qapı günü")
    }
  })
  it("the link of an online event is only in the confirmation", () => {
    const online = { ...event, isOnline: true, meetingUrl: "https://meet.test/room" }
    expect(invitationLetter({ event: online, locale: "ru", timeZone: "Asia/Baku", footer, signUpUrl: "https://app.test/x" }).html).not.toContain("meet.test")
    expect(confirmationLetter({ event: online, locale: "ru", timeZone: "Asia/Baku", footer }).html).toContain("https://meet.test/room")
  })
  it("the calendar file escapes what RFC 5545 asks and folds long lines", () => {
    const file = eventCalendarFile({ ...event, name: "Dəvət; çay, kofe", description: "ş".repeat(200) }, { host: "app.test", now: NOW })
    expect(file).toContain("SUMMARY:Dəvət\\; çay\\, kofe")
    expect(file).toContain("DTSTART:20261225T150000Z")
    expect(file).toContain("DTEND:20261225T170000Z")
    expect(file.split("\r\n").every((line) => Buffer.byteLength(line) <= 75)).toBe(true)
  })
})

describe("the report", () => {
  const row = (id: string, data: Partial<ReportEventInput> = {}): ReportEventInput => ({ id, name: id, status: "planned", startDate: new Date("2026-12-01T10:00:00Z"), endDate: null, maxParticipants: null, budget: 0, actualCost: 0, actualRevenue: 0, ...data })
  it("does not turn «nobody was marked» into «nobody came»", () => {
    const report = buildEventsReport([row("a"), row("b"), row("c", { status: "cancelled" })], [
      { eventId: "a", status: "confirmed", inviteStatus: "sent", count: 7 },
      { eventId: "b", status: "attended", inviteStatus: "sent", count: 3 },
      { eventId: "b", status: "no_show", inviteStatus: "not_sent", count: 1 },
      { eventId: "c", status: "attended", inviteStatus: "sent", count: 50 },
    ], 365, NOW)
    expect(report.held.find((one) => one.id === "a")?.attended).toBeNull()
    expect(report.totals).toMatchObject({ held: 2, invited: 10, signedUp: 11, attended: 3, attendancePercent: 75, unmarked: 1 })
  })
  it("nothing marked anywhere — no percentage at all; an unknown period is a year", () => {
    expect(buildEventsReport([row("a")], [], 365, NOW).totals.attendancePercent).toBeNull()
    expect([readReportPeriod("90"), readReportPeriod("0"), readReportPeriod("7"), readReportPeriod(null)]).toEqual([90, 0, 365, 365])
  })
})

it("addresses typed any way become one list without repeats", () => {
  expect(splitAddresses("a@x.az, B@x.az;\n b@X.az  c@x.az")).toEqual(["a@x.az", "B@x.az", "c@x.az"])
})
