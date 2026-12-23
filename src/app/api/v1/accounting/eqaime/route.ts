import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { countLateEqaime, eqaimeRequest, listMissingEqaime } from "@/lib/erp/eqaime-store"

/**
 * «Наличие e-qaimə» (ERP card 019): the accountant's list of posted documents without a number, the period optional;
 * `count=1` — only how many are late, for the panel.
 */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const query = new URL(req.url).searchParams
  if (query.get("count") === "1") return ok({ late: await countLateEqaime(orgId) })
  const asked = eqaimeRequest(query)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  return ok({ list: await listMissingEqaime(orgId, asked) })
}))
