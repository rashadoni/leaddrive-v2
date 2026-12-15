import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { storeChoiceView } from "@/lib/mtm/planogram/publish"

type Route = { params: Promise<{ id: string }> }

/** «For which stores?» — the groups of the dialog and what is chosen now. */
export const GET = withRouteFieldWebRlsAuth<Route>("read", planogramDesk<Route>(async (_req, ctx, { params }) => {
  const { id } = await params
  const row = await prisma.mtmPlanogram.findFirst({ where: { id, organizationId: ctx.orgId, archivedAt: null }, select: { id: true } })
  if (!row) return refuse(404, "MTM_PLANOGRAM_NOT_FOUND")
  return NextResponse.json({ success: true, data: await storeChoiceView(ctx, id) })
}))
