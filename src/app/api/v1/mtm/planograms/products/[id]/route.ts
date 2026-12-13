import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { SHELF_PRODUCT_SELECT } from "@/lib/mtm/planogram/catalogue"
import { ProductInput, readInput } from "@/lib/mtm/planogram/inputs"
import { productIds, readShelves } from "@/lib/mtm/planogram/shelf"

type Route = { params: Promise<{ id: string }> }

/** A published planogram keeps the product as it was; drafts take the new size and picture. */
export const PUT = withRouteFieldWebRlsAuth<Route>("write", planogramDesk<Route>(async (req, ctx, { params }) => {
  const { id } = await params
  const input = await readInput(req, ProductInput)
  if (!input) return refuse(400, "MTM_SHELF_PRODUCT_INVALID")
  if (input.imageId && !(await prisma.mtmShelfImage.count({ where: { id: input.imageId, organizationId: ctx.orgId } }))) return refuse(400, "MTM_SHELF_PRODUCT_INVALID")
  try {
    const changed = await prisma.mtmShelfProduct.updateMany({
      where: { id, organizationId: ctx.orgId, archivedAt: null },
      data: { name: input.name, category: input.category || null, ...(input.brand === undefined ? {} : { brand: input.brand || null }), ...(input.isKey === undefined ? {} : { isKey: input.isKey }), barcode: input.barcode || null, widthMm: input.widthMm, heightMm: input.heightMm, ...(input.depthMm === undefined ? {} : { depthMm: input.depthMm }), imageId: input.imageId || null },
    })
    if (!changed.count) return refuse(404, "MTM_SHELF_PRODUCT_NOT_FOUND")
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return refuse(409, "MTM_SHELF_PRODUCT_NAME_TAKEN")
    throw error
  }
  return NextResponse.json({ success: true, data: await prisma.mtmShelfProduct.findFirst({ where: { id, organizationId: ctx.orgId }, select: SHELF_PRODUCT_SELECT }) })
}))

export const DELETE = withRouteFieldWebRlsAuth<Route>("delete", planogramDesk<Route>(async (_req, ctx, { params }) => {
  const { id } = await params
  const planograms: { name: string; shelves: unknown }[] = await prisma.mtmPlanogram.findMany({
    where: { organizationId: ctx.orgId, archivedAt: null },
    select: { name: true, shelves: true },
  })
  const holding = planograms.filter((row) => productIds(readShelves(row.shelves)).includes(id)).map((row) => row.name)
  if (holding.length) return refuse(409, "MTM_SHELF_PRODUCT_IN_USE", { planograms: holding })
  const changed = await prisma.mtmShelfProduct.updateMany({ where: { id, organizationId: ctx.orgId, archivedAt: null }, data: { archivedAt: new Date() } })
  return changed.count ? NextResponse.json({ success: true }) : refuse(404, "MTM_SHELF_PRODUCT_NOT_FOUND")
}))
