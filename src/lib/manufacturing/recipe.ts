import { z } from "zod"

/**
 * What one piece is made of and by which stages (docs/module-plans/manufacturing.md).
 * Pure: the server, the recipe editor and the order card count with these functions.
 * Quantities and minutes are per ONE piece; an order multiplies them once, when it is made.
 */

export const MAX_ORDER_QUANTITY = 100_000

const text = (max: number) => z.string().trim().min(1).max(max)

export const recipeMaterialSchema = z.strictObject({
  name: text(200),
  productId: z.string().min(1).max(64).nullish().transform((value) => value ?? null),
  /** The columns keep four digits: less than that is nothing. */
  quantity: z.number().finite().min(0.0001).max(1_000_000),
  unit: z.string().trim().max(20).nullish().transform((value) => value || null),
  /** Cut away on the way: 5 means buy 5 % more than goes into the piece. */
  wastePct: z.number().finite().min(0).max(100).default(0),
  /** Purchase price of one unit; null — nobody knows it yet. */
  unitCost: z.number().finite().min(0).max(1_000_000_000).nullish().transform((value) => value ?? null),
})

export const recipeStageSchema = z.strictObject({
  name: text(120),
  minutes: z.number().int().min(0).max(10_080),
  assigneeId: z.string().min(1).max(64).nullish().transform((value) => value ?? null),
})

/** A recipe without stages has nothing to start and nothing to finish. */
export const recipeSchema = z.strictObject({
  materials: z.array(recipeMaterialSchema).max(200),
  stages: z.array(recipeStageSchema).min(1).max(40),
})

export type RecipeMaterial = z.infer<typeof recipeMaterialSchema>
export type RecipeStage = z.infer<typeof recipeStageSchema>
export type Recipe = z.infer<typeof recipeSchema>

/** What the database holds, read defensively: a row nobody can parse is an empty list, not a crash. */
export function readRecipe(version: { materials: unknown; stages: unknown } | null | undefined): Recipe {
  const materials = z.array(recipeMaterialSchema).safeParse(version?.materials)
  const stages = z.array(recipeStageSchema).safeParse(version?.stages)
  return { materials: materials.success ? materials.data : [], stages: stages.success ? stages.data : [] }
}

/** Quantities keep four digits, as the columns do. */
export const round4 = (value: number) => Math.round((value + Number.EPSILON) * 10_000) / 10_000
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** How much has to be there, waste included. */
export function withWaste(quantity: number, wastePct: number): number {
  return round4(quantity * (1 + wastePct / 100))
}

export function materialLineCost(line: { quantity: number; wastePct: number; unitCost: number | null }): number | null {
  return line.unitCost === null ? null : round2(withWaste(line.quantity, line.wastePct) * line.unitCost)
}

export interface Cost {
  materials: number
  /** Materials nobody gave a price: the total is then a floor, not a figure. */
  unpriced: number
  minutes: number
  /** Null while the organization has no hourly rate. */
  work: number | null
  total: number | null
}

/** Planned cost. `total` exists only when every part of it is known. */
export function costOf(input: {
  materials: readonly { quantity: number; wastePct: number; unitCost: number | null }[]
  minutes: number
  hourlyRate: number | null
}): Cost {
  let materials = 0
  let unpriced = 0
  for (const line of input.materials) {
    const cost = materialLineCost(line)
    if (cost === null) unpriced += 1
    else materials += cost
  }
  materials = round2(materials)
  const work = input.hourlyRate === null ? null : workCost(input.minutes, input.hourlyRate)
  return { materials, unpriced, minutes: input.minutes, work, total: work === null || unpriced > 0 ? null : round2(materials + work) }
}

export function workCost(minutes: number, hourlyRate: number): number {
  return round2((minutes / 60) * hourlyRate)
}

/** Profit of an order at its price; null while any part is unknown. */
export function profitOf(revenue: number | null, cost: Cost): { amount: number; pct: number } | null {
  if (revenue === null || revenue <= 0 || cost.total === null) return null
  const amount = round2(revenue - cost.total)
  return { amount, pct: Math.round((amount / revenue) * 100) }
}

/** Two recipes say the same — a version that changes nothing is not a version. */
export function sameRecipe(a: Recipe, b: Recipe): boolean {
  return JSON.stringify([a.materials, a.stages]) === JSON.stringify([b.materials, b.stages])
}
