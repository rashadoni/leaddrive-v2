import { withRlsAuth } from "@/lib/with-rls"
import { statementItemSchema } from "@/lib/erp/warehouses"
import { readStatementItems, saveStatementItem } from "@/lib/erp/counterparties-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** «Прочие доходы и расходы» (ERP card 013, rule B-212). */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, role, erpProfile }) => answer(async () =>
  ok({ items: await readStatementItems(orgId, "otherIncomeExpenses"), mayWrite: rights({ orgId, role, erpProfile }).mayWrite })))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = statementItemSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ item: await saveStatementItem(orgId, userId, "otherIncomeExpenses", parsed.data.name) }, 201)
}))
