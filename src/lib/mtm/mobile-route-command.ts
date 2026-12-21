import { Prisma } from "@prisma/client"
import type { MobileAuthResult } from "@/lib/mobile-auth"
import { prisma } from "@/lib/prisma"
import { getMtmSettings, type MtmSettingsShape } from "@/lib/mtm-settings"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import {
  acquireMtmRouteScheduleLocks,
  buildMtmRouteDedupeKey,
  detectMtmRouteInternalScheduleConflicts,
  detectMtmRoutePlanningSignals,
} from "@/lib/mtm/route-planning"
import {
  canCreateMtmRouteFor,
  canEditMtmRouteDraft,
  canPublishMtmRoute,
  canSelfUpdatePublishedMtmRoute,
  resolveMtmRouteActor,
} from "@/lib/mtm/route-permissions"
import {
  applyPublishedRoutePointDiff,
  diffPublishedRoutePoints,
  isPublishedRoutePointLocked,
  isRetryableRouteTransactionConflict,
  lockPublishedRoutePoints,
  PublishedRoutePointsChangedError,
  publishedRouteAuditStops,
  publishedRoutePointDiffSelect,
  publishedRouteResultPoints,
} from "@/lib/mtm/route-published-diff"
import {
  mtmRouteTargetKey,
  validateMtmMobileRouteTargetEligibility,
  validateMtmRouteTargets,
} from "@/lib/mtm/route-targets"
import {
  expiresMtmMobileRouteCommandReceiptAt,
  hashMtmMobileRouteCommand,
  isMtmMobileRouteCommandReceiptScopeMatch,
  type MtmMobileRouteCommandReceiptScope,
} from "@/lib/mtm/mobile-route-command-receipt"
import type { MtmMobileRouteCommandInput } from "@/lib/mtm-validators"
import { enqueueMtmRouteNotification } from "@/lib/mtm/route-notification-outbox"
import { enqueueAgentRouteActivity } from "@/lib/mtm/agent-activity-notify"
import { resolveWorkCalendarDay, type WorkCalendarOverride } from "@/lib/mtm/work-calendar"
import { lockMtmWorkdayTransitions } from "@/lib/mtm/workday"
import { isValidTimezone } from "@/lib/timezone"

const MOBILE_ROUTE_COMMAND_TRANSACTION_TIMEOUT_MS = 10_000

type MobileRouteCommandResponse = Record<string, unknown>

export interface MtmMobileRouteCommandExecution {
  responseStatus: number
  result: MobileRouteCommandResponse
  /** True only when a prior terminal receipt was replayed without a write. */
  replayed: boolean
  /** Best-effort audit data. It is intentionally absent for a replay. */
  audit?: {
    action: "ROUTE_CREATE" | "ROUTE_UPDATE" | "ROUTE_PUBLISH" | "ROUTE_START"
    routeId: string
    agentId: string
    oldData?: Record<string, unknown>
    newData: Record<string, unknown>
  }
}

export interface ExecuteMtmMobileRouteCommandInput {
  auth: Pick<MobileAuthResult, "agentId" | "userId" | "orgId" | "role">
  deviceId: string
  command: MtmMobileRouteCommandInput
  /** Injected only by focused tests; production always uses the server clock. */
  now?: Date
}

type TerminalCommandOutcome = {
  outcome: "APPLIED" | "CONFLICT"
  responseStatus: 200 | 201 | 409
  result: MobileRouteCommandResponse
  audit?: MtmMobileRouteCommandExecution["audit"]
}

type NonterminalCommandOutcome = {
  responseStatus: 403 | 404
  result: MobileRouteCommandResponse
}

type CommandApplicationOutcome = TerminalCommandOutcome | NonterminalCommandOutcome

function forbidden(): NonterminalCommandOutcome {
  return {
    responseStatus: 403,
    result: { success: false, error: "Forbidden", code: "MTM_ROUTE_SCOPE_DENIED" },
  }
}

function targetAssignmentRequired(): NonterminalCommandOutcome {
  return {
    responseStatus: 403,
    result: {
      success: false,
      error: "Route target is unavailable for this employee on this date",
      code: "MTM_ROUTE_TARGET_ASSIGNMENT_REQUIRED",
    },
  }
}

function editForbidden(): NonterminalCommandOutcome {
  return {
    responseStatus: 403,
    result: {
      success: false,
      error: "You are not allowed to change this published route",
      code: "ROUTE_EDIT_FORBIDDEN",
    },
  }
}

function routeNotFound(): NonterminalCommandOutcome {
  return {
    responseStatus: 404,
    result: { success: false, error: "Not found", code: "MTM_ROUTE_NOT_FOUND" },
  }
}

function conflict(
  code: string,
  error: string,
  extra: Record<string, unknown> = {},
): TerminalCommandOutcome {
  return {
    outcome: "CONFLICT",
    responseStatus: 409,
    result: { success: false, error, code, ...extra },
  }
}

function applied(
  responseStatus: 200 | 201,
  data: Record<string, unknown>,
  audit: NonNullable<MtmMobileRouteCommandExecution["audit"]>,
): TerminalCommandOutcome {
  return {
    outcome: "APPLIED",
    responseStatus,
    result: { success: true, data },
    audit,
  }
}

function targetRouteIdFor(command: MtmMobileRouteCommandInput): string | null {
  return command.command === "CREATE_DRAFT" ? null : command.routeId
}

function receiptScope(input: ExecuteMtmMobileRouteCommandInput): MtmMobileRouteCommandReceiptScope {
  const targetRouteId = targetRouteIdFor(input.command)
  return {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    deviceId: input.deviceId,
    operationId: input.command.operationId,
    command: input.command.command,
    targetRouteId,
    requestHash: hashMtmMobileRouteCommand({
      command: input.command.command,
      targetRouteId,
      payload: input.command.payload,
    }),
    payload: input.command.payload,
  }
}

function asStoredResponse(result: unknown): MobileRouteCommandResponse {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    // A corrupt receipt must never turn into a fresh mutation. This is an
    // operational failure for the caller, not a reason to ignore the row.
    throw new Error("MOBILE_ROUTE_COMMAND_RECEIPT_RESULT_INVALID")
  }
  return result as MobileRouteCommandResponse
}

function replayOrMismatch(
  receipt: {
    organizationId: string
    agentId: string
    deviceId: string
    operationId: string
    command: string
    targetRouteId: string | null
    requestHash: string
    responseStatus: number
    result: unknown
    expiresAt: Date
  },
  requested: MtmMobileRouteCommandReceiptScope,
  now: Date,
): MtmMobileRouteCommandExecution {
  if (!isMtmMobileRouteCommandReceiptScopeMatch(receipt, requested)) {
    return {
      responseStatus: 409,
      result: {
        success: false,
        error: "This operation ID belongs to a different route command.",
        code: "MOBILE_ROUTE_COMMAND_IDEMPOTENCY_MISMATCH",
      },
      replayed: false,
    }
  }
  if (receipt.expiresAt <= now) {
    return {
      responseStatus: 409,
      result: {
        success: false,
        error: "This route command receipt has expired. Create a new operation ID before retrying.",
        code: "MOBILE_ROUTE_COMMAND_RECEIPT_EXPIRED",
      },
      replayed: false,
    }
  }
  return {
    responseStatus: receipt.responseStatus,
    result: asStoredResponse(receipt.result),
    replayed: true,
  }
}

/**
 * A route with the same stops that is still ahead or under way. At Zeytun
 * (2026-12-21) an agent visited her one doctor, the route closed itself, and
 * choosing that doctor again was refused as «identical»; the phone then held
 * back every route she saved after it. So a finished route is no double, and it
 * gives up its key: `mtm_routes_active_dedupe_key` lets one live row hold it.
 */
async function identicalOpenRoute(
  tx: Prisma.TransactionClient,
  organizationId: string,
  dedupeKey: string,
  exceptId?: string,
) {
  const same = await tx.mtmRoute.findFirst({
    where: { organizationId, dedupeKey, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, status: true },
  })
  if (!same || !["COMPLETED", "INCOMPLETE", "CANCELLED"].includes(same.status)) return same
  await tx.mtmRoute.updateMany({ where: { id: same.id, organizationId }, data: { dedupeKey: null } })
  return null
}

function routeDateKey(routeDate: Date): string {
  return routeDate.toISOString().slice(0, 10)
}

function routeHorizonConflict(
  routeDate: Date,
  settings: MtmSettingsShape,
  now: Date,
): TerminalCommandOutcome | null {
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
  const today = currentDateKey(now, timezone)
  const until = addDateKeyDays(today, 7)
  const date = routeDateKey(routeDate)
  if (date >= today && date < until) return null
  return conflict(
    "MOBILE_ROUTE_COMMAND_DATE_OUTSIDE_HORIZON",
    "Route Field may plan only within the current seven local calendar days.",
  )
}

function isSelfManagedRoute(
  route: { agentId: string; assignments: Array<{ agentId: string }> },
  agentId: string,
): boolean {
  return route.agentId === agentId && route.assignments.every((assignment) => assignment.agentId === agentId)
}

/**
 * A CRM manager may assign a shared route to a field participant. That
 * participant can already read the route and check in at its non-observer
 * stops, so route start must use the same operational scope. This is
 * deliberately narrower than `isSelfManagedRoute`: only START may use an
 * assignment; drafting and publishing remain primary-owner actions.
 */
function canExecuteAssignedRoute(
  route: { agentId: string; assignments: Array<{ agentId: string; role: string }> },
  agentId: string,
): boolean {
  return route.agentId === agentId || route.assignments.some(
    (assignment) => assignment.agentId === agentId && assignment.role !== "OBSERVER",
  )
}

async function verifyWorkCalendar(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string
    agentId: string
    routeDate: Date
    settings: MtmSettingsShape
  },
): Promise<TerminalCommandOutcome | NonterminalCommandOutcome | null> {
  const agent = await tx.mtmAgent.findFirst({
    where: { organizationId: input.organizationId, id: input.agentId, status: "ACTIVE" },
    select: { id: true, teamId: true },
  })
  if (!agent) return forbidden()
  if (!input.settings.enforceWorkCalendarForRoutes) return null

  const overrides = await tx.mtmWorkCalendarDay.findMany({
    where: {
      organizationId: input.organizationId,
      date: input.routeDate,
      deletedAt: null,
      OR: [
        { teamId: null, agentId: null },
        ...(agent.teamId ? [{ teamId: agent.teamId, agentId: null }] : []),
        { teamId: null, agentId: input.agentId },
      ],
    },
    select: {
      id: true,
      date: true,
      kind: true,
      name: true,
      teamId: true,
      agentId: true,
      movedToDate: true,
      routePlanningAllowed: true,
    },
  })
  const calendarDay = resolveWorkCalendarDay({
    date: routeDateKey(input.routeDate),
    overrides: overrides as WorkCalendarOverride[],
    teamId: agent.teamId,
    agentId: input.agentId,
  })
  return calendarDay.routePlanningAllowed
    ? null
    : conflict(
        "MTM_ROUTE_NON_WORKING_DAY",
        "Route planning is not allowed on this calendar day",
      )
}

async function verifyRouteTargets(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string
    agentId: string
    routeDate: Date
    points: Array<{ customerId: string; contactId?: string | null }>
    newPoints?: Array<{ customerId: string; contactId?: string | null }>
  },
): Promise<TerminalCommandOutcome | NonterminalCommandOutcome | null> {
  const [targetValidation, mobileTargetEligibility] = await Promise.all([
    validateMtmRouteTargets(tx, {
      organizationId: input.organizationId,
      routeDate: input.routeDate,
      points: input.points,
    }),
    validateMtmMobileRouteTargetEligibility(tx, {
      organizationId: input.organizationId,
      primaryAgentId: input.agentId,
      routeDate: input.routeDate,
      points: input.newPoints ?? input.points,
    }),
  ])
  if (!targetValidation.ok) {
    // IDs are intentionally omitted from the durable result: the client can
    // refresh its scoped catalogue without storing rejected target history.
    return conflict(
      "MTM_ROUTE_REFERENCE_INVALID",
      "Route references are outside the organization or inactive",
    )
  }
  return mobileTargetEligibility.ok ? null : targetAssignmentRequired()
}

async function applyCreateDraft(
  tx: Prisma.TransactionClient,
  input: {
    auth: ExecuteMtmMobileRouteCommandInput["auth"]
    command: Extract<MtmMobileRouteCommandInput, { command: "CREATE_DRAFT" }>
    settings: MtmSettingsShape
    now: Date
  },
): Promise<CommandApplicationOutcome> {
  const routeDate = new Date(input.command.payload.date)
  const horizon = routeHorizonConflict(routeDate, input.settings, input.now)
  if (horizon) return horizon
  const calendar = await verifyWorkCalendar(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    routeDate,
    settings: input.settings,
  })
  if (calendar) return calendar
  const targets = await verifyRouteTargets(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    routeDate,
    points: input.command.payload.points,
  })
  if (targets) return targets

  const assignments = [{ agentId: input.auth.agentId, role: "PRIMARY" as const }]
  const dedupeKey = buildMtmRouteDedupeKey({
    date: routeDate,
    primaryAgentId: input.auth.agentId,
    assignments,
    points: input.command.payload.points,
  })
  // The old direct endpoint stays protocol-v1-compatible. The new command
  // path serializes its own draft creation so two retried Route Field commands
  // cannot both pass a non-unique legacy dedupe preflight.
  await acquireMtmRouteScheduleLocks(tx, {
    organizationId: input.auth.orgId,
    date: routeDate,
    agentIds: [input.auth.agentId],
  })
  const ownDraft = await joinOwnDraftOfDay(tx, { ...input, routeDate })
  if (ownDraft) return ownDraft
  const duplicate = await identicalOpenRoute(tx, input.auth.orgId, dedupeKey)
  if (duplicate) return conflict("ROUTE_DUPLICATE", "An identical route already exists")

  const route = await tx.mtmRoute.create({
    data: {
      organizationId: input.auth.orgId,
      agentId: input.auth.agentId,
      date: routeDate,
      status: "DRAFT",
      dedupeKey,
      totalPoints: input.command.payload.points.length,
      assignments: {
        create: [{
          organizationId: input.auth.orgId,
          agentId: input.auth.agentId,
          role: "PRIMARY",
          assignedBy: input.auth.userId || null,
        }],
      },
      points: input.command.payload.points.length > 0 ? {
        create: input.command.payload.points.map((point, index) => ({
          organizationId: input.auth.orgId,
          customerId: point.customerId,
          contactId: point.contactId ?? null,
          orderIndex: index,
          plannedTime: point.plannedTime ? new Date(point.plannedTime) : null,
        })),
      } : undefined,
    },
    select: { id: true, status: true, version: true, publishedVersion: true, publishedAt: true },
  })
  return applied(201, {
    id: route.id,
    status: route.status,
    version: route.version,
    publishedVersion: route.publishedVersion,
    publishedAt: route.publishedAt?.toISOString() ?? null,
  }, {
    action: "ROUTE_CREATE",
    routeId: route.id,
    agentId: input.auth.agentId,
    newData: {
      date: routeDateKey(routeDate),
      status: route.status,
      version: route.version,
      totalPoints: input.command.payload.points.length,
      command: "CREATE_DRAFT",
    },
  })
}

/**
 * One draft per day for the agent's own planner (Zeytun, 2026-11-26). A save
 * made without network is queued as CREATE_DRAFT, and the planner, which has
 * no route id yet, cannot publish it; the agent sees nothing happen and saves
 * again — a second CREATE_DRAFT for the same day. Both reached the server
 * when the phone came back online: two drafts on one day, and the planner
 * refuses to touch a day with two drafts («Bu günün marşrutunu burada dəyişmək
 * olmur»). So a CREATE_DRAFT for a day that already has the agent's own draft
 * adds its clients to that draft instead: the draft keeps its stops, order and
 * times, the new clients follow, and the answer names the existing draft, so
 * the phone goes on with the route it already has.
 */
async function joinOwnDraftOfDay(
  tx: Prisma.TransactionClient,
  input: {
    auth: ExecuteMtmMobileRouteCommandInput["auth"]
    command: Extract<MtmMobileRouteCommandInput, { command: "CREATE_DRAFT" }>
    now: Date
    routeDate: Date
  },
): Promise<CommandApplicationOutcome | null> {
  const drafts = await tx.mtmRoute.findMany({
    where: {
      organizationId: input.auth.orgId,
      agentId: input.auth.agentId,
      date: input.routeDate,
      status: "DRAFT",
      deletedAt: null,
    },
    orderBy: { createdAt: "asc" },
    include: {
      assignments: { where: { removedAt: null }, select: { agentId: true } },
      points: {
        where: { deletedAt: null },
        select: { customerId: true, contactId: true, plannedTime: true, orderIndex: true },
        orderBy: { orderIndex: "asc" },
      },
    },
  })
  const draft = drafts.find((route) => isSelfManagedRoute(route, input.auth.agentId))
  if (!draft) return null

  const present = new Set(draft.points.map(mtmRouteTargetKey))
  const added: typeof input.command.payload.points = []
  for (const point of input.command.payload.points) {
    const key = mtmRouteTargetKey(point)
    if (present.has(key)) continue
    present.add(key)
    added.push(point)
  }
  const answer = (version: number, totalPoints: number) => applied(200, {
    id: draft.id,
    status: "DRAFT",
    version,
    publishedVersion: draft.publishedVersion,
    publishedAt: draft.publishedAt?.toISOString() ?? null,
  }, {
    action: "ROUTE_UPDATE",
    routeId: draft.id,
    agentId: input.auth.agentId,
    oldData: { status: draft.status, version: draft.version, totalPoints: draft.totalPoints },
    newData: { status: "DRAFT", version, totalPoints, command: "CREATE_DRAFT", joinedDraft: true },
  })
  if (added.length === 0) return answer(draft.version, draft.points.length)

  const merged = [
    ...draft.points.map((point) => ({
      customerId: point.customerId,
      contactId: point.contactId,
      plannedTime: point.plannedTime?.toISOString() ?? null,
    })),
    ...added,
  ]
  const dedupeKey = buildMtmRouteDedupeKey({
    date: input.routeDate,
    primaryAgentId: input.auth.agentId,
    assignments: [{ agentId: input.auth.agentId, role: "PRIMARY" as const }],
    points: merged,
  })
  const duplicate = await identicalOpenRoute(tx, input.auth.orgId, dedupeKey, draft.id)
  if (duplicate) return conflict("ROUTE_DUPLICATE", "An identical route already exists")
  if (detectMtmRouteInternalScheduleConflicts(merged).length > 0) {
    return conflict("ROUTE_POINT_TIME_CONFLICT", "Two route stops cannot use the same meeting time")
  }

  const updated = await tx.mtmRoute.updateMany({
    where: { id: draft.id, organizationId: input.auth.orgId, status: "DRAFT", version: draft.version, deletedAt: null },
    data: { dedupeKey, totalPoints: merged.length, version: { increment: 1 } },
  })
  if (updated.count !== 1) {
    return conflict("ROUTE_VERSION_CONFLICT", "This route was changed by another user. Reload it before saving.")
  }
  const nextIndex = draft.points.reduce((max, point) => Math.max(max, point.orderIndex), -1) + 1
  await tx.mtmRoutePoint.createMany({
    data: added.map((point, index) => ({
      organizationId: input.auth.orgId,
      routeId: draft.id,
      customerId: point.customerId,
      contactId: point.contactId ?? null,
      orderIndex: nextIndex + index,
      plannedTime: point.plannedTime ? new Date(point.plannedTime) : null,
    })),
  })
  return answer(draft.version + 1, merged.length)
}

async function applyUpdateDraft(
  tx: Prisma.TransactionClient,
  input: {
    auth: ExecuteMtmMobileRouteCommandInput["auth"]
    command: Extract<MtmMobileRouteCommandInput, { command: "UPDATE_DRAFT" }>
    settings: MtmSettingsShape
    now: Date
    actor: NonNullable<Awaited<ReturnType<typeof resolveMtmRouteActor>>>
  },
): Promise<CommandApplicationOutcome> {
  const route = await tx.mtmRoute.findFirst({
    where: { id: input.command.routeId, organizationId: input.auth.orgId, deletedAt: null },
    include: {
      assignments: { where: { removedAt: null }, select: { agentId: true, role: true } },
      points: {
        where: { deletedAt: null },
        select: { id: true, customerId: true, contactId: true, plannedTime: true, orderIndex: true, status: true },
        orderBy: { orderIndex: "asc" },
      },
    },
  })
  if (!route) return routeNotFound()
  if (!isSelfManagedRoute(route, input.auth.agentId)) return forbidden()
  if (route.status !== "DRAFT") {
    return conflict("ROUTE_PUBLISHED_IMMUTABLE", "Published routes are immutable. Submit a route change request.", {
      currentVersion: route.version,
    })
  }
  if (!canEditMtmRouteDraft(input.actor, {
    primaryAgentId: route.agentId,
    assignedAgentIds: route.assignments.map((assignment) => assignment.agentId),
    status: "DRAFT",
  })) return forbidden()
  if (input.command.payload.expectedVersion !== route.version) {
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before saving.",
      { currentVersion: route.version, status: route.status },
    )
  }
  const horizon = routeHorizonConflict(route.date, input.settings, input.now)
  if (horizon) return horizon
  const calendar = await verifyWorkCalendar(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    routeDate: route.date,
    settings: input.settings,
  })
  if (calendar) return calendar

  const existingTargetKeys = new Set(route.points.map(mtmRouteTargetKey))
  const targets = await verifyRouteTargets(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    routeDate: route.date,
    points: input.command.payload.points,
    newPoints: input.command.payload.points.filter((point) => !existingTargetKeys.has(mtmRouteTargetKey(point))),
  })
  if (targets) return targets

  const assignments = [{ agentId: input.auth.agentId, role: "PRIMARY" as const }]
  const dedupeKey = buildMtmRouteDedupeKey({
    date: route.date,
    primaryAgentId: input.auth.agentId,
    assignments,
    points: input.command.payload.points,
  })
  await acquireMtmRouteScheduleLocks(tx, {
    organizationId: input.auth.orgId,
    date: route.date,
    agentIds: [input.auth.agentId],
  })
  const duplicate = await identicalOpenRoute(tx, input.auth.orgId, dedupeKey, route.id)
  if (duplicate) return conflict("ROUTE_DUPLICATE", "An identical route already exists")

  const updated = await tx.mtmRoute.updateMany({
    where: {
      id: route.id,
      organizationId: input.auth.orgId,
      status: "DRAFT",
      version: input.command.payload.expectedVersion,
      deletedAt: null,
    },
    data: {
      dedupeKey,
      totalPoints: input.command.payload.points.length,
      version: { increment: 1 },
    },
  })
  if (updated.count !== 1) {
    const current = await tx.mtmRoute.findFirst({
      where: { id: route.id, organizationId: input.auth.orgId, deletedAt: null },
      select: { version: true, status: true },
    })
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before saving.",
      { currentVersion: current?.version, status: current?.status },
    )
  }
  await tx.mtmRoutePoint.updateMany({
    where: { routeId: route.id, organizationId: input.auth.orgId, deletedAt: null },
    data: { deletedAt: input.now, version: { increment: 1 } },
  })
  if (input.command.payload.points.length > 0) {
    await tx.mtmRoutePoint.createMany({
      data: input.command.payload.points.map((point, index) => ({
        organizationId: input.auth.orgId,
        routeId: route.id,
        customerId: point.customerId,
        contactId: point.contactId ?? null,
        orderIndex: index,
        plannedTime: point.plannedTime ? new Date(point.plannedTime) : null,
      })),
    })
  }
  const version = input.command.payload.expectedVersion + 1
  return applied(200, {
    id: route.id,
    status: "DRAFT",
    version,
    publishedVersion: route.publishedVersion,
    publishedAt: route.publishedAt?.toISOString() ?? null,
  }, {
    action: "ROUTE_UPDATE",
    routeId: route.id,
    agentId: input.auth.agentId,
    oldData: { status: route.status, version: route.version, totalPoints: route.totalPoints },
    newData: {
      status: "DRAFT",
      version,
      totalPoints: input.command.payload.points.length,
      command: "UPDATE_DRAFT",
    },
  })
}

async function applyPublish(
  tx: Prisma.TransactionClient,
  input: {
    auth: ExecuteMtmMobileRouteCommandInput["auth"]
    command: Extract<MtmMobileRouteCommandInput, { command: "PUBLISH" }>
    settings: MtmSettingsShape
    now: Date
    actor: NonNullable<Awaited<ReturnType<typeof resolveMtmRouteActor>>>
  },
): Promise<CommandApplicationOutcome> {
  // Read, lock the route's self schedule, then re-read. A legacy direct
  // updater can still race this additive endpoint, so expectedVersion remains
  // the final authority even after the command-path lock.
  const initial = await tx.mtmRoute.findFirst({
    where: { id: input.command.routeId, organizationId: input.auth.orgId, deletedAt: null },
    select: { id: true, date: true, agentId: true },
  })
  if (!initial) return routeNotFound()
  await acquireMtmRouteScheduleLocks(tx, {
    organizationId: input.auth.orgId,
    date: initial.date,
    agentIds: [input.auth.agentId],
  })
  const route = await tx.mtmRoute.findFirst({
    where: { id: input.command.routeId, organizationId: input.auth.orgId, deletedAt: null },
    include: {
      assignments: { where: { removedAt: null }, select: { agentId: true, role: true } },
      points: {
        where: { deletedAt: null },
        select: { customerId: true, contactId: true, plannedTime: true, deletedAt: true },
      },
    },
  })
  if (!route) return routeNotFound()
  if (!isSelfManagedRoute(route, input.auth.agentId)) return forbidden()
  if (route.status === "PLANNED") {
    // A completed PUBLISH normally finds its original receipt. A second
    // PUBLISH of the very version that was published asks for what is already
    // true: the phone publishes a save that went out while offline, and the
    // planner that saved it may publish it too (Zeytun, 2026-11-26). Anything
    // else against a published route is a terminal conflict.
    if (route.publishedVersion === input.command.payload.expectedVersion + 1 && route.version === route.publishedVersion) {
      return applied(200, {
        id: route.id,
        status: route.status,
        version: route.version,
        publishedVersion: route.publishedVersion,
        publishedAt: route.publishedAt?.toISOString() ?? null,
      }, {
        action: "ROUTE_PUBLISH",
        routeId: route.id,
        agentId: input.auth.agentId,
        newData: { status: route.status, version: route.version, command: "PUBLISH", alreadyPublished: true },
      })
    }
    return conflict("ROUTE_TRANSITION_INVALID", "Only draft routes may be published")
  }
  if (route.status !== "DRAFT") {
    return conflict("ROUTE_TRANSITION_INVALID", "Only draft routes may be published")
  }
  if (!canPublishMtmRoute(input.actor, {
    primaryAgentId: route.agentId,
    assignedAgentIds: route.assignments.map((assignment) => assignment.agentId),
    status: "DRAFT",
  })) return forbidden()
  if (input.command.payload.expectedVersion !== route.version) {
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before publishing.",
      { currentVersion: route.version, status: route.status },
    )
  }
  if (route.points.length === 0) return conflict("ROUTE_EMPTY", "A route must contain at least one stop")
  const horizon = routeHorizonConflict(route.date, input.settings, input.now)
  if (horizon) return horizon
  const calendar = await verifyWorkCalendar(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    routeDate: route.date,
    settings: input.settings,
  })
  if (calendar) return calendar

  const internalConflicts = detectMtmRouteInternalScheduleConflicts(route.points)
  if (internalConflicts.length > 0) {
    return conflict("ROUTE_POINT_TIME_CONFLICT", "Two route stops cannot use the same meeting time")
  }
  const existingRoutes = await tx.mtmRoute.findMany({
    where: {
      organizationId: input.auth.orgId,
      id: { not: route.id },
      date: route.date,
      status: { in: ["PLANNED", "IN_PROGRESS"] },
      deletedAt: null,
    },
    select: {
      id: true,
      status: true,
      agentId: true,
      assignments: { select: { agentId: true, removedAt: true } },
      points: { select: { customerId: true, contactId: true, plannedTime: true, deletedAt: true } },
    },
  })
  const planningSignals = detectMtmRoutePlanningSignals({
    primaryAgentId: route.agentId,
    assignments: route.assignments,
    points: route.points,
  }, existingRoutes)
  if (planningSignals.conflicts.length > 0) {
    return conflict("ROUTE_CONFLICT", "Route conflicts require manager approval")
  }

  const publishedVersion = route.version + 1
  const updated = await tx.mtmRoute.updateMany({
    where: {
      id: route.id,
      organizationId: input.auth.orgId,
      status: "DRAFT",
      version: input.command.payload.expectedVersion,
      deletedAt: null,
    },
    data: {
      status: "PLANNED",
      version: { increment: 1 },
      publishedVersion,
      publishedAt: input.now,
      publishedBy: input.auth.userId || null,
    },
  })
  if (updated.count !== 1) {
    const current = await tx.mtmRoute.findFirst({
      where: { id: route.id, organizationId: input.auth.orgId, deletedAt: null },
      select: { version: true, publishedVersion: true, status: true },
    })
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before publishing.",
      {
        currentVersion: current?.version,
        publishedVersion: current?.publishedVersion,
        status: current?.status,
      },
    )
  }
  // The outbox and receipt are in this same transaction. A retry cannot
  // produce a second notification because it finds the receipt before this
  // business branch, and the outbox still has its own business dedupe key.
  await enqueueMtmRouteNotification(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    dedupeKey: `route:${route.id}:published:${publishedVersion}:${input.auth.agentId}`,
    title: "Route published",
    body: `Route for ${routeDateKey(route.date)} is ready.`,
    type: "task",
    metadata: { routeId: route.id, publishedVersion, event: "route_published" },
  })
  if (input.actor.role === "AGENT") {
    await enqueueAgentRouteActivity(tx, {
      organizationId: input.auth.orgId,
      agentId: input.auth.agentId,
      routeId: route.id,
      version: publishedVersion,
      routeDate: route.date,
      event: "agent_route_published",
    })
  }
  return applied(200, {
    id: route.id,
    status: "PLANNED",
    version: publishedVersion,
    publishedVersion,
    publishedAt: input.now.toISOString(),
  }, {
    action: "ROUTE_PUBLISH",
    routeId: route.id,
    agentId: input.auth.agentId,
    oldData: { status: route.status, version: route.version },
    newData: {
      status: "PLANNED",
      version: publishedVersion,
      publishedVersion,
      coordination: planningSignals.coordination,
      command: "PUBLISH",
    },
  })
}

/**
 * Change a published (PLANNED) or started (IN_PROGRESS) route from Route
 * Field. The route keeps its status. Points whose target stays keep their row
 * id, so visits, change requests and KPI plan facts keep pointing at them;
 * removed points become sync tombstones; new targets get new rows. A point
 * with a visit or a non-PENDING status is locked (see route-published-diff).
 * Every PUBLISH check runs again against the resulting stop list.
 */
async function applyUpdatePublished(
  tx: Prisma.TransactionClient,
  input: {
    auth: ExecuteMtmMobileRouteCommandInput["auth"]
    command: Extract<MtmMobileRouteCommandInput, { command: "UPDATE_PUBLISHED" }>
    settings: MtmSettingsShape
    now: Date
    actor: NonNullable<Awaited<ReturnType<typeof resolveMtmRouteActor>>>
  },
): Promise<CommandApplicationOutcome> {
  const initial = await tx.mtmRoute.findFirst({
    where: { id: input.command.routeId, organizationId: input.auth.orgId, deletedAt: null },
    select: { id: true, date: true, agentId: true },
  })
  if (!initial) return routeNotFound()
  await acquireMtmRouteScheduleLocks(tx, {
    organizationId: input.auth.orgId,
    date: initial.date,
    agentIds: [input.auth.agentId],
  })
  const route = await tx.mtmRoute.findFirst({
    where: { id: input.command.routeId, organizationId: input.auth.orgId, deletedAt: null },
    include: {
      assignments: { where: { removedAt: null }, select: { agentId: true, role: true } },
      points: {
        where: { deletedAt: null },
        select: publishedRoutePointDiffSelect,
        orderBy: { orderIndex: "asc" },
      },
    },
  })
  if (!route) return routeNotFound()
  if (!isSelfManagedRoute(route, input.auth.agentId)) return forbidden()
  if (route.status !== "PLANNED" && route.status !== "IN_PROGRESS") {
    return conflict(
      "ROUTE_TRANSITION_INVALID",
      route.status === "DRAFT"
        ? "Draft routes are changed with UPDATE_DRAFT"
        : "Finished routes cannot be changed",
      { currentVersion: route.version, status: route.status },
    )
  }
  if (!canSelfUpdatePublishedMtmRoute(input.actor, {
    primaryAgentId: route.agentId,
    assignedAgentIds: route.assignments.map((assignment) => assignment.agentId),
    status: route.status,
  })) return editForbidden()
  if (input.command.payload.expectedVersion !== route.version) {
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before saving.",
      { currentVersion: route.version, status: route.status },
    )
  }
  const requestedPoints = input.command.payload.points
  if (requestedPoints.length === 0) return conflict("ROUTE_EMPTY", "A route must contain at least one stop")

  // Point locks (check-in's own lock) come before any route write and before
  // the diff reads visits: see lockPublishedRoutePoints for the race and the
  // lock order. The diff is computed only from this fresh read.
  const existingPoints = await lockPublishedRoutePoints(tx, {
    organizationId: input.auth.orgId,
    routeId: route.id,
    pointIds: route.points.map((point) => point.id),
  })
  if (!existingPoints) {
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "Route stops changed while saving. Reload the route before saving again.",
      { currentVersion: route.version, status: route.status },
    )
  }
  const diff = diffPublishedRoutePoints(existingPoints, requestedPoints)
  if (!diff.ok) {
    return diff.code === "ROUTE_VISITED_POINTS_LOCKED"
      ? conflict(
          "ROUTE_VISITED_POINTS_LOCKED",
          "Visited or skipped stops cannot be removed, reordered or retimed",
          { pointIds: diff.pointIds, currentVersion: route.version },
        )
      : conflict(
          "ROUTE_POINT_CHANGE_PENDING",
          "A stop with a pending change request cannot be removed",
          { pointIds: diff.pointIds, currentVersion: route.version },
        )
  }

  const horizon = routeHorizonConflict(route.date, input.settings, input.now)
  if (horizon) return horizon
  const calendar = await verifyWorkCalendar(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    routeDate: route.date,
    settings: input.settings,
  })
  if (calendar) return calendar

  // Stops with field history are not re-validated: a customer deactivated
  // after the visit must not make the rest of the day uneditable.
  const lockedIds = new Set(existingPoints.filter(isPublishedRoutePointLocked).map((point) => point.id))
  const keptByIndex = new Map(diff.kept.map((point) => [point.orderIndex, point]))
  const targets = await verifyRouteTargets(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    routeDate: route.date,
    points: requestedPoints.filter((_, index) => !lockedIds.has(keptByIndex.get(index)?.id ?? "")),
    newPoints: diff.added.map((point) => ({ customerId: point.customerId, contactId: point.contactId })),
  })
  if (targets) return targets

  const resultPoints = publishedRouteResultPoints(requestedPoints, diff)
  if (detectMtmRouteInternalScheduleConflicts(resultPoints).length > 0) {
    return conflict("ROUTE_POINT_TIME_CONFLICT", "Two route stops cannot use the same meeting time")
  }
  const assignments = route.assignments.map((assignment) => ({
    agentId: assignment.agentId,
    role: assignment.role as "PRIMARY" | "PARTICIPANT" | "OBSERVER",
  }))
  const dedupeKey = buildMtmRouteDedupeKey({
    date: route.date,
    primaryAgentId: route.agentId,
    assignments,
    points: resultPoints,
  })
  const duplicate = await identicalOpenRoute(tx, input.auth.orgId, dedupeKey, route.id)
  if (duplicate) return conflict("ROUTE_DUPLICATE", "An identical route already exists")
  const existingRoutes = await tx.mtmRoute.findMany({
    where: {
      organizationId: input.auth.orgId,
      id: { not: route.id },
      date: route.date,
      status: { in: ["PLANNED", "IN_PROGRESS"] },
      deletedAt: null,
    },
    select: {
      id: true,
      status: true,
      agentId: true,
      assignments: { select: { agentId: true, removedAt: true } },
      points: { select: { customerId: true, contactId: true, plannedTime: true, deletedAt: true } },
    },
  })
  const planningSignals = detectMtmRoutePlanningSignals({
    primaryAgentId: route.agentId,
    assignments: route.assignments,
    points: resultPoints,
  }, existingRoutes)
  if (planningSignals.conflicts.length > 0) {
    return conflict("ROUTE_CONFLICT", "Route conflicts require manager approval")
  }

  const version = route.version + 1
  const updated = await tx.mtmRoute.updateMany({
    where: {
      id: route.id,
      organizationId: input.auth.orgId,
      status: route.status,
      version: input.command.payload.expectedVersion,
      deletedAt: null,
    },
    data: {
      dedupeKey,
      totalPoints: requestedPoints.length,
      version: { increment: 1 },
      publishedVersion: version,
    },
  })
  if (updated.count !== 1) {
    const current = await tx.mtmRoute.findFirst({
      where: { id: route.id, organizationId: input.auth.orgId, deletedAt: null },
      select: { version: true, publishedVersion: true, status: true },
    })
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before saving.",
      { currentVersion: current?.version, publishedVersion: current?.publishedVersion, status: current?.status },
    )
  }
  // Throws PublishedRoutePointsChangedError when a check-in or change request
  // landed after the read; the whole transaction, route bump included, rolls
  // back and no receipt is written.
  await applyPublishedRoutePointDiff(tx, {
    organizationId: input.auth.orgId,
    routeId: route.id,
    diff,
    now: input.now,
  })
  await enqueueMtmRouteNotification(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
    dedupeKey: `route:${route.id}:published:${version}:${input.auth.agentId}`,
    title: "Route updated",
    body: `Route for ${routeDateKey(route.date)} was changed.`,
    type: "task",
    metadata: { routeId: route.id, publishedVersion: version, event: "route_updated" },
  })
  if (input.actor.role === "AGENT") {
    await enqueueAgentRouteActivity(tx, {
      organizationId: input.auth.orgId,
      agentId: input.auth.agentId,
      routeId: route.id,
      version,
      routeDate: route.date,
      event: "agent_route_updated",
      keptPointIds: diff.kept.map((point) => point.id),
      removedPointIds: diff.removed.map((point) => point.id),
    })
  }
  return applied(200, {
    id: route.id,
    status: route.status,
    version,
    publishedVersion: version,
    publishedAt: route.publishedAt?.toISOString() ?? null,
    totalPoints: requestedPoints.length,
    keptPointIds: diff.kept.map((point) => point.id),
    removedPointIds: diff.removed.map((point) => point.id),
    addedPointCount: diff.added.length,
  }, {
    action: "ROUTE_UPDATE",
    routeId: route.id,
    agentId: input.auth.agentId,
    oldData: {
      status: route.status,
      version: route.version,
      publishedVersion: route.publishedVersion,
      totalPoints: route.totalPoints,
      stops: publishedRouteAuditStops(existingPoints),
    },
    newData: {
      status: route.status,
      version,
      publishedVersion: version,
      totalPoints: requestedPoints.length,
      stops: publishedRouteAuditStops(requestedPoints),
      removedPointIds: diff.removed.map((point) => point.id),
      coordination: planningSignals.coordination,
      command: "UPDATE_PUBLISHED",
    },
  })
}

/**
 * Start a published route only after the agent has started their field day.
 *
 * Route start used to be independent from the workday. That made a route look
 * executable before its GPS/session evidence existed. The Route Field client
 * now presents day start as the first action, and this server gate remains the
 * authority for stale or malicious clients. The shared workday lock makes the
 * check linearizable with START/FINISH transitions from every transport.
 */
async function applyStart(
  tx: Prisma.TransactionClient,
  input: {
    auth: ExecuteMtmMobileRouteCommandInput["auth"]
    command: Extract<MtmMobileRouteCommandInput, { command: "START" }>
    settings: MtmSettingsShape
    now: Date
  },
): Promise<CommandApplicationOutcome> {
  const route = await tx.mtmRoute.findFirst({
    where: { id: input.command.routeId, organizationId: input.auth.orgId, deletedAt: null },
    include: {
      assignments: { where: { removedAt: null }, select: { agentId: true, role: true } },
    },
  })
  if (!route) return routeNotFound()
  if (!canExecuteAssignedRoute(route, input.auth.agentId)) return forbidden()
  if (route.totalPoints <= 0) return conflict("ROUTE_EMPTY", "A route must contain at least one stop")

  const timezone = isValidTimezone(input.settings.timezone) ? input.settings.timezone : "UTC"
  if (routeDateKey(route.date) !== currentDateKey(input.now, timezone)) {
    return conflict(
      "MOBILE_ROUTE_START_DATE_INVALID",
      "Only the route scheduled for the current local day may be started.",
      { status: route.status },
    )
  }
  if (
    route.status === "IN_PROGRESS"
    && route.startedAt
    && input.command.payload.expectedVersion < route.version
  ) {
    // A second START of a route this phone already started asks for what is
    // already true: a double tap sends two operations (Zeytun, 2026-11-24).
    // Answering it with a conflict parked that command on the phone, and a
    // parked conflict stops every later route command from leaving it — the
    // agent's routes never reached the server for six days.
    return applied(200, {
      id: route.id,
      status: route.status,
      version: route.version,
      publishedVersion: route.publishedVersion,
      startedAt: route.startedAt.toISOString(),
    }, {
      action: "ROUTE_START",
      routeId: route.id,
      agentId: input.auth.agentId,
      newData: { status: route.status, version: route.version, command: "START", alreadyStarted: true },
    })
  }
  if (route.status !== "PLANNED") {
    return conflict(
      "ROUTE_TRANSITION_INVALID",
      "Only planned routes may be started.",
      { currentVersion: route.version, status: route.status },
    )
  }
  if (input.command.payload.expectedVersion !== route.version) {
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before starting.",
      { currentVersion: route.version, status: route.status },
    )
  }

  // Do this after all route-only validation and immediately before the route
  // mutation. A route command replay returns before applyStart, so a prior
  // receipt remains idempotent even after the workday later ends.
  await lockMtmWorkdayTransitions(tx, {
    organizationId: input.auth.orgId,
    agentId: input.auth.agentId,
  })
  const activeWorkday = await tx.mtmAgentWorkday.findFirst({
    where: {
      organizationId: input.auth.orgId,
      agentId: input.auth.agentId,
      status: "STARTED",
    },
    select: { id: true },
  })
  if (!activeWorkday) {
    return conflict(
      "MTM_ROUTE_WORKDAY_REQUIRED",
      "Start your workday before starting the route.",
    )
  }

  const updated = await tx.mtmRoute.updateMany({
    where: {
      id: route.id,
      organizationId: input.auth.orgId,
      status: "PLANNED",
      version: input.command.payload.expectedVersion,
      deletedAt: null,
    },
    data: {
      status: "IN_PROGRESS",
      startedAt: input.now,
      version: { increment: 1 },
    },
  })
  if (updated.count !== 1) {
    const current = await tx.mtmRoute.findFirst({
      where: { id: route.id, organizationId: input.auth.orgId, deletedAt: null },
      select: { version: true, status: true },
    })
    return conflict(
      "ROUTE_VERSION_CONFLICT",
      "This route was changed by another user. Reload it before starting.",
      { currentVersion: current?.version, status: current?.status },
    )
  }

  const version = route.version + 1
  return applied(200, {
    id: route.id,
    status: "IN_PROGRESS",
    version,
    publishedVersion: route.publishedVersion,
    startedAt: input.now.toISOString(),
  }, {
    action: "ROUTE_START",
    routeId: route.id,
    agentId: input.auth.agentId,
    oldData: { status: route.status, version: route.version, startedAt: route.startedAt?.toISOString() ?? null },
    newData: {
      status: "IN_PROGRESS",
      version,
      startedAt: input.now.toISOString(),
      command: "START",
    },
  })
}

async function applyRouteCommand(
  tx: Prisma.TransactionClient,
  input: {
    auth: ExecuteMtmMobileRouteCommandInput["auth"]
    command: MtmMobileRouteCommandInput
    settings: MtmSettingsShape
    now: Date
    actor: NonNullable<Awaited<ReturnType<typeof resolveMtmRouteActor>>>
  },
): Promise<CommandApplicationOutcome> {
  if (input.command.command === "CREATE_DRAFT") {
    if (!canCreateMtmRouteFor(input.actor, input.auth.agentId)) return forbidden()
    return applyCreateDraft(tx, { ...input, command: input.command })
  }
  if (input.command.command === "UPDATE_DRAFT") {
    return applyUpdateDraft(tx, { ...input, command: input.command })
  }
  if (input.command.command === "PUBLISH") {
    return applyPublish(tx, { ...input, command: input.command })
  }
  if (input.command.command === "UPDATE_PUBLISHED") {
    return applyUpdatePublished(tx, { ...input, command: input.command })
  }
  return applyStart(tx, { ...input, command: input.command })
}

/**
 * Canonical state machine for the additive mobile-only route-command endpoint.
 * It intentionally does not call a Next route handler and never falls back to
 * the legacy direct endpoint. Each accepted terminal command has one receipt
 * transaction, while capability/permission failures and infrastructure errors
 * remain unpinned and therefore cannot masquerade as successful writes.
 */
export async function executeMtmMobileRouteCommand(
  input: ExecuteMtmMobileRouteCommandInput,
): Promise<MtmMobileRouteCommandExecution> {
  const now = input.now ?? new Date()
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: input.auth.orgId,
    userId: input.auth.userId,
    webRole: input.auth.role,
    agentId: input.auth.agentId,
  })
  // Route Field's standalone APK does not expose team planning. Do this fresh
  // before looking up a receipt so a demoted/revoked agent cannot use replay as
  // a side channel, even though a receipt never performs another mutation.
  if (!actor || actor.role !== "AGENT" || actor.agentId !== input.auth.agentId) {
    return { ...forbidden(), replayed: false }
  }
  const settings = await getMtmSettings(input.auth.orgId)
  const scope = receiptScope(input)

  try {
    return await prisma.$transaction(async (tx) => {
      // Lock by tenant+operation before testing the receipt. The unique index
      // remains the final database fence; this avoids making same-operation
      // retries compete through a rollback/P2002 path under normal load.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-mobile-route-command:${scope.organizationId}:${scope.operationId}`}, 0))`
      const existing = await tx.mtmMobileRouteCommandReceipt.findUnique({
        where: {
          organizationId_operationId: {
            organizationId: scope.organizationId,
            operationId: scope.operationId,
          },
        },
        select: {
          organizationId: true,
          agentId: true,
          deviceId: true,
          operationId: true,
          command: true,
          targetRouteId: true,
          requestHash: true,
          responseStatus: true,
          result: true,
          expiresAt: true,
        },
      })
      if (existing) return replayOrMismatch(existing, scope, now)

      const outcome = await applyRouteCommand(tx, {
        auth: input.auth,
        command: input.command,
        settings,
        now,
        actor,
      })
      if ("outcome" in outcome === false) return { ...outcome, replayed: false }

      await tx.mtmMobileRouteCommandReceipt.create({
        data: {
          organizationId: scope.organizationId,
          agentId: scope.agentId,
          deviceId: scope.deviceId,
          operationId: scope.operationId,
          command: scope.command,
          targetRouteId: scope.targetRouteId,
          requestHash: scope.requestHash,
          outcome: outcome.outcome,
          responseStatus: outcome.responseStatus,
          result: outcome.result as Prisma.InputJsonValue,
          completedAt: now,
          expiresAt: expiresMtmMobileRouteCommandReceiptAt(now),
        },
      })
      return {
        responseStatus: outcome.responseStatus,
        result: outcome.result,
        replayed: false,
        ...(outcome.audit ? { audit: outcome.audit } : {}),
      }
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5_000,
      timeout: MOBILE_ROUTE_COMMAND_TRANSACTION_TIMEOUT_MS,
    })
  } catch (error) {
    if (error instanceof PublishedRoutePointsChangedError || isRetryableRouteTransactionConflict(error)) {
      // Rolled back, nothing pinned: the client reloads and retries with a
      // new operation ID or the same one.
      return {
        responseStatus: 409,
        result: {
          success: false,
          error: "Route stops changed while saving. Reload the route before saving again.",
          code: "ROUTE_VERSION_CONFLICT",
        },
        replayed: false,
      }
    }
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error
    // A rare race with a pre-existing deployment, manual repair, or a backend
    // that ignored the advisory lock can still hit the unique receipt fence.
    // Read it under the current tenant frame before deciding whether it is a
    // true replay; never retry the business mutation outside its transaction.
    const existing = await prisma.mtmMobileRouteCommandReceipt.findUnique({
      where: {
        organizationId_operationId: {
          organizationId: scope.organizationId,
          operationId: scope.operationId,
        },
      },
      select: {
        organizationId: true,
        agentId: true,
        deviceId: true,
        operationId: true,
        command: true,
        targetRouteId: true,
        requestHash: true,
        responseStatus: true,
        result: true,
        expiresAt: true,
      },
    }).catch(() => null)
    if (existing) return replayOrMismatch(existing, scope, now)
    // Do not mislabel an unrelated uniqueness failure as a successful replay
    // or a route duplicate. The caller gets a retryable infrastructure error
    // and no receipt has been committed, which is the only safe outcome.
    throw error
  }
}
