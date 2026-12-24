import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readMovements } from "@/lib/erp/movements-store"

/** «Движения документа» (ERP card 026, rule D-2.1): the entries of a posted document and its debt and VAT; read only. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const id = req.nextUrl.searchParams.get("document") ?? ""
  if (!id || id.length > 64) return refuse("INVALID", 400)
  return ok({ movements: await readMovements(orgId, id) })
}))
