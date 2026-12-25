/** What a business trip is paid by the day (src/lib/mtm/trip-allowance.ts): the norms and the open questions of the accountant's answer 9. */
import { describe, expect, it } from "vitest"
import { countTripAllowance, EMPTY_TRIP_ALLOWANCE, readTripDraft, tripChanged, tripAllowanceText, tripPlaceOf, TRIP_NORMS, TRIP_PLACES_HOME, type TripAllowanceDraft } from "@/lib/mtm/trip-allowance"

const trip = (destination: string, from = "2027-01-12", to = "2027-01-14") => ({ destination, from, to })
const count = (destination: string, over: Partial<TripAllowanceDraft> = {}, from?: string, to?: string) => countTripAllowance({ ...EMPTY_TRIP_ALLOWANCE, ...over }, trip(destination, from, to))

describe("the place", () => {
  it("is read from how people write it, in any case and language", () => {
    for (const [written, key] of [["Bakı", "baku"], ["BAKI, baş ofis", "baku"], ["Gəncədə müştəri", "ganja"], ["Sumqayıt", "ganja"], ["Гянджа", "ganja"], ["Naxçıvan", "nakhchivan"], ["Şəki", "home"], ["Lənkəran rayonu", "home"],
      ["İSTANBUL", "istanbul"], ["Türkiyə, İstanbul", "istanbul"], ["Türkiyə", "turkey"], ["Moskva", "moscow"], ["Qazaxıstan", "kazakhstan"], ["Qazax rayonu", "home"], ["Astana", "almaty"], ["Astara", "home"], ["Daşkənd", "tashkent"], ["Daşkəsən", "home"]]) expect(tripPlaceOf(written), written).toBe(key)
  })
  it("is asked when it is not known or is two places, never taken for «another place in the country»", () => {
    for (const written of ["Tiflis", "Gəncə və Bakı", "", "müştərinin ofisi"]) { expect(tripPlaceOf(written), written).toBeNull(); expect(count(written)).toMatchObject({ sum: null, problem: "allowance:required" }) }
  })
})

describe("the sum", () => {
  it("inside the country is the norm: 70 % the hotel, 30 % daily costs", () => {
    expect(TRIP_PLACES_HOME.map((key) => [key, TRIP_NORMS[key].cents])).toEqual([["baku", 12_500], ["nakhchivan", 10_000], ["ganja", 9_500], ["home", 9_000]])
    expect(TRIP_PLACES_HOME.map((place) => { const { sum } = count("", { place }); return [sum!.hotel!.rate, sum!.daily.rate, sum!.total] })).toEqual([[8_750, 3_750, 37_500], [7_000, 3_000, 30_000], [6_650, 2_850, 28_500], [6_300, 2_700, 27_000]])
  })
  it("takes off days on the road from the hotel only, and the whole hotel when the company pays it", () => {
    expect(count("Bakı", { hotelDays: 2 }).sum!.total).toBe(2 * 8_750 + 3 * 3_750); expect(count("Bakı", { hotel: "company" }).sum).toMatchObject({ hotel: null, total: 11_250, over: 0 })
    expect(count("Bakı", {}, "2027-01-12", "2027-01-12").sum, "a trip of one day has no hotel until somebody says so").toMatchObject({ hotel: null, total: 3_750 })
    expect(count("Bakı", { hotelDays: 4 }).problem).toBe("allowanceHotelDays:range"); expect(count("Bakı", { dailyDays: 1.5 }).problem).toBe("allowanceDays:range")
  })
  it("names what the company pays over the norm: 150 a day in Bakı is 25 over", () => {
    expect(count("Bakı", { rate: "150" }, "2027-01-12", "2027-01-12").sum).toMatchObject({ total: 15_000, normTotal: 12_500, over: 2_500 })
    expect(count("Bakı", { rate: "150" }).sum).toMatchObject({ total: 45_000, over: 7_500 }); expect(count("Bakı", { rate: "100" }).sum).toMatchObject({ total: 30_000, over: 0 })
    expect(count("Bakı", { rate: "50", hotel: "company" }).sum, "without the hotel it is held against the daily costs").toMatchObject({ total: 15_000, over: 3 * 1_250 }); expect(count("Bakı", { rate: "1,200" }).problem).toBe("allowanceRate:number")
  })
  it("abroad is the norm of the country, whole: the home split is never applied, and an unknown day is asked", () => {
    expect(count("İstanbul").sum).toMatchObject({ currency: "EUR", hotel: null, daily: { days: 3, rate: 22_000 }, total: 66_000, over: 0 }); expect(count("Moskva").sum).toMatchObject({ currency: "USD", total: 78_000 })
    expect(count("İstanbul", { hotel: "company" }).problem).toBe("allowanceRate:required"); expect(count("İstanbul", { hotel: "company", rate: "80" }).sum).toMatchObject({ total: 24_000, normTotal: null, over: 0 })
    expect(count("Tiflis", { place: "abroad" }).problem).toBe("allowanceRate:required"); expect(count("Tiflis", { place: "abroad", rate: "120", currency: "EUR" }).sum).toMatchObject({ norm: null, currency: "EUR", total: 36_000, normTotal: null })
  })
  it("waits for the days, and leaves the sum to the accountant when asked", () => {
    expect(count("Bakı", {}, "", "")).toEqual({ sum: null, place: "baku", problem: null }); expect(count("Tiflis", { place: "none" })).toEqual({ sum: null, place: "none", problem: null })
  })
})

it("the order says how the sum came out, and what is over the norm", () => {
  expect(tripAllowanceText({ ...EMPTY_TRIP_ALLOWANCE, rate: "150" }, trip("Bakı"))).toEqual({ row: "Bakı, gündəlik norma 125,00 AZN: 3 gün × 150,00 AZN. Cəmi 450,00 AZN",
    payment: "Mühasibat əməkdaşa ezamiyyə xərcləri üçün 450,00 AZN ödəsin. Şəhərlərarası gediş-gəliş sənədlərə əsasən ayrıca ödənilsin. Normadan artıq 75,00 AZN sənədlə təsdiqlənmədikdə vergi və sosial sığorta bazasına daxil edilsin." })
  expect(tripAllowanceText({ ...EMPTY_TRIP_ALLOWANCE, place: "abroad", rate: "120", currency: "EUR" }, trip("Tiflis"))!.row).toBe("3 gün × 120,00 EUR. Cəmi 360,00 EUR"); expect(tripAllowanceText(null, trip("Bakı"))).toBeNull()
})
it("reads only what the panel may send", () => {
  expect(readTripDraft(null)).toBeNull(); expect(readTripDraft({ place: "constructor", hotel: "x", hotelDays: "2", rate: 5, currency: "GBP", sum: 1 })).toEqual({ place: null, hotel: "employee", hotelDays: 2, dailyDays: null, rate: "", currency: null })
})
it("does not keep one town's choice for another, nor one week's days for the next", () => {
  const draft: TripAllowanceDraft = { ...EMPTY_TRIP_ALLOWANCE, place: "home", hotelDays: 2, dailyDays: 3, rate: "100" }
  expect(tripChanged(draft, "destination")).toEqual({ ...draft, place: null }); expect(tripChanged({ ...draft, place: "none" }, "destination")).toMatchObject({ place: "none" })
  expect(tripChanged(draft, "to")).toEqual({ ...draft, hotelDays: null, dailyDays: null }); expect(tripChanged(draft, "purpose")).toEqual(draft); expect(tripChanged(undefined, "to")).toBeNull()
})
