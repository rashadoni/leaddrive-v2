import { NextResponse } from "next/server"
import { refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { addSample, removeSample } from "@/lib/mtm/planogram/sample"

export const runtime = "nodejs"

export const POST = withRouteFieldWebRlsAuth("write", planogramDesk(async (_req, ctx) =>
  ctx.actor.scopedAgentIds === null
    ? NextResponse.json({ success: true, data: await addSample(ctx.orgId, ctx.auth.userId || null) }, { status: 201 })
    : refuse(403, "MTM_PLANOGRAM_NOT_YOURS")))

export const DELETE = withRouteFieldWebRlsAuth("delete", planogramDesk(async (_req, ctx) => {
  if (ctx.actor.scopedAgentIds !== null) return refuse(403, "MTM_PLANOGRAM_NOT_YOURS")
  await removeSample(ctx.orgId)
  return NextResponse.json({ success: true })
}))
