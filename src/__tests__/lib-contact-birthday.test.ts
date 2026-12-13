/**
 * A birthday without a year, the text a client is wished with, and the morning line — the rules only
 * (owner, 2026-12-13, mockup «Ad günləri»). What is stored and who is told: booking-client-link-postgres.
 */
import { describe, expect, it } from "vitest"
import { birthdayKeys, birthdayText, birthdayToIso, daysInMonth, monthNames, nextBirthday, readBirthday } from "@/lib/contacts/birthday"
import { GREETING_GIFTS, birthdayGreeting, defaultBirthdayGreeting, greetingGift, greetingLink, readBirthdayGreeting, withGreetingGift } from "@/lib/booking/birthday-greeting"
import { bookingBirthdayNotificationText } from "@/lib/booking/birthday-notification"
import { instagramHandle } from "@/lib/booking/client-details"

const NOW = new Date("2026-12-13T20:30:00Z")

describe("a birthday", () => {
  it("keeps «14 декабря» without a year, and never says the year it is stored under", () => {
    const iso = birthdayToIso({ day: 14, month: 12, year: null }, NOW)
    expect(iso).toBe("1604-12-14")
    const read = readBirthday(`${iso}T00:00:00.000Z`)
    expect(read).toEqual({ day: 14, month: 12, year: null })
    for (const locale of ["az", "ru", "en"]) expect(birthdayText(read!, locale)).not.toContain("1604")
    expect(birthdayText(read!, "az")).toBe("14 dekabr")
    expect(birthdayText({ day: 14, month: 12, year: 1990 }, "az")).toContain("1990")
    expect(monthNames("az")).toHaveLength(12)
    expect(monthNames("az")[11]).toBe("dekabr")
  })

  it("refuses a day that does not exist and one that has not come", () => {
    expect(birthdayToIso({ day: 31, month: 2, year: null }, NOW)).toBeNull()
    expect(birthdayToIso({ day: 29, month: 2, year: null }, NOW)).toBe("1604-02-29")
    expect(birthdayToIso({ day: 29, month: 2, year: 1990 }, NOW)).toBeNull()
    expect(birthdayToIso({ day: 1, month: 1, year: 90 }, NOW)).toBeNull()
    expect(birthdayToIso({ day: 1, month: 1, year: 2027 }, NOW)).toBeNull()
    expect(birthdayToIso({ day: 0, month: 5, year: null }, NOW)).toBeNull()
    expect(daysInMonth(2, null)).toBe(29)
    expect(daysInMonth(2, 2025)).toBe(28)
  })

  it("comes round over the new year, and 29 February on the 28th when there is no 29th", () => {
    expect(nextBirthday({ day: 14, month: 12 }, "2026-12-13")).toEqual({ inDays: 1, on: "2026-12-14" })
    expect(nextBirthday({ day: 13, month: 12 }, "2026-12-13").inDays).toBe(0)
    expect(nextBirthday({ day: 2, month: 1 }, "2026-12-29")).toEqual({ inDays: 4, on: "2027-01-02" })
    expect(nextBirthday({ day: 12, month: 12 }, "2026-12-13").inDays).toBe(364)
    expect(nextBirthday({ day: 29, month: 2 }, "2027-02-27")).toEqual({ inDays: 1, on: "2027-02-28" })
    expect(nextBirthday({ day: 29, month: 2 }, "2028-02-27")).toEqual({ inDays: 2, on: "2028-02-29" })
    expect(birthdayKeys("2026-12-30", 3)).toEqual(["12-30", "12-31", "01-01", "01-02"])
    expect(birthdayKeys("2027-02-28", 0)).toEqual(["02-28", "02-29"])
    expect(birthdayKeys("2028-02-28", 0)).toEqual(["02-28"])
  })
})

describe("the greeting", () => {
  it("is the organisation's own text, or ours without a promise in it", () => {
    expect(readBirthdayGreeting({ bookingBirthday: { text: "  {{name}}, təbriklər! -10%  " } })).toBe("{{name}}, təbriklər! -10%")
    for (const settings of [null, {}, { bookingBirthday: { text: " " } }, { bookingBirthday: "x" }]) expect(readBirthdayGreeting(settings)).toBeNull()
    for (const locale of ["az", "ru", "en"]) {
      const text = defaultBirthdayGreeting(locale, "Fanum Beauty")
      expect(text).toContain("{{name}}")
      expect(text).toContain("Fanum Beauty")
      expect(text).not.toMatch(/%|endirim|скид|discount/i)
    }
  })

  it("calls the client by the first name, and does without one when the card has only a number", () => {
    expect(birthdayGreeting("{{name}}, ad gününüz mübarək!", "Günay Səfərova")).toBe("Günay, ad gününüz mübarək!")
    expect(birthdayGreeting("{{name}}, ad gününüz mübarək!", "WhatsApp +994501234567")).toBe("Ad gününüz mübarək!")
    expect(birthdayGreeting("Hörmətli {{name}}!", "Günay")).toBe("Hörmətli Günay!")
  })

  it("never starts a message with the comma a removed name left behind", () => {
    expect(birthdayGreeting(", ad gününüz mübarək!", "Leyla Quliyeva")).toBe("Ad gününüz mübarək!")
    expect(birthdayGreeting("Təbriklər, {{name}}!", "Leyla Quliyeva")).toBe("Təbriklər, Leyla!")
  })

  it("takes a gift by one press, before the signature, one at a time, and gives the text back as it was", () => {
    for (const locale of ["az", "ru", "en"] as const) {
      for (const text of [defaultBirthdayGreeting(locale, "Fanum Beauty"), "{{name}}, təbriklər!"]) {
        for (const gift of GREETING_GIFTS) {
          const given = withGreetingGift(text, locale, gift)
          expect(greetingGift(given, locale)).toBe(gift)
          if (text.includes("Fanum")) expect(given.trimEnd().endsWith("Fanum Beauty")).toBe(true)
          expect(withGreetingGift(given, locale, null)).toBe(text)
        }
        expect(withGreetingGift(withGreetingGift(text, locale, "off10"), locale, "off20")).toBe(withGreetingGift(text, locale, "off20"))
      }
    }
    // The percent somebody typed over is still that sentence: it is replaced, not promised twice.
    const own = withGreetingGift("{{name}}, təbriklər!", "az", "off10").replace("10%", "15%")
    expect(greetingGift(own, "az")).toBeNull()
    expect(withGreetingGift(own, "az", "gift")).not.toContain("15%")
  })

  it("opens WhatsApp with the text, for a number written any way, and nowhere without a number", () => {
    expect(greetingLink("050 123 45 67", "Salam, Günay & Leyla")).toBe("https://wa.me/994501234567?text=Salam%2C%20G%C3%BCnay%20%26%20Leyla")
    expect(greetingLink("+994 50 123 45 67", "x")).toBe("https://wa.me/994501234567?text=x")
    expect(greetingLink(null, "x")).toBeNull()
    expect(greetingLink("123", "x")).toBeNull()
  })
})

describe("the morning line", () => {
  it("names tomorrow's client, adds those nobody greeted today, and says nothing about nobody", () => {
    expect(bookingBirthdayNotificationText("az", "ru", { tomorrow: ["Günay Səfərova"], today: [] })!.title).toBe("Sabah ad günü: Günay Səfərova")
    const both = bookingBirthdayNotificationText(null, "ru", { tomorrow: ["Günay", "Leyla"], today: ["Nigar"] })!
    expect(both.title).toContain("Завтра")
    expect(both.title).toContain("2")
    expect(both.message).toContain("Günay, Leyla.")
    expect(both.message).toContain("Nigar")
    expect(bookingBirthdayNotificationText("en", "az", { tomorrow: [], today: ["Nigar"] })!.title).toBe("Birthday today: Nigar")
    const many = bookingBirthdayNotificationText("az", "az", { tomorrow: ["A", "B", "C", "D", "E", "F", "G"], today: [] })!
    expect(many.message).toContain("və daha 2")
    expect(bookingBirthdayNotificationText("az", "az", { tomorrow: [], today: [] })).toBeNull()
  })
})

describe("an Instagram name", () => {
  it("is read from the name, the link and the app's own link, and a sentence is not one", () => {
    for (const written of ["@Gunay.S", "gunay.s", "https://www.instagram.com/gunay.s/?igsh=abc", "instagram.com/gunay.s"]) expect(instagramHandle(written)).toBe("gunay.s")
    expect(instagramHandle("Günay Səfərova")).toBeNull()
    expect(instagramHandle("@")).toBeNull()
  })
})
