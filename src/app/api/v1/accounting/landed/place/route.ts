import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readLandedPlace } from "@/lib/erp/landed-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What the form of a paper needs: the invoice it is made from, or the ones to pick from; `without` — the paper that is being corrected (ERP card 047k). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  const asked = (name: string) => req.nextUrl.searchParams.get(name) || undefined
  return ok(await readLandedPlace(auth.orgId, { sourceId: asked("source"), without: asked("without"), legalEntityId: asked("organization") }, may.operations))
}))
