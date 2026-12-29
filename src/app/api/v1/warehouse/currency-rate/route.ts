import { withRlsAuth } from "@/lib/with-rls"
import { CURRENCIES } from "@/lib/erp/currency"
import { rateOn } from "@/lib/erp/currency-rates-store"
import { answer, ok, refuse } from "@/lib/erp/http"

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** The rate a receipt under a contract in currency will stand at (ERP card 047j, rule D-13.3): whoever takes the goods in has no books open. */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId }) => answer(async () => {
  const currency = req.nextUrl.searchParams.get("currency") ?? "", day = req.nextUrl.searchParams.get("day") ?? ""
  if (!(CURRENCIES as readonly string[]).includes(currency) || !DAY.test(day)) return refuse("INVALID", 400)
  return ok({ rate: await rateOn(orgId, currency, day) })
}))
