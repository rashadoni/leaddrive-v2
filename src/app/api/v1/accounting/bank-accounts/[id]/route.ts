import { withRlsAuth } from "@/lib/with-rls"
import { bankAccountPatchSchema } from "@/lib/erp/bank-accounts"
import { updateBankAccount } from "@/lib/erp/bank-accounts-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type RouteContext = { params: Promise<{ id: string }> }

/** The card of a bank account (ERP card 031, rule A-61); a closed one gets the day it was closed. */
export const PATCH = withRlsAuth<RouteContext>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = bankAccountPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ account: await updateBankAccount(orgId, userId, (await params).id, parsed.data) })
}))
