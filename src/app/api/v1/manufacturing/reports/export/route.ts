import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { seesProductionCosts } from "@/lib/manufacturing/access"
import { answer, refuse } from "@/lib/manufacturing/http"
import { productionReport, productionSheets, reportPeriod } from "@/lib/manufacturing/reports"
import { dayIn } from "@/lib/manufacturing/settings"

/** The same report as Excel, in the reader's language. */
export const GET = withRlsAuth("manufacturing", "export", (req, { orgId, role }) => answer(async () => {
  const params = new URL(req.url).searchParams
  const settings = (await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))?.settings
  const today = dayIn(settings, new Date())
  const period = reportPeriod(params, today)
  if (!period) return refuse("INVALID", 400)
  const report = await productionReport(orgId, period, { today, costs: seesProductionCosts(role), dayIn: (at) => dayIn(settings, at) })
  const lang = params.get("lang")
  const buffer = await buildXlsxWorkbook(productionSheets(report, lang === "ru" || lang === "en" ? lang : "az")).xlsx.writeBuffer()
  return new Response(Buffer.from(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDispositionAttachment(`production-${period.from}_${period.to}.xlsx`),
      "Cache-Control": "private, no-store",
    },
  })
}))
