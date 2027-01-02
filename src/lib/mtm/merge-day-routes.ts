/**
 * All of an employee's routes of one day, as one: the live map shows a day,
 * not the row the database happened to return first. Drafts and cancelled
 * routes are not his day. Stops keep their order inside a route and go on
 * counting from one route to the next; the route begun (or planned) earlier
 * comes first. One route is returned as it is.
 */
interface DayRoutePoint { orderIndex: number; plannedTime?: string | Date | null }
interface DayRoute { status?: string | null; startedAt?: string | Date | null; points?: readonly DayRoutePoint[] | null }

const moment = (value: string | Date | null | undefined) => {
  const ms = value ? new Date(value).getTime() : Number.NaN
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER
}

export function mergeMtmDayRoutes<T extends DayRoute>(routes: readonly T[]): T | null {
  const counted = routes.filter((route) => route.status !== "DRAFT" && route.status !== "CANCELLED")
  if (counted.length <= 1) return counted[0] ?? routes[0] ?? null
  const begins = (route: T) => Math.min(moment(route.startedAt), ...(route.points ?? []).map((point) => moment(point.plannedTime)))
  const ordered = [...counted].sort((a, b) => begins(a) - begins(b))
  const points = ordered.flatMap((route) => [...(route.points ?? [])].sort((a, b) => a.orderIndex - b.orderIndex))
  return { ...ordered[0], points: points.map((point, orderIndex) => ({ ...point, orderIndex })) }
}
