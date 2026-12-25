import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { paymentTermsSchema } from "@/lib/erp/payment-terms"
import { readPaymentTerms, writePaymentTerms } from "@/lib/erp/payment-terms-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Сроки оплаты» (ERP card 031, rules A-27, A-28): how many days a debt may wait before it is late. */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => ok({ terms: await readPaymentTerms(auth.orgId), mayWrite: rightsOf(auth).settings })))

export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = paymentTermsSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ terms: await writePaymentTerms(orgId, userId, parsed.data) })
}))
