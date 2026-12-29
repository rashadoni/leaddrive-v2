import { withRlsAuth } from "@/lib/with-rls"
import { currencyPaymentSchema } from "@/lib/erp/currency"
import { readCurrencyPayment, writeCurrencyPayment } from "@/lib/erp/currency-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ payment: await readCurrencyPayment(auth.orgId, (await params).id), mayWrite: rightsOf(auth).money })
}))

/** «Записать» again, if no one wrote it since it was opened; a posted one is corrected in place (rule D-1.3). */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = currencyPaymentSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success || !parsed.data.updatedAt) return refuse("INVALID", 400)
  return ok({ payment: await writeCurrencyPayment(orgId, userId, parsed.data, (await params).id) })
}))
