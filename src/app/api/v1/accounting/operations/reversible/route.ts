import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { findReversible, previewReversal } from "@/lib/erp/operations-store"

/** «Сторнируемый документ» (ERP card 027, rule D-4.5): the posted documents to choose from; `document` — what the storno of one will take back. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const document = query.get("document")
  if (document) return ok(await previewReversal(orgId, document))
  return ok(await findReversible(orgId, { ...legalEntityFilter(query), search: query.get("search")?.slice(0, 200) }))
}))
