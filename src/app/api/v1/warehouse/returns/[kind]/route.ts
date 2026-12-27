import { withRlsAuth } from "@/lib/with-rls"
import { isReturnKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { returnSchema } from "@/lib/erp/returns"
import { writeReturn } from "@/lib/erp/returns-store"
import { mayWriteReturn, rightsOf } from "@/lib/erp/warehouse-rights"
import { seenReturn } from "@/lib/erp/hidden-returns"

type Ctx = { params: Promise<{ kind: string }> }

/** «Записать» or «Провести» a new return or correction: it gets its number now. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { kind } = await params
  if (!isReturnKind(kind)) return refuse("NOT_FOUND", 404)
  const may = rightsOf(auth)
  if (!mayWriteReturn(may, kind)) return refuse("FORBIDDEN", 403)
  const parsed = returnSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: seenReturn(await writeReturn(auth.orgId, auth.userId, kind, parsed.data), may) }, 201)
}))
