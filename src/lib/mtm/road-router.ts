/**
 * The roads between a day's stops, from the self-hosted OSRM the history map
 * already uses (map-matching.ts: same host, same switch). Three questions:
 *
 * - `roadTable` — seconds and metres from every stop to every other one, for
 *   choosing the order (route-order.ts);
 * - `roadPath` — the line along the streets through the stops in one order,
 *   for drawing it;
 * - `roadTrips` — seconds and metres of many separate trips at once, for the
 *   live map's «when does each of them arrive».
 *
 * Nothing about a client goes out: OSRM is on the production host itself and
 * hears coordinates only. No OSRM, or no answer — null, and the planner draws
 * and offers nothing it cannot back with roads.
 */
import { mapMatchingBaseUrl } from "@/lib/mtm/map-matching"

const TIMEOUT_MS = 5_000

export interface RoadPoint {
  latitude: number
  longitude: number
}

function coordinates(points: readonly RoadPoint[]): string {
  // OSRM speaks longitude first.
  return points.map((point) => `${point.longitude.toFixed(6)},${point.latitude.toFixed(6)}`).join(";")
}

async function ask(path: string, fetcher: typeof fetch, timeoutMs = TIMEOUT_MS): Promise<Record<string, unknown> | null> {
  const base = mapMatchingBaseUrl()
  if (!base) return null
  try {
    const response = await fetcher(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return null
    const body = await response.json() as Record<string, unknown>
    return body?.code === "Ok" ? body : null
  } catch {
    return null
  }
}

const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)

/** Seconds and metres between every two stops; null when OSRM is not there or does not answer. */
export async function roadTable(points: readonly RoadPoint[], fetcher: typeof fetch = fetch): Promise<{
  seconds: Array<Array<number | null>>
  metres: Array<Array<number | null>>
} | null> {
  if (points.length < 2) return null
  const body = await ask(`/table/v1/driving/${coordinates(points)}?annotations=duration,distance`, fetcher)
  const durations = body?.durations
  const distances = body?.distances
  if (!Array.isArray(durations) || !Array.isArray(distances) || durations.length !== points.length || distances.length !== points.length) return null
  const read = (rows: unknown[]) => rows.map((row) => (Array.isArray(row) && row.length === points.length ? row.map(finite) : points.map(() => null)))
  return { seconds: read(durations), metres: read(distances) }
}

/** The line along the streets through the stops in this order, as [latitude, longitude], and how long it is. */
export async function roadJourney(points: readonly RoadPoint[], fetcher: typeof fetch = fetch): Promise<{
  path: Array<[number, number]>
  metres: number | null
  seconds: number | null
} | null> {
  if (points.length < 2) return null
  const body = await ask(`/route/v1/driving/${coordinates(points)}?overview=full&geometries=geojson&steps=false`, fetcher)
  const routes = body?.routes
  const route = Array.isArray(routes)
    ? routes[0] as { geometry?: { coordinates?: unknown }; distance?: unknown; duration?: unknown } | undefined
    : undefined
  const line = route?.geometry?.coordinates
  if (!Array.isArray(line)) return null
  const path: Array<[number, number]> = []
  for (const pair of line) {
    if (!Array.isArray(pair)) continue
    const longitude = finite(pair[0])
    const latitude = finite(pair[1])
    // Six decimals is a tenth of a metre: enough for a line, and half the bytes.
    if (latitude != null && longitude != null) path.push([Math.round(latitude * 1e6) / 1e6, Math.round(longitude * 1e6) / 1e6])
  }
  return path.length > 1 ? { path, metres: finite(route?.distance), seconds: finite(route?.duration) } : null
}

/** Only the line of it. */
export async function roadPath(points: readonly RoadPoint[], fetcher: typeof fetch = fetch): Promise<Array<[number, number]> | null> {
  return (await roadJourney(points, fetcher))?.path ?? null
}

export interface RoadTrip {
  seconds: number
  metres: number
}

/** OSRM's table takes a hundred places by default; each trip brings two. */
const TRIPS_PER_TABLE = 40
/** The live map waits for the roads no longer than this: people on it matter more than their arrival times. */
const TRIPS_TIMEOUT_MS = 1_500

/** Each trip from its own start to its own end, in the order asked; null where the roads have no answer. */
export async function roadTrips(
  trips: ReadonlyArray<{ from: RoadPoint; to: RoadPoint }>,
  fetcher: typeof fetch = fetch,
): Promise<Array<RoadTrip | null>> {
  const chunks: Array<typeof trips> = []
  for (let start = 0; start < trips.length; start += TRIPS_PER_TABLE) chunks.push(trips.slice(start, start + TRIPS_PER_TABLE))
  const answers = await Promise.all(chunks.map(async (chunk): Promise<Array<RoadTrip | null>> => {
    const places = [...chunk.map((trip) => trip.from), ...chunk.map((trip) => trip.to)]
    const starts = chunk.map((_, index) => index).join(";")
    const ends = chunk.map((_, index) => index + chunk.length).join(";")
    const body = await ask(`/table/v1/driving/${coordinates(places)}?sources=${starts}&destinations=${ends}&annotations=duration,distance`, fetcher, TRIPS_TIMEOUT_MS)
    const durations = body?.durations
    const distances = body?.distances
    return chunk.map((_, index) => {
      const seconds = Array.isArray(durations) && Array.isArray(durations[index]) ? finite(durations[index][index]) : null
      const metres = Array.isArray(distances) && Array.isArray(distances[index]) ? finite(distances[index][index]) : null
      return seconds != null && metres != null ? { seconds, metres } : null
    })
  }))
  return answers.flat()
}
