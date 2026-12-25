import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { aboutChoices } from "@/lib/erp/operation-about-store"

/** What may stand under an account as this kind of analytics (ERP card 027, rule D-4.2): from the program's list, or the words used before. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const one = (name: string) => query.get(name)?.trim().slice(0, 200) || undefined
  const kind = one("kind")
  if (!kind || !/^[A-Za-z]{1,40}$/.test(kind)) return refuse("INVALID", 400)
  return ok(await aboutChoices(orgId, kind, { search: one("search"), legalEntityId: one("organization"), counterpartyId: one("counterparty") }))
}))
