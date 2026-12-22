import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind } from "@/lib/erp/documents"
import { markDocument } from "@/lib/erp/documents-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Пометить на удаление» (rule D-1.5): the document stays in the list; nothing is deleted. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  return ok({ document: await markDocument(orgId, userId, kind, id) })
}))
