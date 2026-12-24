import { withRlsAuth } from "@/lib/with-rls"
import { accountRuleSchema } from "@/lib/erp/account-rules"
import { readAccountRules, setAccount } from "@/lib/erp/account-rules-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Что на какой счёт» (ERP card 023): the three tables of rules with every edition, and the chart they choose from. */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => ok({ ...(await readAccountRules(auth.orgId)), mayWrite: rightsOf(auth).accounts })))

/** Another account in a cell from a day on, or the rule of that day taken back. */
export const POST = withRlsAuth("accounting", "write", (req, auth) => answer(async () => {
  const parsed = accountRuleSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  await setAccount(auth.orgId, auth.userId, parsed.data)
  return ok({ ...(await readAccountRules(auth.orgId)), mayWrite: true }, 201)
}))
