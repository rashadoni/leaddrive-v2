import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { sameAccount } from "@/lib/clm/our-bank-accounts"
import { bankAccountLabel, bankAccountProblem, BOOKS_CURRENCY, tidyBankAccount, type BankAccountInput, type BankAccountKind, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { CURRENCIES } from "@/lib/erp/currency"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"

/** Reads and writes of our bank accounts for the books (ERP card 031). Runs under the tenant's RLS scope of the route. */

const SELECT = {
  id: true, legalEntityId: true, accountKind: true, accountName: true, bankName: true, bankCode: true, swiftCode: true, accountNumber: true, currency: true,
  openedOn: true, closedOn: true, isDefault: true, createdAt: true, updatedAt: true,
} as const
interface Kept {
  id: string; legalEntityId: string | null; accountKind: string; accountName: string; bankName: string; bankCode: string | null; swiftCode: string | null; accountNumber: string | null; currency: string
  openedOn: Date | null; closedOn: Date | null; isDefault: boolean; createdAt: Date; updatedAt: Date
}
const dayOf = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)
const asDay = (day: string | null) => (day ? new Date(`${day}T00:00:00Z`) : null)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)

interface Entity { id: string; name: string; bankName: string; bankAccount: string }
const entitiesOf = (orgId: string): Promise<Entity[]> => prisma.erpLegalEntity.findMany({
  where: { organizationId: orgId }, select: { id: true, name: true, bankName: true, bankAccount: true }, orderBy: { createdAt: "asc" },
})

/** How many open bank accounts an organization has. */
export const countOpenAccounts = (orgId: string, legalEntityId: string): Promise<number> => prisma.bankAccount.count({ where: { organizationId: orgId, legalEntityId, closedOn: null } })

/**
 * Our accounts with what is on them. An account nobody gave to an organization is of the only one there is; with several
 * it belongs to none until somebody says whose it is.
 */
/** Our accounts by their number and bank, for a list to choose from: the asked ones, or those in use — of one organization, when it is named. */
export async function bankAccountNames(orgId: string, asked: { ids?: readonly string[]; legalEntityId?: string; most: number }): Promise<{ id: string; text: string }[]> {
  const rows: { id: string; accountName: string; bankName: string; accountNumber: string }[] = await prisma.bankAccount.findMany({
    where: { organizationId: orgId, ...(asked.ids ? { id: { in: [...asked.ids] } } : { isActive: true, ...(asked.legalEntityId ? { legalEntityId: asked.legalEntityId } : {}) }) },
    select: { id: true, accountName: true, bankName: true, accountNumber: true }, orderBy: { accountName: "asc" }, take: asked.most,
  })
  return rows.map((row) => ({ id: row.id, text: [row.accountNumber, row.bankName].filter(Boolean).join(", ") || row.accountName }))
}
export async function readBankAccounts(orgId: string, legalEntityId?: string): Promise<BankAccountRow[]> {
  const [rows, entities, balances, used, opened]: [Kept[], Entity[], { bankAccountId: string; amount: unknown }[], { bankAccountId: string | null; otherBankAccountId: string | null }[], { bankAccountId: string | null }[]] = await Promise.all([
    prisma.bankAccount.findMany({ where: { organizationId: orgId, isActive: true }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], select: SELECT }),
    entitiesOf(orgId),
    prisma.erpCashBalance.findMany({ where: { organizationId: orgId, bankAccountId: { not: "" } }, select: { bankAccountId: true, amount: true } }),
    prisma.erpDocument.findMany({
      where: { organizationId: orgId, OR: [{ bankAccountId: { not: null } }, { otherBankAccountId: { not: null } }] }, distinct: ["bankAccountId", "otherBankAccountId"], select: { bankAccountId: true, otherBankAccountId: true },
    }),
    // The balance the account began with names it too (card 042).
    prisma.erpOpeningLine.findMany({ where: { organizationId: orgId, bankAccountId: { not: null } }, distinct: ["bankAccountId"], select: { bankAccountId: true } }),
  ])
  const only = entities.length === 1 ? entities[0].id : null
  const name = new Map(entities.map((one) => [one.id, one.name]))
  const onIt = new Map<string, bigint>()
  for (const one of balances) onIt.set(one.bankAccountId, (onIt.get(one.bankAccountId) ?? 0n) + toUnits(money(one.amount), SCALE.money))
  const inUse = new Set([...used.flatMap((one) => [one.bankAccountId, one.otherBankAccountId]), ...opened.map((one) => one.bankAccountId)])
  return rows.map((row) => {
    const entity = row.legalEntityId ?? only
    return {
      id: row.id, legalEntityId: entity, legalEntityName: entity ? name.get(entity) ?? "" : "", kind: row.accountKind as BankAccountKind,
      bankName: row.bankName, bankCode: row.bankCode ?? "", swiftCode: row.swiftCode ?? "", accountNumber: row.accountNumber ?? "", currency: row.currency,
      openedOn: dayOf(row.openedOn), closedOn: dayOf(row.closedOn), balance: fromUnits(onIt.get(row.id) ?? 0n, SCALE.money), used: inUse.has(row.id), updatedAt: row.updatedAt.toISOString(),
    }
  }).filter((one) => !legalEntityId || one.legalEntityId === legalEntityId)
}

/** The account written on an organization's card that the list does not have yet: offered, never added by itself. */
export async function accountsOnCards(orgId: string): Promise<{ legalEntityId: string; legalEntityName: string; bankName: string; accountNumber: string }[]> {
  const [rows, entities]: [{ accountNumber: string | null }[], Entity[]] = await Promise.all([
    prisma.bankAccount.findMany({ where: { organizationId: orgId, isActive: true }, select: { accountNumber: true } }), entitiesOf(orgId),
  ])
  return entities.filter((one) => one.bankAccount.trim() && !rows.some((row) => sameAccount(row.accountNumber, one.bankAccount)))
    .map((one) => ({ legalEntityId: one.id, legalEntityName: one.name, bankName: one.bankName, accountNumber: one.bankAccount }))
}

const dataOf = (input: BankAccountInput) => ({
  legalEntityId: input.legalEntityId, accountKind: input.kind, bankName: input.bankName, bankCode: input.bankCode || null, swiftCode: input.swiftCode || null,
  accountNumber: input.accountNumber, openedOn: asDay(input.openedOn), closedOn: asDay(input.closedOn),
})
const facts = (one: BankAccountRow) => ({ legalEntityId: one.legalEntityId, kind: one.kind, bankName: one.bankName, bankCode: one.bankCode, swiftCode: one.swiftCode, accountNumber: one.accountNumber, openedOn: one.openedOn, closedOn: one.closedOn, currency: one.currency })

/** Under the organization's row: one number is one account, whichever of the three modules adds it (as src/app/api/v1/contracts/requisites/banks). */
async function refuseTwin(tx: Prisma.TransactionClient, orgId: string, accountNumber: string, but?: string) {
  await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${orgId} FOR NO KEY UPDATE`
  const active = await tx.bankAccount.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, accountNumber: true } })
  if (active.some((one) => one.id !== but && sameAccount(one.accountNumber, accountNumber))) throw new ErpRefusal("BANK_ACCOUNT_EXISTS", 409, { field: "accountNumber" })
}

async function checked(orgId: string, raw: BankAccountInput): Promise<BankAccountInput> {
  const input = tidyBankAccount(raw)
  const problem = bankAccountProblem(input)
  if (problem) throw new ErpRefusal("BANK_ACCOUNT_FIELD", 400, problem)
  // The VAT is paid in manats: its deposit account is never in another currency.
  if (input.currency !== BOOKS_CURRENCY && (input.kind === "vat_deposit" || !(CURRENCIES as readonly string[]).includes(input.currency))) throw new ErpRefusal("BANK_ACCOUNT_FIELD", 400, { field: "currency", problem: "unknown" })
  if (!(await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { id: true } }))) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  return input
}
async function readOne(orgId: string, id: string): Promise<BankAccountRow> {
  const one = (await readBankAccounts(orgId)).find((row) => row.id === id)
  if (!one) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404)
  return one
}

export async function createBankAccount(orgId: string, userId: string, raw: BankAccountInput): Promise<BankAccountRow> {
  const input = await checked(orgId, raw)
  const id: string = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await refuseTwin(tx, orgId, input.accountNumber)
    const row = await tx.bankAccount.create({ data: { organizationId: orgId, currency: input.currency, accountName: bankAccountLabel(input), ...dataOf(input) }, select: { id: true } })
    await logAudit(orgId, "create", "bank_account", row.id, bankAccountLabel(input), { userId, newValue: { ...input } }, tx)
    return row.id
  })
  return readOne(orgId, id)
}

export async function updateBankAccount(orgId: string, userId: string, id: string, raw: BankAccountInput & { updatedAt: string }): Promise<BankAccountRow> {
  const { updatedAt, ...rest } = raw
  const before = await readOne(orgId, id)
  const input = await checked(orgId, rest)
  if (before.used && before.legalEntityId !== input.legalEntityId) throw new ErpRefusal("BANK_ACCOUNT_USED", 409, { field: "legalEntityId" })
  if (before.used && before.currency !== input.currency) throw new ErpRefusal("BANK_ACCOUNT_USED", 409, { field: "currency" })
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await refuseTwin(tx, orgId, input.accountNumber, id)
    const { count } = await tx.bankAccount.updateMany({ where: { organizationId: orgId, id, updatedAt: new Date(updatedAt) }, data: { currency: input.currency, ...dataOf(input) } })
    if (!count) throw new ErpRefusal("BANK_ACCOUNT_STALE", 409)
    await logAudit(orgId, "update", "bank_account", id, bankAccountLabel(input), { userId, oldValue: facts(before), newValue: { ...input } }, tx)
  })
  return readOne(orgId, id)
}

// «Загрузка данных из файла» (rule A-64, the bank accounts)

export interface LoadedAccount { bankName: string; bankCode: string; swiftCode: string; accountNumber: string; kind: BankAccountKind; openedOn: string | null; legalEntityId: string }
/** The good rows of a table, in the transaction of the load. */
export async function createBankAccountsIn(tx: Prisma.TransactionClient, orgId: string, rows: readonly LoadedAccount[]): Promise<void> {
  for (const row of rows) await refuseTwin(tx, orgId, row.accountNumber)
  await tx.bankAccount.createMany({ data: rows.map((row) => ({ organizationId: orgId, currency: BOOKS_CURRENCY, accountName: bankAccountLabel(row), ...dataOf({ ...row, closedOn: null, currency: BOOKS_CURRENCY }) })) })
}

/** The number and the bank of accounts by their ids, put away in the CRM or not: a paper and a report still name them (ERP card 037). */
export async function bankAccountLabels(orgId: string, ids: readonly string[]): Promise<Map<string, { bankName: string; accountNumber: string }>> {
  const rows: { id: string; bankName: string; accountNumber: string | null }[] = ids.length ? await prisma.bankAccount.findMany({ where: { organizationId: orgId, id: { in: [...ids] } }, select: { id: true, bankName: true, accountNumber: true } }) : []
  return new Map(rows.map((row) => [row.id, { bankName: row.bankName, accountNumber: row.accountNumber ?? "" }]))
}
