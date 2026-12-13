import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { SHELF_PRODUCT_SELECT } from "@/lib/mtm/planogram/catalogue"
import { ProductInput, readInput } from "@/lib/mtm/planogram/inputs"

export const POST = withRouteFieldWebRlsAuth("write", planogramDesk(async (req, ctx) => {
  const input = await readInput(req, ProductInput)
  if (!input) return refuse(400, "MTM_SHELF_PRODUCT_INVALID")
  if (input.imageId && !(await prisma.mtmShelfImage.count({ where: { id: input.imageId, organizationId: ctx.orgId } }))) return refuse(400, "MTM_SHELF_PRODUCT_INVALID")
  try {
    const product = await prisma.mtmShelfProduct.create({
      data: {
        organizationId: ctx.orgId, name: input.name, category: input.category || null, ...(input.brand === undefined ? {} : { brand: input.brand || null }), ...(input.isKey === undefined ? {} : { isKey: input.isKey }), barcode: input.barcode || null,
        widthMm: input.widthMm, heightMm: input.heightMm, ...(input.depthMm === undefined ? {} : { depthMm: input.depthMm }), imageId: input.imageId || null, createdByUserId: ctx.auth.userId || null,
      },
      select: SHELF_PRODUCT_SELECT,
    })
    return NextResponse.json({ success: true, data: product }, { status: 201 })
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return refuse(409, "MTM_SHELF_PRODUCT_NAME_TAKEN")
    throw error
  }
}))
