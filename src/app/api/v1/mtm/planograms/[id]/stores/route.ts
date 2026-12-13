import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { refuse, withPlanograms } from "@/lib/mtm/planogram/access"
import { storeChoiceView } from "@/lib/mtm/planogram/publish"

/** «For which stores?» — the groups of the dialog and what is chosen now. */
export const GET = withPlanograms<{ params: Promise<{ id: string }> }>("read", async (_req, ctx, { params }) => {
  const { id } = await params
  const row = await prisma.mtmPlanogram.findFirst({ where: { id, organizationId: ctx.orgId, archivedAt: null }, select: { id: true } })
  if (!row) return refuse(404, "MTM_PLANOGRAM_NOT_FOUND")
  return NextResponse.json({ success: true, data: await storeChoiceView(ctx, id) })
})
