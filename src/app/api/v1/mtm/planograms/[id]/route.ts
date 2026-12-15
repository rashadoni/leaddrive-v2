import type { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { mayEditPlanogram, refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { loadShelfProducts, planogramView } from "@/lib/mtm/planogram/catalogue"
import { DraftInput, readInput } from "@/lib/mtm/planogram/inputs"
import { archivePlanogram } from "@/lib/mtm/planogram/publish"
import { DRAFT_MAY_HAVE, layoutProblem, readShelves, sizesFrom } from "@/lib/mtm/planogram/shelf"
import { targetStoresWhere } from "@/lib/mtm/planogram/stores"

type Route = { params: Promise<{ id: string }> }

export const GET = withRouteFieldWebRlsAuth<Route>("read", planogramDesk<Route>(async (_req, ctx, { params }) => {
  const { id } = await params
  const [row, products] = await Promise.all([
    prisma.mtmPlanogram.findFirst({
      where: { id, organizationId: ctx.orgId, archivedAt: null },
      include: { targets: { select: { customerId: true, objectType: true, category: true } } },
    }),
    loadShelfProducts(ctx.orgId),
  ])
  if (!row) return refuse(404, "MTM_PLANOGRAM_NOT_FOUND")
  return NextResponse.json({
    success: true,
    data: {
      planogram: {
        ...planogramView(row, new Map(products.map((product) => [product.id, product]))),
        mayEdit: mayEditPlanogram(ctx, row),
        stores: row.targets.length ? await prisma.mtmCustomer.count({ where: targetStoresWhere(ctx.orgId, row.targets) }) : 0,
      },
      products,
    },
  })
}))

/** Saves the draft. `revision` is the one the screen started from: a newer one means somebody else saved. */
export const PUT = withRouteFieldWebRlsAuth<Route>("write", planogramDesk<Route>(async (req, ctx, { params }) => {
  const { id } = await params
  const input = await readInput(req, DraftInput)
  if (!input) return refuse(400, "MTM_PLANOGRAM_INVALID")
  const row = await prisma.mtmPlanogram.findFirst({
    where: { id, organizationId: ctx.orgId, archivedAt: null },
    select: { id: true, name: true, widthMm: true, depthMm: true, section: true, shelves: true, revision: true, createdByUserId: true, productId: true, publishedKey: true, publishedNumber: true, publishedAt: true, isSample: true },
  })
  if (!row) return refuse(404, "MTM_PLANOGRAM_NOT_FOUND")
  if (!mayEditPlanogram(ctx, row)) return refuse(403, "MTM_PLANOGRAM_NOT_YOURS")
  const products = await loadShelfProducts(ctx.orgId)
  const widthMm = input.widthMm ?? row.widthMm
  const depthMm = input.depthMm === undefined ? row.depthMm : input.depthMm
  const section = input.section === undefined ? row.section : input.section || null
  const shelves = input.shelves ?? readShelves(row.shelves)
  if (input.shelves || input.widthMm) {
    // A draft may be too full (a product grew since); publishing is what refuses that.
    const problem = layoutProblem(widthMm, shelves, sizesFrom(products), false, depthMm)
    if (problem && !DRAFT_MAY_HAVE.includes(problem.code)) return refuse(422, "MTM_PLANOGRAM_LAYOUT", { problem })
  }
  try {
    const saved = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const changed = await tx.mtmPlanogram.updateMany({
        where: { id, organizationId: ctx.orgId, revision: input.revision, archivedAt: null },
        data: {
          revision: { increment: 1 }, widthMm, depthMm, section,
          ...(input.shelves ? { shelves: shelves as unknown as Prisma.InputJsonValue } : {}),
          ...(input.name ? { name: input.name } : {}),
        },
      })
      // The phone lists it by name: a rename is not a new version.
      if (changed.count && input.name && input.name !== row.name && row.productId) {
        await tx.mtmProduct.updateMany({ where: { id: row.productId, organizationId: ctx.orgId }, data: { name: input.name } })
      }
      return changed.count > 0
    })
    if (!saved) return refuse(409, "MTM_PLANOGRAM_STALE")
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return refuse(409, "MTM_PLANOGRAM_NAME_TAKEN")
    throw error
  }
  const view = planogramView({ ...row, name: input.name ?? row.name, widthMm, depthMm, section, shelves, revision: input.revision + 1 }, new Map(products.map((product) => [product.id, product])))
  return NextResponse.json({ success: true, data: { revision: view.revision, changed: view.changed, name: view.name } })
}))

export const DELETE = withRouteFieldWebRlsAuth<Route>("delete", planogramDesk<Route>(async (req, ctx, { params }) => {
  const { id } = await params
  const row = await prisma.mtmPlanogram.findFirst({
    where: { id, organizationId: ctx.orgId, archivedAt: null },
    select: { id: true, name: true, createdByUserId: true, productId: true, publishedNumber: true },
  })
  if (!row) return refuse(404, "MTM_PLANOGRAM_NOT_FOUND")
  if (!mayEditPlanogram(ctx, row)) return refuse(403, "MTM_PLANOGRAM_NOT_YOURS")
  await archivePlanogram(ctx, row)
  await writeMtmAudit({
    organizationId: ctx.orgId, agentId: ctx.actor.agentId, action: "PLANOGRAM_DELETE", entity: "planogram", entityId: id,
    metadataKind: "planogram_delete", oldData: { name: row.name, version: row.publishedNumber }, req,
  }).catch((error) => console.warn("[MTM/planograms] audit failed", error))
  return NextResponse.json({ success: true })
}))
