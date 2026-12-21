/**
 * What the day on «Görüşlər» speaks for while «Müştərini yaz» is open
 * (src/lib/booking/day-booking-focus.ts), and which meetings are really in the
 * way of the time being booked (`clashesForHosts`).
 *
 * The day is the one that was filmed for the help video on 2026-12-02: the
 * day's own service was «Makiyaj dərsi» (two hours), the person booked a
 * 45-minute haircut at 13:10 with «anyone free», and the screen drew a
 * two-hour block, listed «Makiyaj dərsi» under «Yazılışdan əvvəl», and turned
 * it red over Günay — Nərgiz's client, while Səbinə, who cuts hair, was free.
 */
import { describe, expect, it } from "vitest"
import { dayBookingFocus } from "@/lib/booking/day-booking-focus"
import { clashesForHosts } from "@/components/booking/booking-day-timeline"

const AYNUR = "u-aynur", SEBINE = "u-sebine", TURAL = "u-tural", NERGIZ = "u-nergiz", LEFT = "u-left"
const MAKEUP = { id: "p-makeup", title: "Makiyaj dərsi", hostIds: [AYNUR] }
const HAIRCUT = { id: "p-haircut", title: "Saç kəsimi", hostIds: [AYNUR, SEBINE, TURAL, LEFT] }
const CONSULT = { id: "p-consult", title: "İlkin konsultasiya", hostIds: [NERGIZ] }
// The order the workspace gets them in: the newest service first.
const PAGES = [MAKEUP, HAIRCUT, CONSULT]
// Somebody who left keeps their place on a service until it is edited.
const ACTIVE = [AYNUR, SEBINE, TURAL, NERGIZ]

const at = (hour: number, minute = 0) => hour * 60 + minute
const meeting = (id: string, hostId: string | null, from: number, to: number) => ({ id, name: id, status: "confirmed", subtitle: "", hostId, start: from, end: to })
// 3 December on the demo stand, 13:00–14:00.
const GUNEL = meeting("Günel Əliyeva", AYNUR, at(13), at(13, 45))
const GUNAY = meeting("Günay Məmmədova", NERGIZ, at(13), at(14))
const DAY = [GUNEL, GUNAY]

describe("the day around «Müştərini yaz»", () => {
  it("speaks for its own service when no form is open", () => {
    expect(dayBookingFocus({ pages: PAGES, choice: null, railPageId: "", railHostId: "", activeHostIds: ACTIVE }))
      .toEqual({ page: MAKEUP, hostId: "", clashHostIds: [AYNUR], minutes: null })
    expect(dayBookingFocus({ pages: PAGES, choice: null, railPageId: CONSULT.id, railHostId: NERGIZ, activeHostIds: ACTIVE }))
      .toMatchObject({ page: CONSULT, hostId: NERGIZ, clashHostIds: [NERGIZ] })
  })

  it("speaks for the service the form books, with its length", () => {
    const focus = dayBookingFocus({ pages: PAGES, choice: { pageId: HAIRCUT.id, hostId: "", durationMinutes: 45 }, railPageId: "", railHostId: "", activeHostIds: ACTIVE })
    expect(focus.page?.title).toBe("Saç kəsimi")
    expect(focus.minutes).toBe(45)
    // «Anyone free» is anyone who cuts hair and still works here.
    expect(focus.hostId).toBe("")
    expect(focus.clashHostIds).toEqual([AYNUR, SEBINE, TURAL])
  })

  it("takes the person the form names over the day's chip", () => {
    const focus = dayBookingFocus({ pages: PAGES, choice: { pageId: HAIRCUT.id, hostId: SEBINE, durationMinutes: 45 }, railPageId: "", railHostId: NERGIZ, activeHostIds: ACTIVE })
    expect(focus).toMatchObject({ hostId: SEBINE, clashHostIds: [SEBINE] })
    // The form set back to «anyone free» is a choice too, not a gap for the chip to fill.
    expect(dayBookingFocus({ pages: PAGES, choice: { pageId: HAIRCUT.id, hostId: "", durationMinutes: 45 }, railPageId: "", railHostId: NERGIZ, activeHostIds: ACTIVE }).hostId).toBe("")
  })

  it("waits for the form's length instead of guessing one", () => {
    const focus = dayBookingFocus({ pages: PAGES, choice: { pageId: HAIRCUT.id, hostId: "", durationMinutes: null }, railPageId: "", railHostId: "", activeHostIds: ACTIVE })
    expect(focus).toMatchObject({ page: HAIRCUT, minutes: null })
  })

  it("falls back to the day's service when the form's one is not bookable any more", () => {
    expect(dayBookingFocus({ pages: PAGES, choice: { pageId: "p-gone", hostId: "", durationMinutes: 30 }, railPageId: "", railHostId: "", activeHostIds: ACTIVE }).page).toBe(MAKEUP)
  })
})

describe("what is in the way of the time being booked", () => {
  const haircutAt1310 = { start: at(13, 10), end: at(13, 10) + 45 }

  it("is nothing while somebody who gives the service is free", () => {
    // Aynur has Günel and Nərgiz has Günay, but Səbinə cuts hair and is free.
    expect(clashesForHosts(haircutAt1310, DAY, [AYNUR, SEBINE, TURAL])).toEqual([])
  })

  it("is the named person's own meeting, and only theirs", () => {
    expect(clashesForHosts(haircutAt1310, DAY, [AYNUR])).toEqual([GUNEL])
    expect(clashesForHosts(haircutAt1310, DAY, [SEBINE])).toEqual([])
  })

  it("is every meeting of the people who give it when all of them are taken", () => {
    const sebine = meeting("Kənan Əliyev", SEBINE, at(13), at(14))
    const tural = meeting("Elvin Cəfərov", TURAL, at(13, 30), at(14))
    expect(clashesForHosts(haircutAt1310, [...DAY, sebine, tural], [AYNUR, SEBINE, TURAL])).toEqual([GUNEL, sebine, tural])
  })

  it("counts the whole length of the service, not the day's", () => {
    // 45 minutes from 12:10 end at 12:55 — clear of Günel; the two-hour
    // block the day used to draw ran into her.
    expect(clashesForHosts({ start: at(12, 10), end: at(12, 55) }, DAY, [AYNUR])).toEqual([])
    expect(clashesForHosts({ start: at(12, 10), end: at(14, 10) }, DAY, [AYNUR])).toEqual([GUNEL])
  })

  it("is any meeting under it when nobody is known, as before", () => {
    expect(clashesForHosts(haircutAt1310, DAY, [])).toEqual([GUNEL, GUNAY])
  })
})
