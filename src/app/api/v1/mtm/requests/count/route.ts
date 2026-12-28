import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { countWaitingAgentRequests, mayReviewAgentRequests } from "@/lib/mtm/agent-requests"

/** GET /api/v1/mtm/requests/count — the number beside «Sorğular» in the menu: requests waiting for this reader. */
export const GET = withRouteFieldRlsAuth("read", async (_req, auth) => {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  // Somebody who decides nothing has nothing waiting: a zero, not an error in the menu.
  if (!mayReviewAgentRequests(actor)) return NextResponse.json({ success: true, data: { waiting: 0 } })
  const waiting = await countWaitingAgentRequests(prisma, auth.orgId, actor)
  return NextResponse.json({ success: true, data: { waiting } }, { headers: { "Cache-Control": "no-store" } })
})
