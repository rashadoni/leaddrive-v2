/**
 * «Закрытие счетов 202» of a month in the database (ERP card 047b; rules B-511–B-517, D-5.16): what the workshop's account holds, what was made and where it
 * went are read from the books, the count is output-cost.ts, and the difference with the planned price is written by the month's own document — sums without a
 * quantity on its last second. The same count again writes nothing; taken back, the goods stand at the planned price once more.
 */
import { Prisma } from "@prisma/client"
import { ensureAccountRules } from "@/lib/erp/account-rules-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { MONTH_OPERATION_KIND, PRODUCTION_KIND } from "@/lib/erp/documents"
import { factOf, NO_MONEY, type FactKind, type FactLine, type MoneyLines, type ValueLine } from "@/lib/erp/money-books"
import { closingMoment } from "@/lib/erp/month-close"
import { outputCost, type BatchCost, type GonePart, type NamedCost, type OutputBatch, type OutputCost, type PoolCost, type Unfinished } from "@/lib/erp/output-cost"
import { bringBookTo } from "@/lib/erp/posting-store"
import { monthBy } from "@/lib/erp/vat-offset"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's client or its transaction, as the other ERP stores take it
type Db = any
const units = (sum: unknown) => toUnits(String(sum ?? "0"), SCALE.money)
const pieces = (count: unknown) => toUnits(String(count ?? "0"), SCALE.quantity)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const first = (month: string) => `${month}-01`
export interface OutputPlace { legalEntityId: string; month: string }

/** The group beside the workshop's account, of an entry written by hand. */
const groupOf = (about: "debitAbout" | "creditAbout") => Prisma.raw(`COALESCE((SELECT a->>'id' FROM jsonb_array_elements(e."${about}") a WHERE a->>'kind' = 'itemGroups' LIMIT 1), '')`)
/** The document that writes the difference itself is not among what it is counted from: the one of this month. The wear of the month and the late shares of customs and carriage are costs like any other. */
const without = (place: OutputPlace, alias: string) => Prisma.sql`NOT EXISTS (SELECT 1 FROM "erp_documents" own WHERE own."organizationId" = ${Prisma.raw(alias)}."organizationId" AND own."id" = ${Prisma.raw(alias)}."documentId"
  AND own."kind" = ${MONTH_OPERATION_KIND} AND own."operation" NOT IN ('wear', 'cost_adjustment') AND own."date" >= ${first(place.month)}::date)`

export interface GoneFact { kind: FactKind; account: string; costItemId: string; itemGroupId: string; madeItemId: string; rulesDay: string }
/** Everything the count of a month is made of, as the books say it now. */
export interface OutputSources { batches: OutputBatch[]; costs: PoolCost[]; named: NamedCost[]; unfinished: Unfinished[]; gone: (GonePart & { fact: GoneFact })[] }

/** What was made in the month: the batches of its reports, less what a storno of the same month took back. */
async function batchesOf(db: Db, orgId: string, place: OutputPlace): Promise<OutputBatch[]> {
  const rows = (await db.$queryRaw`
    SELECT f."layerId", f."itemId", f."itemGroupId", f."account", SUM(f."quantity")::text AS "quantity", SUM(f."amount")::text AS "plan"
      FROM "erp_facts" f JOIN "erp_documents" d ON d."organizationId" = f."organizationId" AND d."id" = f."layerId" AND d."kind" = ${PRODUCTION_KIND}
     WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${place.legalEntityId} AND f."kind" = 'production.output' AND ${without(place, "f")}
       AND d."date" >= ${first(place.month)}::date AND f."date" >= ${first(place.month)}::date AND f."date" < ${first(monthBy(place.month, 1))}::date
     GROUP BY f."layerId", f."itemId", f."itemGroupId", f."account", d."date", d."number" HAVING SUM(f."quantity") > 0
     ORDER BY d."date", d."number", f."layerId", f."itemId", f."itemGroupId"`) as { layerId: string; itemId: string; itemGroupId: string; account: string; quantity: string; plan: string }[]
  return rows.map(({ quantity, plan, ...row }) => ({ ...row, quantity: pieces(quantity), plan: units(plan) }))
}

/** What stands on the accounts of the workshop at the end of the month by group; the month's own document is not in it, unless it is asked for `whole`. */
export async function workshopBalances(db: Db, orgId: string, place: OutputPlace, accounts: readonly string[], whole = false): Promise<PoolCost[]> {
  if (!accounts.length) return []
  const codes = Prisma.sql`ANY(${[...accounts]}::text[])`, till = Prisma.sql`(${first(monthBy(place.month, 1))}::date - 1)`
  const rows = (await db.$queryRaw`
    SELECT x."account", x."itemGroupId", SUM(x."amount")::text AS "cost" FROM (
      SELECT r."debit" AS "account", COALESCE(r."itemGroupId", '') AS "itemGroupId", r."amount", r."documentId" FROM acc_reflection(${orgId}, '0001-01-01'::date, ${till}) r WHERE r."legalEntityId" = ${place.legalEntityId} AND r."debit" = ${codes}
      UNION ALL
      SELECT r."credit", COALESCE(r."itemGroupId", ''), -r."amount", r."documentId" FROM acc_reflection(${orgId}, '0001-01-01'::date, ${till}) r WHERE r."legalEntityId" = ${place.legalEntityId} AND r."credit" = ${codes}
      UNION ALL
      SELECT e."debit", ${groupOf("debitAbout")}, e."amount", e."documentId" FROM "acc_entries" e WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${place.legalEntityId} AND e."date" < ${first(monthBy(place.month, 1))}::date AND e."debit" = ${codes}
      UNION ALL
      SELECT e."credit", ${groupOf("creditAbout")}, -e."amount", e."documentId" FROM "acc_entries" e WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${place.legalEntityId} AND e."date" < ${first(monthBy(place.month, 1))}::date AND e."credit" = ${codes}
    ) x WHERE NOT EXISTS (SELECT 1 FROM "erp_documents" own WHERE own."organizationId" = ${orgId} AND own."id" = x."documentId" AND own."kind" = ${MONTH_OPERATION_KIND} AND own."operation" NOT IN ('wear', 'cost_adjustment') AND own."date" >= ${first(place.month)}::date AND NOT ${whole})
     GROUP BY 1, 2 HAVING SUM(x."amount") <> 0 ORDER BY 1, 2`) as { account: string; itemGroupId: string; cost: string }[]
  return rows.map((row) => ({ ...row, cost: units(row.cost) }))
}

export async function readOutputSources(db: Db, orgId: string, place: OutputPlace): Promise<OutputSources> {
  await ensureAccountRules(orgId)
  const batches = await batchesOf(db, orgId, place)
  const accounts = [...new Set(batches.map((one) => one.account))]
  const layers = [...new Set(batches.map((one) => one.layerId))]
  const end = Prisma.sql`${first(monthBy(place.month, 1))}::date`
  const balances = await workshopBalances(db, orgId, place, accounts)
  const plans = new Map<string, bigint>()
  for (const one of batches) plans.set(`${one.account}|${one.itemGroupId}`, (plans.get(`${one.account}|${one.itemGroupId}`) ?? 0n) + one.plan)
  // The output has been taken off the account at its planned price: it is put back, and what it really cost is taken instead.
  const costs = new Map(balances.map((one) => [`${one.account}|${one.itemGroupId}`, one]))
  for (const [key, plan] of plans) {
    const [account, itemGroupId] = [key.slice(0, key.indexOf("|")), key.slice(key.indexOf("|") + 1)]
    costs.set(key, { account, itemGroupId, cost: (costs.get(key)?.cost ?? 0n) + plan })
  }
  const inWork: { account: string; itemGroupId: string; amount: unknown }[] = await db.erpUnfinishedWork.findMany({ where: { organizationId: orgId, legalEntityId: place.legalEntityId, month: new Date(`${first(place.month)}T00:00:00Z`) }, select: { account: true, itemGroupId: true, amount: true } })
  const unfinished = inWork.map((one) => ({ account: one.account, itemGroupId: one.itemGroupId, amount: units(one.amount) }))
  if (!layers.length) return { batches, costs: [...costs.values()], named: [], unfinished, gone: [] }
  const named = (await db.$queryRaw`
    SELECT f."account", f."itemGroupId", f."madeItemId" AS "itemId", SUM(f."amount")::text AS "amount" FROM "erp_facts" f
     WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${place.legalEntityId} AND f."kind" IN ('production.material', 'production.waste') AND f."madeItemId" <> '' AND ${without(place, "f")}
       AND f."date" >= ${first(place.month)}::date AND f."date" < ${end}
     GROUP BY 1, 2, 3 HAVING SUM(f."amount") <> 0 ORDER BY 1, 2, 3`) as { account: string; itemGroupId: string; itemId: string; amount: string }[]
  // A rule of accounts that changed within the month: the share goes where the goods of that very day went (rule B-512). Otherwise one day stands for all.
  const [{ changed }] = (await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM "erp_account_rules" WHERE "organizationId" = ${orgId} AND "validFrom" > ${first(place.month)}::date AND "validFrom" < ${end}) AS "changed"`) as { changed: boolean }[]
  const went = (await db.$queryRaw`
    SELECT f."layerId", f."itemId", f."kind", f."account", f."costItemId", f."itemGroupId", f."madeItemId", ${changed ? Prisma.sql`COALESCE(NULLIF(f."rulesDay", ''), to_char(f."date", 'YYYY-MM-DD'))` : Prisma.sql`''`} AS "rulesDay", SUM(f."quantity")::text AS "quantity"
      FROM "erp_facts" f
     WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${place.legalEntityId} AND f."kind" IN ('sale.cost', 'writeoff.cost', 'requisition.cost', 'return.cost', 'production.material') AND f."layerId" IN (${Prisma.join(layers)}) AND ${without(place, "f")} AND f."date" < ${end}
     GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 HAVING SUM(f."quantity") <> 0 ORDER BY 1, 2, 3, 4, 5, 6, 7, 8`) as (GoneFact & { layerId: string; itemId: string; quantity: string })[]
  const made = new Set(batches.map((one) => `${one.layerId}|${one.itemId}`)), workshop = new Set(accounts)
  return {
    batches, costs: [...costs.values()], named: named.map((one) => ({ ...one, amount: units(one.amount) })), unfinished,
    gone: went.filter((one) => made.has(`${one.layerId}|${one.itemId}`)).map(({ layerId, itemId, quantity, ...fact }, index) => ({
      key: String(index), layerId, itemId, quantity: pieces(quantity), fact,
      into: workshop.has(fact.account) ? { account: fact.account, itemGroupId: fact.itemGroupId, madeItemId: fact.madeItemId } : null,
    })),
  }
}

/** What the month's document says to the books: the difference of each batch, and the share of it that what has left carries along (rules B-511, B-512). */
export function outputMoney(place: OutputPlace, sources: OutputSources, cost: OutputCost): MoneyLines {
  const date = closingMoment(place.month), { legalEntityId } = place
  const facts: FactLine[] = [], value: ValueLine[] = []
  const line = (one: { layerId: string; itemId: string }, direction: ValueLine["direction"], sum: bigint) => { if (sum !== 0n) value.push({ legalEntityId, itemId: one.itemId, layerId: one.layerId, date, direction, quantity: "0", amount: money(sum) }) }
  const adjusted = (one: BatchCost, itemGroupId: string, sum: bigint) => { if (sum !== 0n) facts.push(factOf({ legalEntityId, kind: "production.output", date, itemId: one.itemId, layerId: one.layerId, account: one.account, itemGroupId, amount: money(sum) })) }
  for (const one of cost.batches) {
    // The part of the costs of all the products leaves the account where it stands: beside no group (rule B-515).
    if (one.itemGroupId) { adjusted(one, one.itemGroupId, one.own - one.plan); adjusted(one, "", one.common) }
    else adjusted(one, "", one.own + one.common - one.plan)
    line(one, "in", one.own + one.common - one.plan)
  }
  sources.gone.forEach((one, index) => {
    const sum = cost.gone[index]
    if (sum === 0n) return
    facts.push(factOf({ ...one.fact, legalEntityId, date, itemId: one.itemId, layerId: one.layerId, amount: money(sum) }))
    line(one, "out", sum)
  })
  return { ...NO_MONEY, facts, value }
}

/** What the count could not do as it was asked: named in the closing, and the month is «Выполнено с ошибками» (rules B-513, B-517). */
export interface OutputProblem { code: "UNFINISHED_OVER" | "COSTS_BELOW" | "OUTPUT_RESTLESS"; id: string; name: string }
async function problemsOf(db: Db, orgId: string, cost: OutputCost): Promise<OutputProblem[]> {
  const groups = [...new Set(cost.wrong.map((one) => one.itemGroupId).filter(Boolean))]
  const [names, items]: { id: string; name: string }[][] = [
    groups.length ? await db.erpNomenclatureGroup.findMany({ where: { organizationId: orgId, id: { in: groups } }, select: { id: true, name: true } }) : [],
    cost.restless.length ? await db.product.findMany({ where: { organizationId: orgId, id: { in: cost.restless } }, select: { id: true, name: true } }) : [],
  ]
  return [...cost.wrong.map((one) => ({ code: one.code, id: one.itemGroupId, name: names.find((group) => group.id === one.itemGroupId)?.name ?? "" })), ...items.map((one) => ({ code: "OUTPUT_RESTLESS" as const, ...one }))]
}

/** Nobody posts goods while the month is counted: what is read is what is written. */
export const holdGoods = (tx: Db, orgId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wh_book:${orgId}`}))`

/** «Выполнить операцию»: the document of the month brought to what the costs of the month say; what is said already is not written again. */
export async function bringOutputCost(tx: Db, orgId: string, userId: string, documentId: string, place: OutputPlace, now: string): Promise<OutputProblem[]> {
  await holdGoods(tx, orgId)
  const sources = await readOutputSources(tx, orgId, place)
  const cost = outputCost(sources)
  // Products that never come to rest are left at the planned price: a sum nobody can check is not written.
  await write(tx, orgId, userId, documentId, place, now, cost.settled ? outputMoney(place, sources, cost) : NO_MONEY)
  return problemsOf(tx, orgId, cost)
}
/** «Отменить операцию»: its entries are taken back, and the goods stand at the planned price (rule D-5.16). */
export async function takeBackOutputCost(tx: Db, orgId: string, userId: string, documentId: string, place: OutputPlace, now: string): Promise<void> {
  await holdGoods(tx, orgId)
  await write(tx, orgId, userId, documentId, place, now, NO_MONEY)
}
async function write(tx: Db, orgId: string, userId: string, id: string, place: OutputPlace, now: string, wanted: MoneyLines): Promise<void> {
  const { postingNo }: { postingNo: number } = await tx.erpDocument.findFirstOrThrow({ where: { organizationId: orgId, id }, select: { postingNo: true } })
  const last = await bringBookTo(tx, orgId, userId, { id, postingNo, date: closingMoment(place.month), kind: "cost_adjustment" }, [], now, wanted)
  if (last !== postingNo) await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { postingNo: last } })
}
