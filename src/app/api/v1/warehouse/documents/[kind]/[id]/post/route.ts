import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind, pressSchema } from "@/lib/erp/documents"
import { postDocument } from "@/lib/erp/documents-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Провести» (rule B-404): the document as it is written goes into the books; a second press of the same key gets the same answer. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = pressSchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await postDocument(orgId, userId, kind, id, parsed.data.key) })
}))
