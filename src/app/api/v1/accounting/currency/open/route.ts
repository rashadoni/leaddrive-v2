import { withRlsAuth } from "@/lib/with-rls"
import { readCurrencyPlace } from "@/lib/erp/currency-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What the forms of a payment in currency and of an exchange need: our accounts with what is on them, whom we owe in currency and under which contracts. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const said = (name: string) => req.nextUrl.searchParams.get(name) || undefined
  return ok({ ...(await readCurrencyPlace(auth.orgId, { legalEntityId: said("organization"), invoiceId: said("invoice"), documentId: said("document") })), mayWrite: rightsOf(auth).money })
}))
