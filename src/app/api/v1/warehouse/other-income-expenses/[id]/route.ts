import { withRlsAuth } from "@/lib/with-rls"
import { statementItemSchema } from "@/lib/erp/warehouses"
import { removeStatementItem, saveStatementItem } from "@/lib/erp/counterparties-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = statementItemSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ item: await saveStatementItem(orgId, userId, "otherIncomeExpenses", parsed.data.name, (await params).id) })
}))

/** No document names one yet: the documents that will (cards of slice 1) say what stays. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  await removeStatementItem(orgId, userId, "otherIncomeExpenses", (await params).id)
  return ok({ removed: true })
}))
