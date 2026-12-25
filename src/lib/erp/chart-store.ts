import type { ErpAccount } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { byCode, mayHaveSubaccounts, parseSupply, subkontoOf, type AccountInput, type AccountKind, type ChartAccount } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"

const SUPPLY = parseSupply(CHART_SUPPLY)

const accountOf = (row: ErpAccount): ChartAccount => ({
  id: row.id, code: row.code, name: row.name, parentCode: row.parentCode, kind: row.kind as AccountKind,
  currency: row.currency, quantity: row.quantity, offBalance: row.offBalance,
  subkonto: [row.subkonto1, row.subkonto2, row.subkonto3].flatMap((value) => subkontoOf(value) ?? []),
  supplied: row.supplied,
})

/**
 * Lays the supplied chart into the tenant's books: all of it the first time, later only what a new
 * version of the program added. Two people opening the books at once lay it once. A person's own
 * account that took a code the program now supplies keeps it.
 */
export async function ensureChart(orgId: string): Promise<void> {
  const there = await prisma.erpAccount.count({ where: { organizationId: orgId, supplied: true } })
  if (there >= SUPPLY.length) return
  await prisma.erpAccount.createMany({
    data: SUPPLY.map(({ subkonto, ...account }) => {
      const [first = "", second = "", third = ""] = subkonto.map(({ kind, turnover }) => (turnover ? `~${kind}` : kind))
      return { organizationId: orgId, id: account.code, ...account, subkonto1: first, subkonto2: second, subkonto3: third, supplied: true }
    }),
    skipDuplicates: true,
  })
}

export async function readChart(orgId: string): Promise<ChartAccount[]> {
  await ensureChart(orgId)
  const rows: ErpAccount[] = await prisma.erpAccount.findMany({ where: { organizationId: orgId } })
  return rows.map(accountOf).sort(byCode)
}

/** An own subaccount keeps what its account keeps: the kind, the flags, the analytics. */
export async function addAccount(orgId: string, userId: string, input: AccountInput): Promise<ChartAccount> {
  await ensureChart(orgId)
  const parent: ErpAccount | null = await prisma.erpAccount.findFirst({ where: { organizationId: orgId, id: input.parentId } })
  if (!parent) throw new ErpRefusal("ACCOUNT_NOT_FOUND", 404)
  if (!mayHaveSubaccounts(parent)) throw new ErpRefusal("PARENT_NOT_ALLOWED", 409)
  const code = `${parent.code}.${input.suffix}`
  const { kind, area, currency, quantity, offBalance, subkonto1, subkonto2, subkonto3 } = parent
  const made = await prisma.erpAccount.createMany({
    data: [{ organizationId: orgId, code, name: input.name, parentCode: parent.code, kind, area, currency, quantity, offBalance, subkonto1, subkonto2, subkonto3, supplied: false, createdById: userId }],
    skipDuplicates: true,
  })
  if (made.count === 0) throw new ErpRefusal("CODE_TAKEN", 409)
  const row: ErpAccount = await prisma.erpAccount.findFirst({ where: { organizationId: orgId, code } })
  await logAudit(orgId, "create", "erp_account", row.id, `${code} ${row.name}`, { newValue: { code, name: row.name }, userId })
  return accountOf(row)
}

/** Only an account a person added; the database refuses a supplied one as well. */
export async function removeAccount(orgId: string, userId: string, id: string): Promise<void> {
  const row: ErpAccount | null = await prisma.erpAccount.findFirst({ where: { organizationId: orgId, id } })
  if (!row) throw new ErpRefusal("ACCOUNT_NOT_FOUND", 404)
  if (row.supplied) throw new ErpRefusal("SUPPLIED_ACCOUNT", 409)
  // The accounting policy of any month may name it; the database holds the same.
  const named = await prisma.erpAccountingPolicy.count({ where: { organizationId: orgId, OR: [{ costAccount: row.code }, { vatAccount: row.code }] } })
  // So may a rule of accounts, in any of its editions, and a document that names its own (card 023).
  const [rules, documents, lines, operations] = await Promise.all([
    prisma.erpAccountRule.count({ where: { organizationId: orgId, accountCode: row.code } }), prisma.erpDocument.count({ where: { organizationId: orgId, costAccount: row.code } }),
    prisma.erpDocumentLine.count({ where: { organizationId: orgId, OR: [{ costAccount: row.code }, { stockAccount: row.code }] } }),
    prisma.erpOperationLine.count({ where: { organizationId: orgId, OR: [{ debit: row.code }, { credit: row.code }] } }),
  ])
  if (named + rules + documents + lines + operations > 0) throw new ErpRefusal("ACCOUNT_IN_USE", 409)
  await prisma.erpAccount.deleteMany({ where: { organizationId: orgId, id, supplied: false } })
  await logAudit(orgId, "delete", "erp_account", id, `${row.code} ${row.name}`, { oldValue: { code: row.code, name: row.name }, userId })
}
