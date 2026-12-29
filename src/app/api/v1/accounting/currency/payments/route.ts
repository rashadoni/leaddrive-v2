import { withRlsAuth } from "@/lib/with-rls"
import { currencyPaymentSchema } from "@/lib/erp/currency"
import { writeCurrencyPayment } from "@/lib/erp/currency-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** A payment from a currency account, currency bought or sold (ERP card 047j, rules D-13.4–D-13.7). */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = currencyPaymentSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ payment: await writeCurrencyPayment(orgId, userId, parsed.data) }, 201)
}))
