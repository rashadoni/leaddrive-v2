import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readBalances } from "@/lib/erp/operations-store"

/** What stands on these accounts at the end of a day (ERP card 027): the form shows what an entry will make of it. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const legalEntityId = query.get("organization") ?? "", day = query.get("day") ?? ""
  const codes = [...new Set((query.get("codes") ?? "").split(",").map((code) => code.trim()).filter(Boolean))].slice(0, 60)
  if (!legalEntityId || !/^\d{4}-\d{2}-\d{2}$/.test(day) || codes.some((code) => code.length > 40)) return refuse("INVALID", 400)
  return ok({ balances: await readBalances(orgId, { legalEntityId, day, codes, without: query.get("without") ?? undefined }) })
}))
