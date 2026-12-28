import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import type { AuthResult } from "@/lib/api-auth"
import { prisma } from "@/lib/prisma"
import { getMtmSettings, type MtmSettingsShape } from "@/lib/mtm-settings"
import { activeFieldAssignmentWindow, canManageFieldMasterData } from "@/lib/mtm/field-scope"
import { fieldScopeForActor, type MtmFieldScope } from "@/lib/mtm/field-access"
import { resolveMtmRouteActor, type MtmRouteActor } from "@/lib/mtm/route-permissions"
import { isValidTimezone } from "@/lib/timezone"
import { MERCH_SETTING, coerceMerchLevel, type MerchLevel, type MerchPart } from "@/lib/mtm/merch/model"

export type MerchContext = { auth: AuthResult; orgId: string; actor: MtmRouteActor; scope: MtmFieldScope; timezone: string; levels: Record<MerchPart, MerchLevel> }

export const refuse = (status: number, code: string) => NextResponse.json({ error: code, code }, { status })

export const merchLevels = (settings: Pick<MtmSettingsShape, "merchStock" | "merchStands" | "merchVinyl">): Record<MerchPart, MerchLevel> => ({
  stock: coerceMerchLevel(settings[MERCH_SETTING.stock]),
  stands: coerceMerchLevel(settings[MERCH_SETTING.stands]),
  vinyl: coerceMerchLevel(settings[MERCH_SETTING.vinyl]),
})

/** The list of products and what is checked are the whole company's: a team's manager reads them. */
export const runsWholeField = (ctx: Pick<MerchContext, "actor">) => ctx.actor.scopedAgentIds === null

/** The pharmacies this person answers for: everything, or those his agents are tied to. */
export function customersInReach(ctx: Pick<MerchContext, "scope">, now = new Date()): Prisma.MtmCustomerWhereInput {
  return ctx.scope.kind === "agents" ? { agentAssignments: { some: { agentId: { in: ctx.scope.agentIds }, ...activeFieldAssignmentWindow(now) } } } : {}
}

type Handler<C> = (req: NextRequest, ctx: MerchContext, route: C) => Promise<Response>

/** The section's own gate, inside `withRouteFieldWebRlsAuth` (which every route names itself). */
export function merchDesk<C = unknown>(handler: Handler<C>) {
  return async (req: NextRequest, auth: AuthResult, route: C): Promise<Response> => {
    const settings = await getMtmSettings(auth.orgId)
    if (settings.merchandisingEnabled !== true) return refuse(403, "MTM_MERCH_DISABLED")
    const actor = await resolveMtmRouteActor(prisma, { organizationId: auth.orgId, userId: auth.userId, webRole: auth.role })
    if (!actor || !canManageFieldMasterData(actor)) return refuse(403, "MTM_MERCH_MANAGER_REQUIRED")
    try {
      return await handler(req, {
        auth, orgId: auth.orgId, actor, scope: fieldScopeForActor(actor), levels: merchLevels(settings),
        timezone: isValidTimezone(settings.timezone) ? settings.timezone : "UTC",
      }, route)
    } catch (error) {
      console.error(`[MTM/merch ${req.method}]`, error)
      return refuse(500, "MTM_MERCH_FAILED")
    }
  }
}
