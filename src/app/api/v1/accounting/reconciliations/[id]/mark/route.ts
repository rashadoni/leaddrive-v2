import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { markReconciliation } from "@/lib/erp/reconciliation-store"

type Ctx = { params: Promise<{ id: string }> }
const schema = z.object({ marked: z.boolean() }).strict()

/** «Пометить на удаление» and «Снять пометку» of an act (ERP card 036). */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ act: await markReconciliation(orgId, userId, (await params).id, parsed.data.marked) })
}))
