import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { mayEditPlanogram, refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { ChoiceInput, readInput } from "@/lib/mtm/planogram/inputs"
import { publishPlanogram } from "@/lib/mtm/planogram/publish"
import { z } from "zod"

type Route = { params: Promise<{ id: string }> }

export const runtime = "nodejs"

const PublishInput = ChoiceInput.extend({ revision: z.number().int().min(1) }).strict()
const REFUSALS = {
  STALE: [409, "MTM_PLANOGRAM_STALE"],
  LAYOUT: [422, "MTM_PLANOGRAM_LAYOUT"],
  NO_STORES: [422, "MTM_PLANOGRAM_NO_STORES"],
  STORE_OUT_OF_REACH: [403, "MTM_PLANOGRAM_STORE_OUT_OF_REACH"],
} as const

export const POST = withRouteFieldWebRlsAuth<Route>("write", planogramDesk<Route>(async (req, ctx, { params }) => {
  const { id } = await params
  const input = await readInput(req, PublishInput)
  if (!input) return refuse(400, "MTM_PLANOGRAM_INVALID")
  const row = await prisma.mtmPlanogram.findFirst({ where: { id, organizationId: ctx.orgId, archivedAt: null }, select: { name: true, createdByUserId: true } })
  if (!row) return refuse(404, "MTM_PLANOGRAM_NOT_FOUND")
  if (!mayEditPlanogram(ctx, row)) return refuse(403, "MTM_PLANOGRAM_NOT_YOURS")
  const result = await publishPlanogram(ctx, { planogramId: id, revision: input.revision, choice: { groups: input.groups, storeIds: input.storeIds } })
  if (!result.ok) {
    const [status, code] = REFUSALS[result.code]
    return refuse(status, code, result.problem ? { problem: result.problem } : {})
  }
  await writeMtmAudit({
    organizationId: ctx.orgId, agentId: ctx.actor.agentId, action: "PLANOGRAM_PUBLISH", entity: "planogram", entityId: id,
    metadataKind: "planogram_publish", newData: { name: row.name, version: result.number, newVersion: result.newVersion, ...result.audience }, req,
  }).catch((error) => console.warn("[MTM/planograms] audit failed", error))
  return NextResponse.json({ success: true, data: { number: result.number, newVersion: result.newVersion, ...result.audience } })
}))
