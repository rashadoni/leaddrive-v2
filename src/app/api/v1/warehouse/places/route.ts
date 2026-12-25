import { withRlsAuth } from "@/lib/with-rls"
import { readPlaceCards } from "@/lib/erp/directory-cards-store"
import { answer, ok } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** «Anbarlar» as cards: who is in charge, what lies there, when it was counted. */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, userId, role, erpProfile }) => answer(async () => ok({ ...(await readPlaceCards(orgId, userId)), mayWrite: rights({ orgId, role, erpProfile }).mayWrite })))
