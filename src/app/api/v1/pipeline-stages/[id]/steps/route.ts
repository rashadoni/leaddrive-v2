import { randomBytes } from "node:crypto"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { loadOwnFields } from "@/lib/custom-fields/own-fields-store"
import { checkStageSteps, readStageSteps } from "@/lib/deals/stage-steps"

/**
 * The steps of one pipeline stage (src/lib/deals/stage-steps.ts). Written by
 * whoever edits Settings; the whole list is replaced, ids kept, so a deal's tick
 * stays with its step through a rename or a move.
 */
const bodySchema = z.object({
  steps: z.array(z.object({
    id: z.string().max(64).optional(),
    text: z.string().max(1000),
    field: z.string().max(120).nullable().optional(),
  })).max(50),
})

export const PUT = withRlsAuth("settings", "write", async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const stage = await prisma.pipelineStage.findFirst({ where: { id, organizationId: orgId }, select: { id: true } })
  if (!stage) return NextResponse.json({ error: "Stage not found" }, { status: 404 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid body" }, { status: 400 })

  const ownFields = await loadOwnFields(prisma, orgId, "deal")
  const checked = checkStageSteps(parsed.data.steps, ownFields.map((field) => field.fieldName), () => randomBytes(8).toString("hex"))
  if ("problem" in checked) return NextResponse.json({ error: "Steps are not valid", stepsProblem: checked.problem }, { status: 400 })

  const updated = await prisma.pipelineStage.update({
    where: { id },
    data: { steps: checked.steps as unknown as object[] },
    select: { id: true, steps: true },
  })
  return NextResponse.json({ success: true, data: { id: updated.id, steps: readStageSteps(updated.steps) } })
})
