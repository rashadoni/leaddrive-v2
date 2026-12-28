import { withRlsAuth } from "@/lib/with-rls"
import { readWearMonth } from "@/lib/erp/assets-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Износ за месяц» (ERP card 047h, rules B-644, B-645): what each thing takes and whose expense it is; the closing of the month writes it. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, month = query.get("month") ?? ""
  return ok({ ...(await readWearMonth(auth.orgId, { legalEntityId: query.get("organization") || undefined, month: MONTH.test(month) ? month : undefined })), mayClose: rightsOf(auth).settings })
}))
