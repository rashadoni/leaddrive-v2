import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isMoneyKind } from "@/lib/erp/money-documents"
import { pressPayment } from "@/lib/erp/payments-store"

type Ctx = { params: Promise<{ kind: string; id: string }> }
const schema = z.object({ action: z.enum(["post", "unpost", "mark", "unmark"]), key: z.string().trim().min(8).max(80).optional() }).strict()

/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку» (ERP card 032, rules D-1.4, D-1.5). */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isMoneyKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ payment: await pressPayment(orgId, userId, kind, id, parsed.data.action, parsed.data.key) })
}))
