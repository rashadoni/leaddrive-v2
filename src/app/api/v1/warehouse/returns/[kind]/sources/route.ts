import { withRlsAuth } from "@/lib/with-rls"
import { isReturnKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { readReturnSources } from "@/lib/erp/returns-store"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** The posted invoices this document is made from: the latest ones, or found by a name or a number. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { kind } = await params
  if (!isReturnKind(kind)) return refuse("NOT_FOUND", 404)
  const asked = req.nextUrl.searchParams
  const invoices = await readReturnSources(auth.orgId, kind, { ...legalEntityFilter(asked), search: (asked.get("search") ?? "").slice(0, 100) })
  return ok({ invoices: seesSums(rightsOf(auth), kind) ? invoices : invoices.map((one) => ({ ...one, total: null, left: null })) })
}))
