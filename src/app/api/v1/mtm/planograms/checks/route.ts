import { NextResponse } from "next/server"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { checkQueue, saveCheck } from "@/lib/mtm/planogram/checks"
import { CheckSaveInput, readInput } from "@/lib/mtm/planogram/inputs"

export const GET = withRouteFieldWebRlsAuth("read", planogramDesk(async (_req, ctx) => {
  const queue = await checkQueue(ctx)
  return NextResponse.json({ success: true, data: { queue: queue.slice(0, 200).map(({ agentMarks: _marks, ...item }) => item), waiting: queue.length } })
}))

const REFUSALS = { NOT_WAITING: 409, MARKS_INVALID: 400, FRAME_INVALID: 400, PHOTO_INVALID: 409, NOTHING_TO_FIX: 400 } as const

export const POST = withRouteFieldWebRlsAuth("write", planogramDesk(async (req, ctx) => {
  const input = await readInput(req, CheckSaveInput)
  if (!input) return refuse(400, "MTM_PLANOGRAM_CHECK_INVALID")
  const result = await saveCheck(ctx, { ...input, frame: input.frame ?? null, share: input.share ?? null, reasons: input.reasons ?? [], note: input.note ?? null })
  if (!result.ok) return refuse(REFUSALS[result.code], `MTM_PLANOGRAM_CHECK_${result.code}`)
  if (!result.repeated) {
    await writeMtmAudit({
      organizationId: ctx.orgId, agentId: ctx.actor.agentId, action: "PLANOGRAM_CHECK", entity: "planogram", entityId: input.planogramId,
      metadataKind: "planogram_check", newData: { checkId: result.id, action: input.action, percent: result.percent, customerId: input.customerId, visitId: input.visitId }, req,
    }).catch((error) => console.warn("[MTM/planograms] audit failed", error))
  }
  return NextResponse.json({ success: true, data: { id: result.id, percent: result.percent, taskId: result.taskId } }, { status: result.repeated ? 200 : 201 })
}))
