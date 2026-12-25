import { withRlsAuth } from "@/lib/with-rls"
import { DOCUMENT_DATE } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readContracts } from "@/lib/erp/contracts-store"
import { readOpenSums } from "@/lib/erp/payments-store"
import { settlementSide } from "@/lib/erp/payments"
import { CONTRACT_KINDS } from "@/lib/erp/contracts"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What is open with a counterparty on a day (ERP card 032, rule D-28): its contracts, the unpaid invoices, the advances, what was paid. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const kind = CONTRACT_KINDS.find((one) => one === query.get("side"))
  const legalEntityId = query.get("organization") ?? "", counterpartyId = query.get("counterparty") ?? "", at = query.get("at") ?? undefined
  if (!kind || !legalEntityId || !counterpartyId || (at && !DOCUMENT_DATE.test(at))) return refuse("INVALID", 400)
  const [open, contracts] = await Promise.all([
    kind === "other" ? { debts: [], advances: [], paid: [] } : readOpenSums(auth.orgId, { side: settlementSide(kind), legalEntityId, counterpartyId }, { at, without: query.get("without") ?? undefined }),
    readContracts(auth.orgId, { kind, legalEntityId, counterpartyId }),
  ])
  return ok({ ...open, contracts })
}))
