import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { placeOfOpening } from "@/lib/erp/opening-balances-store"

/** Where a document of the opening balances, or the card of one of its rows, is opened (ERP card 042, rule A-80): its organization and section. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const id = req.nextUrl.searchParams.get("document") ?? ""
  const place = id && id.length <= 64 ? await placeOfOpening(orgId, id) : null
  return place ? ok({ place }) : refuse("DOCUMENT_NOT_FOUND", 404)
}))
