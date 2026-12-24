import { withRlsAuth } from "@/lib/with-rls"
import { readAccountingSummary } from "@/lib/erp/directory-cards-store"
import { answer, ok } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"

/** The accountant's panel: the e-qaimə that are late, the month so far, the rules of the books. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => ok({ summary: await readAccountingSummary(orgId, legalEntityFilter(req.nextUrl.searchParams)) })))
