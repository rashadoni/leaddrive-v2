/**
 * «İlk addımlar» — the four steps a new organisation takes on «Görüşlər»
 * (src/lib/booking/first-steps.ts), and whether the public page asks the
 * client who takes them (src/lib/booking/vocabulary.ts, `offersHostChoice`).
 *
 * The card is only worth drawing if it never asks for something that already
 * exists, and goes away once the organisation is working — so those are what
 * is checked here, not the wording.
 */
import { describe, expect, it } from "vitest"
import { defaultWeeklyHours, type Weekday } from "@/lib/booking/availability"
import {
  firstStepsState,
  freeBookingSlug,
  hoursDiffer,
  hoursFormOf,
  hoursSummary,
  readFirstStepsMarks,
  weeklyFromHoursForm,
  type FirstStepsFacts,
} from "@/lib/booking/first-steps"
import { offersHostChoice } from "@/lib/booking/vocabulary"

const NO_MARKS = { hoursAt: null, sharedAt: null, whatsappSkippedAt: null }
const facts = (over: Partial<FirstStepsFacts> = {}): FirstStepsFacts => ({
  services: 0, weeklies: [], marks: NO_MARKS, clientBooked: false, whatsappOn: false, ...over,
})
const SALON_HOURS = weeklyFromHoursForm({ days: ["1", "2", "3", "4", "5", "6"], start: "10:00", end: "20:00", breakStart: null, breakEnd: null })!

describe("the four first steps", () => {
  it("start with nothing done and the card drawn", () => {
    expect(firstStepsState(facts())).toEqual({ services: false, hours: false, shared: false, whatsapp: null, done: 0, total: 4, show: true })
  })

  it("count a service saved anywhere, and hours that are not the default", () => {
    // A service made on the services screen is as done as one made in the card.
    expect(firstStepsState(facts({ services: 2, weeklies: [defaultWeeklyHours()] }))).toMatchObject({ services: true, hours: false, done: 1 })
    // Hours someone already set on a service need no second confirmation.
    expect(firstStepsState(facts({ services: 1, weeklies: [SALON_HOURS] }))).toMatchObject({ hours: true, done: 2 })
    // Hours that equal the default are done only when someone confirmed them.
    expect(firstStepsState(facts({ services: 1, weeklies: [defaultWeeklyHours()], marks: { ...NO_MARKS, hoursAt: "2026-12-02T10:00:00.000Z" } }))).toMatchObject({ hours: true })
  })

  it("cannot have hours or a link before there is a service to carry them", () => {
    const state = firstStepsState(facts({ marks: { hoursAt: "2026-12-02T10:00:00.000Z", sharedAt: "2026-12-02T10:00:00.000Z", whatsappSkippedAt: null } }))
    expect(state).toMatchObject({ services: false, hours: false, shared: false, done: 0 })
  })

  it("know WhatsApp is on from its own setting, and «not needed» from the mark", () => {
    expect(firstStepsState(facts({ whatsappOn: true })).whatsapp).toBe("on")
    expect(firstStepsState(facts({ marks: { ...NO_MARKS, whatsappSkippedAt: "2026-12-02T10:00:00.000Z" } })).whatsapp).toBe("skipped")
  })

  it("go away when every step is done", () => {
    const state = firstStepsState(facts({ services: 1, weeklies: [SALON_HOURS], marks: { ...NO_MARKS, sharedAt: "2026-12-02T10:00:00.000Z" }, whatsappOn: true }))
    expect(state).toMatchObject({ done: 4, show: false })
  })

  it("go away once a client has booked, whatever was never clicked", () => {
    // An organisation that is already taking bookings is past its first
    // steps; the card is not a reminder to people who are working.
    const state = firstStepsState(facts({ services: 1, weeklies: [defaultWeeklyHours()], clientBooked: true }))
    expect(state).toMatchObject({ shared: true, show: false })
    expect(state.done).toBeLessThan(4)
  })

  it("read only well-formed marks", () => {
    expect(readFirstStepsMarks(undefined)).toEqual(NO_MARKS)
    expect(readFirstStepsMarks({ bookingFirstSteps: { hoursAt: "yesterday", sharedAt: 5, whatsappSkippedAt: "2026-12-02T10:00:00.000Z" } }))
      .toEqual({ hoursAt: null, sharedAt: null, whatsappSkippedAt: "2026-12-02T10:00:00.000Z" })
  })
})

describe("the hours the card asks for", () => {
  it("read back what they wrote, break included", () => {
    const form = { days: ["1", "2", "3", "4", "5", "6"] as Weekday[], start: "10:00", end: "20:00", breakStart: "13:00", breakEnd: "14:00" }
    const weekly = weeklyFromHoursForm(form)!
    expect(weekly["1"]).toEqual([{ start: "10:00", end: "13:00" }, { start: "14:00", end: "20:00" }])
    expect(weekly["0"]).toEqual([])
    expect(hoursFormOf(weekly)).toEqual(form)
    expect(hoursDiffer(weekly)).toBe(true)
    expect(hoursDiffer(defaultWeeklyHours())).toBe(false)
  })

  it("refuse a day that ends before it starts, and a break outside the day", () => {
    const base = { days: ["1"] as Weekday[], start: "10:00", end: "20:00", breakStart: null, breakEnd: null }
    expect(weeklyFromHoursForm({ ...base, start: "20:00", end: "10:00" })).toBeNull()
    expect(weeklyFromHoursForm({ ...base, days: [] })).toBeNull()
    expect(weeklyFromHoursForm({ ...base, breakStart: "09:00", breakEnd: "11:00" })).toBeNull()
    expect(weeklyFromHoursForm({ ...base, breakStart: "15:00", breakEnd: "14:00" })).toBeNull()
    expect(weeklyFromHoursForm({ ...base, breakStart: "15:00", breakEnd: null })).toBeNull()
  })

  it("are said the way people write a week", () => {
    const name = (day: Weekday) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][Number(day)]
    expect(hoursSummary(hoursFormOf(SALON_HOURS), name)).toBe("Mon–Sat, 10:00–20:00")
    const split = weeklyFromHoursForm({ days: ["1", "3", "5", "6", "0"], start: "09:00", end: "18:00", breakStart: null, breakEnd: null })!
    expect(hoursSummary(hoursFormOf(split), name)).toBe("Mon, Wed, Fri–Sun, 09:00–18:00")
  })
})

describe("a link for a service typed in the card", () => {
  it("is the name in letters, then -2, -3 when the name is taken", async () => {
    const taken = new Set(["sac-kesimi", "sac-kesimi-2"])
    expect(await freeBookingSlug("sac-kesimi", async (slug) => taken.has(slug), () => "abc123")).toBe("sac-kesimi-3")
    expect(await freeBookingSlug("", async () => false, () => "abc123")).toBe("xidmet")
    expect(await freeBookingSlug("x", async () => true, () => "abc123")).toBe("x-abc123")
  })
})

describe("whether the public page asks who takes the client", () => {
  const picks = { noHost: false, clientPicksHost: true }
  it("asks when the organisation lets the client choose and there is a choice", () => {
    expect(offersHostChoice(picks, 2, false)).toBe(true)
    expect(offersHostChoice(picks, 1, false)).toBe(false)
    expect(offersHostChoice({ ...picks, noHost: true }, 3, false)).toBe(false)
  })
  it("asks only about price when the organisation said «only a time»", () => {
    expect(offersHostChoice({ ...picks, clientPicksHost: false }, 3, false)).toBe(false)
    // A master who charges differently is always shown: the price depends on the answer.
    expect(offersHostChoice({ ...picks, clientPicksHost: false }, 3, true)).toBe(true)
  })
})
