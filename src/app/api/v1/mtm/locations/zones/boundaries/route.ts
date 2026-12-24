import { NextResponse } from "next/server"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { isValidCoordinate } from "@/lib/mtm/geocode"
import { mapZoneAccessFor, mapZoneWriteDenied } from "@/lib/mtm/map-zone-access"
import { ZONE_BOUNDARY_QUERY_MAX, ZONE_BOUNDARY_QUERY_MIN, searchZoneBoundaries } from "@/lib/mtm/zone-boundaries"

const LANGUAGES = ["az", "ru", "en"] as const
const RATE_LIMIT = { maxRequests: 20, windowMs: 60_000 }

/**
 * GET /api/v1/mtm/locations/zones/boundaries?q=…&lat=…&lng=…&lang=…
 *
 * «Найти район или город»: a typed name in, up to five places with their
 * official boundary out — the sea cut off, the largest piece of land kept,
 * the line brought down to what a zone holds (src/lib/mtm/zone-boundaries.ts).
 * It writes nothing: the page shows the place and saves it, if the manager
 * wants it, through the zones route like any drawn zone. For those who may
 * draw zones — nobody else has a use for it.
 */
export const GET = withRouteFieldWebRlsAuth("write", async (req, auth) => {
  const denied = mapZoneWriteDenied(await mapZoneAccessFor(auth))
  if (denied) return denied

  const params = new URL(req.url).searchParams
  const query = (params.get("q") ?? "").trim().replace(/\s+/g, " ")
  if (query.length < ZONE_BOUNDARY_QUERY_MIN || query.length > ZONE_BOUNDARY_QUERY_MAX) {
    return NextResponse.json(
      { error: `A place name must be ${ZONE_BOUNDARY_QUERY_MIN}–${ZONE_BOUNDARY_QUERY_MAX} characters`, code: "MTM_ZONE_BOUNDARY_QUERY_INVALID" },
      { status: 400 },
    )
  }
  if (!checkRateLimit(`mtm-zone-boundaries:${auth.orgId}:${auth.userId}`, RATE_LIMIT)) {
    return NextResponse.json(
      { error: "Too many searches. Try again in a minute.", code: "MTM_ZONE_BOUNDARY_RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": "60" } },
    )
  }

  const latitude = params.has("lat") ? Number(params.get("lat")) : NaN
  const longitude = params.has("lng") ? Number(params.get("lng")) : NaN
  const requested = (params.get("lang") ?? "").toLowerCase().slice(0, 2)
  const language = LANGUAGES.find((candidate) => candidate === requested) ?? "az"

  const result = await searchZoneBoundaries({
    query,
    language,
    near: isValidCoordinate(latitude, longitude) ? { latitude, longitude } : null,
  })
  if (!result.ok) {
    return NextResponse.json({ error: "The place search is unavailable right now", code: "MTM_ZONE_BOUNDARY_UNAVAILABLE" }, { status: 502 })
  }
  return NextResponse.json({ success: true, data: { results: result.hits } })
})
