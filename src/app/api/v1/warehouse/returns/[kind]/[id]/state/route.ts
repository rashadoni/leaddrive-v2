import { withRlsAuth } from "@/lib/with-rls"
import { isReturnKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { returnPressSchema } from "@/lib/erp/returns"
import { pressReturn } from "@/lib/erp/returns-store"
import { mayWriteReturn, rightsOf } from "@/lib/erp/warehouse-rights"
import { seenReturn } from "@/lib/erp/hidden-returns"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку» (ERP card 040). */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isReturnKind(kind)) return refuse("NOT_FOUND", 404)
  const may = rightsOf(auth)
  if (!mayWriteReturn(may, kind)) return refuse("FORBIDDEN", 403)
  const parsed = returnPressSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: seenReturn(await pressReturn(auth.orgId, auth.userId, kind, id, parsed.data.action, parsed.data.key), may) })
}))
