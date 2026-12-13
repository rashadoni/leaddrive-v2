import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { hourlyRateIn, workshopContext } from "@/lib/manufacturing/settings"
import { readSpec, specPatchSchema } from "@/lib/manufacturing/specs"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("manufacturing", "read", (_req, { orgId, role }, { params }: Ctx) => answer(async () => {
  const costs = seesProductionCosts(role)
  const [spec, context] = await Promise.all([readSpec(orgId, (await params).id, costs), workshopContext(orgId)])
  return spec ? ok({ spec, hourlyRate: costs ? await hourlyRateIn(orgId, context.hourlyRate, spec.currency) : null }) : refuse("NOT_FOUND", 404)
}))

/** The name, the catalog product, the unit, the archive. Materials and stages change only as a new version. */
export const PATCH = withRlsAuth("manufacturing", "write", (req, { orgId, userId }, { params }: Ctx) => answer(async () => {
  const { id } = await params
  const parsed = specPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { archived, ...fields } = parsed.data
  if (fields.productId) {
    const product = await prisma.product.findFirst({ where: { id: fields.productId, organizationId: orgId }, select: { id: true } })
    if (!product) return refuse("PRODUCT_NOT_FOUND", 400)
  }
  const before = await prisma.productionSpec.findFirst({ where: { id, organizationId: orgId }, select: { name: true, productId: true, unit: true, archivedAt: true } })
  if (!before) return refuse("NOT_FOUND", 404)
  await prisma.productionSpec.updateMany({
    where: { id, organizationId: orgId },
    data: { ...fields, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) },
  })
  logAudit(orgId, "update", "production_spec", id, fields.name ?? before.name, { oldValue: before, newValue: parsed.data, userId })
  return ok({ id })
}))
