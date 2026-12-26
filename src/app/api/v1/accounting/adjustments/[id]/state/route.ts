import { withRlsAuth } from "@/lib/with-rls"
import { adjustmentPressSchema } from "@/lib/erp/adjustments"
import { pressAdjustment } from "@/lib/erp/adjustments-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку» (ERP card 036). */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = adjustmentPressSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ adjustment: await pressAdjustment(orgId, userId, (await params).id, parsed.data.action, parsed.data.key) })
}))
