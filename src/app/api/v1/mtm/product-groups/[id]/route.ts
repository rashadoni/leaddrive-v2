import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { canManageMtmProductGroup, resolveMtmProductAccess } from "@/lib/mtm/product-access"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"

type RouteContext = { params: Promise<{ id: string }> }

const RenameSchema = z.object({ name: z.string().trim().min(1).max(160) }).strict()

/** The group, if this user may change it; otherwise the answer that says why not. */
async function managedGroup(auth: { orgId: string; userId: string; role: string; agentId?: string | null }, id: string) {
  const access = await resolveMtmProductAccess(auth)
  if (!access) {
    return { refusal: NextResponse.json({ error: "MTM access required", code: "MTM_AGENT_ACCESS_REQUIRED" }, { status: 403 }) }
  }
  // A group outside the user's scope is answered as one that does not exist.
  if (!access.visibleIds.has(id)) {
    return { refusal: NextResponse.json({ error: "Not found", code: "MTM_PRODUCT_GROUP_NOT_FOUND" }, { status: 404 }) }
  }
  if (!canManageMtmProductGroup(access, id)) {
    return { refusal: NextResponse.json({ error: "Group is outside your scope", code: "MTM_PRODUCT_GROUP_FORBIDDEN" }, { status: 403 }) }
  }
  return { access }
}

/** PATCH /api/v1/mtm/product-groups/:id — «Adını dəyiş» (owner, 2026-12-21). */
export const PATCH = withRouteFieldRlsAuth<RouteContext>("write", async (req, auth, { params }) => {
  const { id } = await params
  const parsed = RenameSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid product group", details: parsed.error.flatten() }, { status: 400 })
  }
  const { access, refusal } = await managedGroup(auth, id)
  if (refusal) return refusal
  const before: { name: string } | null = await prisma.mtmProductGroup.findFirst({
    where: { id, organizationId: auth.orgId },
    select: { name: true },
  })
  if (!before) return NextResponse.json({ error: "Not found", code: "MTM_PRODUCT_GROUP_NOT_FOUND" }, { status: 404 })
  const { name } = parsed.data
  if (before.name === name) return NextResponse.json({ success: true, data: { id, name } })

  try {
    await prisma.mtmProductGroup.updateMany({ where: { id, organizationId: auth.orgId }, data: { name } })
  } catch (error) {
    // A name is unique among the groups that share a parent.
    if ((error as { code?: string })?.code === "P2002") {
      return NextResponse.json({ error: "A group with this name already exists here", code: "MTM_PRODUCT_GROUP_NAME_TAKEN" }, { status: 409 })
    }
    throw error
  }
  await writeMtmAudit({
    organizationId: auth.orgId,
    agentId: access.actor.agentId,
    action: "FIELD_PRODUCT_GROUP_RENAME",
    entity: "product_group",
    entityId: id,
    metadataKind: "product_group_renamed",
    oldData: { name: before.name },
    newData: { name },
    req,
  }).catch((error) => console.warn("[MTM/product-groups PATCH] audit failed", error))
  return NextResponse.json({ success: true, data: { id, name } })
})

/**
 * DELETE /api/v1/mtm/product-groups/:id — «Sil» on a group (owner, 2026-12-21:
 * «как изменить название либо удалить группу?»).
 *
 * Only an empty group goes: one with presentations or subgroups is refused with
 * how many, so nothing leaves an agent's phone along with it by surprise.
 * Presentations deleted earlier keep their rows — the visit history names them
 * and their group — so a group that has any is switched off instead of erased:
 * gone from every list, its name freed by the moment it was deleted.
 */
export const DELETE = withRouteFieldRlsAuth<RouteContext>("delete", async (req, auth, { params }) => {
  const { id } = await params
  const { access, refusal } = await managedGroup(auth, id)
  if (refusal) return refusal

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // A presentation or a subgroup being added right now waits for this answer.
    const [group] = await tx.$queryRaw<Array<{ name: string }>>`
      SELECT "name" FROM "mtm_product_groups"
      WHERE "id" = ${id} AND "organizationId" = ${auth.orgId} AND "isActive" FOR UPDATE`
    if (!group) return null
    const [products, subgroups, kept] = [
      await tx.mtmProduct.count({ where: { organizationId: auth.orgId, groupId: id, deletedAt: null } }),
      await tx.mtmProductGroup.count({ where: { organizationId: auth.orgId, parentId: id } }),
      await tx.mtmProduct.count({ where: { organizationId: auth.orgId, groupId: id, deletedAt: { not: null } } }),
    ]
    if (products || subgroups) return { name: group.name, products, subgroups }
    if (kept) {
      const moment = new Date().toISOString().slice(0, 19).replace("T", " ")
      await tx.mtmProductGroup.updateMany({
        where: { id, organizationId: auth.orgId },
        data: { isActive: false, parentId: null, name: `${group.name.slice(0, 135)} · ${moment}` },
      })
    } else {
      await tx.mtmProductGroup.deleteMany({ where: { id, organizationId: auth.orgId } })
    }
    return { name: group.name, products, subgroups }
  })
  if (!result) return NextResponse.json({ error: "Not found", code: "MTM_PRODUCT_GROUP_NOT_FOUND" }, { status: 404 })
  if (result.products || result.subgroups) {
    return NextResponse.json({
      error: "The group is not empty",
      code: "MTM_PRODUCT_GROUP_NOT_EMPTY",
      products: result.products,
      subgroups: result.subgroups,
    }, { status: 409 })
  }
  await writeMtmAudit({
    organizationId: auth.orgId,
    agentId: access.actor.agentId,
    action: "FIELD_PRODUCT_GROUP_DELETE",
    entity: "product_group",
    entityId: id,
    metadataKind: "product_group_deleted",
    oldData: { name: result.name },
    newData: { name: result.name },
    req,
  }).catch((error) => console.warn("[MTM/product-groups DELETE] audit failed", error))
  return NextResponse.json({ success: true, data: { id, name: result.name } })
})
