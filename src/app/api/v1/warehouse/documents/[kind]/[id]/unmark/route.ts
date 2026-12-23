import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind } from "@/lib/erp/documents"
import { unmarkDocument } from "@/lib/erp/documents-store"
import { seenBy } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Снять пометку» (rule D-1.5): the document is back, not posted. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (_req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  return ok({ document: await seenBy(auth, await unmarkDocument(orgId, userId, kind, id)) })
}))
