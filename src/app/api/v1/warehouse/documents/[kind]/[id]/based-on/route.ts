import { withRlsAuth } from "@/lib/with-rls"
import { basedOnSchema, isWarehouseKind } from "@/lib/erp/documents"
import { createBasedOn } from "@/lib/erp/documents-store"
import { seenBy } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Создать на основании» (rule B-405): a new document, not posted, with this one's organization, warehouse and lines. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { orgId, userId } = auth
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = basedOnSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await seenBy(auth, await createBasedOn(orgId, userId, kind, id, parsed.data.kind)) }, 201)
}))
