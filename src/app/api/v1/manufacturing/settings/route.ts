import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { mayManageProduction, seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { workshopContext } from "@/lib/manufacturing/settings"

const schema = z.strictObject({ hourlyRate: z.number().finite().min(0).max(1_000_000).nullable() })

/** What an hour of work costs: one figure for the whole workshop; each order keeps the one it was made at. */
export const GET = withRlsAuth("manufacturing", "read", (_req, { orgId, role }) => answer(async () => {
  if (!seesProductionCosts(role)) return ok({ hourlyRate: null, currency: null, mayEdit: false })
  return ok({ hourlyRate: (await workshopContext(orgId)).hourlyRate, currency: await resolveOrgDefaultCurrency(orgId), mayEdit: mayManageProduction(role) })
}))

export const PUT = withRlsAuth("manufacturing", "write", (req, { orgId, userId, role }) => answer(async () => {
  if (!seesProductionCosts(role)) return refuse("FORBIDDEN", 403)
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const before = (await workshopContext(orgId)).hourlyRate
  // One key, merged in the database: another part of the settings saved at the same moment stays.
  await prisma.$executeRaw`
    UPDATE "organizations"
       SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{manufacturing}', ${JSON.stringify(parsed.data)}::jsonb, true)
     WHERE "id" = ${orgId}`
  logAudit(orgId, "update", "organization", orgId, "manufacturing: hourly rate", { oldValue: { hourlyRate: before }, newValue: parsed.data, userId })
  return ok({ hourlyRate: parsed.data.hourlyRate, currency: await resolveOrgDefaultCurrency(orgId), mayEdit: true })
}))
