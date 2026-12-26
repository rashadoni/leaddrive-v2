import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { ACT_SHEETS } from "@/lib/erp/reconciliation"
import { readReconciliation } from "@/lib/erp/reconciliation-store"
import { actSheet } from "@/lib/erp/settlement-sheets"
import { actPdf, envelopePdf } from "@/lib/erp/settlement-sheets-pdf"
import { sheetNumber } from "@/lib/erp/operations"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

type Ctx = { params: Promise<{ id: string }> }

/** «Yoxlama aktı», «Yoxlanış aktı (möhürlü və imzalı)», «Zərf» (ERP card 036, rule R-08): `?form=plain|stamped|envelope`. */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const form = ACT_SHEETS.find((one) => one === (req.nextUrl.searchParams.get("form") ?? "plain"))
  if (!form) return refuse("INVALID", 400)
  const act = await readReconciliation(auth.orgId, (await params).id)
  const sheet = await actSheet(auth.orgId, act, form === "stamped")
  const [bytes, name] = form === "envelope" ? [envelopePdf(sheet.ours, sheet.theirs), "Zərf"] : [actPdf(sheet), sheet.title]
  return new Response(Buffer.from(bytes), { headers: pdfResponseHeaders(`${name} ${sheetNumber(act.number)}.pdf`, false) })
}))
