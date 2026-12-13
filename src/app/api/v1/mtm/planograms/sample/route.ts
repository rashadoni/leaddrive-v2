import { NextResponse } from "next/server"
import { refuse, withPlanograms } from "@/lib/mtm/planogram/access"
import { addSample, removeSample } from "@/lib/mtm/planogram/sample"

export const runtime = "nodejs"

export const POST = withPlanograms("write", async (_req, ctx) =>
  ctx.actor.scopedAgentIds === null
    ? NextResponse.json({ success: true, data: await addSample(ctx.orgId, ctx.auth.userId || null) }, { status: 201 })
    : refuse(403, "MTM_PLANOGRAM_NOT_YOURS"))

export const DELETE = withPlanograms("delete", async (_req, ctx) => {
  if (ctx.actor.scopedAgentIds !== null) return refuse(403, "MTM_PLANOGRAM_NOT_YOURS")
  await removeSample(ctx.orgId)
  return NextResponse.json({ success: true })
})
