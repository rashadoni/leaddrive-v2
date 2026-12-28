import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { seenProduction } from "@/lib/erp/hidden-production"
import { productionPressSchema } from "@/lib/erp/production"
import { pressProduction } from "@/lib/erp/production-store"
import { mayWriteProduction, rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку» (ERP card 047a). */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { id } = await params
  const may = rightsOf(auth)
  if (!mayWriteProduction(may)) return refuse("FORBIDDEN", 403)
  const parsed = productionPressSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: seenProduction(await pressProduction(auth.orgId, auth.userId, id, parsed.data.action, parsed.data.key), may) })
}))
