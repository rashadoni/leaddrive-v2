import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { isMoneyKind } from "@/lib/erp/money-documents"
import { readPayment } from "@/lib/erp/payments-store"
import { printFormOf } from "@/lib/erp/print-forms"
import { cashOrderPdf } from "@/lib/erp/print-forms-pdf"
import { readCashOrderSheet } from "@/lib/erp/print-forms-store"
import { isPrintLanguage } from "@/lib/erp/sum-words"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Приходный кассовый ордер», «Расходный кассовый ордер» (ERP card 037; rules D-41, D-42), in the language chosen for the paper. */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const { kind, id } = await params
  const language = req.nextUrl.searchParams.get("lang") ?? "az"
  if (!isPrintLanguage(language)) return refuse("INVALID", 400)
  if (!isMoneyKind(kind) || !printFormOf(kind)) return refuse("PRINT_FORM_NONE", 404)
  const sheet = await readCashOrderSheet(auth.orgId, await readPayment(auth.orgId, kind, id), language)
  return new Response(Buffer.from(cashOrderPdf(sheet)), { headers: pdfResponseHeaders(`${sheet.title}.pdf`, false) })
}))
