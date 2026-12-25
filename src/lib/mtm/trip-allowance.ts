/**
 * What a business trip is paid by the day (owner 2026-12-25, the accountant's answer 9; docs/module-plans/hr-pay-and-orders.md):
 * the norms of the Cabinet's decision No. 14 — for a place inside the country the day is 70 % the hotel and 30 % daily
 * costs; abroad every country has its own norm, and the split of the home norm is never applied to it.
 *
 * The place is read from «Ezamiyyət yeri» when it names one the CRM knows; otherwise it is asked — a town nobody
 * recognised is not «başqa yer» by itself, it may be abroad. Days: daily costs are paid for every calendar day of the
 * trip; the days of the hotel start as many (none for a trip of one day) and are lowered by hand for days on the road.
 * A sum over the norm is allowed and named: without papers it belongs to the base of tax and social insurance.
 *
 * Only what somebody chose is kept (`TripAllowanceDraft`); the sum is always counted from it. Pure — the screen, the
 * server and the order print by the same functions.
 */
import { payText, readPay } from "@/lib/mtm/positions"

export type TripCurrency = "AZN" | "USD" | "EUR"
interface TripNorm { home: boolean; cents: number; currency: TripCurrency; /** As the order names it. */ az: string; /** How people write it, folded; the start of a word is enough: «Gəncədə». */ names: readonly string[] }
export const TRIP_NORMS = {
  baku: { home: true, cents: 12_500, currency: "AZN", az: "Bakı", names: ["baki", "baku", "баку"] },
  nakhchivan: { home: true, cents: 10_000, currency: "AZN", az: "Naxçıvan şəhəri", names: ["naxcivan", "nakhchivan", "нахчыван", "нахичеван"] },
  ganja: { home: true, cents: 9_500, currency: "AZN", az: "Gəncə və Sumqayıt", names: ["gence", "ganja", "гянджа", "sumqayit", "sumgait", "сумгаит"] },
  home: { home: true, cents: 9_000, currency: "AZN", az: "digər şəhər və rayonlar", names: ["seki", "quba", "qusar", "xacmaz", "lenkeran", "mingecevir", "sirvan", "qebele", "berde", "agdam", "yevlax", "susa", "xankendi", "fuzuli", "zaqatala", "goycay", "masalli", "astara", "salyan", "sabirabad", "celilabad", "ismayilli", "samaxi", "tovuz", "agcabedi", "goranboy", "goygol", "naftalan", "balaken", "hacigabul", "haciqabul", "bilesuvar", "imisli", "beyleqan", "saatli", "kurdemir", "ucar", "zerdab", "agdas", "agstafa", "gedebey", "daskesen", "semkir", "terter", "lacin", "kelbecer", "zengilan", "qubadli", "cebrayil", "xocali", "xocavend", "agsu", "qobustan", "lerik", "yardimli", "neftcala", "sabran", "siyezen", "abseron", "xirdalan", "serur", "ordubad", "culfa", "qazax", "qax", "oguz", "samux", "babek"] },
  turkey: { home: false, cents: 18_000, currency: "EUR", az: "Türkiyə", names: ["turkiye", "turkey", "турци", "antalya", "izmir", "bursa"] },
  ankara: { home: false, cents: 20_000, currency: "EUR", az: "Ankara", names: ["ankara", "анкар"] },
  istanbul: { home: false, cents: 22_000, currency: "EUR", az: "İstanbul", names: ["istanbul", "стамбул"] },
  russia: { home: false, cents: 17_000, currency: "USD", az: "Rusiya", names: ["rusiya", "russia", "росси"] },
  moscow: { home: false, cents: 26_000, currency: "USD", az: "Moskva və Sankt-Peterburq", names: ["moskva", "moscow", "москв", "sankt", "peterburq", "петербург"] },
  kazakhstan: { home: false, cents: 15_000, currency: "USD", az: "Qazaxıstan", names: ["qazaxistan", "kazakhstan", "казахстан"] },
  almaty: { home: false, cents: 20_000, currency: "USD", az: "Almatı və Astana", names: ["almati", "almaty", "алмат", "astana", "астан"] },
  uzbekistan: { home: false, cents: 14_000, currency: "USD", az: "Özbəkistan", names: ["ozbekistan", "uzbekistan", "узбекистан"] },
  tashkent: { home: false, cents: 18_000, currency: "USD", az: "Daşkənd", names: ["daskend", "tashkent", "ташкент"] },
} as const satisfies Record<string, TripNorm>
export type TripNormKey = keyof typeof TRIP_NORMS
/** `abroad` — a country the table does not hold, its day written by hand; `none` — the accountant counts, as before. */
export type TripPlace = TripNormKey | "abroad" | "none"
export const TRIP_PLACES_HOME: readonly TripNormKey[] = ["baku", "nakhchivan", "ganja", "home"]
export const TRIP_PLACES_ABROAD: readonly TripNormKey[] = ["turkey", "ankara", "istanbul", "russia", "moscow", "kazakhstan", "almaty", "uzbekistan", "tashkent"]
export const isTripNorm = (place: unknown): place is TripNormKey => typeof place === "string" && Object.hasOwn(TRIP_NORMS, place)
const HOTEL_SHARE = 70, MAX_DAYS = 366

/** Null and empty are «not chosen»: the CRM takes what it reads from the trip itself. */
export interface TripAllowanceDraft { place: TripPlace | null; hotel: "employee" | "company"; hotelDays: number | null; dailyDays: number | null; /** As typed: what the company pays a day in place of the norm. */ rate: string; currency: TripCurrency | null }
export const EMPTY_TRIP_ALLOWANCE: TripAllowanceDraft = { place: null, hotel: "employee", hotelDays: null, dailyDays: null, rate: "", currency: null }
export interface TripAbout { destination: string; from: string; to: string }
export interface TripAllowanceSum {
  place: Exclude<TripPlace, "none">
  /** One day of the norm; null — the table does not hold this country. */
  norm: number | null
  currency: TripCurrency
  days: number
  /** Inside the country only: days and one day of the hotel, when the employee pays it. */
  hotel: { days: number; rate: number } | null
  /** One day of what is paid beside the hotel. */
  daily: { days: number; rate: number }
  /** What the norm gives for the whole trip; null — it is not known, the accountant checks. */
  normTotal: number | null
  total: number
  /** Paid over the norm: without papers it is taxed. */
  over: number
}
export type TripAllowanceProblem = `${"allowance" | "allowanceHotelDays" | "allowanceDays" | "allowanceRate"}:${"required" | "range" | "number"}`

const LETTERS: Readonly<Record<string, string>> = { ə: "e", ı: "i", ö: "o", ü: "u", ğ: "g", ş: "s", ç: "c" }
const foldPlace = (value: string) => value.replaceAll("İ", "i").toLocaleLowerCase("az").replace(/[əıöüğşç]/g, (letter) => LETTERS[letter])
/** The place a destination names, or null: none the CRM knows, or two with different norms. */
export function tripPlaceOf(destination: string): TripNormKey | null {
  const words = foldPlace(destination).split(/[^\p{L}]+/u).filter(Boolean), found = new Set<TripNormKey>()
  for (const word of words) {
    let best: { key: TripNormKey; length: number } | null = null
    for (const key of Object.keys(TRIP_NORMS) as TripNormKey[]) for (const name of TRIP_NORMS[key].names) if (word.startsWith(name) && name.length > (best?.length ?? 0)) best = { key, length: name.length }
    if (best) found.add(best.key)
  }
  // «Türkiyə, İstanbul» is one place: the city says more than its country.
  for (const [country, cities] of [["turkey", ["ankara", "istanbul"]], ["russia", ["moscow"]], ["kazakhstan", ["almaty"]], ["uzbekistan", ["tashkent"]]] as const) if (cities.some((city) => found.has(city))) found.delete(country)
  return found.size === 1 ? [...found][0] : null
}
const daysOf = ({ from, to }: TripAbout) => { const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1; return Number.isFinite(days) && days > 0 && days <= MAX_DAYS ? days : null }

/** What the panel sent, made plain; anything it cannot be is what nobody chose. */
export function readTripDraft(raw: unknown): TripAllowanceDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>, whole = (value: unknown) => { const n = typeof value === "string" && value.trim() ? Number(value) : value; return typeof n === "number" ? n : null }
  return {
    place: isTripNorm(r.place) || r.place === "abroad" || r.place === "none" ? r.place : null, hotel: r.hotel === "company" ? "company" : "employee",
    hotelDays: whole(r.hotelDays), dailyDays: whole(r.dailyDays), rate: typeof r.rate === "string" ? r.rate.trim().slice(0, 40) : "",
    currency: r.currency === "USD" || r.currency === "EUR" || r.currency === "AZN" ? r.currency : null,
  }
}

/** What was chosen for one town or for other days does not stay for the next: the CRM reads the trip again, or asks. */
export function tripChanged(raw: unknown, field: string): TripAllowanceDraft | null {
  const draft = readTripDraft(raw)
  if (draft && field === "destination") return draft.place === "none" || draft.place === "abroad" ? draft : { ...draft, place: null }
  return draft && (field === "from" || field === "to") ? { ...draft, hotelDays: null, dailyDays: null } : draft
}

/** Counted, or what is still missing; `sum: null` without a problem — nobody asked the CRM to count. */
export function countTripAllowance(draft: TripAllowanceDraft, trip: TripAbout): { sum: TripAllowanceSum | null; place: TripPlace | null; problem: TripAllowanceProblem | null } {
  const place = draft.place ?? tripPlaceOf(trip.destination), days = daysOf(trip), no = (problem: TripAllowanceProblem) => ({ sum: null, place, problem })
  if (place === "none") return { sum: null, place, problem: null }
  if (!place) return no("allowance:required")
  // The dates themselves are refused at their own fields.
  if (!days) return { sum: null, place, problem: null }
  const fits = (value: number) => Number.isInteger(value) && value >= 0 && value <= days
  const known = isTripNorm(place) ? TRIP_NORMS[place] : null, dailyDays = draft.dailyDays ?? days, hotelDays = draft.hotelDays ?? (days > 1 ? days : 0)
  if (!fits(dailyDays)) return no("allowanceDays:range")
  if (known?.home && draft.hotel === "employee" && !draft.rate && !fits(hotelDays)) return no("allowanceHotelDays:range")
  const typed = readPay(draft.rate || null)
  if (!typed.ok) return no("allowanceRate:number")
  const rate = typed.cents || null, currency: TripCurrency = known?.currency ?? draft.currency ?? "USD"
  const base = { place: place as TripAllowanceSum["place"], norm: known?.cents ?? null, currency, days }
  const paid = (normTotal: number | null, hotel: TripAllowanceSum["hotel"], day: number) => {
    const total = rate ? rate * dailyDays : (hotel ? hotel.days * hotel.rate : 0) + dailyDays * day
    return { sum: { ...base, hotel: rate ? null : hotel, daily: { days: dailyDays, rate: rate ?? day }, normTotal, total, over: normTotal === null ? 0 : Math.max(0, total - normTotal) }, place, problem: null }
  }
  if (known?.home) {
    const hotelRate = (known.cents * HOTEL_SHARE) / 100, day = known.cents - hotelRate, hotel = draft.hotel === "employee" && hotelDays > 0 ? { days: hotelDays, rate: hotelRate } : null
    // One sum a day covers the hotel too, so it is held against the whole norm of the day (150 paid in Bakı is 25 over).
    return paid(rate ? dailyDays * (draft.hotel === "employee" ? known.cents : day) : (hotel ? hotel.days * hotel.rate : 0) + dailyDays * day, hotel, day)
  }
  // Abroad the hotel's share of the norm is not ours to guess, and an unknown country has no norm: the day is written by hand.
  if (!known || draft.hotel === "company") return rate ? paid(null, null, rate) : no("allowanceRate:required")
  return paid(known.cents * dailyDays, null, known.cents)
}

/** The row and the last line of the order, in the order's own language. */
export function tripAllowanceText(draft: TripAllowanceDraft | null | undefined, trip: TripAbout): { row: string; payment: string } | null {
  const sum = draft ? countTripAllowance(draft, trip).sum : null
  if (!draft || !sum) return null
  const money = (cents: number) => `${payText(cents)} ${sum.currency}`, day = (part: { days: number; rate: number }) => `${part.days} gün × ${money(part.rate)}`
  const where = sum.norm === null ? null : `${TRIP_NORMS[sum.place as TripNormKey].az}, gündəlik norma ${money(sum.norm)}`
  const parts = sum.hotel ? `mehmanxana ${day(sum.hotel)}, gündəlik xərclər ${day(sum.daily)}` : day(sum.daily)
  return {
    row: `${where ? `${where}: ` : ""}${parts}. Cəmi ${money(sum.total)}${draft.hotel === "company" ? ". Mehmanxananı şirkət ödəyir" : ""}`,
    payment: `Mühasibat əməkdaşa ezamiyyə xərcləri üçün ${money(sum.total)} ödəsin. Şəhərlərarası gediş-gəliş sənədlərə əsasən ayrıca ödənilsin.${sum.over > 0 ? ` Normadan artıq ${money(sum.over)} sənədlə təsdiqlənmədikdə vergi və sosial sığorta bazasına daxil edilsin.` : ""}`,
  }
}
