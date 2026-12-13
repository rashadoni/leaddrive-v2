import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, ok } from "@/lib/manufacturing/http"
import { readRecipe } from "@/lib/manufacturing/recipe"

/**
 * Materials the organization has already named — in its recipes and in the
 * purchase prices of its catalog — so the same board is not typed five ways.
 * A price travels with its currency: there are no exchange rates.
 */
export const GET = withRlsAuth("manufacturing", "read", (_req, { orgId, role }) => answer(async () => {
  const costs = seesProductionCosts(role)
  type Suggestion = { name: string; unit: string | null; unitCost: number | null; currency: string; productId: string | null }
  const found = new Map<string, Suggestion>()
  const put = (item: Suggestion) => {
    const key = item.name.toLocaleLowerCase("az")
    if (!found.has(key)) found.set(key, costs ? item : { ...item, unitCost: null })
  }
  const versions: { materials: unknown; stages: unknown; spec: { currency: string } }[] = await prisma.productionSpecVersion.findMany({
    where: { organizationId: orgId }, orderBy: { createdAt: "desc" }, take: 200,
    select: { materials: true, stages: true, spec: { select: { currency: true } } },
  })
  for (const version of versions) {
    for (const { name, unit, unitCost, productId } of readRecipe(version).materials) put({ name, unit, unitCost, productId, currency: version.spec.currency })
  }
  const priced: { purchasePrice: unknown; currency: string; product: { id: string; name: string; unit: string | null } }[] = await prisma.productCost.findMany({
    where: { organizationId: orgId }, take: 500,
    select: { purchasePrice: true, currency: true, product: { select: { id: true, name: true, unit: true } } },
  })
  for (const { product, purchasePrice, currency } of priced) {
    put({ name: product.name, unit: product.unit, unitCost: purchasePrice === null ? null : Number(purchasePrice), currency, productId: product.id })
  }
  return ok({ materials: [...found.values()].sort((a, b) => a.name.localeCompare(b.name, "az")).slice(0, 500) })
}))
