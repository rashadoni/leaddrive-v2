import type { ErpAccountRule } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import {
  accountFor, BEGINNING, CASH_DESK, groupCodes, REQUISITION_COST, RULE_KINDS, RULE_TABLES, rulesInForce, SUPPLIED_RULES, suits, SURPLUS_INCOME, takesCosts, takesIncome, WRITEOFF_COST,
  type AccountRule, type AccountRuleInput, type NamingKind, type RuleKind, type RuleRole, type RuleTable,
} from "@/lib/erp/account-rules"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { closedThrough } from "@/lib/erp/books-state"
import type { ChartAccount } from "@/lib/erp/chart"
import { ensureChart, readChart } from "@/lib/erp/chart-store"
import { organizationClock } from "@/lib/erp/organization-clock"
import { ITEM_KINDS, type ItemKind } from "@/lib/erp/nomenclature"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"

/** Reads and writes of the rules of accounts (ERP card 023). Runs under the tenant's RLS scope of the route. */
export interface RuleEdition extends AccountRule { id: string; reason: string; authorName: string; createdAt: string }

const asDay = (day: string) => new Date(`${day}T00:00:00Z`)
const SUPPLY = Object.entries(SUPPLIED_RULES).flatMap(([groupKey, accounts]) => Object.entries(accounts).map(([role, accountCode]) => ({ id: `supplied:${role}:${groupKey}`, role, groupKey, accountCode })))

/** The eleven rows that come with the program stand there before anybody opened the tables; two readers at once lay them once. */
export async function ensureAccountRules(orgId: string): Promise<void> {
  const there = await prisma.erpAccountRule.count({ where: { organizationId: orgId, supplied: true } })
  if (there >= SUPPLY.length) return
  await ensureChart(orgId)
  await prisma.erpAccountRule.createMany({ data: SUPPLY.map((rule) => ({ organizationId: orgId, ...rule, validFrom: asDay(BEGINNING), supplied: true })), skipDuplicates: true })
}

const ruleOf = (row: ErpAccountRule): AccountRule & { id: string } => ({
  id: row.id, role: row.role as RuleRole, legalEntityId: row.legalEntityId, groupKey: row.groupKey, validFrom: row.validFrom.toISOString().slice(0, 10),
  revision: row.revision, accountCode: row.accountCode, supplied: row.supplied,
})

/** What a document asks: the rules that stand, without their history. */
export async function readRulesInForce(orgId: string): Promise<AccountRule[]> {
  await ensureAccountRules(orgId)
  const rows: ErpAccountRule[] = await prisma.erpAccountRule.findMany({ where: { organizationId: orgId } })
  return rulesInForce(rows.map(ruleOf))
}

/** The three tables with every edition of every rule: who changed what and when (rule A-47). */
export async function readAccountRules(orgId: string): Promise<{
  editions: RuleEdition[]; accounts: ChartAccount[]; legalEntities: { id: string; name: string }[]; today: string
  /** The rows of «Счета учёта денежных средств»: our bank accounts; the cash desk stands beside them by its own key. */
  places: { id: string; bankName: string; accountNumber: string; vat: boolean }[]
}> {
  await ensureAccountRules(orgId)
  const [rows, accounts, legalEntities, clock, places]: [ErpAccountRule[], ChartAccount[], { id: string; name: string }[], (at: Date) => string, { id: string; bankName: string; accountNumber: string | null; accountKind: string }[]] = await Promise.all([
    prisma.erpAccountRule.findMany({ where: { organizationId: orgId }, orderBy: [{ createdAt: "asc" }, { revision: "asc" }] }),
    readChart(orgId),
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }),
    organizationClock(orgId),
    prisma.bankAccount.findMany({ where: { organizationId: orgId, isActive: true, currency: BOOKS_CURRENCY }, select: { id: true, bankName: true, accountNumber: true, accountKind: true }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] }),
  ])
  const authorIds = [...new Set(rows.map((row) => row.createdById).filter(Boolean))]
  const authors: { id: string; name: string | null }[] = authorIds.length ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: authorIds } }, select: { id: true, name: true } }) : []
  const nameOf = new Map(authors.map((user) => [user.id, user.name ?? ""]))
  return {
    editions: rows.map((row) => ({ ...ruleOf(row), reason: row.reason, authorName: nameOf.get(row.createdById) ?? "", createdAt: clock(row.createdAt) })),
    accounts, legalEntities, today: clock(new Date()).slice(0, 10),
    places: places.map((one) => ({ id: one.id, bankName: one.bankName, accountNumber: one.accountNumber ?? "", vat: one.accountKind === "vat_deposit" })),
  }
}

const tableOf = (role: RuleRole): RuleTable => (Object.keys(RULE_TABLES) as RuleTable[]).find((table) => (RULE_TABLES[table] as readonly RuleRole[]).includes(role))!

/**
 * Another account in a cell, from a day on (rules A-37, A-47): a new edition over the one before it. An account that does
 * not suit the cell is refused by its code; a month that is closed keeps its accounts.
 */
export async function setAccount(orgId: string, userId: string, input: AccountRuleInput): Promise<void> {
  const table = tableOf(input.role)
  // «Счета учёта денежных средств» (card 031): a row is one of our bank accounts, or the cash desk.
  if (table === "money") {
    if (input.groupKey !== CASH_DESK && !(input.groupKey && (await prisma.bankAccount.findFirst({ where: { organizationId: orgId, id: input.groupKey }, select: { id: true } })))) throw new ErpRefusal("RULE_KIND_UNKNOWN", 400)
  } else if (table === "settlements" ? input.groupKey !== "" : input.groupKey !== "" && !RULE_KINDS.includes(input.groupKey as RuleKind)) throw new ErpRefusal("RULE_KIND_UNKNOWN", 400)
  const legalEntities: { id: string }[] = await prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, ...(input.legalEntityId ? { id: input.legalEntityId } : {}) }, select: { id: true } })
  if (input.legalEntityId && !legalEntities.length) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  for (const entity of legalEntities) {
    const closed = await closedThrough(orgId, entity.id)
    if (closed !== null && input.validFrom <= closed) throw new ErpRefusal("PERIOD_CLOSED", 409, { through: closed })
  }
  await ensureAccountRules(orgId)
  if (input.accountCode !== null) {
    const accounts = await readChart(orgId)
    const account = accounts.find((one) => one.code === input.accountCode)
    if (!account || !suits(input.role, account, groupCodes(accounts))) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { account: input.accountCode })
  }
  const { role, legalEntityId, groupKey, validFrom, accountCode } = input
  const key = { organizationId: orgId, role, legalEntityId, groupKey, validFrom: asDay(validFrom) }
  const before = await prisma.$transaction(async (tx: typeof prisma) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_account_rule:${orgId}:${role}:${legalEntityId}:${groupKey}`}))`
    const last: ErpAccountRule | null = await tx.erpAccountRule.findFirst({ where: key, orderBy: { revision: "desc" } })
    if (last ? last.accountCode === accountCode : accountCode === null) throw new ErpRefusal(accountCode === null ? "RULE_NOT_FOUND" : "RULE_SAME", 409)
    await tx.erpAccountRule.create({ data: { ...key, revision: (last?.revision ?? 0) + 1, accountCode, reason: input.reason ?? "", createdById: userId } })
    return last?.accountCode ?? null
  })
  await logAudit(orgId, "update", "erp_account_rule", [role, legalEntityId, groupKey, validFrom].join(":"), `${role} ${accountCode ?? "—"}`, {
    oldValue: { account: before }, newValue: { account: accountCode, from: validFrom, kind: groupKey, legalEntityId }, userId,
  })
}

// The accounts a document takes (rule A-46): read, never kept in the document — the rule of its day says them.

export interface DocumentAccounts {
  /** By «Вид номенклатуры» of the item. */
  kinds: Record<ItemKind, Record<"stock" | "inputVat" | "income" | "expense" | "saleVat", string | null>>
  settlement: Record<"supplier" | "advanceOut" | "customer" | "advanceIn", string | null>
  names: Record<string, string>
}
export async function documentAccounts(orgId: string, legalEntityId: string, day: string): Promise<DocumentAccounts> {
  const rules = await readRulesInForce(orgId)
  const ask = (role: RuleRole, groupKey: string) => accountFor(rules, { role, legalEntityId, groupKey, day }).code
  const kinds = Object.fromEntries(ITEM_KINDS.map((kind) => [kind, Object.fromEntries(RULE_TABLES.items.map((role) => [role, ask(role, kind)]))])) as DocumentAccounts["kinds"]
  const settlement = Object.fromEntries(RULE_TABLES.settlements.map((role) => [role, ask(role, "")])) as DocumentAccounts["settlement"]
  const codes = [...new Set([...Object.values(kinds).flatMap((one) => Object.values(one)), ...Object.values(settlement)].filter((code): code is string => Boolean(code)))]
  return { kinds, settlement, names: await accountNames(orgId, codes) }
}
export async function accountNames(orgId: string, codes: readonly string[]): Promise<Record<string, string>> {
  const rows: { code: string; name: string }[] = codes.length ? await prisma.erpAccount.findMany({ where: { organizationId: orgId, code: { in: [...codes] } }, select: { code: true, name: true } }) : []
  return Object.fromEntries(rows.map((row) => [row.code, row.name]))
}
/** «Вид номенклатуры» of the goods of a document; one without a kind is goods. */
export async function kindsOfItems(orgId: string, ids: readonly string[]): Promise<Record<string, ItemKind>> {
  const rows: { id: string; erpKind: string | null }[] = ids.length ? await prisma.product.findMany({ where: { organizationId: orgId, id: { in: [...ids] } }, select: { id: true, erpKind: true } }) : []
  return Object.fromEntries(rows.map((row) => [row.id, (row.erpKind ?? "goods") as ItemKind]))
}

// The account a document names itself (rules A-46a, B-444, B-454): «Счёт затрат», «Счёт расходов», «Счёт доходов»

export interface CostChoice {
  accounts: { code: string; name: string; /** Kept by «Статьи затрат», of an income — by «Прочие доходы и расходы». */ byItem: boolean }[]
  items: { id: string; name: string }[]
  /** What a new document starts with; "" — nothing, a person names it. */
  usual: { account: string; itemId: string }
}
const SUPPLIED_COST_ITEM = "supplied:materials-written-off"
/** «Materialların silinməsi»: the cost item the program puts; a person's own of that name is taken as it is. */
async function usualCostItem(orgId: string): Promise<string> {
  const named: { id: string } | null = await prisma.erpCostItem.findFirst({ where: { organizationId: orgId, name: REQUISITION_COST.item }, select: { id: true } })
  if (named) return named.id
  await prisma.erpCostItem.createMany({ data: [{ organizationId: orgId, id: SUPPLIED_COST_ITEM, name: REQUISITION_COST.item }], skipDuplicates: true })
  return SUPPLIED_COST_ITEM
}
export async function readCostChoice(orgId: string, kind: NamingKind = "requisition"): Promise<CostChoice> {
  const accounts = await readChart(orgId)
  const itemId = kind === "requisition" ? await usualCostItem(orgId) : ""
  const income = kind === "surplus"
  const named = { where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } } as const
  const items: { id: string; name: string }[] = income ? await prisma.erpOtherIncomeExpense.findMany(named) : await prisma.erpCostItem.findMany(named)
  const groups = groupCodes(accounts)
  const fits = income ? takesIncome : takesCosts
  // Taken out of the chart, it is not put: the document waits until a person names another.
  const ownIncome = accounts.some((account) => account.code === SURPLUS_INCOME && fits(account, groups)) ? SURPLUS_INCOME : ""
  return {
    accounts: accounts.filter((account) => fits(account, groups))
      .map((account) => ({ code: account.code, name: account.name, byItem: account.subkonto.some((one) => one.kind === (income ? "otherIncomeExpenses" : "costItems")) })),
    items, usual: { account: income ? ownIncome : kind === "writeoff" ? WRITEOFF_COST : REQUISITION_COST.account, itemId },
  }
}
export interface CostPlace { costAccount: string | null; costItemId: string | null }
/** «Digər xərclər»: the article a line of a service starts with (rule A-46b); a person's own of that name is taken as it is. */
const SERVICE_COST_ITEM = { id: "supplied:other-costs", name: "Digər xərclər" } as const
async function serviceCostItem(orgId: string): Promise<string> {
  const named: { id: string } | null = await prisma.erpCostItem.findFirst({ where: { organizationId: orgId, name: SERVICE_COST_ITEM.name }, select: { id: true } })
  if (named) return named.id
  await prisma.erpCostItem.createMany({ data: [{ organizationId: orgId, ...SERVICE_COST_ITEM }], skipDuplicates: true })
  return SERVICE_COST_ITEM.id
}
/**
 * «Счёт затрат» of a service and of a requisition (rule A-46b): a new one takes «Основной счёт учёта затрат» of the organization's policy on
 * the day of the document — a group too, when the policy names one, as the program does. Beside it stand «Digər xərclər» of a service and
 * «Materialların silinməsi» of a requisition. Without a policy a requisition keeps the program's own account, and a service waits for a person.
 */
export async function readPolicyChoice(orgId: string, kind: "requisition" | "services", legalEntityId: string, day: string): Promise<CostChoice> {
  const services = kind === "services"
  const [choice, article, policy, accounts] = await Promise.all([readCostChoice(orgId, services ? "writeoff" : "requisition"), services ? serviceCostItem(orgId) : null, policyOnDay(orgId, legalEntityId, day), readChart(orgId)])
  const itemId = article ?? choice.usual.itemId
  const own = accounts.find((account) => account.code === policy)
  const shown = !own || choice.accounts.some((account) => account.code === own.code) ? choice.accounts
    : [...choice.accounts, { code: own.code, name: own.name, byItem: own.subkonto.some((one) => one.kind === "costItems") }].sort((a, b) => (a.code < b.code ? -1 : 1))
  const items = choice.items.some((one) => one.id === itemId) ? choice.items : [...choice.items, { id: itemId, name: SERVICE_COST_ITEM.name }]
  return { accounts: shown, items, usual: { account: own?.code ?? (services ? "" : choice.usual.account), itemId } }
}
/** «Основной счёт учёта затрат» of the organization's policy on a day; "" — it has no policy yet. */
export async function policyOnDay(orgId: string, legalEntityId: string, day: string): Promise<string> {
  const row: { costAccount: string } | null = await prisma.erpAccountingPolicy.findFirst({
    where: { organizationId: orgId, legalEntityId, validFrom: { lte: new Date(`${day}T00:00:00.000Z`) } }, orderBy: { validFrom: "desc" }, select: { costAccount: true },
  })
  return row?.costAccount ?? ""
}
/** What stands in the document: the account a person chose, or the program's own; an account that keeps no cost items has none. */
export async function costPlaces(orgId: string, kind: NamingKind, asked: readonly Partial<CostPlace>[]): Promise<CostPlace[]> {
  return placesOf(orgId, await readCostChoice(orgId, kind), asked)
}
export async function placesOf(orgId: string, choice: CostChoice, asked: readonly Partial<CostPlace>[]): Promise<CostPlace[]> {
  return asked.map((one) => {
    const code = one.costAccount || choice.usual.account
    if (!code) return { costAccount: null, costItemId: null }
    const account = choice.accounts.find((each) => each.code === code)
    if (!account) throw new ErpRefusal("ACCOUNT_NOT_IN_LIST", 400, { account: code, field: "costAccount" })
    if (!account.byItem) return { costAccount: code, costItemId: null }
    const costItemId = one.costItemId || (code === choice.usual.account ? choice.usual.itemId : "") || null
    if (costItemId && !choice.items.some((each) => each.id === costItemId)) throw new ErpRefusal("ITEM_NOT_FOUND", 404, { field: "costItemId" })
    return { costAccount: code, costItemId }
  })
}

// One item by its accounts (rule B-435)

export interface HeldByAccount { itemId: string; account: string; quantity: string }
/**
 * What a warehouse holds at a moment, each item by the accounts its moves went to: a rule that begins in the middle of
 * the year leaves what came before it on the old account. Only what is not nothing; `itemIds` — these alone.
 */
export async function stockByAccount(orgId: string, place: { legalEntityId: string; warehouseId: string; at: string }, itemIds?: readonly string[]): Promise<HeldByAccount[]> {
  if (itemIds && !itemIds.length) return []
  const rules = await readRulesInForce(orgId)
  const days = [...new Set(rules.filter((rule) => rule.role === "stock" && rule.validFrom > BEGINNING && (!rule.legalEntityId || rule.legalEntityId === place.legalEntityId)).map((rule) => rule.validFrom))].sort()
  const only = itemIds ? [...new Set(itemIds)] : null
  // Which stretch between two beginnings a move falls into; a document of the day itself is already under the new rule.
  const rows = (await prisma.$queryRaw`
    SELECT "itemId", COALESCE((SELECT count(*) FROM unnest(${days}::text[]) AS starts(day) WHERE starts.day::date <= "date"::date), 0)::int AS "stretch",
           SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END)::text AS "quantity"
      FROM "wh_stock_moves"
     WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${place.legalEntityId} AND "warehouseId" = ${place.warehouseId} AND "date" <= ${place.at}::timestamp
       AND (${only === null} OR "itemId" = ANY(${only ?? []}::text[]))
     GROUP BY 1, 2`) as { itemId: string; stretch: number; quantity: string }[]
  const kinds = await kindsOfItems(orgId, [...new Set(rows.map((row) => row.itemId))])
  const sums = new Map<string, { itemId: string; account: string; units: bigint }>()
  for (const row of rows) {
    const account = accountFor(rules, { role: "stock", legalEntityId: place.legalEntityId, groupKey: kinds[row.itemId] ?? "goods", day: row.stretch === 0 ? BEGINNING : days[row.stretch - 1] }).code ?? ""
    const key = `${row.itemId}|${account}`
    const one = sums.get(key) ?? { itemId: row.itemId, account, units: 0n }
    one.units += toUnits(row.quantity, SCALE.quantity)
    sums.set(key, one)
  }
  return [...sums.values()].filter((one) => one.units !== 0n).map(({ itemId, account, units }) => ({ itemId, account, quantity: fromUnits(units, SCALE.quantity) }))
}
