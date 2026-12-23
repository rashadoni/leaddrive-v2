import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind, pressSchema } from "@/lib/erp/documents"
import { unpostDocument } from "@/lib/erp/documents-store"
import { seenBy } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Отменить проведение» (rule D-1.4): a storno takes the lines out of the books; the document stays, not posted. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = pressSchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await seenBy(auth, await unpostDocument(orgId, userId, kind, id, parsed.data.key)) })
}))
