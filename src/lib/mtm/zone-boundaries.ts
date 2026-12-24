/**
 * «Найти район или город» on the live map's zones: a typed name in, the
 * place's official boundary out, made into a zone the map can keep.
 *
 * Owner, 2026-12-24, after Baku's districts were cut back to the shore: the
 * regions of other cities are wanted too, «как в гугле поищи». The boundary is
 * OpenStreetMap's (Nominatim, the same search the address picker uses, with
 * the same rules: one request a second, the application names itself, what
 * was asked is remembered). Only the typed name and the middle of the map
 * leave the server — no organization, no user, no client.
 *
 * What comes back is a proposal: the manager sees it on the map, names it and
 * presses «Сохранить» — the zone is written by the ordinary zones route, with
 * its checks. Nothing here writes.
 */
import { askNominatim, isValidCoordinate, type GeocodeDeps } from "@/lib/mtm/geocode"
import { landOutline, type LandOutline } from "@/lib/mtm/zone-land"

export const ZONE_BOUNDARY_QUERY_MIN = 2
export const ZONE_BOUNDARY_QUERY_MAX = 120
export const ZONE_BOUNDARY_MAX_HITS = 5

const ENDPOINT = "https://nominatim.openstreetmap.org/search"
/** Detail Nominatim keeps in the outline: about thirty metres, plenty for a district. */
const POLYGON_THRESHOLD_DEGREES = 0.0003
const CACHE_TTL_MS = 24 * 60 * 60 * 1_000
const CACHE_MAX = 200
/** Half the side of the «nearby» box: the country around the map, not the street. */
const NEAR_BOX_DEGREES = 3

export interface ZoneBoundaryHit extends LandOutline {
  /** The place's own name, as the zone is named by default: «Sumqayıt». */
  name: string
  /** Where it is, for telling two of the same name apart: «Sumqayıt, Azərbaycan». */
  label: string
  /** What kind of place: a city, a district… — Nominatim's word for it. */
  placeKind: string
}

export type ZoneBoundaryResult = { ok: true; hits: ZoneBoundaryHit[] } | { ok: false }

export function buildZoneBoundaryUrl(input: { query: string; language: string; near?: { latitude: number; longitude: number } | null }): string {
  const url = new URL(ENDPOINT)
  url.searchParams.set("format", "jsonv2")
  url.searchParams.set("q", input.query)
  // More than are shown: some hits are a point (a village with no boundary drawn) and are passed over.
  url.searchParams.set("limit", "10")
  url.searchParams.set("polygon_geojson", "1")
  url.searchParams.set("polygon_threshold", String(POLYGON_THRESHOLD_DEGREES))
  url.searchParams.set("accept-language", input.language)
  const near = input.near
  if (near && isValidCoordinate(near.latitude, near.longitude)) {
    const round = (value: number) => value.toFixed(2)
    url.searchParams.set("viewbox", [
      round(Math.max(-180, near.longitude - NEAR_BOX_DEGREES)),
      round(Math.min(90, near.latitude + NEAR_BOX_DEGREES)),
      round(Math.min(180, near.longitude + NEAR_BOX_DEGREES)),
      round(Math.max(-90, near.latitude - NEAR_BOX_DEGREES)),
    ].join(","))
    url.searchParams.set("bounded", "0")
  }
  return url.toString()
}

/**
 * The places of an answer that have a boundary, each as a zone. Two hits with
 * the same outline (Nominatim names a city once as a city and once as its
 * municipality) are one place.
 */
export function parseZoneBoundaryResponse(raw: unknown): ZoneBoundaryHit[] {
  if (!Array.isArray(raw)) return []
  const hits: ZoneBoundaryHit[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const place = item as { name?: unknown; display_name?: unknown; addresstype?: unknown; type?: unknown; geojson?: unknown }
    const label = typeof place.display_name === "string" ? place.display_name.trim().slice(0, 300) : ""
    const ownName = typeof place.name === "string" ? place.name.trim() : ""
    const name = (ownName || label.split(",")[0]?.trim() || "").slice(0, 120)
    if (!name) continue
    const land = landOutline(place.geojson)
    if (!land) continue
    const key = `${land.outline.length}:${land.areaSquareMeters}`
    if (seen.has(key)) continue
    seen.add(key)
    const kind = typeof place.addresstype === "string" ? place.addresstype : typeof place.type === "string" ? place.type : ""
    hits.push({ ...land, name, label, placeKind: kind.slice(0, 40) })
    if (hits.length === ZONE_BOUNDARY_MAX_HITS) break
  }
  return hits
}

const cache = new Map<string, { at: number; hits: ZoneBoundaryHit[] }>()

export async function searchZoneBoundaries(
  input: { query: string; language: string; near?: { latitude: number; longitude: number } | null },
  deps?: GeocodeDeps,
  now: () => number = () => Date.now(),
): Promise<ZoneBoundaryResult> {
  const area = input.near && isValidCoordinate(input.near.latitude, input.near.longitude)
    ? `${Math.round(input.near.latitude)},${Math.round(input.near.longitude)}`
    : "-"
  const key = `${input.language}|${area}|${input.query.toLowerCase()}`
  const cached = cache.get(key)
  if (cached && now() - cached.at < CACHE_TTL_MS) return { ok: true, hits: cached.hits }
  const answer = await askNominatim(buildZoneBoundaryUrl(input), deps)
  if (answer === null) return { ok: false }
  const hits = parseZoneBoundaryResponse(answer)
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, { at: now(), hits })
  return { ok: true, hits }
}

/** Tests only. */
export function resetZoneBoundaryCacheForTests(): void {
  cache.clear()
}
