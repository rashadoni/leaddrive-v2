/**
 * The pure half of the WhatsApp booking agent: which three times a client is
 * offered, what a button says, how a day is written in their language, and
 * what is left of a model decision once it is checked against the salon's own
 * lists. What only a database can show — holds, one tap one meeting — is in
 * online-booking-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import { dayLabel, offerButtonTitle, offerRowTitle, pickOfferTimes, readDecision, PART_OF_DAY } from "@/lib/booking/whatsapp-agent"
import { readWhatsAppBookingSetting } from "@/lib/booking/whatsapp-setting"
import {
  BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, BOOKING_REPLY_LIMIT_NOTIFICATION_KIND,
  bookingReplyLimitNotificationText, bookingReplyLimitNotificationUrl,
} from "@/lib/booking/whatsapp-reply-limit-notification"
import { ENTITY_TO_MODULE, NOTIFICATION_KINDS } from "@/lib/notifications/taxonomy"
import { entityTypeHiddenFromUser } from "@/lib/notifications/access"
import type { Slot } from "@/lib/booking/availability"

const TZ = "Asia/Baku"
/** In Baku (UTC+4, no daylight saving) this clock time is that instant. */
const at = (local: string) => new Date(`${local}:00+04:00`).toISOString()
const slot = (local: string, minutes: number, hostIds = ["leyla"]): Slot => ({
  startsAt: at(local), endsAt: new Date(Date.parse(at(local)) + minutes * 60_000).toISOString(), hostIds,
})
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ }).format(new Date(iso))

describe("what a list row says", () => {
  // A row has a second line for the master, so the first line is the time and
  // nothing else — that is the whole reason the menu replaced three buttons.
  const choice = { date: "2026-11-12", startsAt: "2026-11-12T07:30:00.000Z", endsAt: "2026-11-12T08:15:00.000Z", hostId: "h1" }

  it("is the clock alone while every time is on one day", () => {
    expect(offerRowTitle(choice as never, "Asia/Baku", false)).toBe("11:30")
  })

  it("adds the day once the offered times span more than one", () => {
    expect(offerRowTitle(choice as never, "Asia/Baku", true)).toBe("12.11 11:30")
  })

  it("never outgrows what WhatsApp shows on a row", () => {
    expect(offerRowTitle(choice as never, "Asia/Baku", true).length).toBeLessThanOrEqual(24)
  })
})

describe("the three times a client is offered", () => {
  // Saturday 7 November 2026: a 45-minute service every 45 minutes from 09:00.
  const day = ["09:00", "09:45", "10:30", "11:15", "12:00", "12:45", "13:30", "14:15", "15:00", "17:15", "18:00"]
    .map((time) => slot(`2026-11-07T${time}`, 45))

  it("are the earliest, at least an hour apart — a time of day, not three quarter-hours", () => {
    const offered = pickOfferTimes(day, { timezone: TZ, window: PART_OF_DAY.any })
    expect(offered.map((choice) => clock(choice.startsAt))).toEqual(["09:00", "10:30", "12:00"])
    expect(offered.every((choice) => choice.date === "2026-11-07")).toBe(true)
  })

  it("stay inside the part of the day the client asked for", () => {
    expect(pickOfferTimes(day, { timezone: TZ, window: PART_OF_DAY.morning }).map((choice) => clock(choice.startsAt))).toEqual(["09:00", "10:30", "11:15"])
    expect(pickOfferTimes(day, { timezone: TZ, window: PART_OF_DAY.evening }).map((choice) => clock(choice.startsAt))).toEqual(["17:15", "18:00"])
    expect(pickOfferTimes(day, { timezone: TZ, window: [15 * 60, 24 * 60] }).map((choice) => clock(choice.startsAt))).toEqual(["15:00", "17:15", "18:00"])
  })

  it("fill a short window with the rest rather than offer less than the day has", () => {
    // Morning has four times; an hour apart gives 09:00 and 10:30, so 11:15 fills the third.
    const morning = pickOfferTimes(day, { timezone: TZ, window: PART_OF_DAY.morning })
    expect(morning).toHaveLength(3)
    expect(pickOfferTimes([], { timezone: TZ, window: PART_OF_DAY.any })).toEqual([])
  })

  it("keep a master the client named, and otherwise take the first free one in the service's order", () => {
    const shared = [slot("2026-11-07T10:00", 45, ["leyla", "aysel"]), slot("2026-11-07T11:30", 45, ["aysel"]), slot("2026-11-07T13:00", 45, ["leyla"])]
    expect(pickOfferTimes(shared, { timezone: TZ, window: PART_OF_DAY.any }).map((choice) => choice.hostId)).toEqual(["leyla", "aysel", "leyla"])
    const withAysel = pickOfferTimes(shared, { timezone: TZ, window: PART_OF_DAY.any, hostId: "aysel" })
    expect(withAysel.map((choice) => [clock(choice.startsAt), choice.hostId])).toEqual([["10:00", "aysel"], ["11:30", "aysel"]])
  })
})

describe("what a button says", () => {
  const choice = { startsAt: at("2026-11-07T11:30"), endsAt: at("2026-11-07T12:15"), hostId: "leyla", date: "2026-11-07" }

  it("is the time and the master's first name, within WhatsApp's twenty characters", () => {
    expect(offerButtonTitle(choice, "Leyla Məmmədova", TZ, false)).toBe("11:30 · Leyla")
    expect(offerButtonTitle(choice, "Leyla", TZ, true)).toBe("7.11 11:30 · Leyla")
    const long = offerButtonTitle(choice, "Gülnarəxanım", TZ, true)
    expect(long.length).toBeLessThanOrEqual(20)
    expect(long.startsWith("7.11 11:30 · ")).toBe(true)
    // The time never gives way; a nameless host is just the time.
    expect(offerButtonTitle(choice, "", TZ, false)).toBe("11:30")
  })
})

describe("a day in the client's language", () => {
  it("reads naturally in Azerbaijani, Russian and English", () => {
    const saturday = at("2026-11-07T11:30")
    expect(dayLabel(saturday, "az", TZ)).toBe("Şənbə, 7 noyabr")
    expect(dayLabel(saturday, "ru", TZ)).toBe("Суббота, 7 ноября")
    expect(dayLabel(saturday, "en", TZ)).toBe("Saturday, November 7")
  })

  it("is the salon's day, not the server's", () => {
    // 22:30 in Baku on Saturday is still Saturday there, though UTC says 18:30.
    expect(dayLabel(at("2026-11-07T23:30"), "az", TZ)).toBe("Şənbə, 7 noyabr")
  })
})

describe("a model decision, checked against the salon's own lists", () => {
  const context = {
    services: [{ id: "haircut" }, { id: "colouring" }] as never[],
    hosts: [{ id: "leyla", name: "Leyla" }],
    dates: ["2026-11-07", "2026-11-08"],
    liveOffers: [{ id: "offer-1", label: "Saturday 11:30 · Leyla · Haircut" }],
    timezone: TZ,
    closedDates: [],
    today: "2026-11-07",
  }

  it("keeps what is on the lists", () => {
    expect(readDecision({ action: "offer", language: "az", serviceId: "haircut", date: "2026-11-08", partOfDay: "morning", hostId: "leyla" }, context))
      .toEqual({ action: "offer", language: "az", serviceId: "haircut", date: "2026-11-08", partOfDay: "morning", notBefore: null, notAfter: null, hostId: "leyla" })
    expect(readDecision({ action: "choose", language: "ru", offerId: "offer-1" }, context)).toEqual({ action: "choose", language: "ru", offerId: "offer-1" })
  })

  it("drops what is not: an invented service or offer is no decision, an unknown date or master is no constraint", () => {
    expect(readDecision({ action: "offer", serviceId: "massage" }, context)).toEqual({ action: "not_booking" })
    expect(readDecision({ action: "choose", offerId: "offer-9" }, context)).toEqual({ action: "not_booking" })
    expect(readDecision({ action: "offer", serviceId: "haircut", date: "2027-01-01", hostId: "someone", partOfDay: "night", notBefore: "25:00" }, context))
      .toMatchObject({ action: "offer", date: null, hostId: null, partOfDay: "any", notBefore: null })
    expect(readDecision({ action: "anything" }, context)).toEqual({ action: "not_booking" })
    expect(readDecision(null, context)).toEqual({ action: "not_booking" })
  })

  it("an ask with a price or discount the salon never set is not sent (offer-grounding)", () => {
    const priced = { ...context, services: [{ id: "haircut", title: "Saç kəsimi", price: 25, priceCurrency: "AZN" }] as never[] }
    expect(readDecision({ action: "ask", language: "az", question: "Sizə 50% endirim var — hansı xidmət?", choices: ["Saç kəsimi"] }, priced))
      .toEqual({ action: "not_booking" })
    expect(readDecision({ action: "ask", language: "az", question: "Hansı xidmət?", choices: ["Pulsuz kəsim"] }, priced))
      .toEqual({ action: "not_booking" })
    expect(readDecision({ action: "ask", language: "az", question: "Saç kəsimi 25 ₼ — hansı gün?", choices: [] }, priced))
      .toEqual({ action: "ask", language: "az", question: "Saç kəsimi 25 ₼ — hansı gün?", choices: [] })
  })

  it("keeps a question short, with at most three choices that fit a button", () => {
    const asked = readDecision({ action: "ask", language: "az", question: "Hansı manikür?", choices: ["Örtüklü manikür 90 dəq", "Örtüksüz", "", "Pedikür", "Dördüncü"] }, context)
    expect(asked).toEqual({ action: "ask", language: "az", question: "Hansı manikür?", choices: ["Örtüklü manikür 90 d", "Örtüksüz", "Pedikür"] })
    expect(readDecision({ action: "ask", question: "  " }, context)).toEqual({ action: "not_booking" })
  })

  it("answers in Azerbaijani unless the client wrote Russian or English", () => {
    expect(readDecision({ action: "choose", offerId: "offer-1", language: "tr" }, context)).toMatchObject({ language: "az" })
  })
})

describe("the organization's switch", () => {
  it("is off unless it says book, and names a number only when it names one", () => {
    // The rules ride along in the same setting; they have their own suite.
    expect(readWhatsAppBookingSetting(null)).toMatchObject({ mode: "off", channelConfigId: null })
    expect(readWhatsAppBookingSetting({ bookingWhatsApp: { mode: "yes" } })).toMatchObject({ mode: "off", channelConfigId: null })
    expect(readWhatsAppBookingSetting({ bookingWhatsApp: { mode: "book", channelConfigId: "" } })).toMatchObject({ mode: "book", channelConfigId: null })
    expect(readWhatsAppBookingSetting({ bookingWhatsApp: { mode: "book", channelConfigId: "wa-1" }, other: 1 })).toMatchObject({ mode: "book", channelConfigId: "wa-1" })
  })

  // Owner, 2026-12-01: the agent's own limit, set by an administrator; nothing set is no limit.
  it("carries no reply limit unless an administrator typed one", () => {
    expect(readWhatsAppBookingSetting(null).replyLimit).toBeNull()
    expect(readWhatsAppBookingSetting({ bookingWhatsApp: { mode: "book" } }).replyLimit).toBeNull()
    expect(readWhatsAppBookingSetting({ bookingWhatsApp: { mode: "book", replyLimit: 40 } }).replyLimit).toBe(40)
    // Junk is no limit rather than a limit nobody chose; a huge number is the ceiling.
    for (const replyLimit of [0, -5, "40", NaN, null, {}]) {
      expect(readWhatsAppBookingSetting({ bookingWhatsApp: { mode: "book", replyLimit } }).replyLimit).toBeNull()
    }
    expect(readWhatsAppBookingSetting({ bookingWhatsApp: { mode: "book", replyLimit: 5_000_000 } }).replyLimit).toBe(10_000)
  })
})

describe("what the people of Meetings are told at the reply limit", () => {
  it("names the client, the limit and where to raise it, in the reader's language", () => {
    const ru = bookingReplyLimitNotificationText("ru", { clientName: "Nigar", limit: 20, days: 30 })
    expect(ru.title).toBe("Бот записи остановлен: лимит ответов клиенту")
    expect(ru.message).toContain("Клиент Nigar получил 20 ответов бота записи в WhatsApp за 30 дней")
    expect(ru.message).toContain("«Встречи → WhatsApp»")
    expect(bookingReplyLimitNotificationText("az", { clientName: "Nigar", limit: 20, days: 30 }).message).toContain("«Görüşlər → WhatsApp»")
    expect(bookingReplyLimitNotificationText("en", { clientName: "", limit: 20, days: 30 }).message).toMatch(/^— has had 20 replies/)
    // No language on the user row is the product's default, not a crash.
    expect(bookingReplyLimitNotificationText(null, { clientName: "Nigar", limit: 20, days: 30 })).toEqual(ru)
  })

  // 2026-12-01, the first live notice: «Клиент Lead Drive получил 2 ответов».
  it("says the number the way the language does — «1 ответ», «2 ответа», «5 ответов», «21 ответ»; «1 reply»", () => {
    const ru = (limit: number) => bookingReplyLimitNotificationText("ru", { clientName: "Nigar", limit, days: 30 }).message
    expect(ru(1)).toContain("получил 1 ответ бота записи")
    expect(ru(2)).toContain("получил 2 ответа бота записи")
    expect(ru(4)).toContain("получил 4 ответа бота записи")
    expect(ru(5)).toContain("получил 5 ответов бота записи")
    expect(ru(11)).toContain("получил 11 ответов бота записи")
    expect(ru(21)).toContain("получил 21 ответ бота записи")
    expect(ru(22)).toContain("получил 22 ответа бота записи")
    expect(ru(2)).toContain("за 30 дней")
    expect(bookingReplyLimitNotificationText("ru", { clientName: "Nigar", limit: 2, days: 1 }).message).toContain("за 1 день")
    expect(bookingReplyLimitNotificationText("ru", { clientName: "Nigar", limit: 2, days: 3 }).message).toContain("за 3 дня")

    const en = (limit: number, days = 30) => bookingReplyLimitNotificationText("en", { clientName: "Nigar", limit, days }).message
    expect(en(1)).toContain("has had 1 reply from")
    expect(en(2)).toContain("has had 2 replies from")
    expect(en(2, 1)).toContain("in 1 day —")
    // Azerbaijani does not change the word after a number.
    expect(bookingReplyLimitNotificationText("az", { clientName: "Nigar", limit: 2, days: 30 }).message).toContain("2 cavab alıb")
  })

  it("opens the conversation the client is waiting in, and belongs to the Meetings module", () => {
    expect(bookingReplyLimitNotificationUrl("conv 1")).toBe("/inbox?conversation=conv%201")
    expect(bookingReplyLimitNotificationUrl(null)).toBe("/inbox")
    expect(ENTITY_TO_MODULE[BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY]).toBe("bookings")
    expect(NOTIFICATION_KINDS.some((item) => item.kind === BOOKING_REPLY_LIMIT_NOTIFICATION_KIND && item.entityType === BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY)).toBe(true)
    // An administrator hid Meetings from this person: they are not told.
    expect(entityTypeHiddenFromUser(BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, ["booking"])).toBe(true)
    expect(entityTypeHiddenFromUser(BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, ["sales"])).toBe(false)
  })
})
