/**
 * What the reports on money are formed from (ERP card 037; rules T-05–T-07): the book of money read on the evening of a day or for a
 * period, each movement with the article its document names. Only reading.
 */
import { prisma } from "@/lib/prisma"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { bankAccountLabels, readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { CASH_PLACE, moneyFlow, moneyStanding, type MoneyFlow, type MoneyMove, type MoneyPaper, type MoneyPlace, type MoneyStanding, type MoneyWay } from "@/lib/erp/cash-reports"
import { organizationName, readPapers } from "@/lib/erp/debt-reports-store"
import { fromUnits, SCALE } from "@/lib/erp/document-math"
import { OPENING_BALANCE_KIND } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"

export interface MoneyStandingReport extends MoneyStanding { organization: string; legalEntityId: string; today: string; on: string }
/** «Остатки денежных средств» on the evening of a day (rule T-05): the open accounts and whatever has money or lacks it. */
export async function readMoneyStanding(orgId: string, asked: { on?: string; legalEntityId?: string }): Promise<MoneyStandingReport> {
  const { legalEntityId } = asked
  const [organization, now] = [await organizationName(orgId, legalEntityId), await organizationNow(orgId)]
  const on = asked.on ?? now.slice(0, 10)
  const [accounts, entities, sums] = [
    await readBankAccounts(orgId, legalEntityId),
    (await prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, ...(legalEntityId ? { id: legalEntityId } : {}) }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } })) as { id: string; name: string }[],
    (await prisma.$queryRaw`
      SELECT "legalEntityId", "bankAccountId", SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)::text AS "amount"
        FROM "erp_cash_entries"
       WHERE "organizationId" = ${orgId} AND "date" < ${on}::date + 1 AND (${legalEntityId ?? ""} = '' OR "legalEntityId" = ${legalEntityId ?? ""})
       GROUP BY 1, 2`) as { legalEntityId: string; bankAccountId: string; amount: string }[],
  ]
  const none = fromUnits(0n, SCALE.money)
  const sumOf = (entity: string | null, account: string) => sums.find((one) => one.bankAccountId === account && (entity === null || one.legalEntityId === entity))?.amount
  // An account put away in the CRM still holds what the books say of it.
  const gone = sums.filter((one) => one.bankAccountId && /[1-9]/.test(one.amount) && !accounts.some((account) => account.id === one.bankAccountId))
  const away = await bankAccountLabels(orgId, gone.map((one) => one.bankAccountId))
  const places: MoneyPlace[] = [
    ...entities.flatMap((entity): MoneyPlace[] => { const amount = sumOf(entity.id, ""); return amount !== undefined || entities.length === 1 ? [{ legalEntityId: entity.id, accountId: "", name: entity.name, number: "", amount: amount ?? none }] : [] }),
    ...accounts.flatMap((account): MoneyPlace[] => { const amount = sumOf(null, account.id) ?? none; return account.currency === BOOKS_CURRENCY && (!account.closedOn || account.closedOn > on) || /[1-9]/.test(amount) ? [{ legalEntityId: account.legalEntityId ?? "", accountId: account.id, name: account.bankName, number: account.accountNumber, amount }] : [] }),
    ...gone.map((one): MoneyPlace => { const account = away.get(one.bankAccountId); return { legalEntityId: one.legalEntityId, accountId: one.bankAccountId, name: account?.bankName ?? "", number: account?.accountNumber ?? "", amount: one.amount } }),
  ]
  return { organization, legalEntityId: legalEntityId ?? "", today: now.slice(0, 10), on, ...moneyStanding(places) }
}

export interface MoneyFlowAsked { from: string; to: string; legalEntityId?: string; place?: string; /** Rule T-07: the report told of one article, with its documents. */ article?: { way: MoneyWay; id: string } }
export interface MoneyFlowReport {
  organization: string
  legalEntityId: string
  today: string
  period: { from: string; to: string }
  /** What was chosen: the place by its name. */
  place: string
  placeName: string
  flow: MoneyFlow
  /** The articles by their names; "" — a document without one. */
  articles: Record<string, { key: string; name: string }>
  article: { way: MoneyWay; id: string } | null
  /** The documents of the chosen article. */
  papers: Record<string, MoneyPaper>
}
export async function readMoneyFlow(orgId: string, asked: MoneyFlowAsked): Promise<MoneyFlowReport> {
  const { from, to, legalEntityId, place = "", article } = asked
  const [organization, now, accounts] = [await organizationName(orgId, legalEntityId), await organizationNow(orgId), await readBankAccounts(orgId, legalEntityId)]
  const account = place && place !== CASH_PLACE ? accounts.find((one) => one.id === place) : undefined
  if (place && place !== CASH_PLACE && !account) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404)
  const on = place === CASH_PLACE ? "" : place
  // The money the books began with did not come from anywhere (card 042): it stood there, even on the evening it was entered of.
  const [opening] = (await prisma.$queryRaw`
    SELECT COALESCE(SUM(CASE c."direction" WHEN 'in' THEN c."amount" ELSE -c."amount" END), 0)::text AS "amount" FROM "erp_cash_entries" c JOIN "erp_documents" d ON d."organizationId" = c."organizationId" AND d."id" = c."documentId"
     WHERE c."organizationId" = ${orgId} AND (c."date" < ${from}::date OR d."kind" = ${OPENING_BALANCE_KIND} AND c."date" < ${to}::date + 1) AND (${legalEntityId ?? ""} = '' OR c."legalEntityId" = ${legalEntityId ?? ""}) AND (${place} = '' OR c."bankAccountId" = ${on})`) as { amount: string }[]
  // A storno moves the money of the document it takes back, below zero, by the articles of that document.
  const rows = (await prisma.$queryRaw`
    SELECT c."documentId", c."bankAccountId" AS "accountId", c."direction" AS "way", SUM(c."amount")::text AS "amount", COALESCE(o."id", d."id") AS "baseId", COALESCE(o."operation", d."operation", '') AS "operation", COALESCE(o."cashFlowItemId", d."cashFlowItemId", '') AS "itemId"
      FROM "erp_cash_entries" c
      JOIN "erp_documents" d ON d."organizationId" = c."organizationId" AND d."id" = c."documentId"
      LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"
     WHERE c."organizationId" = ${orgId} AND d."kind" <> ${OPENING_BALANCE_KIND} AND c."date" >= ${from}::date AND c."date" < ${to}::date + 1 AND (${legalEntityId ?? ""} = '' OR c."legalEntityId" = ${legalEntityId ?? ""}) AND (${place} = '' OR c."bankAccountId" = ${on})
     GROUP BY 1, 2, 3, 5, 6, 7 HAVING SUM(c."amount") <> 0`) as (Omit<MoneyMove, "parts"> & { baseId: string })[]
  const lines: { documentId: string; cashFlowItemId: string | null; amount: unknown }[] = rows.length
    ? await prisma.erpPaymentLine.findMany({ where: { organizationId: orgId, documentId: { in: [...new Set(rows.map((one) => one.baseId))] } }, select: { documentId: true, cashFlowItemId: true, amount: true }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }] }) : []
  const partsOf = new Map<string, { itemId: string; amount: string }[]>()
  for (const line of lines) partsOf.set(line.documentId, [...(partsOf.get(line.documentId) ?? []), { itemId: line.cashFlowItemId ?? "", amount: String(line.amount) }])
  const moves = rows.map(({ baseId, ...row }): MoneyMove => ({ ...row, parts: partsOf.get(baseId) ?? [] }))
  // Told of one article, the report keeps what stood and what is left: they are of the money, not of the article.
  const flow = moneyFlow(opening?.amount ?? "0", moves)
  const items = article ? flow.items.filter((one) => one.way === article.way && one.id === article.id) : flow.items.map((one) => ({ ...one, documents: [] }))
  const named: { id: string; key: string; name: string }[] = flow.items.length ? await prisma.erpCashFlowItem.findMany({ where: { organizationId: orgId, id: { in: [...new Set(flow.items.map((one) => one.id).filter(Boolean))] } }, select: { id: true, key: true, name: true } }) : []
  const shown = items.flatMap((one) => one.documents.map((document) => document.id))
  return {
    organization, legalEntityId: legalEntityId ?? "", today: now.slice(0, 10), period: { from, to }, place, placeName: account ? [account.accountNumber, account.bankName].filter(Boolean).join(", ") : "",
    flow: { ...flow, items }, articles: Object.fromEntries(named.map((one) => [one.id, { key: one.key, name: one.name }])), article: article ?? null, papers: await readMoneyPapers(orgId, shown),
  }
}

/** Each document with who the money was with; of a storno — of the document it takes back. */
async function readMoneyPapers(orgId: string, ids: readonly string[]): Promise<Record<string, MoneyPaper>> {
  if (!ids.length) return {}
  const papers = await readPapers(orgId, ids)
  const rows = (await prisma.$queryRaw`
    SELECT d."id", COALESCE(p."name", h."name", '') AS "party" FROM "erp_documents" d
      LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"
      LEFT JOIN "companies" p ON p."organizationId" = d."organizationId" AND p."id" = COALESCE(d."counterpartyId", o."counterpartyId")
      LEFT JOIN "erp_people" h ON h."organizationId" = d."organizationId" AND h."id" = COALESCE(d."personId", o."personId")
     WHERE d."organizationId" = ${orgId} AND d."id" = ANY(${[...new Set(ids)]}::text[])`) as { id: string; party: string }[]
  return Object.fromEntries(rows.flatMap((row) => (papers[row.id] ? [[row.id, { ...papers[row.id], party: row.party }]] : [])))
}
