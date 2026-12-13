import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { productionReport, reportPeriod } from "@/lib/manufacturing/reports"
import { dayIn } from "@/lib/manufacturing/settings"

export const GET = withRlsAuth("manufacturing", "read", (req, { orgId, role }) => answer(async () => {
  const settings = (await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))?.settings
  const today = dayIn(settings, new Date())
  const period = reportPeriod(new URL(req.url).searchParams, today)
  if (!period) return refuse("INVALID", 400)
  return ok(await productionReport(orgId, period, { today, costs: seesProductionCosts(role), dayIn: (at) => dayIn(settings, at) }))
}))
