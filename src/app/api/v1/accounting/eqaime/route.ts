import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { eqaimeRequest, listMissingEqaime } from "@/lib/erp/eqaime-store"

/** «Наличие e-qaimə» (ERP card 019): the accountant's list of posted documents without a number, the period optional. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const asked = eqaimeRequest(new URL(req.url).searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  return ok({ list: await listMissingEqaime(orgId, asked) })
}))
