import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { workshopPeople } from "@/lib/manufacturing/people"
import { listSpecs, recipeColumns, specCreateSchema } from "@/lib/manufacturing/specs"

/** What the organization makes and of what (docs/module-plans/manufacturing.md). */
export const GET = withRlsAuth("manufacturing", "read", (req, { orgId }) => answer(async () =>
  ok({ specs: await listSpecs(orgId, { archived: new URL(req.url).searchParams.get("archived") === "1" }) })))

export const POST = withRlsAuth("manufacturing", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = specCreateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { recipe, ...input } = parsed.data
  const product = input.productId
    ? await prisma.product.findFirst({ where: { id: input.productId, organizationId: orgId }, select: { unit: true } })
    : null
  if (input.productId && !product) return refuse("PRODUCT_NOT_FOUND", 400)
  const people = new Set((await workshopPeople(orgId)).map((person) => person.id))
  if (recipe.stages.some((stage) => stage.assigneeId && !people.has(stage.assigneeId))) return refuse("PERSON_NOT_HERE", 400)
  const currency = input.currency ?? await resolveOrgDefaultCurrency(orgId)
  const spec = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const created = await tx.productionSpec.create({
      data: {
        organizationId: orgId, name: input.name, productId: input.productId ?? null,
        unit: input.unit ?? product?.unit ?? null, currency, createdById: userId,
      },
    })
    await tx.productionSpecVersion.create({ data: { organizationId: orgId, specId: created.id, version: 1, ...recipeColumns(recipe), createdById: userId } })
    return created
  })
  logAudit(orgId, "create", "production_spec", spec.id, spec.name, { newValue: { materials: recipe.materials.length, stages: recipe.stages.length }, userId })
  return ok({ id: spec.id }, 201)
}))
