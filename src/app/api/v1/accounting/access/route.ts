import { withRlsAuth } from "@/lib/with-rls"
import { readAccessPeople } from "@/lib/erp/access-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Кто что делает»: the people and their profiles (ERP card 023). Only for whoever gives them. */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => {
  if (!rightsOf(auth).people) return refuse("RIGHTS", 403)
  return ok({ people: await readAccessPeople(auth.orgId), me: auth.userId })
}))
