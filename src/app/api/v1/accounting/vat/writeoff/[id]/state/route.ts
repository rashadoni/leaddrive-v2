import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { offsetPressSchema } from "@/lib/erp/vat-offset"
import { pressWriteoff } from "@/lib/erp/vat-writeoff-store"

type Ctx = { params: Promise<{ id: string }> }

/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку» (ERP card 040a). */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = offsetPressSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await pressWriteoff(orgId, userId, (await params).id, parsed.data.action, parsed.data.key) })
}))
