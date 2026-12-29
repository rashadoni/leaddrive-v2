import type { ErpAccountingPolicy, ErpTaxSetting, Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import {
  firstDayOf, firstMonth, monthOf, NEW_POLICY, NEW_TAX_SYSTEM, NEW_VAT, recordOn, repostPeriod, WORKING_VALUATION,
  type Month, type PolicyRecord, type PolicyWrite, type TaxSystemRecord, type TaxWrite, type VatHistory, type VatRecord,
} from "@/lib/erp/accounting-settings"
import { closedThrough, lastPostedDay } from "@/lib/erp/books-state"
import { ensureChart } from "@/lib/erp/chart-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { SaleVatMode } from "@/lib/erp/money-books"

/** Reads and writes of the settings with a history. Runs under the tenant's RLS scope of the route. */
type Tx = Prisma.TransactionClient
interface Entity { id: string; name: string; createdAt: Date }
/** `seen` is the last change of the history: a write names the one its author was looking at. */
export interface History<T> { records: T[]; seen: string }

const dateOf = (month: Month) => new Date(`${firstDayOf(month)}T00:00:00Z`)
const monthOfRow = (row: { validFrom: Date }): Month => monthOf(row.validFrom.toISOString())
const history = <Row extends { validFrom: Date; updatedAt: Date }, T>(rows: Row[], record: (row: Row) => T): History<T> => ({
  records: [...rows].sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime()).map(record),
  seen: new Date(Math.max(0, ...rows.map((row) => row.updatedAt.getTime()))).toISOString(),
})
const policyOf = (row: ErpAccountingPolicy): PolicyRecord => ({
  id: row.id, validFrom: monthOfRow(row), stockValuation: row.stockValuation as PolicyRecord["stockValuation"], costAccount: row.costAccount,
  vatWholesale: row.vatWholesale, vatRetail: row.vatRetail, vatAccount: row.vatAccount ?? "",
})
const taxSystemOf = (row: ErpTaxSetting): TaxSystemRecord => ({ id: row.id, validFrom: monthOfRow(row), taxSystem: row.taxSystem as TaxSystemRecord["taxSystem"] })
const vatOf = (row: ErpTaxSetting): VatRecord => ({ id: row.id, validFrom: monthOfRow(row), vatExempt: row.vatExempt === true, advanceInvoices: "always" })

/** The first records of an organization stand there before anybody opened the forms; two readers at once write them once. */
async function ensureFirst(orgId: string, entity: Entity): Promise<void> {
  const key = { organizationId: orgId, legalEntityId: entity.id }
  const [policies, taxes] = [await prisma.erpAccountingPolicy.count({ where: key }), await prisma.erpTaxSetting.count({ where: key })]
  const from = { ...key, validFrom: dateOf(firstMonth(entity.createdAt)) }
  if (policies === 0) {
    await ensureChart(orgId)
    await prisma.erpAccountingPolicy.createMany({ data: [{ ...from, ...NEW_POLICY, vatAccount: null }], skipDuplicates: true })
  }
  if (taxes < 2) {
    await prisma.erpTaxSetting.createMany({ data: [{ ...from, page: "tax_system", ...NEW_TAX_SYSTEM }, { ...from, page: "vat", ...NEW_VAT }], skipDuplicates: true })
  }
}

async function entityOf(orgId: string, legalEntityId: string): Promise<Entity> {
  const entity: Entity | null = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { id: true, name: true, createdAt: true } })
  if (!entity) throw new ErpRefusal("NOT_FOUND", 404)
  await ensureFirst(orgId, entity)
  return entity
}

const policyRows = async (db: Tx, orgId: string, legalEntityId: string) =>
  history(await db.erpAccountingPolicy.findMany({ where: { organizationId: orgId, legalEntityId } }), policyOf)
const taxRows = async (db: Tx, orgId: string, legalEntityId: string) => {
  const rows = await db.erpTaxSetting.findMany({ where: { organizationId: orgId, legalEntityId } })
  return { taxSystem: history(rows.filter((row) => row.page === "tax_system"), taxSystemOf), vat: history(rows.filter((row) => row.page === "vat"), vatOf) }
}

export async function readPolicy(orgId: string, legalEntityId: string): Promise<History<PolicyRecord>> {
  await entityOf(orgId, legalEntityId)
  return policyRows(prisma, orgId, legalEntityId)
}
export async function readTaxes(orgId: string, legalEntityId: string): Promise<{ taxSystem: History<TaxSystemRecord>; vat: History<VatRecord> }> {
  await entityOf(orgId, legalEntityId)
  return taxRows(prisma, orgId, legalEntityId)
}

/** The settings a document of this organization dated `day` (YYYY-MM-DD) is posted by; null — the day is before the first record. */
export async function readSettingsOn(orgId: string, legalEntityId: string, day: string): Promise<{ policy: PolicyRecord | null; taxSystem: TaxSystemRecord | null; vat: VatRecord | null }> {
  const policy = await readPolicy(orgId, legalEntityId)
  const { taxSystem, vat } = await taxRows(prisma, orgId, legalEntityId)
  return { policy: recordOn(policy.records, day), taxSystem: recordOn(taxSystem.records, day), vat: recordOn(vat.records, day) }
}

/**
 * How a sale of this day takes its VAT (rules A-22, A-22b): «(Оптовая продажа)» alone decides, «(Розничная продажа)» changes
 * nothing by itself; before the first record — as a new organization has it. Read in the posting's own transaction.
 */
export async function saleVatMode(db: Tx, orgId: string, legalEntityId: string, day: string): Promise<SaleVatMode> {
  const policy: { vatWholesale: boolean; vatAccount: string | null } | null = await db.erpAccountingPolicy.findFirst({
    where: { organizationId: orgId, legalEntityId, validFrom: { lte: new Date(`${day}T00:00:00Z`) } }, orderBy: { validFrom: "desc" }, select: { vatWholesale: true, vatAccount: true },
  })
  return { split: policy?.vatWholesale === true, account: policy?.vatAccount ?? "" }
}

/** Whether an organization pays no VAT on this day: «Təşkilat ƏDV ödəməkdən azaddır» of its latest record (rules A-10, A-12, A-13). */
export async function isVatExempt(db: Tx | typeof prisma, orgId: string, legalEntityId: string, day: string): Promise<boolean> {
  const record: { vatExempt: boolean | null } | null = await db.erpTaxSetting.findFirst({
    where: { organizationId: orgId, legalEntityId, page: "vat", validFrom: { lte: new Date(`${day}T00:00:00Z`) } }, orderBy: { validFrom: "desc" }, select: { vatExempt: true },
  })
  return record?.vatExempt === true
}
/** The records of the organizations that ever paid no VAT: a form looks its own day up in them. */
export async function vatHistories(orgId: string): Promise<Map<string, VatHistory>> {
  const rows: { legalEntityId: string; validFrom: Date; vatExempt: boolean | null }[] = await prisma.erpTaxSetting.findMany({ where: { organizationId: orgId, page: "vat" }, orderBy: { validFrom: "asc" }, select: { legalEntityId: true, validFrom: true, vatExempt: true } })
  const free = new Set(rows.filter((row) => row.vatExempt).map((row) => row.legalEntityId))
  const found = new Map<string, VatHistory>()
  for (const row of rows) if (free.has(row.legalEntityId)) found.set(row.legalEntityId, [...(found.get(row.legalEntityId) ?? []), { validFrom: row.validFrom.toISOString().slice(0, 7), exempt: row.vatExempt === true }])
  return found
}
/** The organizations of a form, each with its record of VAT where it ever paid none. */
export async function withVatHistory<T extends { id: string }>(orgId: string, entities: readonly T[]): Promise<(T & { vat?: VatHistory })[]> {
  const known = await vatHistories(orgId)
  return entities.map((one) => (known.has(one.id) ? { ...one, vat: known.get(one.id) } : one))
}

/** One write at a time per organization, and only over the history its author saw. */
async function writing<T extends { validFrom: Month }, R>(
  orgId: string, entity: Entity, input: { validFrom: Month; seen: string; isNew: boolean },
  read: (tx: Tx) => Promise<History<T>>, write: (tx: Tx, before: T | undefined) => Promise<R>,
): Promise<R> {
  return prisma.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT 1 FROM "erp_legal_entities" WHERE "organizationId" = ${orgId} AND "id" = ${entity.id} FOR NO KEY UPDATE`
    const now = await read(tx)
    if (now.seen !== input.seen) throw new ErpRefusal("SETTINGS_STALE", 409)
    const same = now.records.find((record) => record.validFrom === input.validFrom)
    if (same && input.isNew) throw new ErpRefusal("MONTH_TAKEN", 409)
    return write(tx, same)
  })
}

/**
 * Writes the policy from a month. A month with posted documents is taken as well: nothing is posted again by
 * itself, the answer names the months to post again.
 */
export async function writePolicy(orgId: string, userId: string, legalEntityId: string, input: PolicyWrite): Promise<{ policy: History<PolicyRecord>; repost: { from: Month; to: Month } | null }> {
  const entity = await entityOf(orgId, legalEntityId)
  if (input.stockValuation !== WORKING_VALUATION) throw new ErpRefusal("NOT_IN_FIRST_VERSION", 409)
  const closed = await closedThrough(orgId, legalEntityId)
  if (closed && firstDayOf(input.validFrom) <= closed) throw new ErpRefusal("MONTH_CLOSED", 409)
  const { validFrom, seen, isNew, ...fields } = input
  const policy = await writing(orgId, entity, { validFrom, seen, isNew }, (tx) => policyRows(tx, orgId, legalEntityId), async (tx, before) => {
    const codes = [...new Set([fields.costAccount, fields.vatAccount].filter(Boolean))]
    if ((await tx.erpAccount.count({ where: { organizationId: orgId, code: { in: codes } } })) < codes.length) throw new ErpRefusal("ACCOUNT_NOT_FOUND", 404)
    const values = { ...fields, vatAccount: fields.vatAccount || null }
    const key = { organizationId: orgId, legalEntityId, validFrom: dateOf(validFrom) }
    await tx.erpAccountingPolicy.upsert({
      where: { organizationId_legalEntityId_validFrom: key }, create: { ...key, ...values, createdById: userId }, update: values,
    })
    await logAudit(orgId, before ? "update" : "create", "erp_accounting_policy", legalEntityId, entity.name, { ...(before ? { oldValue: before } : {}), newValue: { validFrom, ...fields }, userId }, tx)
    return policyRows(tx, orgId, legalEntityId)
  })
  const posted = await lastPostedDay(orgId, legalEntityId, firstDayOf(validFrom))
  return { policy, repost: posted ? repostPeriod(validFrom, posted) : null }
}

/** Writes a page of «Налоги и отчёты» from a month. */
export async function writeTaxes(orgId: string, userId: string, legalEntityId: string, input: TaxWrite): Promise<{ taxSystem: History<TaxSystemRecord>; vat: History<VatRecord> }> {
  const entity = await entityOf(orgId, legalEntityId)
  // The simplified system does not work yet: the form shows it, a record with it is not taken.
  if (input.page === "tax_system" && input.taxSystem === "simplified") throw new ErpRefusal("NOT_IN_FIRST_VERSION", 409)
  if (input.page === "vat" && (await lastPostedDay(orgId, legalEntityId, firstDayOf(input.validFrom)))) throw new ErpRefusal("MONTH_HAS_DOCUMENTS", 409)
  const { page, validFrom } = input
  const values = input.page === "tax_system" ? { taxSystem: input.taxSystem } : { vatExempt: input.vatExempt, advanceInvoices: input.advanceInvoices }
  return writing<TaxSystemRecord | VatRecord, Awaited<ReturnType<typeof taxRows>>>(
    orgId, entity, input, async (tx) => (await taxRows(tx, orgId, legalEntityId))[page === "vat" ? "vat" : "taxSystem"], async (tx, before) => {
      const key = { organizationId: orgId, legalEntityId, page, validFrom: dateOf(validFrom) }
      await tx.erpTaxSetting.upsert({
        where: { organizationId_legalEntityId_page_validFrom: key }, create: { ...key, ...values, createdById: userId }, update: values,
      })
      await logAudit(orgId, before ? "update" : "create", "erp_tax_settings", legalEntityId, entity.name, { ...(before ? { oldValue: before } : {}), newValue: { page, validFrom, ...values }, userId }, tx)
      return taxRows(tx, orgId, legalEntityId)
    })
}

