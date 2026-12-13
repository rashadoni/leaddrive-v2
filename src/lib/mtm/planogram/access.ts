import { NextRequest, NextResponse } from "next/server"
import type { AuthResult } from "@/lib/api-auth"
import { prisma } from "@/lib/prisma"
import { getMtmSettings } from "@/lib/mtm-settings"
import { fieldScopeForActor, type MtmFieldScope } from "@/lib/mtm/field-access"
import { canManageFieldMasterData } from "@/lib/mtm/field-scope"
import { resolveMtmRouteActor, type MtmRouteActor } from "@/lib/mtm/route-permissions"
import { isValidTimezone } from "@/lib/timezone"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import type { Action } from "@/lib/permissions"

/**
 * Who works with planograms: the organization switched the section on, and the
 * person leads people in the field (administrator, manager, supervisor). A
 * field agent sees a planogram on his phone, not here.
 */
export type PlanogramContext = {
  auth: AuthResult
  orgId: string
  actor: MtmRouteActor
  scope: MtmFieldScope
  timezone: string
}

export function refuse(status: number, code: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: code, code, ...extra }, { status })
}

/** A planogram is changed by the one who made it, or by whoever runs the whole field. */
export function mayEditPlanogram(ctx: Pick<PlanogramContext, "actor" | "auth">, planogram: { createdByUserId: string | null }): boolean {
  return ctx.actor.scopedAgentIds === null || (!!ctx.auth.userId && planogram.createdByUserId === ctx.auth.userId)
}

type Handler<C> = (req: NextRequest, ctx: PlanogramContext, route: C) => Promise<Response>

export function withPlanograms<C = unknown>(action: Action, handler: Handler<C>) {
  return withRouteFieldWebRlsAuth<C>(action, async (req, auth, route) => {
    const settings = await getMtmSettings(auth.orgId)
    if (settings.planogramsEnabled !== true) return refuse(403, "MTM_PLANOGRAMS_DISABLED")
    const actor = await resolveMtmRouteActor(prisma, { organizationId: auth.orgId, userId: auth.userId, webRole: auth.role })
    if (!actor || !canManageFieldMasterData(actor)) return refuse(403, "MTM_PLANOGRAM_MANAGER_REQUIRED")
    try {
      return await handler(req, {
        auth,
        orgId: auth.orgId,
        actor,
        scope: fieldScopeForActor(actor),
        timezone: isValidTimezone(settings.timezone) ? settings.timezone : "UTC",
      }, route)
    } catch (error) {
      console.error(`[MTM/planograms ${req.method}]`, error)
      return refuse(500, "MTM_PLANOGRAM_FAILED")
    }
  })
}
