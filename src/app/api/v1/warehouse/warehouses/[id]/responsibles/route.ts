import { withRlsAuth } from "@/lib/with-rls"
import { responsibleSchema } from "@/lib/erp/warehouses"
import { addResponsible } from "@/lib/erp/warehouses-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** «Dəyişikliklərin tarixçəsi»: who is in charge of the warehouse from a day. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = responsibleSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ warehouse: await addResponsible(orgId, userId, (await params).id, parsed.data) }, 201)
}))
