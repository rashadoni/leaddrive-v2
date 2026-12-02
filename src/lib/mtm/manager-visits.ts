import { prisma } from "@/lib/prisma"
import type { MobileAuthResult } from "@/lib/mobile-auth"
import { isValidMtmAgentRole, resolveAgentScope } from "@/lib/mtm/territory-scope"
import { addDateKeyDays, currentDateKey, isDateKey, localDateKeyToUtc } from "@/lib/mtm/mobile-week"
import { organizationTimezone } from "@/lib/mtm/joint-visit-manager"
import { haversineMeters } from "@/lib/mtm/photo-watermark/haversine"

/**
 * What a manager's phone shows of his team's visits (owner 2026-12-02: «не
 * видно детальной информации кто какой визит сделал и что делал во время
 * визитов»; mockup approved with «Давай»):
 *
 *  - the day's feed on «Komanda» — who was with which doctor, when, for how
 *    long; the visits still open first;
 *  - one visit in detail — times, how far from the clinic the check-in was,
 *    which presentations were opened and for how long, photos, the result.
 *
 * Only the manager's own line (`resolveAgentScope`): a visit outside it is a
 * 404, not a 403, so the phone cannot learn that it exists. The rating of a
 * joint visit is not here — it has its own route, and an agent never reaches
 * these (TEAM_READ).
 */

const FEED_LIMIT = 200

type Scope = { agentIds: string[] | null }

async function managerScope(auth: MobileAuthResult): Promise<Scope> {
  if (!isValidMtmAgentRole(auth.role)) return { agentIds: [] }
  return resolveAgentScope(prisma, { organizationId: auth.orgId, agentId: auth.agentId, role: auth.role })
}

function agentFilter(scope: Scope, selfId: string) {
  // His own visits are not his team's: a manager who also visits sees them in
  // his own day, not in the feed.
  if (scope.agentIds === null) return { agentId: { not: selfId } }
  return { agentId: { in: scope.agentIds.filter((id) => id !== selfId) } }
}

type Coord = number | null | undefined

/** Metres from the check-in to the clinic as it stood at check-in; null when either point is unknown. */
export function checkInDistanceMeters(input: {
  checkInLat: Coord
  checkInLng: Coord
  customerLat: Coord
  customerLng: Coord
}): number | null {
  const { checkInLat, checkInLng, customerLat, customerLng } = input
  if ([checkInLat, checkInLng, customerLat, customerLng].some((value) => typeof value !== "number" || !Number.isFinite(value))) {
    return null
  }
  return Math.round(haversineMeters(
    { latitude: checkInLat as number, longitude: checkInLng as number },
    { latitude: customerLat as number, longitude: customerLng as number },
  ))
}

/** Whole minutes between check-in and check-out; an open visit counts up to now. */
export function visitMinutes(checkInAt: Date, checkOutAt: Date | null, now: Date): number {
  const end = checkOutAt ?? now
  return Math.max(0, Math.round((end.getTime() - checkInAt.getTime()) / 60_000))
}

const VISIT_SELECT = {
  id: true,
  status: true,
  checkInAt: true,
  checkOutAt: true,
  checkInLat: true,
  checkInLng: true,
  checkInCustomerLat: true,
  checkInCustomerLng: true,
  checkInGeofenceRadius: true,
  routePointId: true,
  agent: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true, latitude: true, longitude: true, geofenceRadius: true } },
  contact: { select: { id: true, displayName: true, specialtyName: true } },
  _count: { select: { presentationSessions: true, photos: true } },
} as const

type VisitRow = {
  id: string
  status: string
  checkInAt: Date
  checkOutAt: Date | null
  checkInLat: number | null
  checkInLng: number | null
  checkInCustomerLat: number | null
  checkInCustomerLng: number | null
  checkInGeofenceRadius: number | null
  routePointId: string | null
  agent: { id: string; name: string }
  customer: { id: string; name: string; latitude: number | null; longitude: number | null; geofenceRadius: number | null }
  contact: { id: string; displayName: string | null; specialtyName: string | null } | null
  _count: { presentationSessions: number; photos: number }
}

function visitHead(visit: VisitRow, now: Date) {
  const distanceMeters = checkInDistanceMeters({
    checkInLat: visit.checkInLat,
    checkInLng: visit.checkInLng,
    customerLat: visit.checkInCustomerLat ?? visit.customer.latitude,
    customerLng: visit.checkInCustomerLng ?? visit.customer.longitude,
  })
  const radius = visit.checkInGeofenceRadius ?? visit.customer.geofenceRadius ?? null
  return {
    id: visit.id,
    status: visit.status,
    open: visit.status === "CHECKED_IN",
    checkInAt: visit.checkInAt.toISOString(),
    checkOutAt: visit.checkOutAt?.toISOString() ?? null,
    minutes: visitMinutes(visit.checkInAt, visit.checkOutAt, now),
    agent: visit.agent,
    customer: { id: visit.customer.id, name: visit.customer.name },
    contact: visit.contact,
    onRoute: visit.routePointId !== null,
    distanceMeters,
    geofenceRadius: radius,
    // At the door: inside the clinic's radius at check-in. Unknown when
    // either point is missing — not a «no».
    atDoor: distanceMeters === null || radius === null ? null : distanceMeters <= radius,
    presentations: visit._count.presentationSessions,
    photos: visit._count.photos,
  }
}

/** The team's visits of one organization-local day, the open ones first. */
export async function managerVisitFeed(auth: MobileAuthResult, dateParam: string | null) {
  const now = new Date()
  const timezone = await organizationTimezone(auth.orgId)
  const date = dateParam && isDateKey(dateParam) ? dateParam : currentDateKey(now, timezone)
  const from = localDateKeyToUtc(date, timezone)
  const to = localDateKeyToUtc(addDateKeyDays(date, 1), timezone)
  const scope = await managerScope(auth)
  const visits: VisitRow[] = await prisma.mtmVisit.findMany({
    where: {
      organizationId: auth.orgId,
      deletedAt: null,
      checkInAt: { gte: from, lt: to },
      ...agentFilter(scope, auth.agentId),
    },
    orderBy: { checkInAt: "desc" },
    take: FEED_LIMIT,
    select: VISIT_SELECT,
  })
  const rows = visits.map((visit) => visitHead(visit, now))
  rows.sort((a, b) => Number(b.open) - Number(a.open))
  return { date, timezone, now: now.toISOString(), visits: rows }
}

type PresentationRow = {
  id: string
  openedAt: Date
  activeDurationSeconds: number | null
  pageCount: number | null
  pagesViewed: unknown
  product: { name: string }
}

/** Distinct pages seen, from the stored list; a malformed list counts nothing. */
export function pagesSeen(pagesViewed: unknown): number {
  if (!Array.isArray(pagesViewed)) return 0
  return new Set(pagesViewed.filter((page) => typeof page === "number" && Number.isInteger(page) && page > 0)).size
}

/** One visit of the manager's line, as the visit screen shows it; null outside his line. */
export async function managerVisitDetail(auth: MobileAuthResult, visitId: string) {
  const now = new Date()
  const scope = await managerScope(auth)
  const visit = await prisma.mtmVisit.findFirst({
    where: { id: visitId, organizationId: auth.orgId, deletedAt: null, ...agentFilter(scope, auth.agentId) },
    select: {
      ...VISIT_SELECT,
      notes: true,
      outcome: true,
      potential: true,
      resultNotes: true,
      nextActionDueAt: true,
      tasksCompleted: true,
      tasksTotal: true,
      participants: { where: { jointSessionId: { not: null } }, select: { agentId: true } },
      routePoint: { select: { orderIndex: true } },
      presentationSessions: {
        orderBy: { openedAt: "asc" },
        select: {
          id: true,
          openedAt: true,
          activeDurationSeconds: true,
          pageCount: true,
          pagesViewed: true,
          product: { select: { name: true } },
        },
      },
    },
  })
  if (!visit) return null
  const row = visit as unknown as VisitRow & {
    notes: string | null
    outcome: string | null
    potential: string | null
    resultNotes: string | null
    nextActionDueAt: Date | null
    tasksCompleted: number
    tasksTotal: number
    participants: Array<{ agentId: string }>
    routePoint: { orderIndex: number } | null
    presentationSessions: PresentationRow[]
  }
  const presentations = row.presentationSessions.map((session) => ({
    id: session.id,
    name: session.product.name,
    openedAt: session.openedAt.toISOString(),
    seconds: Math.max(0, session.activeDurationSeconds ?? 0),
    pagesSeen: pagesSeen(session.pagesViewed),
    pageCount: session.pageCount ?? null,
  }))
  return {
    ...visitHead(row, now),
    routeStop: row.routePoint ? row.routePoint.orderIndex + 1 : null,
    joint: row.participants.length > 0,
    presentationSeconds: presentations.reduce((sum, item) => sum + item.seconds, 0),
    presentationList: presentations,
    outcome: row.outcome,
    potential: row.potential,
    notes: row.notes?.trim() || null,
    resultNotes: row.resultNotes?.trim() || null,
    nextActionDueAt: row.nextActionDueAt?.toISOString() ?? null,
    tasks: { done: row.tasksCompleted, total: row.tasksTotal },
  }
}
