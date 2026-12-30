/**
 * What the books make of the documents (ERP cards 024, 026; rules P-01, C-01, D-1.2, D-1.9, D-3.3, D-3.3a, D-3.4): the entries are
 * read by the database's `acc_reflection` from the facts and the rules of accounts of their day — never kept. A fact
 * that finds no account has no entry at all and stands in «Чего не хватает для учёта» until an account is set.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { accountFor, RULE_TABLES, rulesInForce, type AccountRule, type AccountRuleInput, type RuleRole } from "@/lib/erp/account-rules"
import { ensureAccountRules, readRulesInForce } from "@/lib/erp/account-rules-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import type { BookKind } from "@/lib/erp/documents"

/**
 * Whose account a side takes: a role of the rules of accounts, or the one the document names — «Счёт расходов» and «Счёт
 * затрат», «Счёт доходов», «Счёт НДС для раздельного расчёта» of the policy, 000 of an opening stock,
 * «Счёт дебета» of a payment without a debt, 521.02 of the VAT that is due.
 */
export type EntryRole = RuleRole | "ownCost" | "ownIncome" | "splitVat" | "opening" | "counter" | "budgetVat" | "ownVat"
  /** «Претензии поставщикам», and «Счёт НДС» of a return (card 040). */
  | "claim" | "returnVat"
const OF_GOODS: readonly string[] = RULE_TABLES.items
export interface Entry {
  documentId: string; legalEntityId: string; date: string; kind: string; itemId: string | null; itemKind: string
  /** «Партия» of a cost: the document that brought the goods (rule B-704); "" — a fact of a purchase, or no batch was left. */
  layerId: string
  amount: string; quantity: string | null
  /** null — the program has no account for this side yet, and there is no entry. */
  debit: string | null; credit: string | null
  debitRole: EntryRole; creditRole: EntryRole
  /** «Статья затрат» or «Прочие доходы» the document names; "% НДС" of a sale. */
  costItemId: string; vatRate: string
}
const money = (text: string) => fromUnits(toUnits(text, SCALE.money), SCALE.money)
const ALWAYS = { from: "0001-01-01", to: "9999-12-30" } as const

/** The entries of a stretch of days, or of one document; the rows without an entry come with their missing side empty. */
export async function readReflection(orgId: string, asked: { from?: string; to?: string; documentId?: string } = {}): Promise<Entry[]> {
  await ensureAccountRules(orgId)
  const rows = (await prisma.$queryRaw`
    SELECT r."documentId", r."legalEntityId", to_char(r."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", r."kind", r."itemId", r."itemKind", r."layerId", r."amount"::text AS "amount", r."quantity"::text AS "quantity",
           r."debitRole", r."creditRole", r."debit", r."credit", r."costItemId", r."vatRate"
      FROM acc_reflection(${orgId}, ${asked.from ?? ALWAYS.from}::date, ${asked.to ?? ALWAYS.to}::date, ${asked.documentId ?? null}::text) r
      LEFT JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = r."layerId"
     ORDER BY r."date", r."documentId", r."kind", r."itemId", d."date" NULLS LAST, d."number"`) as Entry[]
  return rows.map((row) => ({ ...row, amount: money(row.amount), quantity: row.quantity === null ? null : fromUnits(toUnits(row.quantity, SCALE.quantity), SCALE.quantity) }))
}

export interface WaitingDocument { id: string; kind: BookKind; number: string; date: string; counterpartyName: string; amount: string }
export interface MissingAccount {
  role: EntryRole
  /** «Вид номенклатуры»; "" — the settlements. */
  groupKey: string
  documents: number
  /** A few of the goods it is about. */
  items: string[]
}
/** A document and what it waits for: the account not found and the group it was asked for (rule D-3.3). */
export interface NotReflectedDocument extends WaitingDocument { missing: { role: EntryRole; groupKey: string }[] }
export interface NotReflected { missing: MissingAccount[]; documents: NotReflectedDocument[]; count: number }
const SHOWN = 30

async function glances(orgId: string, amounts: ReadonlyMap<string, bigint>, ids: readonly string[]): Promise<WaitingDocument[]> {
  // The storno of a document is with whom the document is.
  const rows = ids.length ? ((await prisma.$queryRaw`
    SELECT d."id", d."kind", d."number", d."date", COALESCE(d."counterpartyId", o."counterpartyId") AS "counterpartyId"
      FROM "erp_documents" d LEFT JOIN "erp_documents" o ON d."kind" = 'operation' AND o."organizationId" = d."organizationId" AND o."id" = d."basedOnId"
     WHERE d."organizationId" = ${orgId} AND d."id" IN (${Prisma.join([...ids])}) ORDER BY d."date" DESC, d."number" DESC`) as { id: string; kind: BookKind; number: string; date: Date; counterpartyId: string | null }[]) : []
  const parties: { id: string; name: string }[] = rows.length ? await prisma.company.findMany({ where: { organizationId: orgId, id: { in: rows.flatMap((row) => row.counterpartyId ?? []) } }, select: { id: true, name: true } }) : []
  const name = new Map(parties.map((one) => [one.id, one.name]))
  return rows.map((row) => ({
    id: row.id, kind: row.kind, number: row.number, date: row.date.toISOString().slice(0, 19), counterpartyName: row.counterpartyId ? name.get(row.counterpartyId) ?? "" : "",
    amount: fromUnits(amounts.get(row.id) ?? 0n, SCALE.money),
  }))
}

/** «Не отражено: не настроены счета учета» (rule D-3.3): which accounts are missing, for what, and the documents that wait. */
export async function readNotReflected(orgId: string): Promise<NotReflected> {
  const entries = (await readReflection(orgId)).filter((one) => one.debit === null || one.credit === null)
  const cells = new Map<string, { role: EntryRole; groupKey: string; documents: Set<string>; items: Set<string> }>()
  const amounts = new Map<string, bigint>()
  for (const entry of entries) {
    amounts.set(entry.documentId, (amounts.get(entry.documentId) ?? 0n) + toUnits(entry.amount, SCALE.money))
    const sides = [...(entry.debit === null ? [entry.debitRole] : []), ...(entry.credit === null ? [entry.creditRole] : [])]
    for (const role of sides) {
      const groupKey = OF_GOODS.includes(role) ? entry.itemKind : ""
      const cell = cells.get(`${role}|${groupKey}`) ?? { role, groupKey, documents: new Set<string>(), items: new Set<string>() }
      cell.documents.add(entry.documentId)
      if (entry.itemId) cell.items.add(entry.itemId)
      cells.set(`${role}|${groupKey}`, cell)
    }
  }
  const few = [...cells.values()].map((cell) => ({ ...cell, some: [...cell.items].slice(0, 3) }))
  const products: { id: string; name: string }[] = few.length ? await prisma.product.findMany({ where: { organizationId: orgId, id: { in: few.flatMap((cell) => cell.some) } }, select: { id: true, name: true } }) : []
  const nameOf = new Map(products.map((one) => [one.id, one.name]))
  const waiting = await glances(orgId, amounts, [...amounts.keys()])
  return {
    missing: few.map((cell) => ({ role: cell.role, groupKey: cell.groupKey, documents: cell.documents.size, items: cell.some.flatMap((id) => nameOf.get(id) ?? []) })).sort((a, b) => b.documents - a.documents),
    documents: waiting.slice(0, SHOWN).map((one) => ({ ...one, missing: few.filter((cell) => cell.documents.has(one.id)).map(({ role, groupKey }) => ({ role, groupKey })) })), count: waiting.length,
  }
}
/** How many documents wait for an account: the figure of the panel. */
export async function countNotReflected(orgId: string): Promise<number> {
  await ensureAccountRules(orgId)
  const [row] = (await prisma.$queryRaw`
    SELECT COUNT(DISTINCT "documentId")::int AS "count" FROM acc_reflection(${orgId}, ${ALWAYS.from}::date, ${ALWAYS.to}::date) WHERE "debit" IS NULL OR "credit" IS NULL`) as { count: number }[]
  return row?.count ?? 0
}

// Before an account is changed: which posted documents get other entries (rule D-3.4)

export interface Affected { count: number; from: string | null; to: string | null; days: { day: string; count: number }[]; documents: WaitingDocument[] }
/** Which facts ask this role; one whose document names the account itself asks nothing. */
const FACTS_OF: Partial<Record<RuleRole, readonly string[]>> = {
  stock: ["purchase.goods", "sale.cost", "transfer.goods", "surplus.goods", "opening.goods", "writeoff.cost", "requisition.cost", "return.cost", "production.output", "production.material", "production.waste", "asset.taken", "asset.back", "accountable.goods", "customs.cost", "vat.cost"], expense: ["sale.cost"], income: ["sale.revenue"],
  inputVat: ["purchase.vat", "vat.offset", "vat.restore", "return.restore", "accountable.vat", "accountable.vatLost"], saleVat: ["return.vatExpense"], supplier: ["rate.debtUp", "rate.debtDown", "accountable.supplier", "return.debt", "return.advance", "purchase.goods", "purchase.service", "purchase.vat", "payment.supplier", "receipt.supplier", "advance.supplier", "adjust.advanceOut", "adjust.debts"],
  customer: ["return.vat", "return.owed", "sale.revenue", "sale.vat", "receipt.customer", "payment.customer", "advance.customer", "adjust.advance", "adjust.debts", "adjust.writeoff"],
  advanceOut: ["rate.advanceUp", "rate.advanceDown", "accountable.supplierAdvance", "payment.supplierAdvance", "receipt.supplierAdvance", "advance.supplier", "adjust.advanceOut", "return.advance"], advanceIn: ["return.owed", "receipt.customerAdvance", "payment.customerAdvance", "advance.customer", "adjust.advance"],
  money: ["rate.moneyUp", "rate.moneyDown", "exchange.out", "exchange.in", "payment.accountable", "receipt.accountable", "payment.supplier", "payment.supplierAdvance", "payment.customer", "payment.customerAdvance", "payment.expense", "receipt.customer", "receipt.customerAdvance", "receipt.supplier", "receipt.supplierAdvance", "receipt.income", "transfer.money"],
}

export async function affectedByRule(orgId: string, input: AccountRuleInput): Promise<Affected> {
  const kinds = FACTS_OF[input.role]
  const none: Affected = { count: 0, from: null, to: null, days: [], documents: [] }
  if (!kinds) return none
  const money = input.role === "money"
  const settlements = !money && !OF_GOODS.includes(input.role)
  const before = await readRulesInForce(orgId)
  const same = (rule: AccountRule) => rule.role === input.role && rule.legalEntityId === input.legalEntityId && rule.groupKey === input.groupKey && rule.validFrom === input.validFrom
  const after = rulesInForce([...before.filter((rule) => !same(rule)), { ...input, revision: 1, supplied: false }])
  const rows = (await prisma.$queryRaw`
    SELECT f."legalEntityId", g."key" AS "group", COALESCE(NULLIF(f."rulesDay", ''), to_char(f."date", 'YYYY-MM-DD')) AS "day", f."documentId", SUM(f."amount")::text AS "amount"
      FROM "erp_facts" f LEFT JOIN "products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     CROSS JOIN LATERAL (VALUES
       (CASE WHEN NOT ${money}::boolean THEN COALESCE(p."erpKind", 'goods') WHEN f."placeAccount" = '' THEN f."placeId" END),
       (CASE WHEN ${money}::boolean AND f."kind" = 'transfer.money' AND f."account" = '' THEN f."otherPlaceId" END)) g("key")
     WHERE f."organizationId" = ${orgId} AND g."key" IS NOT NULL AND (${money}::boolean OR f."account" = '' OR f."placeId" = '') AND f."kind" IN (${Prisma.join([...kinds])}) AND COALESCE(NULLIF(f."rulesDay", ''), to_char(f."date", 'YYYY-MM-DD')) >= ${input.validFrom}
       AND (${input.legalEntityId} = '' OR f."legalEntityId" = ${input.legalEntityId})
       AND (${settlements || input.groupKey === ""} OR g."key" = ${input.groupKey})
     GROUP BY 1, 2, 3, 4 HAVING SUM(f."amount") <> 0`) as { legalEntityId: string; group: string; day: string; documentId: string; amount: string }[]
  // The same place and day asks once, whatever number of documents it has.
  const changes = new Map<string, boolean>()
  const documents = new Map<string, { day: string; units: bigint }>()
  for (const row of rows) {
    const groupKey = settlements ? "" : row.group
    const key = `${row.legalEntityId}|${groupKey}|${row.day}`
    if (!changes.has(key)) {
      const question = { role: input.role, legalEntityId: row.legalEntityId, groupKey, day: row.day }
      changes.set(key, accountFor(before, question).code !== accountFor(after, question).code)
    }
    if (!changes.get(key)) continue
    const one = documents.get(row.documentId)
    // Money between two places of ours is one sum, whichever of the two takes another account.
    documents.set(row.documentId, { day: row.day, units: (money ? 0n : one?.units ?? 0n) + toUnits(row.amount, SCALE.money) })
  }
  if (!documents.size) return none
  const perDay = new Map<string, number>()
  for (const { day } of documents.values()) perDay.set(day, (perDay.get(day) ?? 0) + 1)
  const days = [...perDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, count]) => ({ day, count }))
  const newest = [...documents.entries()].sort(([, a], [, b]) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)).slice(0, SHOWN).map(([id]) => id)
  return {
    count: documents.size, from: days[0].day, to: days[days.length - 1].day, days,
    documents: await glances(orgId, new Map([...documents.entries()].map(([id, { units }]) => [id, units])), newest),
  }
}
