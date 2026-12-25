import { withRlsAuth } from "@/lib/with-rls"
import { readContractList, readDebts, readPartyDebts, recountOld } from "@/lib/erp/debts-store"
import { CONTRACT_KINDS } from "@/lib/erp/contracts"
import { answer, ok } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Договоры и долги» (ERP card 024, rule R-01): whom we owe; `party` — one of them, by contract and invoice; `view=list` — the directory as a table. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const query = req.nextUrl.searchParams
  const side = CONTRACT_KINDS.find((one) => one === query.get("side")) ?? "supplier"
  const party = query.get("party")
  const { legalEntityId: organization } = legalEntityFilter(query)
  if (party) return ok(await readPartyDebts(auth.orgId, side, party, organization))
  if (query.get("view") === "list") return ok({ contracts: await readContractList(auth.orgId, side, organization) })
  const may = rightsOf(auth)
  return ok({ ...(await readDebts(auth.orgId, side, organization)), mayWrite: may.directories, mayCount: may.stock })
}))

/** The receipts posted before debts were kept: their books are brought up to what is written in them. */
export const POST = withRlsAuth("accounting", "write", (_req, { orgId, userId }) => answer(async () => ok(await recountOld(orgId, userId))))
