import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind, pressSchema } from "@/lib/erp/documents"
import { markDocument } from "@/lib/erp/documents-store"
import { seenBy } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Пометить на удаление» (rule D-1.5): a posted document is unposted by a storno first; nothing is deleted. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = pressSchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await seenBy(auth, await markDocument(orgId, userId, kind, id, parsed.data.key)) })
}))
