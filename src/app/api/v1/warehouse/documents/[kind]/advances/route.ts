import { withRlsAuth } from "@/lib/with-rls"
import { readAdvances } from "@/lib/erp/documents-store"
import { hasTerm } from "@/lib/erp/payment-terms"
import { isWarehouseKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string }> }

/** «Расчёты» of a receipt or a sale (card 035, rule R-02): the money that came or went ahead and may be taken on that day. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isWarehouseKind(kind) || !hasTerm(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const query = new URL(req.url).searchParams
  const said = (name: string) => query.get(name)?.slice(0, 64) ?? ""
  const [legalEntityId, counterpartyId, contractId] = [said("organization"), said("counterparty"), said("contract")]
  // Whoever sees no sums is told nothing of the money; the invoice takes the advance by itself all the same.
  if (!legalEntityId || !counterpartyId || !contractId || !seesSums(rightsOf({ orgId, role, erpProfile }), kind)) return ok({ advances: [] })
  return ok(await readAdvances(orgId, kind, { legalEntityId, counterpartyId, contractId, date: said("date") || undefined, documentId: said("document") || undefined }))
}))
