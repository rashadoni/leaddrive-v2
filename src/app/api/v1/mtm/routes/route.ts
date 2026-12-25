import type { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { createMtmRouteAnswer, routeForbidden, routeInclude } from "@/lib/mtm/create-route"
import { isAgentInRouteScope, resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { MTM_SETTING_DEFAULTS } from "@/lib/mtm-settings"
import { coerceMtmBooleanSetting } from "@/lib/mtm/setting-values"
import { addDateKeyDays, isDateKey } from "@/lib/mtm/mobile-week"

export const GET = withRouteFieldRlsAuth("read", async (req, auth) => {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor) return routeForbidden()

  const { searchParams } = new URL(req.url)
  const agentId = searchParams.get("agentId") || ""
  const date = searchParams.get("date") || ""
  const start = searchParams.get("start") || ""
  const endExclusive = searchParams.get("endExclusive") || ""
  const status = searchParams.get("status") || ""
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"))
  const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "50")))

  if ((start || endExclusive) && (!isDateKey(start) || !isDateKey(endExclusive) || endExclusive <= start)) {
    return NextResponse.json({ error: "Invalid route date range", code: "MTM_ROUTE_RANGE_INVALID" }, { status: 400 })
  }
  if (date && (!isDateKey(date) || start || endExclusive)) {
    return NextResponse.json({ error: "Invalid route date filter", code: "MTM_ROUTE_DATE_INVALID" }, { status: 400 })
  }
  if (start && endExclusive > addDateKeyDays(start, 367)) {
    return NextResponse.json({ error: "Route range may not exceed 367 days", code: "MTM_ROUTE_RANGE_TOO_LARGE" }, { status: 400 })
  }

  if (agentId && !isAgentInRouteScope(actor, agentId)) return routeForbidden()

  try {
    const where: Prisma.MtmRouteWhereInput = { organizationId: auth.orgId, deletedAt: null }
    if (actor.scopedAgentIds !== null) {
      where.OR = [
        { agentId: { in: [...actor.scopedAgentIds] } },
        { assignments: { some: { agentId: { in: [...actor.scopedAgentIds] }, removedAt: null } } },
      ]
    }
    if (agentId) {
      where.AND = [{
        OR: [
          { agentId },
          { assignments: { some: { agentId, removedAt: null } } },
        ],
      }]
    }
    if (status) where.status = status as Prisma.EnumMtmRouteStatusFilter
    if (date) {
      where.date = { gte: new Date(`${date}T00:00:00.000Z`), lt: new Date(`${addDateKeyDays(date, 1)}T00:00:00.000Z`) }
    } else if (start) {
      where.date = {
        gte: new Date(`${start}T00:00:00.000Z`),
        lt: new Date(`${endExclusive}T00:00:00.000Z`),
      }
    }

    const [routes, total, customerRequestSetting] = await Promise.all([
      prisma.mtmRoute.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        include: routeInclude,
      }),
      prisma.mtmRoute.count({ where }),
      // "What an agent may do": the organization can switch the request for a
      // new organization off. Absent row = the default, which is on.
      actor.role === "AGENT"
        ? prisma.mtmSetting.findUnique({
            where: { organizationId_key: { organizationId: auth.orgId, key: "agentCustomerCreateRequests" } },
            select: { value: true },
          })
        : Promise.resolve(null),
    ])

    return NextResponse.json({
      success: true,
      data: {
        routes,
        total,
        page,
        limit,
        capabilities: {
          canCreateRoute: actor.role !== "AGENT" || actor.canPlanOwnRoutes !== false,
          // The agent's own card decides (canPublishMtmRoute); there is no
          // organization-wide switch above it any more.
          canPublish: actor.role !== "AGENT" || (
            actor.canPlanOwnRoutes !== false
            && actor.canSelfPublishRoutes === true
          ),
          canReview: actor.role === "ADMIN" || actor.role === "MANAGER" || actor.role === "SUPERVISOR",
          canRequestCustomer: actor.agentId !== null && (
            actor.role !== "AGENT"
            || coerceMtmBooleanSetting(customerRequestSetting?.value, MTM_SETTING_DEFAULTS.agentCustomerCreateRequests)
          ),
          actorAgentId: actor.agentId,
        },
      },
    })
  } catch (error) {
    console.error("[MTM/routes GET]", error)
    return NextResponse.json({ error: "Failed to load routes" }, { status: 500 })
  }
})

export const POST = withRouteFieldRlsAuth("write", (req, auth) => createMtmRouteAnswer(auth, () => req.json(), req))
