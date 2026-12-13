import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { OrderRefusal } from "@/lib/manufacturing/orders"
import { workshopPeople } from "@/lib/manufacturing/people"
import { readRecipe, sameRecipe } from "@/lib/manufacturing/recipe"
import { recipeColumns, versionCreateSchema } from "@/lib/manufacturing/specs"

type Ctx = { params: Promise<{ id: string }> }

/**
 * A new version of the recipe, with the reason. Orders already made keep the
 * version they were made with — they hold their own copy of the lines.
 */
export const POST = withRlsAuth("manufacturing", "write", (req, { orgId, userId, role }, { params }: Ctx) => answer(async () => {
  const { id } = await params
  const parsed = versionCreateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { basedOn, reason } = parsed.data
  let { recipe } = parsed.data
  const people = new Set((await workshopPeople(orgId)).map((person) => person.id))
  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT 1 FROM "production_specs" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
    const spec = await tx.productionSpec.findFirst({ where: { id, organizationId: orgId } })
    if (!spec) throw new OrderRefusal("NOT_FOUND", 404)
    if (spec.version !== basedOn) throw new OrderRefusal("STALE")
    const previous = readRecipe(await tx.productionSpecVersion.findUnique({ where: { specId_version: { specId: id, version: spec.version } } }))
    // Whoever does not see prices sends none; theirs must not wipe the ones already written.
    if (!seesProductionCosts(role)) {
      const prices = new Map(previous.materials.map((material) => [material.name, material.unitCost]))
      recipe = { ...recipe, materials: recipe.materials.map((material) => ({ ...material, unitCost: prices.get(material.name) ?? null })) }
    }
    // A stage may keep a person who has left; it is not given to one anew.
    const known = new Set([...people, ...previous.stages.map((stage) => stage.assigneeId)])
    if (recipe.stages.some((stage) => stage.assigneeId && !known.has(stage.assigneeId))) throw new OrderRefusal("PERSON_NOT_HERE", 400)
    if (sameRecipe(previous, recipe)) throw new OrderRefusal("NO_CHANGE")
    const version = spec.version + 1
    await tx.productionSpecVersion.create({ data: { organizationId: orgId, specId: id, version, reason, ...recipeColumns(recipe), createdById: userId } })
    await tx.productionSpec.update({ where: { id }, data: { version } })
    return { version, name: spec.name }
  })
  logAudit(orgId, "update", "production_spec", id, result.name, { oldValue: { version: basedOn }, newValue: { version: result.version, reason }, userId })
  return ok({ version: result.version }, 201)
}))
