import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { openingCheckPdf } from "@/lib/erp/opening-check-pdf"
import { readOpeningCheck } from "@/lib/erp/opening-check-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

/** The comparison with its signature on paper, in the language of the reader (ERP card 042a, rule A-76). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const chosen = req.cookies.get("NEXT_LOCALE")?.value
  const { title, bytes } = openingCheckPdf(await readOpeningCheck(auth.orgId, req.nextUrl.searchParams.get("organization") ?? ""), chosen === "ru" || chosen === "en" ? chosen : "az")
  return new Response(Buffer.from(bytes), { headers: pdfResponseHeaders(`${title}.pdf`, false) })
}))
