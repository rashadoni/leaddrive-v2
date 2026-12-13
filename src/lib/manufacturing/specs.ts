import { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { readRecipe, recipeSchema, type Recipe } from "@/lib/manufacturing/recipe"
import { drawingView } from "@/lib/manufacturing/orders"
import { namesOf } from "@/lib/manufacturing/people"

/** Recipes in the database. A version is written once and never edited. */

const head = {
  name: z.string().trim().min(1).max(200),
  productId: z.string().min(1).max(64).nullable(),
  unit: z.string().trim().max(20).nullable().transform((value) => value || null),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()),
}

export const specCreateSchema = z.strictObject({
  name: head.name,
  productId: head.productId.optional(),
  unit: head.unit.optional(),
  currency: head.currency.optional(),
  recipe: recipeSchema,
})

export const specPatchSchema = z.strictObject({
  name: head.name.optional(),
  productId: head.productId.optional(),
  unit: head.unit.optional(),
  archived: z.boolean().optional(),
})

export const versionCreateSchema = z.strictObject({
  /** The version the editor was opened on: somebody else's newer one is not overwritten unseen. */
  basedOn: z.number().int().positive(),
  reason: z.string().trim().min(1).max(300),
  recipe: recipeSchema,
})

type VersionRow = { version: number; reason: string | null; materials: unknown; stages: unknown; createdById: string | null; createdAt: Date }
type SpecRow = {
  id: string; name: string; productId: string | null; unit: string | null; currency: string; version: number
  drawingFile: string | null; archivedAt: Date | null; versions: VersionRow[]
}

const withoutPrices = (recipe: Recipe): Recipe => ({ ...recipe, materials: recipe.materials.map((material) => ({ ...material, unitCost: null })) })

export async function listSpecs(orgId: string, input: { archived: boolean }) {
  const specs: { id: string; name: string; productId: string | null; unit: string | null; version: number; drawingFile: string | null; archivedAt: Date | null }[] = await prisma.productionSpec.findMany({
    where: { organizationId: orgId, archivedAt: input.archived ? { not: null } : null },
    select: { id: true, name: true, productId: true, unit: true, version: true, drawingFile: true, archivedAt: true },
    orderBy: { name: "asc" },
    take: 1000,
  })
  return specs.map(({ drawingFile, archivedAt, ...spec }) => ({ ...spec, drawing: drawingView(drawingFile), archived: archivedAt !== null }))
}

export async function readSpec(orgId: string, id: string, costs: boolean) {
  const spec: SpecRow | null = await prisma.productionSpec.findFirst({
    where: { id, organizationId: orgId },
    include: { versions: { orderBy: { version: "desc" } } },
  })
  if (!spec) return null
  const current = spec.versions.find((version) => version.version === spec.version) ?? spec.versions[0]
  const recipe = readRecipe(current)
  const names = await namesOf(orgId, [...spec.versions.map((version) => version.createdById), ...recipe.stages.map((stage) => stage.assigneeId)])
  return {
    id: spec.id,
    name: spec.name,
    productId: spec.productId,
    unit: spec.unit,
    currency: spec.currency,
    version: spec.version,
    drawing: drawingView(spec.drawingFile),
    archived: spec.archivedAt !== null,
    recipe: costs ? recipe : withoutPrices(recipe),
    assignees: Object.fromEntries(recipe.stages.filter((stage) => stage.assigneeId).map((stage) => [stage.assigneeId!, names.get(stage.assigneeId!) ?? null])),
    versions: spec.versions.map((version) => ({ version: version.version, reason: version.reason, createdAt: version.createdAt, by: version.createdById ? names.get(version.createdById) ?? null : null })),
  }
}

export const recipeColumns = (recipe: Recipe) => ({
  materials: recipe.materials as unknown as Prisma.InputJsonValue,
  stages: recipe.stages as unknown as Prisma.InputJsonValue,
})
