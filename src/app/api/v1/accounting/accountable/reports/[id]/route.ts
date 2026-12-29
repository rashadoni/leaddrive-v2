import { withRlsAuth } from "@/lib/with-rls"
import { reportSchema } from "@/lib/erp/accountable"
import { isReportAction, pressReport, readReport, writeReport } from "@/lib/erp/accountable-store"
import { closedFor } from "@/lib/erp/change-ban-store"
import { EXPENSE_REPORT_KIND } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** A report as it is written; `closed` — the last closed day, when its own is one (ERP card 047i). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const report = await readReport(auth.orgId, (await params).id)
  return ok({ report, closed: await closedFor(auth.orgId, { legalEntityId: report.legalEntityId, kind: EXPENSE_REPORT_KIND, date: report.date }, { userId: auth.userId, closes: rightsOf(auth).settings }), mayWrite: rightsOf(auth).money })
}))
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = reportSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: parsed.error.issues[0]?.path.join(".") ?? "" })
  return ok({ report: await writeReport(orgId, userId, parsed.data, (await params).id) })
}))
/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку». */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const body = await req.json().catch(() => null)
  if (!isReportAction(body?.action)) return refuse("INVALID", 400, { field: "action" })
  return ok({ report: await pressReport(orgId, userId, (await params).id, body.action, typeof body.key === "string" && body.key.length >= 8 ? body.key.slice(0, 80) : undefined) })
}))
