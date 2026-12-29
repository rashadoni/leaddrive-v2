import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { readSettingsState } from "@/lib/erp/settings-state-store"

/** «Настройки»: how each of them stands now, for the tiles. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => ok({ state: await readSettingsState(orgId, legalEntityFilter(req.nextUrl.searchParams).legalEntityId) })))
