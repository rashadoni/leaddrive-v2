/**
 * «Себестоимость месяца» as its people read it (ERP card 047b; rules B-513–B-516, D-5.18): each product with its plan, its cost and what it is made of, everything
 * the workshop spent, what stays in work — counted from the books as they stand now, by the very count the closing writes. Two things are written here: the word
 * about what stays in work, and an expense nobody counts for us yet — as an «Операция» of the accountant.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { closedFor } from "@/lib/erp/change-ban-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { MONTH_OPERATION_KIND, type BookKind } from "@/lib/erp/documents"
import { inTransaction, wallClock } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { closingMoment } from "@/lib/erp/month-close"
import type { Closer } from "@/lib/erp/month-close-store"
import { writeOperation } from "@/lib/erp/operations-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { calculationOf, COST_SORTS, outputCost, type CostLine, type CostSort } from "@/lib/erp/output-cost"
import { readOutputSources, workshopBalances, type OutputPlace } from "@/lib/erp/output-cost-store"
import { lastDayOf, monthBy } from "@/lib/erp/vat-offset"
import { PRODUCTION_COST_ACCOUNT } from "@/lib/erp/production"

const units = (sum: unknown) => toUnits(String(sum ?? "0"), SCALE.money)
const pieces = (count: unknown) => toUnits(String(count ?? "0"), SCALE.quantity)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const quantity = (count: bigint) => fromUnits(count, SCALE.quantity)
const first = (month: string) => `${month}-01`
const plus = (values: readonly bigint[]) => values.reduce((all, one) => all + one, 0n)
/** A sum over a quantity of whole thousandths, to the kopeck. */
const each = (sum: bigint, count: bigint) => (count > 0n ? money(((sum < 0n ? -1n : 1n) * ((sum < 0n ? -sum : sum) * 1000n * 2n + count)) / (2n * count)) : "0.00")

export interface OutputPiece { key: string; sort: CostSort; /** What was cut off and came back to the warehouse. */ waste: boolean; article: string; name: string; unit: string; quantity: string | null; price: string | null; amount: string }
export interface OutputProduct {
  itemId: string; name: string; unit: string; quantity: string; plan: string; actual: string; difference: string; planPrice: string; price: string
  /** By what it is made of, in the order of COST_SORTS. */
  sorts: Record<CostSort, string>
  pieces: OutputPiece[]
}
export interface OutputExpense { key: string; sort: CostSort; /** What it is: a cost item, or the words of the entry. */ name: string; amount: string; group: string; document: { id: string; kind: BookKind; number: string; date: string; content: string } | null }
/** A group of costs: what was gathered, what a person says is still in work, and why something stays. */
export interface OutputGroup { account: string; itemGroupId: string; name: string; cost: string; unfinished: string | null; stays: string; made: boolean; over: boolean }
/** «Себестоимость выпущенной продукции»: a product of a group with its share of the planned sum. */
export interface OutputRow { account: string; group: string; itemId: string; name: string; plan: string; coefficient: string; own: string; common: string; actual: string; difference: string }
export interface OutputView {
  legalEntityId: string; legalEntityName: string; month: string
  products: OutputProduct[]; expenses: OutputExpense[]; groups: OutputGroup[]; rows: OutputRow[]
  /** All that was gathered, what went into the products, and what stays on the account. */
  spent: string; included: string; stays: string
  /** Products that go into one another and never come to rest: nothing is written for them (rule B-517). */
  restless: string[]
  /** «Закрытие счетов 202» of the month: carried out, or not yet; the document its entries stand in; `stale` — the figures here are not the written ones any more. */
  counted: { state: "done" | "failed"; stale: boolean; document: { id: string; number: string } | null } | null
  /** Up to which day this person changes nothing here; null — may. */
  closed: string | null
}

interface Spent { key: string; sort: CostSort; account: string; itemGroupId: string; madeItemId: string; itemId: string; costItemId: string; words: string; quantity: bigint; amount: bigint; documentId: string }
/** What people are paid: the wages, and what the state takes on them. */
const OF_PEOPLE = /^(533|522|521\.0[34]|538)/

/** Everything the accounts of the workshop took in the month, line by line; the output itself and the difference with the plan are not among it. */
async function spentIn(orgId: string, place: OutputPlace, accounts: readonly string[]): Promise<Spent[]> {
  if (!accounts.length) return []
  const codes = Prisma.sql`ANY(${[...accounts]}::text[])`, from = Prisma.sql`${first(place.month)}::date`, till = Prisma.sql`${first(monthBy(place.month, 1))}::date`
  const rows = (await prisma.$queryRaw`
    SELECT x."account", x."itemGroupId", x."madeItemId", x."itemId", x."costItemId", x."words", x."other", x."documentId", x."kind", x."rowNo", SUM(x."quantity")::text AS "quantity", SUM(x."amount")::text AS "amount" FROM (
      SELECT f."account", f."itemGroupId", f."madeItemId", f."itemId", f."costItemId", '' AS "words", '' AS "other", '' AS "documentId", f."kind", 0 AS "rowNo", COALESCE(f."quantity", 0) AS "quantity", f."amount", f."documentId" AS "source"
        FROM "erp_facts" f WHERE f."organizationId" = ${orgId} AND f."legalEntityId" = ${place.legalEntityId} AND f."kind" IN ('production.material', 'production.waste') AND f."account" = ${codes} AND f."date" >= ${from} AND f."date" < ${till}
      UNION ALL
      SELECT CASE WHEN r."debit" = ${codes} THEN r."debit" ELSE r."credit" END, COALESCE(r."itemGroupId", ''), '', COALESCE(r."itemId", ''), COALESCE(r."costItemId", ''), '', CASE WHEN r."debit" = ${codes} THEN r."credit" ELSE r."debit" END, r."documentId", r."kind", 0,
             COALESCE(r."quantity", 0), CASE WHEN r."debit" = ${codes} THEN r."amount" ELSE -r."amount" END, r."documentId"
        FROM acc_reflection(${orgId}, ${from}, ${till} - 1) r WHERE r."legalEntityId" = ${place.legalEntityId} AND r."kind" NOT LIKE 'production.%' AND (r."debit" = ${codes}) IS DISTINCT FROM (r."credit" = ${codes}) AND (r."debit" = ${codes} OR r."credit" = ${codes})
      UNION ALL
      SELECT s."code", COALESCE((SELECT a->>'id' FROM jsonb_array_elements(s."about") a WHERE a->>'kind' = 'itemGroups' LIMIT 1), ''), '', '', COALESCE((SELECT a->>'id' FROM jsonb_array_elements(s."about") a WHERE a->>'kind' = 'costItems' LIMIT 1), ''),
             e."content", COALESCE(s."other", ''), e."documentId", 'manual', e."rowNo", 0, s."sign" * e."amount", e."documentId"
        FROM "acc_entries" e CROSS JOIN LATERAL (VALUES (e."debit", e."debitAbout", e."credit", 1), (e."credit", e."creditAbout", e."debit", -1)) s("code", "about", "other", "sign")
       WHERE e."organizationId" = ${orgId} AND e."legalEntityId" = ${place.legalEntityId} AND e."date" >= ${from} AND e."date" < ${till} AND s."code" = ${codes}
    ) x WHERE NOT EXISTS (SELECT 1 FROM "erp_documents" own WHERE own."organizationId" = ${orgId} AND own."id" = x."source" AND own."kind" = ${MONTH_OPERATION_KIND})
     GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 HAVING SUM(x."amount") <> 0 OR SUM(x."quantity") <> 0 ORDER BY 9, 8, 10, 4, 5`) as (Omit<Spent, "key" | "sort" | "quantity" | "amount"> & { other: string; kind: string; rowNo: number; quantity: string; amount: string })[]
  return rows.map(({ other, kind, rowNo, ...row }) => {
    const made = kind === "production.material" || kind === "production.waste"
    const sort: CostSort = made || kind === "requisition.cost" ? "material" : OF_PEOPLE.test(other) ? "people" : "other"
    // One material of a group is one line, however many reports it went by; anything else is a line of its document.
    const key = made ? [kind === "production.waste" ? "waste" : "material", row.itemId, row.costItemId].join("|") : [kind, row.documentId, rowNo, row.itemId, row.costItemId].join("|")
    return { ...row, key, sort, quantity: pieces(row.quantity), amount: units(row.amount) }
  })
}

export async function readOutputView(orgId: string, entity: { id: string; name: string }, month: string, who: { userId: string; closes: boolean }): Promise<OutputView> {
  const place: OutputPlace = { legalEntityId: entity.id, month }
  const sources = await readOutputSources(prisma, orgId, place)
  const accounts = [...new Set([...sources.batches.map((one) => one.account), PRODUCTION_COST_ACCOUNT])]
  const cost = outputCost(sources)
  const [spent, before, kept, closed] = [await spentIn(orgId, place, accounts), await workshopBalances(prisma, orgId, { ...place, month: monthBy(month, -1) }, accounts, true),
    await prisma.erpMonthOperation.findFirst({ where: { organizationId: orgId, legalEntityId: entity.id, month: new Date(`${first(month)}T00:00:00Z`), operation: "output_cost", state: { not: "cancelled" } }, select: { state: true, documentId: true } }) as { state: "done" | "failed"; documentId: string | null } | null,
    await closedFor(orgId, { legalEntityId: entity.id, kind: MONTH_OPERATION_KIND, date: closingMoment(month) }, who)]
  // A product that went into another brings its difference with it: a line among the materials of that one.
  const fed: Spent[] = sources.gone.flatMap((one, index) => (one.into && cost.gone[index] !== 0n
    ? [{ key: ["material", one.itemId, one.fact.costItemId].join("|"), sort: "material" as const, ...one.into, itemId: one.itemId, costItemId: one.fact.costItemId, words: "", quantity: 0n, amount: cost.gone[index], documentId: "" }] : []))
  const carried: Spent[] = before.map((one) => ({ key: "before", sort: "before", ...one, madeItemId: "", itemId: "", costItemId: "", words: "", quantity: 0n, amount: one.cost, documentId: "" }))
  const all = [...spent, ...fed, ...carried]
  const lines: CostLine[] = all.map(({ key, sort, account, itemGroupId, madeItemId, quantity: count, amount }) => ({ key, sort, account, itemGroupId, madeItemId, quantity: count, amount }))
  const calculated = calculationOf(cost, lines)
  const unique = (ids: readonly (string | undefined | null)[]) => [...new Set(ids.filter((one): one is string => Boolean(one)))]
  const itemIds = unique([...sources.batches.map((one) => one.itemId), ...all.map((one) => one.itemId)]), groupIds = unique([...all, ...sources.batches, ...sources.unfinished].map((one) => one.itemGroupId))
  const costItemIds = unique(all.map((one) => one.costItemId)), documentIds = unique([...all.map((one) => one.documentId), kept?.documentId])
  type Named = { id: string; name: string }
  const [items, groups, articles, documents]: [(Named & { unit: string | null })[], Named[], Named[], { id: string; kind: BookKind; number: string; date: Date; content: string }[]] = await Promise.all([
    itemIds.length ? prisma.product.findMany({ where: { organizationId: orgId, id: { in: itemIds } }, select: { id: true, name: true, unit: true } }) : [],
    prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId, id: { in: groupIds } }, select: { id: true, name: true } }),
    costItemIds.length ? prisma.erpCostItem.findMany({ where: { organizationId: orgId, id: { in: costItemIds } }, select: { id: true, name: true } }) : [],
    documentIds.length ? prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: documentIds } }, select: { id: true, kind: true, number: true, date: true, content: true } }) : [],
  ])
  const itemOf = new Map(items.map((one) => [one.id, one])), groupOf = new Map(groups.map((one) => [one.id, one.name])), articleOf = new Map(articles.map((one) => [one.id, one.name])), documentOf = new Map(documents.map((one) => [one.id, one]))
  const words = (one: Spent) => itemOf.get(one.itemId)?.name || one.words || documentOf.get(one.documentId)?.content || articleOf.get(one.costItemId) || ""
  const said = new Map(all.map((one) => [one.key, one]))
  const products = unique(sources.batches.map((one) => one.itemId)).map((itemId): OutputProduct => {
    const own = cost.batches.filter((one) => one.itemId === itemId), count = plus(own.map((one) => one.quantity)), plan = plus(own.map((one) => one.plan)), actual = plus(own.map((one) => one.own + one.common))
    const made = (calculated.get(itemId) ?? []).map((piece): OutputPiece => {
      const one = said.get(piece.key)
      return {
        key: piece.key, sort: one?.sort ?? "other", waste: piece.key.startsWith("waste|"), article: articleOf.get(one?.costItemId ?? "") ?? "", name: one ? words(one) : "", unit: itemOf.get(one?.itemId ?? "")?.unit ?? "",
        quantity: piece.quantity !== 0n ? quantity(piece.quantity) : null, price: piece.quantity > 0n ? each(piece.amount, piece.quantity) : null, amount: money(piece.amount),
      }
    })
    const of = (sort: CostSort) => money(plus(made.filter((piece) => piece.sort === sort).map((piece) => units(piece.amount))))
    return {
      itemId, name: itemOf.get(itemId)?.name ?? "", unit: itemOf.get(itemId)?.unit ?? "", quantity: quantity(count), plan: money(plan), actual: money(actual), difference: money(actual - plan), planPrice: each(plan, count), price: each(actual, count),
      sorts: { material: of("material"), people: of("people"), other: of("other"), before: of("before") }, pieces: made,
    }
  })
  const pools = new Map(cost.batches.map((one) => [`${one.account}|${one.itemGroupId}`, { account: one.account, itemGroupId: one.itemGroupId }]))
  for (const one of [...all, ...sources.unfinished]) pools.set(`${one.account}|${one.itemGroupId}`, { account: one.account, itemGroupId: one.itemGroupId })
  const view = [...pools.values()].map(({ account, itemGroupId }): OutputGroup => {
    const here = <T extends { account: string; itemGroupId: string }>(rows: readonly T[]) => rows.filter((one) => one.account === account && one.itemGroupId === itemGroupId)
    const inWork = here(sources.unfinished)[0], stays = plus(here(cost.stays).map((one) => one.cost)), gathered = plus(here(all).map((one) => one.amount))
    const made = cost.batches.some((one) => one.account === account && (!itemGroupId || one.itemGroupId === itemGroupId))
    return { account, itemGroupId, name: groupOf.get(itemGroupId) ?? "", cost: money(gathered), unfinished: inWork ? money(inWork.amount) : null, stays: money(made ? stays : gathered), made, over: here(cost.wrong).some((one) => one.code === "UNFINISHED_OVER") }
  }).filter((one) => one.made || units(one.cost) !== 0n || one.unfinished !== null).sort((a, b) => (a.itemGroupId ? 0 : 1) - (b.itemGroupId ? 0 : 1) || a.name.localeCompare(b.name, "az"))
  const perGroup = new Map<string, { account: string; itemGroupId: string; itemId: string; plan: bigint; own: bigint; common: bigint }>()
  for (const one of cost.batches) {
    const key = `${one.account}|${one.itemGroupId}|${one.itemId}`, was = perGroup.get(key)
    perGroup.set(key, { account: one.account, itemGroupId: one.itemGroupId, itemId: one.itemId, plan: (was?.plan ?? 0n) + one.plan, own: (was?.own ?? 0n) + one.own, common: (was?.common ?? 0n) + one.common })
  }
  const rows = [...perGroup.values()].map((one): OutputRow => {
    const whole = plus([...perGroup.values()].filter((other) => other.account === one.account && other.itemGroupId === one.itemGroupId).map((other) => other.plan))
    return {
      account: one.account, group: groupOf.get(one.itemGroupId) ?? "", itemId: one.itemId, name: itemOf.get(one.itemId)?.name ?? "", plan: money(one.plan), coefficient: whole > 0n ? (Number(one.plan) / Number(whole)).toFixed(5) : "0.00000",
      own: money(one.own), common: money(one.common), actual: money(one.own + one.common), difference: money(one.own + one.common - one.plan),
    }
  })
  const expenses = new Map<string, OutputExpense & { sum: bigint }>()
  for (const one of [...spent, ...carried]) {
    // The materials of all the reports are one line: what they were is in the calculation of each product.
    const key = one.sort === "material" && !one.documentId ? "material" : one.sort === "before" ? "before" : one.key, was = expenses.get(key), document = documentOf.get(one.documentId)
    expenses.set(key, {
      key, sort: one.sort, name: key === "material" || key === "before" ? "" : one.words || document?.content || articleOf.get(one.costItemId) || words(one), sum: (was?.sum ?? 0n) + one.amount, amount: "0.00", group: key === "material" || key === "before" ? "" : groupOf.get(one.itemGroupId) ?? "",
      document: document ? { id: document.id, kind: document.kind, number: document.number, date: wallClock(document.date), content: document.content } : null,
    })
  }
  // What the closing wrote for each product: another figure here means that something came after it.
  const facts: { itemId: string | null; _sum: { amount: unknown } }[] = kept?.documentId ? await prisma.erpFact.groupBy({ by: ["itemId"], where: { organizationId: orgId, documentId: kept.documentId, kind: "production.output" }, _sum: { amount: true } }) : []
  const written = new Map(facts.map((one) => [one.itemId ?? "", units(one._sum.amount)]))
  const total = plus([...spent, ...carried].map((one) => one.amount)), included = plus(cost.batches.map((one) => one.own + one.common)), paper = documentOf.get(kept?.documentId ?? "")
  return {
    legalEntityId: entity.id, legalEntityName: entity.name, month, products, rows, groups: view, expenses: [...expenses.values()].map(({ sum, ...one }) => ({ ...one, amount: money(sum) })).sort((a, b) => COST_SORTS.indexOf(a.sort) - COST_SORTS.indexOf(b.sort) || (a.document?.date ?? "").localeCompare(b.document?.date ?? "")),
    spent: money(total), included: money(included), stays: money(plus(view.map((one) => units(one.stays)))), restless: cost.restless.map((id) => itemOf.get(id)?.name ?? ""),
    counted: kept ? { state: kept.state, stale: [...products.map((one) => one.itemId), ...written.keys()].some((itemId) => (written.get(itemId) ?? 0n) !== units(products.find((one) => one.itemId === itemId)?.difference)), document: paper ? { id: paper.id, number: paper.number } : null } : null, closed,
  }
}

/** Whether this person may change what the month costs: a month closed with a ban is changed by nobody it holds. */
async function mayChange(orgId: string, place: OutputPlace, who: { userId: string; closes: boolean }) {
  if (place.month > (await organizationNow(orgId)).slice(0, 7)) throw new ErpRefusal("MONTH_AHEAD", 409, { field: "month" })
  const until = await closedFor(orgId, { legalEntityId: place.legalEntityId, kind: MONTH_OPERATION_KIND, date: closingMoment(place.month) }, who)
  if (until) throw new ErpRefusal("PERIOD_CLOSED", 409, { until })
}

/** «Незавершённое на конец месяца» of a group (rule B-513): a person's word, kept with the name; null takes it back. */
export async function writeUnfinished(orgId: string, by: Closer, closes: boolean, asked: OutputPlace & { account: string; itemGroupId: string; amount: string | null }): Promise<void> {
  await mayChange(orgId, asked, { userId: by.id, closes })
  const group: { name: string } | null = await prisma.erpNomenclatureGroup.findFirst({ where: { organizationId: orgId, id: asked.itemGroupId }, select: { name: true } })
  if (!group) throw new ErpRefusal("GROUP_NOT_FOUND", 404, { field: "itemGroupId" })
  const key = { organizationId: orgId, legalEntityId: asked.legalEntityId, month: new Date(`${first(asked.month)}T00:00:00Z`), account: asked.account, itemGroupId: asked.itemGroupId }
  const before: { amount: unknown } | null = await prisma.erpUnfinishedWork.findFirst({ where: key, select: { amount: true } })
  const sum = asked.amount === null ? null : units(asked.amount)
  if (sum !== null) {
    const sources = await readOutputSources(prisma, orgId, asked)
    const cost = plus(sources.costs.filter((one) => one.account === asked.account && one.itemGroupId === asked.itemGroupId).map((one) => one.cost))
    // More cannot be in work than was spent; what a product brings here from another group is counted at the closing.
    if (sum > cost && !sources.gone.some((one) => one.into?.itemGroupId === asked.itemGroupId)) throw new ErpRefusal("UNFINISHED_OVER", 409, { field: "amount", spent: money(cost < 0n ? 0n : cost) })
  }
  if ((before ? units(before.amount) : null) === (sum === 0n ? null : sum)) return
  await inTransaction(async (tx) => {
    // The month is asked again when this changes: the row says by which transaction it was written.
    if (sum === null || sum === 0n) await tx.$executeRaw`
      INSERT INTO "erp_unfinished_work" ("organizationId", "legalEntityId", "month", "account", "itemGroupId", "amount", "authorId", "authorName") VALUES (${orgId}, ${asked.legalEntityId}, ${first(asked.month)}::date, ${asked.account}, ${asked.itemGroupId}, 0, ${by.id}, ${by.name})
      ON CONFLICT ("organizationId", "legalEntityId", "month", "account", "itemGroupId") DO UPDATE SET "amount" = 0, "authorId" = EXCLUDED."authorId", "authorName" = EXCLUDED."authorName", "txid" = pg_current_xact_id(), "updatedAt" = CURRENT_TIMESTAMP`
    else await tx.$executeRaw`
      INSERT INTO "erp_unfinished_work" ("organizationId", "legalEntityId", "month", "account", "itemGroupId", "amount", "authorId", "authorName") VALUES (${orgId}, ${asked.legalEntityId}, ${first(asked.month)}::date, ${asked.account}, ${asked.itemGroupId}, ${money(sum)}::numeric, ${by.id}, ${by.name})
      ON CONFLICT ("organizationId", "legalEntityId", "month", "account", "itemGroupId") DO UPDATE SET "amount" = EXCLUDED."amount", "authorId" = EXCLUDED."authorId", "authorName" = EXCLUDED."authorName", "txid" = pg_current_xact_id(), "updatedAt" = CURRENT_TIMESTAMP`
  })
  await logAudit(orgId, "update", "erp_unfinished_work", asked.legalEntityId, `${asked.month} ${group.name}`, { oldValue: { amount: before ? money(units(before.amount)) : null }, newValue: { amount: sum === null ? null : money(sum) }, userId: by.id })
}

/** «Добавить расход» (rule D-5.18): the wages of the workshop, the wear of its machines, whatever is not counted here yet — an «Операция» onto the account of the workshop. */
export async function addExpense(orgId: string, by: Closer, closes: boolean, asked: OutputPlace & { name: string; amount: string; credit: string; itemGroupId: string | null; key?: string }): Promise<{ id: string; number: string }> {
  await mayChange(orgId, asked, { userId: by.id, closes })
  const now = await organizationNow(orgId)
  const group: { id: string; name: string } | null = asked.itemGroupId ? await prisma.erpNomenclatureGroup.findFirst({ where: { organizationId: orgId, id: asked.itemGroupId }, select: { id: true, name: true } }) : null
  if (asked.itemGroupId && !group) throw new ErpRefusal("GROUP_NOT_FOUND", 404, { field: "itemGroupId" })
  // The last day of the month, or today of the one under way; before the month's own document, which stands on the last second.
  const date = asked.month === now.slice(0, 7) ? now : `${lastDayOf(asked.month)}T12:00:00`
  const { id, number } = await writeOperation(orgId, by.id, {
    legalEntityId: asked.legalEntityId, date, content: asked.name, comment: "", ...(asked.key ? { key: asked.key } : {}),
    lines: [{ debit: PRODUCTION_COST_ACCOUNT, credit: asked.credit, debitAbout: group ? [{ kind: "itemGroups", id: group.id, text: group.name }] : [], creditAbout: [], amount: asked.amount, content: asked.name }],
  })
  return { id, number }
}
