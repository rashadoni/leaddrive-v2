import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { MONEY_JOURNALS, type MoneyJournalName } from "@/lib/erp/money-documents"
import { readMoneyAccounts, readMoneyJournal, spentByItem } from "@/lib/erp/money-journal-store"
import { readOwedParties } from "@/lib/erp/payments-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type RouteContext = { params: Promise<{ journal: string }> }
const isJournal = (text: string): text is MoneyJournalName => Object.hasOwn(MONEY_JOURNALS, text)

/** «Банковские выписки» and «Кассовые документы» (ERP card 031, rules D-01–D-03): the sums are for who sees what was paid. */
export const GET = withRlsAuth<RouteContext>("accounting", "read", (req, auth, { params }) => answer(async () => {
  const { journal } = await params
  if (!isJournal(journal)) return refuse("NOT_FOUND", 404)
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const { legalEntityId } = legalEntityFilter(query)
  const day = query.get("day") ?? ""
  const filter = {
    legalEntityId, bankAccountId: journal === "bank" ? query.get("account") || undefined : undefined, counterpartyId: query.get("counterparty") || undefined,
    day: /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) ? day : undefined,
  }
  const [read, accounts, legalEntities, owedToUs, weOwe] = await Promise.all([
    readMoneyJournal(auth.orgId, journal, filter), journal === "bank" ? readMoneyAccounts(auth.orgId, legalEntityId) : [], listLegalEntities(auth.orgId),
    readOwedParties(auth.orgId, "customer", { legalEntityId }), readOwedParties(auth.orgId, "supplier", { legalEntityId }),
  ])
  return ok({
    ...read, accounts, owed: { customer: owedToUs, supplier: weOwe }, spent: await spentByItem(auth.orgId, read.today.slice(0, 7), legalEntityId), legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayWrite: may.money,
  })
}))
