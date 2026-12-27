import { answer, ok, refuse } from "@/lib/erp/http"
import { readProductProfit } from "@/lib/erp/product-profit-store"
import { orgDay } from "@/lib/erp/warehouses-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { isProfitPeriod } from "@/lib/reports/product-profit"
import { withRlsAuth } from "@/lib/with-rls"

/** «Məhsul üzrə qazanc» of «Analytics»: sales less the cost of goods, by product, for whoever sees what goods cost. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost || !may.salePrices) return refuse("COST_HIDDEN", 403)
  const period = new URL(req.url).searchParams.get("period") ?? "month"
  return isProfitPeriod(period) ? ok({ report: await readProductProfit(auth.orgId, period, (await orgDay(auth.orgId)).today) }) : refuse("REPORT_PERIOD", 400)
}))
