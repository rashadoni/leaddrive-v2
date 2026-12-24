import { withRlsAuth } from "@/lib/with-rls"
import { accountingNote } from "@/lib/erp/accounting-note"
import { accountingNotePdf } from "@/lib/erp/accounting-note-pdf"
import { answer } from "@/lib/erp/http"
import { readOperation } from "@/lib/erp/operations-store"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

type Ctx = { params: Promise<{ id: string }> }

/** «Бухгалтерская справка» (ERP card 027, rules D-4.6, D-4.7), in the language of the reader's interface. */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, { orgId }, { params }) => answer(async () => {
  const card = await readOperation(orgId, (await params).id)
  const chosen = req.cookies.get("NEXT_LOCALE")?.value
  const note = await accountingNote(orgId, card, chosen === "ru" || chosen === "en" ? chosen : "az")
  return new Response(Buffer.from(accountingNotePdf(note)), { headers: pdfResponseHeaders(`${note.title}.pdf`, false) })
}))
