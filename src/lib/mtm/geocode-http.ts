import { NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { GEOCODE_QUERY_MAX, GEOCODE_QUERY_MIN, geocodeAddress, isValidCoordinate, reverseGeocode } from "@/lib/mtm/geocode"

/**
 * An address on the map, and the address under a pin, as the map picker asks for them. Two sections use the picker —
 * «Marşrut & Sahə» for a client and «Kadr uçotu» for an office — and each has its own route over these: a company with
 * one of them must not be refused by the other's door.
 */
type Asker = { orgId: string; userId: string }
const LANGUAGES = ["az", "ru", "en"] as const
const RATE_LIMIT = { maxRequests: 20, windowMs: 60_000 }
// The pin is dragged more often than an address is typed; still one person.
const REVERSE_RATE_LIMIT = { maxRequests: 30, windowMs: 60_000 }

export async function answerAddressSearch(req: Request, auth: Asker) {
  const params = new URL(req.url).searchParams
  const query = (params.get("q") ?? "").trim().replace(/\s+/g, " ")
  if (query.length < GEOCODE_QUERY_MIN || query.length > GEOCODE_QUERY_MAX) {
    return NextResponse.json(
      { error: `Address must be ${GEOCODE_QUERY_MIN}–${GEOCODE_QUERY_MAX} characters`, code: "MTM_GEOCODE_QUERY_INVALID" },
      { status: 400 },
    )
  }

  if (!checkRateLimit(`mtm-geocode:${auth.orgId}:${auth.userId}`, RATE_LIMIT)) {
    return NextResponse.json(
      { error: "Too many address searches. Try again in a minute.", code: "MTM_GEOCODE_RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": "60" } },
    )
  }

  const latitude = params.has("lat") ? Number(params.get("lat")) : NaN
  const longitude = params.has("lng") ? Number(params.get("lng")) : NaN
  const requestedLanguage = (params.get("lang") ?? "").toLowerCase().slice(0, 2)
  const language = LANGUAGES.find((candidate) => candidate === requestedLanguage) ?? "en"

  const result = await geocodeAddress({
    query,
    language,
    near: isValidCoordinate(latitude, longitude) ? { latitude, longitude } : null,
  })
  if (!result.ok) {
    return NextResponse.json(
      { error: "Address search is unavailable right now", code: "MTM_GEOCODE_UNAVAILABLE" },
      { status: 502 },
    )
  }
  return NextResponse.json({ success: true, data: { results: result.hits } })
}

export async function answerPinAddress(req: Request, auth: Asker) {
  const params = new URL(req.url).searchParams
  const latitude = params.has("lat") ? Number(params.get("lat")) : NaN
  const longitude = params.has("lng") ? Number(params.get("lng")) : NaN
  if (!isValidCoordinate(latitude, longitude)) {
    return NextResponse.json(
      { error: "A valid latitude and longitude are required", code: "MTM_GEOCODE_POINT_INVALID" },
      { status: 400 },
    )
  }

  if (!checkRateLimit(`mtm-geocode-reverse:${auth.orgId}:${auth.userId}`, REVERSE_RATE_LIMIT)) {
    return NextResponse.json(
      { error: "Too many address lookups. Try again in a minute.", code: "MTM_GEOCODE_RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": "60" } },
    )
  }

  const requestedLanguage = (params.get("lang") ?? "").toLowerCase().slice(0, 2)
  const language = LANGUAGES.find((candidate) => candidate === requestedLanguage) ?? "en"
  const result = await reverseGeocode({ latitude, longitude, language })
  if (!result.ok) {
    return NextResponse.json(
      { error: "Address lookup is unavailable right now", code: "MTM_GEOCODE_UNAVAILABLE" },
      { status: 502 },
    )
  }
  return NextResponse.json({ success: true, data: { place: result.place } })
}
