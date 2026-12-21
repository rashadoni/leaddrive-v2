import { MtmAgentRole, MtmAgentStatus, Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { attendanceIdentityConflictResponse } from "@/lib/mtm/attendance-identity-error"
import { getMobileAuth } from "@/lib/mobile-auth"
import { withRls } from "@/lib/with-rls"
import bcrypt from "bcryptjs"
import { AgentCreateSchema, parseBody } from "@/lib/mtm-validators"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { resolveAgentScope, isValidMtmAgentRole } from "@/lib/mtm/territory-scope"
import { mtmFieldScopeRequiredResponse, resolveMtmFieldScope } from "@/lib/mtm/field-access"
import {
  MTM_SCOPED_MANAGEABLE_AGENT_ROLES,
  mtmScopedAgentLinkForbidden,
  mtmScopedAgentRoleForbidden,
  mtmScopedAgentTerritoryForbidden,
  resolveMtmAgentAdministration,
} from "@/lib/mtm/agent-administration"
import { mtmAgentPresence, type MtmAgentPresence } from "@/lib/mtm/agent-day-state"
import { isMtmWorkdayAutoCloseEventKey } from "@/lib/mtm/workday"
import {
  MTM_WORKDAY_PAUSE_EVENT_TYPES,
  mtmWorkdayPauses,
  serializeMtmWorkdayPauses,
} from "@/lib/mtm/workday-pauses"
import { getMtmSettings } from "@/lib/mtm-settings"
import { activeFieldAssignmentWindow } from "@/lib/mtm/field-scope"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { isValidTimezone } from "@/lib/timezone"
import type { RlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { isTenantCapabilityEnabled } from "@/lib/tenant-capabilities"
import { passwordPolicyError } from "@/lib/password-policy"
import { checkSignInPhone } from "@/lib/mtm/mobile-login-phone"
import { mtmAgentCodeTakenResponse, writeWithMtmAgentCode } from "@/lib/mtm/agent-external-code"
import {
  MTM_AGENT_WEB_ONLY_SELECT,
  mtmAgentNotesReader,
  readsMtmAgentNotes,
  validateMtmAgentTags,
  type MtmAgentNotesReader,
} from "@/lib/mtm/agent-tags"
import {
  mtmAgentActivityWindow,
  mtmAgentAppActivity,
  mtmAgentCardActivity,
} from "@/lib/mtm/agent-card-activity"

// Also read for the employee's own phone and for integration keys — which is
// why the card's labels and map colour are NOT in it. They are the managers'
// notes about the person; whoever reads them (mtmAgentNotesReader) gets them
// through MTM_AGENT_WEB_ONLY_SELECT, added behind that check in each handler.
const AGENT_RESPONSE_SELECT = {
  id: true,
  organizationId: true,
  userId: true,
  name: true,
  email: true,
  phone: true,
  externalCode: true,
  role: true,
  status: true,
  canPlanOwnRoutes: true,
  canSelfPublishRoutes: true,
  canTakeOrders: true,
  canUsePlanograms: true,
  avatar: true,
  teamId: true,
  managerId: true,
  isOnline: true,
  lastSeenAt: true,
  createdAt: true,
  updatedAt: true,
  manager: { select: { id: true, name: true } },
  team: { select: { id: true, name: true, region: { select: { id: true, name: true } } } },
} satisfies Prisma.MtmAgentSelect

/**
 * Момент ухода на перерыв и момент закрытия дня — это данные о персонале.
 *
 * Те же колонки через штатный эндпоинт «Персонал/сегодня» роль без права
 * `workforce` не получает вовсе (403), а при выключенном платном модуле
 * `workforce-hrm` остальные экраны рабочий день прячут. Здесь они уезжали мимо
 * обеих проверок: у списка агентов был единственный гейт — чтение MTM.
 *
 * Грубое состояние (работает / на перерыве / день закрыт) остаётся всем, у
 * кого есть доступ к MTM: ради него A7 и делался — человек на обеде не должен
 * выглядеть пропавшим. Уходят только моменты времени и разбивка перерывов.
 */
async function mayReadWorkdayTimes(auth: RlsAuth): Promise<boolean> {
  const { orgId, session } = auth
  // Мобильные токены и ключи интеграций приходят без сессии. Права «Персонала»
  // у них нет, а значит нет и времён — по всей их территории разом.
  if (!session) return false
  if (!checkPermission(session.role, "workforce", "read")) return false
  try {
    const organization = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { plan: true, addons: true, features: true, modules: true },
    })
    return !!organization && isTenantCapabilityEnabled("workforce-hrm", organization)
  } catch (error) {
    // Fail closed: не смогли подтвердить возможность — времена не отдаём.
    console.error("[MTM/agents GET] workforce capability lookup failed", error)
    return false
  }
}

/** То же состояние, но без моментов времени. */
/**
 * Owner, 2026-10-14: a field agent's day belongs to the field manager, who sees
 * when it started and when it finished — not HR's timesheet, and not the
 * moments of a break (an agent's break is their own time).
 */
function fieldManagerTimes(presence: MtmAgentPresence): MtmAgentPresence {
  return presence.kind === "paused" ? { kind: "paused", since: null } : presence
}

function withoutTimes(presence: MtmAgentPresence): MtmAgentPresence {
  switch (presence.kind) {
    case "working": return { kind: "working", since: null }
    case "paused": return { kind: "paused", since: null }
    case "finished": return { kind: "finished", at: null, ...(presence.autoClosed ? { autoClosed: true } : {}) }
    default: return presence
  }
}

export const GET = withRls(async (req, auth) => {
  const { orgId, session } = auth
  if (session && !checkPermission(session.role, "mtm", "read")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  const { searchParams } = new URL(req.url)
  const status = searchParams.get("status") || ""
  const role = searchParams.get("role") || ""
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"))
  const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "50")))

  try {
    const where: Prisma.MtmAgentWhereInput = { organizationId: orgId,
      ...(searchParams.get("includeEmployees") === "1" ? {} : { fieldDeletedAt: null }) }
    if (Object.values(MtmAgentStatus).includes(status as MtmAgentStatus)) where.status = status as MtmAgentStatus
    if (Object.values(MtmAgentRole).includes(role as MtmAgentRole)) where.role = role as MtmAgentRole
    // Office employees are Personnel, not field staff (owner, 2026-10-15): they
    // are listed and added in Personnel → Employees, never among MTM agents.
    // The CRM user page asks for every card it may link (includeEmployees=1),
    // or it would offer a second card to a user who already has one.
    else if (searchParams.get("includeEmployees") !== "1") where.role = { not: "EMPLOYEE" }

    // M4-5: territory-scope enforcement for mobile callers.
    // Web admin panel (cookie auth, no mobile JWT) sees all agents in the org.
    // Mobile callers (MANAGER/SUPERVISOR) are scoped to their team/region.
    // AGENT callers see only themselves.
    const mobileAuth = getMobileAuth(req)
    // The linked web login's email is for the web page's search only: a phone
    // token or an integration key has no reason to learn anyone's sign-in
    // address (review of #214).
    const webSession = Boolean(session) && !mobileAuth?.agentId
    // The labels and the map colour a manager put on a card are narrower
    // still: a browser session is necessary and not enough. An employee must
    // not read what his manager wrote about him — on his phone, or by signing
    // in on the web with the same email. Nobody reads them until the web
    // branch below has resolved who is asking.
    let notesReader: MtmAgentNotesReader = { kind: "nobody" }
    if (mobileAuth?.agentId) {
      const callerAgent = await prisma.mtmAgent.findFirst({
        where: { id: mobileAuth.agentId, organizationId: orgId },
        select: { id: true, role: true },
      })
      if (callerAgent) {
        const role = isValidMtmAgentRole(callerAgent.role)
          ? callerAgent.role
          // Unrecognised DB role → fail-safe: restrict to self-only (AGENT semantics).
          // Widening to org-wide on a malformed role claim would invert least-privilege.
          : "AGENT"

        const scope = await resolveAgentScope(prisma, {
          agentId: callerAgent.id,
          organizationId: orgId,
          role,
        })
        // null = ADMIN → no extra filter; string[] → restrict to those agents
        if (scope.agentIds !== null) {
          where.id = { in: scope.agentIds }
        }
      } else {
        // The mobile principal disappeared between the wrapper's revocation
        // check and this query. Do not widen that race to organization-wide.
        where.id = { in: [] }
      }
    } else if (session) {
      // Web users see the cards of their field scope. Before, every web user
      // with MTM read saw every employee's phone, email, team and manager.
      const scope = await resolveMtmFieldScope(prisma, {
        organizationId: orgId,
        userId: session.userId,
        webRole: session.role,
      })
      if (scope.kind === "none") return mtmFieldScopeRequiredResponse()
      if (scope.kind === "agents") where.id = { in: scope.agentIds }
      notesReader = mtmAgentNotesReader({ webSession, actor: scope.actor })
    }
    const readsNotes = notesReader.kind !== "nobody"

    const [agents, total] = await Promise.all([
      prisma.mtmAgent.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { name: "asc" },
        select: {
          ...AGENT_RESPONSE_SELECT,
          // Read only to answer two yes/no questions below; the token itself
          // and the coordinates never leave this handler.
          expoPushToken: true,
          // Where the Route & Field app registers its FCM address; the legacy
          // expoPushToken column is no longer written. Reading only the column
          // marked every agent «notifications not connected» (owner's E2E
          // test, 2026-10-17). One live row is enough for the yes/no.
          deviceTokens: { where: { disabledAt: null }, select: { id: true }, take: 1 },
          latestLocation: { select: { receivedAt: true } },
          // The linked web login's email, so the page can find a manager by the
          // address they sign in with (prod 2026-09-15: «rashad@guven.az» lived
          // only on the login). Web sessions only; flattened below, the user
          // row never leaves.
          ...(webSession ? { user: { select: { email: true } } } : {}),
          ...(readsNotes ? MTM_AGENT_WEB_ONLY_SELECT : {}),
        },
      }),
      prisma.mtmAgent.count({ where }),
    ])

    // A break stops GPS by design (A7), so the list's «last seen» dot fades on
    // someone who is simply at lunch. One query for the page's agents — not per
    // row — puts the workday's own state next to them.
    // Presence is an enrichment, not the point of this endpoint: if settings or
    // the workday query fail, the manager still needs the list of people. A
    // missing row already means "not started", so degrading costs one label,
    // while a 500 costs the whole screen.
    const breaksByAgent = new Map<string, Array<{ from: string; to: string | null }>>()
    const lastFinishKey = new Map<string, string | null>()
    const dayByAgent = new Map<string, { id: string; status: "STARTED" | "PAUSED" | "COMPLETED"; startedAt: Date; pausedAt: Date | null; completedAt: Date | null }>()
    if (agents.length) {
      try {
        const settings = await getMtmSettings(orgId)
        const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
        const workDate = new Date(`${currentDateKey(new Date(), timezone)}T00:00:00.000Z`)
        const days = await prisma.mtmAgentWorkday.findMany({
          where: { organizationId: orgId, workDate, agentId: { in: agents.map((agent) => agent.id) } },
          select: { id: true, agentId: true, status: true, startedAt: true, pausedAt: true, completedAt: true },
        })
        for (const day of days) dayByAgent.set(day.agentId, day)

        // The segments themselves (A7 tail): "on a break" answers what, "two
        // breaks, 45 minutes" answers how the day actually went. The server
        // already reconstructs them for the phone's GPS history; the web had
        // no way to ask. One query for the page's workdays, not per row.
        if (days.length) {
          const events = await prisma.mtmAgentWorkdayEvent.findMany({
            where: {
              organizationId: orgId,
              workdayId: { in: days.map((day) => day.id) },
              type: { in: [...MTM_WORKDAY_PAUSE_EVENT_TYPES] },
            },
            orderBy: { occurredAt: "asc" },
            select: { workdayId: true, type: true, occurredAt: true, appliedAt: true, clientEventId: true },
          })
          // The last FINISH says who ended the day (ordered by time above).
          for (const event of events) {
            if (event.type === "FINISH") lastFinishKey.set(event.workdayId, event.clientEventId)
          }
          const byWorkday = new Map<string, Array<{ type: string; occurredAt: Date; appliedAt: Date | null }>>()
          for (const event of events) {
            const list = byWorkday.get(event.workdayId) ?? []
            list.push({ type: event.type, occurredAt: event.occurredAt, appliedAt: event.appliedAt })
            byWorkday.set(event.workdayId, list)
          }
          for (const day of days) {
            breaksByAgent.set(day.agentId, serializeMtmWorkdayPauses(mtmWorkdayPauses(byWorkday.get(day.id) ?? [])))
          }
        }
      } catch (presenceError) {
        console.error("[MTM/agents GET] presence unavailable", presenceError)
      }
    }

    // Card figures (visits and plan fulfilment over the analytics "weekly"
    // window). Like presence, an enrichment: a failure costs the figure, not
    // the list of people.
    const activityByAgent = new Map<string, { visits: number; plannedPoints: number; visitedPoints: number }>()
    let activityAvailable = false
    if (agents.length) {
      try {
        const agentIds = agents.map((agent) => agent.id)
        const activitySettings = await getMtmSettings(orgId)
        const activityWindow = mtmAgentActivityWindow(new Date(), activitySettings.timezone)
        const [visitRows, routeRows] = await Promise.all([
          prisma.mtmVisit.groupBy({
            by: ["agentId"],
            where: { organizationId: orgId, agentId: { in: agentIds }, createdAt: { gte: activityWindow.visitsSince }, deletedAt: null },
            _count: { _all: true },
          }),
          prisma.mtmRoute.groupBy({
            by: ["agentId"],
            where: { organizationId: orgId, agentId: { in: agentIds }, date: activityWindow.routeDate, deletedAt: null, totalPoints: { gt: 0 } },
            _sum: { totalPoints: true, visitedPoints: true },
          }),
        ])
        for (const row of visitRows as Array<{ agentId: string; _count?: { _all?: number } }>) {
          const current = activityByAgent.get(row.agentId) ?? { visits: 0, plannedPoints: 0, visitedPoints: 0 }
          current.visits = row._count?._all ?? 0
          activityByAgent.set(row.agentId, current)
        }
        for (const row of routeRows as Array<{ agentId: string; _sum?: { totalPoints?: number | null; visitedPoints?: number | null } }>) {
          const current = activityByAgent.get(row.agentId) ?? { visits: 0, plannedPoints: 0, visitedPoints: 0 }
          current.plannedPoints = row._sum?.totalPoints ?? 0
          current.visitedPoints = row._sum?.visitedPoints ?? 0
          activityByAgent.set(row.agentId, current)
        }
        activityAvailable = true
      } catch (activityError) {
        console.error("[MTM/agents GET] activity unavailable", activityError)
      }
    }

    // How many clients each card holds today — the rows the employee's own
    // section lists (active clients attached to them today, in any role). An
    // enrichment like the two above: a failure costs the figure, not the list.
    const clientsByAgent = new Map<string, number>()
    let clientsAvailable = false
    if (agents.length) {
      try {
        const clientSettings = await getMtmSettings(orgId)
        const clientTimezone = isValidTimezone(clientSettings.timezone) ? clientSettings.timezone : "UTC"
        const asOf = new Date(`${currentDateKey(new Date(), clientTimezone)}T00:00:00.000Z`)
        const clientRows = await prisma.mtmContactAgentAssignment.groupBy({
          by: ["agentId"],
          where: {
            organizationId: orgId,
            agentId: { in: agents.map((agent) => agent.id) },
            ...activeFieldAssignmentWindow(asOf),
            contact: { deletedAt: null, status: "ACTIVE" },
          },
          _count: { _all: true },
        })
        for (const row of clientRows as Array<{ agentId: string; _count?: { _all?: number } }>) {
          clientsByAgent.set(row.agentId, row._count?._all ?? 0)
        }
        clientsAvailable = true
      } catch (clientsError) {
        console.error("[MTM/agents GET] client counts unavailable", clientsError)
      }
    }

    const showTimes = await mayReadWorkdayTimes(auth)
    const now = new Date()

    return NextResponse.json({
      success: true,
      data: {
        agents: agents.map((row) => {
          const { expoPushToken, deviceTokens, latestLocation, ...rest } = row
          // Taken out of the row whoever asks, and put back only for whoever
          // reads them: the select already leaves them out for everyone else,
          // and this is the second lock for the day the select grows.
          const { user, tags, mapColor, ...agent } = rest as typeof rest & {
            user?: { email: string | null } | null
            tags?: string[] | null
            mapColor?: string | null
          }
          const dayPresence = mtmAgentPresence(dayByAgent.get(agent.id))
          const agentDayId = dayByAgent.get(agent.id)?.id
          // Closed by the company's hour, not by the agent's own button.
          const presence: MtmAgentPresence = dayPresence.kind === "finished" && agentDayId && isMtmWorkdayAutoCloseEventKey(lastFinishKey.get(agentDayId))
            ? { ...dayPresence, autoClosed: true }
            : dayPresence
          // A manager's or a supervisor's own card goes out blank — the same
          // shape as his people's cards, without what was noted about him.
          const notesOfThisCard = readsMtmAgentNotes(notesReader, agent.id)
          return {
            ...agent,
            ...(webSession ? { userEmail: user?.email ?? null } : {}),
            ...(readsNotes ? { tags: notesOfThisCard ? tags ?? [] : [], mapColor: notesOfThisCard ? mapColor ?? null : null } : {}),
            presence: showTimes ? presence : webSession && agent.role === "AGENT" ? fieldManagerTimes(presence) : withoutTimes(presence),
            breaks: showTimes ? (breaksByAgent.get(agent.id) ?? []) : [],
            activity: activityAvailable ? mtmAgentCardActivity(activityByAgent.get(agent.id) ?? {}) : null,
            clients: clientsAvailable ? (clientsByAgent.get(agent.id) ?? 0) : null,
            app: mtmAgentAppActivity({
              lastLocationAt: latestLocation?.receivedAt ?? null,
              lastSeenAt: agent.lastSeenAt ?? null,
              hasPushToken: Boolean(expoPushToken) || (deviceTokens?.length ?? 0) > 0,
              now,
            }),
          }
        }),
        total,
        page,
        limit,
      },
    })
  } catch (e) {
    console.error("[MTM/agents GET]", e)
    return NextResponse.json({ error: "Failed to load agents" }, { status: 500 })
  }
})

export const POST = withRls(async (req, auth) => {
  const { orgId } = auth
  try {
    const administration = await resolveMtmAgentAdministration(prisma, auth)
    if (administration.kind === "denied") return administration.response

    const raw = await req.json()
    const parsed = parseBody(AgentCreateSchema, raw)
    if (!parsed.ok) return parsed.response
    const body = parsed.data
    // What is stored is the validator's answer, not the body: trimmed, without
    // repeats, and refused as a whole if one label would not be kept as sent.
    const labels = validateMtmAgentTags(body.tags ?? [])
    if (!labels.ok) return NextResponse.json({ error: labels.error, code: "MTM_AGENT_TAGS_INVALID" }, { status: 400 })

    if (administration.kind === "scoped") {
      // A manager hires into their own team line: field roles only, no web
      // login link, and a manager inside their scope (themselves by default)
      // so the new card is visible to them the moment it exists.
      if (!MTM_SCOPED_MANAGEABLE_AGENT_ROLES.includes(body.role ?? "AGENT")) return mtmScopedAgentRoleForbidden()
      // A supervisor's scope is their team. A new card has no team yet, so it
      // cannot be shown to sit in the manager's territory — administrator work.
      if (body.role === "SUPERVISOR") return mtmScopedAgentTerritoryForbidden()
      // Also what keeps a manager from labelling himself through a new card:
      // a card is «his own» by its link to his web login, and only an
      // administrator makes that link. So the labels and the colour saved
      // below are always about somebody else.
      if (body.userId) return mtmScopedAgentLinkForbidden()
      if (body.managerId && !administration.agentIds.includes(body.managerId)) {
        return NextResponse.json({ error: "Manager is outside your field scope", code: "MTM_AGENT_OUT_OF_SCOPE" }, { status: 403 })
      }
      body.managerId = body.managerId ?? administration.actor.agentId
    }

    if (body.userId) {
      const linkedUser = await prisma.user.findFirst({
        where: { id: body.userId, organizationId: orgId, isActive: true },
        select: { id: true },
      })
      if (!linkedUser) {
        return NextResponse.json({ error: "Linked user not found in this organization" }, { status: 400 })
      }
    }
    if (body.managerId) {
      const manager = await prisma.mtmAgent.findFirst({
        where: { id: body.managerId, organizationId: orgId },
        select: { id: true },
      })
      if (!manager) {
        return NextResponse.json({ error: "Manager not found in this organization" }, { status: 400 })
      }
    }

    // The number is how the agent signs in — a code to its WhatsApp — so it is
    // written with its country code and held by nobody else active here. An
    // integration may still create a card without one.
    if (body.phone) {
      const phone = await checkSignInPhone(prisma, orgId, body.phone, undefined, body.role ?? "AGENT")
      if (!phone.ok) return NextResponse.json({ error: phone.error, code: phone.code }, { status: phone.status })
      body.phone = phone.phone
    }

    // A password sent by an integration or a tab opened before 2026-10-16 is
    // still honoured; the form sends none — the agent sets his own by a code,
    // or an administrator sets one later with «Reset password» on the card.
    let passwordHash: string | null = null
    if (body.password) {
      const passwordError = passwordPolicyError(body.password)
      if (passwordError) return NextResponse.json({ error: passwordError, code: "MTM_PASSWORD_WEAK" }, { status: 400 })
      passwordHash = await bcrypt.hash(body.password, 12)
    }

    // No code typed: the next one in the organization's sequence is given.
    const saved = await writeWithMtmAgentCode(prisma, orgId, body.externalCode ?? null, (externalCode) => prisma.mtmAgent.create({
      data: {
        organizationId: orgId,
        name: body.name,
        externalCode,
        email: body.email ?? null,
        phone: body.phone ?? null,
        passwordHash,
        role: body.role ?? "AGENT",
        canPlanOwnRoutes: body.canPlanOwnRoutes ?? true,
        canSelfPublishRoutes: body.canSelfPublishRoutes ?? false,
        canTakeOrders: body.canTakeOrders ?? false,
        canUsePlanograms: body.canUsePlanograms ?? true,
        managerId: body.managerId ?? null,
        userId: body.userId ?? null,
        tags: labels.tags,
        mapColor: body.mapColor ?? null,
      },
      // Only somebody who administers cards on the web gets this far
      // (resolveMtmAgentAdministration): an administrator, who reads every
      // card, or a manager, whose new card is never his own (the link check
      // above). So the answer may carry the labels and the colour just saved.
      select: { ...AGENT_RESPONSE_SELECT, ...MTM_AGENT_WEB_ONLY_SELECT },
    }))
    if (!saved.ok) return mtmAgentCodeTakenResponse(saved.code)
    const agent = saved.value

    await writeMtmAudit({
      organizationId: orgId,
      agentId: agent.id,
      action: "AGENT_CREATE",
      entity: "agent",
      entityId: agent.id,
      metadataKind: "agent_create",
      newData: {
        name: agent.name,
        externalCode: agent.externalCode,
        email: agent.email,
        role: agent.role,
        canPlanOwnRoutes: agent.canPlanOwnRoutes,
        canSelfPublishRoutes: agent.canSelfPublishRoutes,
        canTakeOrders: agent.canTakeOrders,
        canUsePlanograms: agent.canUsePlanograms,
        tags: labels.tags,
        mapColor: body.mapColor ?? null,
      },
      req,
    }).catch((e) => console.warn("[MTM/agents POST] audit failed", e))

    return NextResponse.json({ success: true, data: agent }, { status: 201 })
  } catch (e: unknown) {
    const conflict = attendanceIdentityConflictResponse(e)
    if (conflict) return conflict
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to create agent" }, { status: 400 })
  }
})
