import { withRlsAuth } from "@/lib/with-rls"
import { CURRENCIES, rateSchema } from "@/lib/erp/currency"
import { rateOn, writeRate } from "@/lib/erp/currency-rates-store"
import { answer, ok, refuse } from "@/lib/erp/http"

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** The rate of a day for one unit (rule D-13.1); null — the bank has not said it and nobody has written it. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const currency = req.nextUrl.searchParams.get("currency") ?? "", day = req.nextUrl.searchParams.get("day") ?? ""
  if (!(CURRENCIES as readonly string[]).includes(currency) || !DAY.test(day)) return refuse("INVALID", 400)
  return ok({ rate: await rateOn(orgId, currency, day) })
}))

/** «Kursu əllə yaz» (rule D-13.2); null — the one of the Central Bank again. */
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = rateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success || !DAY.test(parsed.data.day)) return refuse("INVALID", 400)
  return ok({ rate: await writeRate(orgId, userId, parsed.data) })
}))
