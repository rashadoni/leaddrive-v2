import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isWageMonth } from "@/lib/erp/wages"
import { readWages } from "@/lib/erp/wages-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** One month of wages with the lines of its entry (ERP card 047d). */
export const GET = withRlsAuth<{ params: Promise<{ month: string }> }>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const { month } = await params
  if (!isWageMonth(month)) return refuse("INVALID", 400, { field: "month" })
  return ok(await readWages(auth.orgId, month))
}))
