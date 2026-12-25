import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { markOperation } from "@/lib/erp/operations-store"

type Ctx = { params: Promise<{ id: string }> }
const body = z.object({ marked: z.boolean() }).strict()

/** «Пометить на удаление» and «Снять пометку» (rule D-1.5): out of the books and back. */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ operation: await markOperation(orgId, userId, (await params).id, parsed.data.marked) })
}))
