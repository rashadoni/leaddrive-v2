import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind } from "@/lib/erp/documents"
import { readDocument } from "@/lib/erp/documents-store"
import { answer, refuse } from "@/lib/erp/http"
import { printFormOf } from "@/lib/erp/print-forms"
import { goodsPdf } from "@/lib/erp/print-forms-pdf"
import { readGoodsSheet } from "@/lib/erp/print-forms-store"
import { isPrintLanguage } from "@/lib/erp/sum-words"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Приходная накладная» of a receipt, «Расходная накладная» of a sale (ERP card 037; rules B-901, D-42, D-1.1). Whoever sees no sums prints the goods and the quantities. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { kind, id } = await params
  const language = req.nextUrl.searchParams.get("lang") ?? "az"
  if (!isPrintLanguage(language)) return refuse("INVALID", 400)
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const document = await readDocument(auth.orgId, kind, id)
  if (!printFormOf(kind, document.operation)) return refuse("PRINT_FORM_NONE", 404)
  const sheet = await readGoodsSheet(auth.orgId, document, seesSums(rightsOf(auth), kind), language)
  return new Response(Buffer.from(goodsPdf(sheet)), { headers: pdfResponseHeaders(`${sheet.title}.pdf`, false) })
}))
