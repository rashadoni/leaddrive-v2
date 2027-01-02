/**
 * Where each employee on the live map is going, when he gets there, and
 * whether that is later than planned.
 *
 * Owner, 2027-01-02, of the mock-up «Route & Field»: the list beside the map
 * says for everybody, before anyone is pressed, the next stop and the arrival
 * time — until then that was known only for the one employee selected, and
 * from a straight line at a guessed speed.
 *
 * The time is the roads' (our own OSRM). Without its answer there is no time
 * at all: a guess looks exactly like a fact on a row. The stop is chosen and
 * the time rounded by the same rules as the link the customer gets
 * (customer-eta-link.ts), so the office and the customer never see two
 * different times for one trip.
 */
import type { MtmLiveNextStop } from "@/lib/mtm-types"
import { customerEtaArrivesAt, nextCustomerEtaStop } from "@/lib/mtm/customer-eta-link"
import { MTM_ROUTE_TIMING_TOLERANCE_MINUTES } from "@/lib/mtm/route-point-execution"
import { roadTrips, type RoadPoint, type RoadTrip } from "@/lib/mtm/road-router"

export interface LiveRoutePointFact {
  id: string
  orderIndex: number
  status: string
  plannedTime: Date | null
  visitedAt: Date | null
  customerName: string | null
  latitude: number | null
  longitude: number | null
}

export interface LiveRouteStopsFact {
  id: string
  status: string
  points: readonly LiveRoutePointFact[]
}

const OPEN_ROUTE_STATUSES = new Set(["PLANNED", "IN_PROGRESS"])

function visitedOrder(points: readonly LiveRoutePointFact[]): number | null {
  const visited = points.filter((point) => point.status === "VISITED")
  if (visited.length === 0) return null
  // The latest visit, not the highest number: stops are also done out of turn.
  return visited.reduce((latest, point) => {
    const difference = (point.visitedAt?.getTime() ?? 0) - (latest.visitedAt?.getTime() ?? 0)
    return difference > 0 || (difference === 0 && point.orderIndex > latest.orderIndex) ? point : latest
  }).orderIndex
}

/**
 * The next stop over all of the day's routes. A route already begun goes
 * before one not begun; otherwise the one whose stop is planned earlier.
 * A stop he passed by is offered once nothing is left after it: for the
 * office it is still to be done. `exceptPointId` is the stop he is at now.
 */
export function liveNextStop(
  routes: readonly LiveRouteStopsFact[],
  exceptPointId: string | null = null,
): { routeId: string; point: LiveRoutePointFact } | null {
  const candidates = routes.flatMap((route) => {
    if (!OPEN_ROUTE_STATUSES.has(route.status)) return []
    const waiting = route.points.filter((point) => point.id !== exceptPointId)
    const here = exceptPointId ? route.points.find((point) => point.id === exceptPointId)?.orderIndex ?? null : null
    const after = here ?? visitedOrder(route.points)
    const next = nextCustomerEtaStop(waiting, after) ?? nextCustomerEtaStop(waiting, null)
    const point = next ? route.points.find((candidate) => candidate.id === next.id) : undefined
    return point ? [{ routeId: route.id, point, begun: after != null || route.status === "IN_PROGRESS" }] : []
  })
  candidates.sort((a, b) => Number(b.begun) - Number(a.begun) ||
    (a.point.plannedTime?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.point.plannedTime?.getTime() ?? Number.MAX_SAFE_INTEGER) ||
    (a.routeId < b.routeId ? -1 : 1))
  return candidates[0] ? { routeId: candidates[0].routeId, point: candidates[0].point } : null
}

/** Whole minutes past the plan, or null while within the tolerance the routes already allow. */
export function liveStopLateMinutes(plannedTime: Date | null, tripSeconds: number | null, now: Date): number | null {
  if (!plannedTime || !Number.isFinite(plannedTime.getTime())) return null
  const late = Math.floor((now.getTime() + Math.max(0, tripSeconds ?? 0) * 1000 - plannedTime.getTime()) / 60_000)
  return late > MTM_ROUTE_TIMING_TOLERANCE_MINUTES ? late : null
}

export interface LiveTraveller {
  agentId: string
  /** His live position; null on a break, with an old signal, or in a visit — then no time is said. */
  position: RoadPoint | null
  next: { routeId: string; point: LiveRoutePointFact } | null
}

function usable(point: { latitude: number | null; longitude: number | null }): point is RoadPoint {
  return typeof point.latitude === "number" && typeof point.longitude === "number" &&
    Number.isFinite(point.latitude) && Number.isFinite(point.longitude) &&
    !(point.latitude === 0 && point.longitude === 0)
}

/**
 * The map asks every half a minute, for every dispatcher who has it open. A
 * trip between the same two places is not asked of the roads again: the
 * position is taken to about a hundred metres, and an answer lives five
 * minutes.
 */
const TRIP_TTL_MS = 5 * 60_000
const TRIP_CACHE_MAX = 5_000
const tripCache = new Map<string, { trip: RoadTrip; until: number }>()

export function resetLiveTripCache(): void {
  tripCache.clear()
}

export async function readLiveNextStops(
  travellers: readonly LiveTraveller[],
  now: Date,
  trips: typeof roadTrips = roadTrips,
): Promise<Map<string, MtmLiveNextStop>> {
  const nowMs = now.getTime()
  const wanted = travellers.flatMap((traveller) => {
    if (!traveller.position || !traveller.next || !usable(traveller.next.point)) return []
    const to: RoadPoint = { latitude: traveller.next.point.latitude, longitude: traveller.next.point.longitude }
    const key = `${traveller.position.latitude.toFixed(3)},${traveller.position.longitude.toFixed(3)}>${to.latitude.toFixed(5)},${to.longitude.toFixed(5)}`
    return [{ agentId: traveller.agentId, from: traveller.position, to, key }]
  })
  const known = new Map<string, RoadTrip>()
  const missing: typeof wanted = []
  for (const trip of wanted) {
    const cached = tripCache.get(trip.key)
    if (cached && cached.until > nowMs) known.set(trip.agentId, cached.trip)
    else missing.push(trip)
  }
  if (missing.length > 0) {
    const answers = await trips(missing.map(({ from, to }) => ({ from, to }))).catch(() => null)
    answers?.forEach((answer, index) => {
      if (!answer) return
      known.set(missing[index].agentId, answer)
      if (tripCache.size >= TRIP_CACHE_MAX) tripCache.clear()
      tripCache.set(missing[index].key, { trip: answer, until: nowMs + TRIP_TTL_MS })
    })
  }

  const result = new Map<string, MtmLiveNextStop>()
  for (const { agentId, position, next } of travellers) {
    if (!next) continue
    const trip = known.get(agentId) ?? null
    const arrivesAt = customerEtaArrivesAt(trip?.seconds, now)
    result.set(agentId, {
      pointId: next.point.id,
      routeId: next.routeId,
      customerName: next.point.customerName,
      plannedTime: next.point.plannedTime?.toISOString() ?? null,
      arrivesAt: arrivesAt?.toISOString() ?? null,
      metersLeft: arrivesAt && trip ? Math.round(trip.metres) : null,
      // Nobody on a break or out of sight is called late: where he is now is not known.
      lateMinutes: position ? liveStopLateMinutes(next.point.plannedTime, trip?.seconds ?? null, now) : null,
    })
  }
  return result
}
