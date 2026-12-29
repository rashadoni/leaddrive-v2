import { withRlsAuth } from "@/lib/with-rls"
import { personSchema } from "@/lib/erp/accountable"
import { savePerson } from "@/lib/erp/accountable-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** A person who may be given money (ERP card 047i, rule D-12.2): somebody of the program, or just a name. A name that is here already is that person. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = personSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: String(parsed.error.issues[0]?.path[0] ?? "") })
  return ok({ person: await savePerson(orgId, userId, parsed.data) }, 201)
}))
