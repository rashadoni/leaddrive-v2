import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { activityPeriodStart, MAX_PAGE_LIMIT, VIEWER_READ_ACTION_SUFFIXES, VIEWER_READ_ACTIONS } from "./_constants"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { productCapabilitiesForMixedSurface } from "@/lib/workforce-capability"
import {
  fieldScopeAgentIdWhere,
  isAgentInFieldScope,
  mtmAgentOutOfScopeResponse,
  mtmFieldScopeRequiredResponse,
  resolveMtmFieldScope,
} from "@/lib/mtm/field-access"
import { getMtmSettings } from "@/lib/mtm-settings"
import { isValidTimezone } from "@/lib/timezone"
import { LIVE_MAP_AGENT_EVENT_ACTIONS } from "@/lib/mtm/live-map-agent-events"
import { mtmAgentNotesReader, readsMtmAgentNotes, withoutMtmAgentNotes } from "@/lib/mtm/agent-tags"

const CHECK_IN_ACTIONS = ["CHECK_IN", "CHECK_IN_FORCED"] as const
// Compliance lens: geofence bypasses + failed mobile logins. Kept in sync with
// VIOLATION_ACTIONS in src/lib/mtm/activity-actions.tsx (UI side).
const VIOLATION_ACTIONS = ["CHECK_IN_FORCED", "MOBILE_LOGIN_FAILED"] as const
const WORKFORCE_AUDIT_ACTIONS = [
  "WORKDAY_START",
  "WORKDAY_PAUSE",
  "WORKDAY_RESUME",
  "WORKDAY_FINISH",
  "HRM_REQUEST_DECISION",
] as const
const WORKFORCE_AUDIT_ENTITIES = ["workday", "hrm_request"] as const
const WORKFORCE_AUDIT_KINDS = ["workday_transition", "hrm_request_decision"] as const

function routeCapabilityDisabled() {
  return NextResponse.json({
    success: false,
    error: "Route & Field is not enabled for this tenant.",
    code: "TENANT_CAPABILITY_DISABLED",
    capabilityId: "route-field",
    capabilityStatus: "disabled",
  }, { status: 403 })
}

/**
 * The suffix's own underscore, not «any character»: Prisma does not escape `_` for LIKE, so "_VIEW" also matched
 * PHOTO_REVIEW, and a photo the manager had checked never reached the journal (2026-12-13).
 */
const literalSuffix = (suffix: string) => suffix.replace(/_/g, "\\_")

function routeAuditWhere(organizationId: string, workforceEnabled: boolean): Prisma.MtmAuditLogWhereInput {
  return {
    organizationId,
    AND: [
      ...VIEWER_READ_ACTION_SUFFIXES.map((suffix) => ({ NOT: { action: { endsWith: literalSuffix(suffix) } } })),
      { action: { notIn: [...VIEWER_READ_ACTIONS] } },
    ],
    ...(workforceEnabled ? {} : {
      NOT: {
        OR: [
          { entity: { in: [...WORKFORCE_AUDIT_ENTITIES] } },
          { metadataKind: { in: [...WORKFORCE_AUDIT_KINDS] } },
          { action: { in: [...WORKFORCE_AUDIT_ACTIONS] } },
        ],
      },
    }),
  }
}

function jsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

type ActivityLog = {
  entity: string
  entityId: string | null
  newData: unknown
  oldData: unknown
  actorUserId?: string | null
}

/**
 * The office user who acted, when the row knows it. New rows carry
 * `actorUserId` (audit 2026-09-21); settings changes and field assignments
 * already recorded it inside their payload.
 */
function actorUserIdOf(log: ActivityLog): string | null {
  const data = jsonRecord(log.newData)
  return stringValue(log.actorUserId)
    ?? stringValue(jsonRecord(data.actor).userId)
    ?? stringValue(data.actor)
    ?? stringValue(data.assignedBy)
}

/** Names of the office users behind a page of rows, looked up once. */
async function activityActors(orgId: string, logs: ActivityLog[]): Promise<Array<{ userId: string; name: string } | null>> {
  const ids = [...new Set(logs.map(actorUserIdOf).filter((id): id is string => Boolean(id)))]
  const users = ids.length
    ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true, email: true } })
    : []
  const nameOf = new Map<string, string | null>((users ?? []).map((user: { id: string; name: string | null; email: string | null }) => [user.id, stringValue(user.name) ?? stringValue(user.email)] as const))
  return logs.map((log) => {
    const userId = actorUserIdOf(log)
    const name = userId ? nameOf.get(userId) ?? null : null
    return userId && name ? { userId, name } : null
  })
}

/**
 * What a row is about, in words a manager reads: the customer's name, and the
 * visit or route it links to. New sync rows carry the name; older ones carry
 * only a customerId or the visit id, so the name is looked up once per page.
 */
async function activitySubjects(orgId: string, logs: ActivityLog[]) {
  const visitIdOf = (log: ActivityLog) =>
    log.entity === "visit" ? stringValue(log.entityId) : stringValue(jsonRecord(log.newData).visitId)
  // A customer or field-organization edit is about the row it names.
  const customerIdOf = (log: ActivityLog) =>
    stringValue(jsonRecord(log.newData).customerId)
    ?? stringValue(jsonRecord(log.oldData).customerId)
    ?? (log.entity === "customer" ? stringValue(log.entityId) : null)
  const routeIdOf = (log: ActivityLog) =>
    log.entity === "route" ? stringValue(log.entityId) : stringValue(jsonRecord(log.newData).routeId)

  const customerIds = new Set<string>()
  const visitIds = new Set<string>()
  for (const log of logs) {
    const data = jsonRecord(log.newData)
    if (stringValue(data.customerName)) continue
    const customerId = customerIdOf(log)
    if (customerId) customerIds.add(customerId)
    else {
      const visitId = visitIdOf(log)
      if (visitId) visitIds.add(visitId)
    }
  }
  const [customers, visits] = await Promise.all([
    customerIds.size
      ? prisma.mtmCustomer.findMany({ where: { organizationId: orgId, id: { in: [...customerIds] } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    visitIds.size
      ? prisma.mtmVisit.findMany({ where: { organizationId: orgId, id: { in: [...visitIds] } }, select: { id: true, customer: { select: { name: true } } } })
      : Promise.resolve([]),
  ])
  const customerName = new Map((customers ?? []).map((c: { id: string; name: string }) => [c.id, c.name] as const))
  const visitCustomer = new Map((visits ?? []).map((v: { id: string; customer: { name: string } | null }) => [v.id, v.customer?.name ?? null] as const))

  return logs.map((log) => {
    const data = jsonRecord(log.newData)
    const visitId = visitIdOf(log)
    const customerId = customerIdOf(log)
    return {
      customerName: stringValue(data.customerName)
        ?? (customerId ? customerName.get(customerId) ?? null : null)
        ?? (visitId ? visitCustomer.get(visitId) ?? null : null),
      visitId,
      routeId: routeIdOf(log),
    }
  })
}

export const GET = withRouteFieldWebRlsAuth("read", async (req, auth) => {
  const { orgId } = auth
  // The feed and its counters are about people: a manager sees their own
  // agents' events. Organization-level entries without an agent (settings,
  // policy changes by web users) stay visible to admins only.
  const scope = await resolveMtmFieldScope(prisma, {
    organizationId: orgId,
    userId: auth.userId,
    webRole: auth.role,
  })
  if (scope.kind === "none") return mtmFieldScopeRequiredResponse()

  const { searchParams } = new URL(req.url)
  const type = searchParams.get("type") || "" // CHECK_IN, CHECK_OUT, PHOTO, TASK, CHECK_IN_FORCED, FIELD_DAY
  const agentId = searchParams.get("agentId") || ""
  const violations = searchParams.get("violations") === "1"
  const period = searchParams.get("period") || "today"
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"))
  const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, parseInt(searchParams.get("limit") || "50")))
  if (agentId && !isAgentInFieldScope(scope, agentId)) return mtmAgentOutOfScopeResponse()

  try {
    const capabilities = await productCapabilitiesForMixedSurface(orgId, "MTM/activity GET")
    if (!capabilities.routeField) return routeCapabilityDisabled()
    const settings = await getMtmSettings(orgId)
    const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
    const start = activityPeriodStart(period, new Date(), timezone)

    // KPI counts are scoped to the SELECTED period (+ agent) — this fixes the old
    // bug where cards were hard-coded to "today" while the feed showed all time.
    // KPIs intentionally ignore the type/violations filters so the cards stay a
    // stable overview while the list below narrows.
    const kpiWhere: Prisma.MtmAuditLogWhereInput = { ...routeAuditWhere(orgId, capabilities.workforceHrm), ...fieldScopeAgentIdWhere(scope) }
    if (start) kpiWhere.createdAt = { gte: start }
    if (agentId) kpiWhere.agentId = agentId

    // The live map's card asks for one employee's own day (FIELD_DAY) and
    // draws no cards: it is not charged five counts for numbers it never shows.
    const fieldDay = type === "FIELD_DAY" && !violations
    const [totalCheckIns, totalCheckOuts, totalPhotos, totalActivities, totalViolations] = fieldDay
      ? [0, 0, 0, 0, 0]
      : await Promise.all([
        prisma.mtmAuditLog.count({ where: { ...kpiWhere, action: { in: [...CHECK_IN_ACTIONS] } } }),
        prisma.mtmAuditLog.count({ where: { ...kpiWhere, action: "CHECK_OUT" } }),
        // The photos themselves, not an audit line: a photo sent from the app writes none, and the header said
        // «Foto yükləmə: 0» on a day «Fotolar» was full (audit 2026-12-28).
        prisma.mtmPhoto.count({ where: { organizationId: orgId, ...fieldScopeAgentIdWhere(scope), ...(start ? { createdAt: { gte: start } } : {}), ...(agentId ? { agentId } : {}) } }),
        prisma.mtmAuditLog.count({ where: kpiWhere }),
        prisma.mtmAuditLog.count({ where: { ...kpiWhere, action: { in: [...VIOLATION_ACTIONS] } } }),
      ])

    // Activity feed = period + agent + (violations OR type) filters, paginated.
    // Action names match writers in visits/[id]/route.ts and photos/route.ts.
    const auditWhere: Prisma.MtmAuditLogWhereInput = { ...routeAuditWhere(orgId, capabilities.workforceHrm), ...fieldScopeAgentIdWhere(scope) }
    if (start) auditWhere.createdAt = { gte: start }
    if (agentId) auditWhere.agentId = agentId
    if (violations) auditWhere.action = { in: [...VIOLATION_ACTIONS] }
    // What the employee did himself — visits, the shift, the route, his
    // requests to change it. Filtered here, so the page limit counts his own
    // events: picked out in the browser from «the newest fifty rows of any
    // kind», a morning of visits was pushed off the page by the photos and
    // visit steps of the afternoon. The Workforce exclusion above still holds.
    else if (type === "FIELD_DAY") auditWhere.action = { in: [...LIVE_MAP_AGENT_EVENT_ACTIONS] }
    else if (type === "CHECK_IN") auditWhere.action = { in: [...CHECK_IN_ACTIONS] }
    // F-31 compliance lens: forced check-ins on their own so an auditor can see
    // geofence-bypass events without the regular check-in noise.
    else if (type === "CHECK_IN_FORCED") auditWhere.action = "CHECK_IN_FORCED"
    else if (type === "CHECK_OUT") auditWhere.action = "CHECK_OUT"
    else if (type === "PHOTO") auditWhere.action = "PHOTO_UPLOAD"
    else if (type === "ROUTE") auditWhere.action = { in: ["ROUTE_START", "ROUTE_COMPLETE"] }
    else if (type === "TASK") auditWhere.action = { in: ["TASK_CREATE", "TASK_UPDATE", "TASK_COMPLETE", "TASK_DELETE"] }

    const [logs, total] = await Promise.all([
      // include (not select) so every audit scalar — entity, entityId,
      // metadataKind — reaches the UI for the details cell + deep-links.
      // F-18/F-33: agent relation carries name + avatar for the timeline row.
      prisma.mtmAuditLog.findMany({
        where: auditWhere,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: { agent: { select: { id: true, name: true, avatar: true } } },
      }),
      prisma.mtmAuditLog.count({ where: auditWhere }),
    ])

    const [subjects, actors] = await Promise.all([activitySubjects(orgId, logs), activityActors(orgId, logs)])

    // A saved employee card leaves its labels and its map colour in the
    // journal — the «before» of every save, even one that changed only a phone
    // number. They are the managers' notes about the person, so the journal
    // gives them to exactly whom the card itself does: never to an integration
    // key (this wrapper admits one), never to a field employee, and never to a
    // manager or a supervisor about himself. The rest of the row stays.
    const notesReader = mtmAgentNotesReader({ webSession: auth.principalType === "session", actor: scope.actor })
    const shownLogs = logs.map((log: (typeof logs)[number]) => {
      // Attendance reasons belong to the current reviewer queue. The general
      // activity feed also admits read-only users and integration keys.
      // So do every other word of Personnel: which paper a person was sent (a reprimand, a bonus), what they asked for, what they were issued.
      if (log.metadataKind?.startsWith("mtm_attendance_")) return { ...log, oldData: null, newData: null }
      if (log.entity !== "agent" || readsMtmAgentNotes(notesReader, log.entityId ?? log.agentId)) return log
      return { ...log, oldData: withoutMtmAgentNotes(log.oldData), newData: withoutMtmAgentNotes(log.newData) }
    })

    return NextResponse.json({
      success: true,
      data: {
        kpi: { totalActivities, totalCheckIns, totalCheckOuts, totalPhotos, totalViolations },
        logs: shownLogs.map((log: (typeof shownLogs)[number], index: number) => ({ ...log, subject: subjects[index], actor: actors[index] })),
        timezone,
        total,
        page,
        limit,
        period,
      },
    })
  } catch (e: unknown) {
    console.error("[MTM/activity GET]", e)
    return NextResponse.json({ error: "Failed to fetch activity" }, { status: 500 })
  }
})
