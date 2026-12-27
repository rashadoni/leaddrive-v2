import { withRlsAuth } from "@/lib/with-rls"
import { isReturnKind } from "@/lib/erp/documents"
import { answer, refuse } from "@/lib/erp/http"
import { printFormOf } from "@/lib/erp/print-forms"
import { goodsPdf } from "@/lib/erp/print-forms-pdf"
import { readReturnSheet } from "@/lib/erp/print-forms-store"
import { readReturn } from "@/lib/erp/returns-store"
import { isPrintLanguage } from "@/lib/erp/sum-words"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Накладная на возврат» (ERP card 040): the goods that go with it. Whoever sees no sums prints the goods and the quantities. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { kind, id } = await params
  const language = req.nextUrl.searchParams.get("lang") ?? "az"
  if (!isPrintLanguage(language)) return refuse("INVALID", 400)
  if (!isReturnKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  if (!printFormOf(kind)) return refuse("PRINT_FORM_NONE", 404)
  const sheet = await readReturnSheet(auth.orgId, await readReturn(auth.orgId, kind, id), seesSums(rightsOf(auth), kind), language)
  return new Response(Buffer.from(goodsPdf(sheet)), { headers: pdfResponseHeaders(`${sheet.title}.pdf`, false) })
}))
