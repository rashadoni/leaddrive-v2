import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { mayEditPlanogram, refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { loadShelfProducts, planogramView } from "@/lib/mtm/planogram/catalogue"
import { checkQueue } from "@/lib/mtm/planogram/checks"
import { planogramName, planogramSection, readInput } from "@/lib/mtm/planogram/inputs"
import { percentOf } from "@/lib/mtm/planogram/shelf"
import { targetStoresWhere, type Target } from "@/lib/mtm/planogram/stores"
import { fieldScopeAgentIdWhere } from "@/lib/mtm/field-access"

/** The first screen: photos that wait, the planograms, and the packs they are drawn with. */
export const GET = withRouteFieldWebRlsAuth("read", planogramDesk(async (_req, ctx) => {
  const since = new Date(Date.now() - 30 * 86_400_000)
  const [rows, products, queue, checks] = await Promise.all([
    prisma.mtmPlanogram.findMany({
      where: { organizationId: ctx.orgId, archivedAt: null },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: {
        id: true, name: true, widthMm: true, depthMm: true, section: true, shelves: true, revision: true, publishedKey: true, publishedNumber: true, publishedAt: true, isSample: true, createdByUserId: true,
        targets: { select: { customerId: true, objectType: true, category: true } },
      },
    }) as Promise<(Parameters<typeof planogramView>[0] & { createdByUserId: string | null; targets: Target[] })[]>,
    loadShelfProducts(ctx.orgId),
    checkQueue(ctx),
    prisma.mtmPlanogramCheck.findMany({
      where: { organizationId: ctx.orgId, scored: true, checkedAt: { gte: since }, ...fieldScopeAgentIdWhere(ctx.scope) },
      orderBy: { checkedAt: "asc" },
      select: { planogramId: true, customerId: true, presentFacings: true, expectedFacings: true },
    }) as Promise<{ planogramId: string; customerId: string; presentFacings: number; expectedFacings: number }[]>,
  ])
  const byId = new Map(products.map((product) => [product.id, product]))
  const last = new Map(checks.map((check) => [`${check.planogramId}:${check.customerId}`, check]))
  const planograms = await Promise.all(rows.map(async (row) => {
    const own = [...last.values()].filter((check) => check.planogramId === row.id).map((check) => percentOf(check.presentFacings, check.expectedFacings))
    return {
      ...planogramView(row, byId),
      mayEdit: mayEditPlanogram(ctx, row),
      stores: row.targets.length ? await prisma.mtmCustomer.count({ where: targetStoresWhere(ctx.orgId, row.targets) }) : 0,
      percent: own.length ? Math.round(own.reduce((sum, value) => sum + value, 0) / own.length) : null,
    }
  }))
  return NextResponse.json({
    success: true,
    data: {
      planograms,
      products,
      queue: queue.slice(0, 3),
      waiting: queue.length,
      hasSample: rows.some((row) => row.isSample && row.publishedNumber === 0) || products.some((product) => product.isSample && !product.archivedAt),
    },
  })
}))

/** A new draft: three empty shelves, a metre wide, 30 cm high and 30 cm deep. */
export const POST = withRouteFieldWebRlsAuth("write", planogramDesk(async (req, ctx) => {
  const input = await readInput(req, z.object({ name: planogramName, section: planogramSection }).strict())
  if (!input) return refuse(400, "MTM_PLANOGRAM_INVALID")
  try {
    const created = await prisma.mtmPlanogram.create({
      data: {
        organizationId: ctx.orgId, name: input.name, section: input.section || null, widthMm: 1000, depthMm: 300, shelves: [1, 2, 3].map(() => ({ heightMm: 300, items: [] })),
        createdByUserId: ctx.auth.userId || null,
      },
      select: { id: true },
    })
    return NextResponse.json({ success: true, data: created }, { status: 201 })
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return refuse(409, "MTM_PLANOGRAM_NAME_TAKEN")
    throw error
  }
}))
