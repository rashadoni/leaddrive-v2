import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { PrintForm } from "@/lib/erp/print-forms"
import { readLastPrinted } from "@/lib/erp/print-forms-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"

/** «Печать из документа» (ERP card 037): the newest order of the cash desk each way, and of the warehouse — the newest sheets, for whoever reads it. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  const forms: PrintForm[] = ["cashIn", "cashOut", ...(may.reads.warehouse && (await readerHasModule(auth, "warehouse")) ? (["receipt", "sale"] as const) : [])]
  return ok({ forms, last: await readLastPrinted(auth.orgId, forms, req.nextUrl.searchParams.get(ORGANIZATION_PARAM) || undefined) })
}))
