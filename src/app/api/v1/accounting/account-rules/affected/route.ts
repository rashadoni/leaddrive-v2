import { withRlsAuth } from "@/lib/with-rls"
import { accountRuleSchema } from "@/lib/erp/account-rules"
import { answer, ok, refuse } from "@/lib/erp/http"
import { affectedByRule } from "@/lib/erp/reflection-store"

/** Which posted documents get other entries, if this rule is set (ERP card 024, rule D-3.4): asked before it is. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const parsed = accountRuleSchema.safeParse({
    role: query.get("role"), legalEntityId: query.get("legalEntityId") ?? "", groupKey: query.get("groupKey") ?? "", validFrom: query.get("validFrom"), accountCode: query.get("accountCode") || null,
  })
  if (!parsed.success) return refuse("INVALID", 400)
  return ok(await affectedByRule(orgId, parsed.data))
}))
