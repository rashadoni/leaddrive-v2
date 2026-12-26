import { withRlsAuth } from "@/lib/with-rls"
import { readAdjustment } from "@/lib/erp/adjustments-store"
import { answer, refuse } from "@/lib/erp/http"
import { offsetSheet } from "@/lib/erp/settlement-sheets"
import { offsetPdf } from "@/lib/erp/settlement-sheets-pdf"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

type Ctx = { params: Promise<{ id: string }> }

/** «Акт взаимозачета» — «Qarşılıqlı əvəzləşdirilmə aktı» (ERP card 036, rule R-05). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const sheet = await offsetSheet(auth.orgId, await readAdjustment(auth.orgId, (await params).id))
  return new Response(Buffer.from(offsetPdf(sheet)), { headers: pdfResponseHeaders(`${sheet.title}.pdf`, false) })
}))
