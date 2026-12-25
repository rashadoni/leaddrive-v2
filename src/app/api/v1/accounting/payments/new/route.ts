import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readPaymentPlace, readPlaces } from "@/lib/erp/payments-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What the form of a payment needs (ERP card 032): the clock, our organizations and accounts, the articles, the accounts the rules put. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const legalEntityId = query.get("organization")?.slice(0, 64) ?? "", day = query.get("day") ?? undefined
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return refuse("INVALID", 400)
  const place = await readPaymentPlace(auth.orgId, legalEntityId, day)
  const entity = legalEntityId || (place.legalEntities.length === 1 ? place.legalEntities[0].id : "")
  return ok({ ...place, places: entity ? await readPlaces(auth.orgId, entity) : {}, mayWrite: rightsOf(auth).money })
}))
