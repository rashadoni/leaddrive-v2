/**
 * «Наличие e-qaimə» (ERP cards 019, 040; rules E-03, E-04): the posted «Поступление» and «Реализация», what followed them and the
 * invoices of advances without «Накладная №», the earliest first. A document given its number leaves the list by itself.
 */
import { prisma } from "@/lib/prisma"
import { documentTotals, fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { organizationNow } from "@/lib/erp/organization-clock"
import { ADVANCE_INVOICE_KIND, isReturnKind, RETURN_KINDS, type StockKind } from "@/lib/erp/documents"
import { EQAIME_DAYS, eqaimeDue, isEqaimeLate, type Handed } from "@/lib/erp/eqaime"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { isDay } from "@/lib/erp/stock-reports"

export type EqaimeKind = StockKind | typeof ADVANCE_INVOICE_KIND
export interface MissingEqaime {
  id: string; kind: EqaimeKind; number: string; date: string; legalEntityName: string; counterpartyName: string; total: string
  /** «Срок», and whether it has passed. */
  due: string; late: boolean
}
export interface MissingEqaimeList {
  documents: MissingEqaime[]
  /** All of them and the late ones by the same filters, also when the list is cut. */
  count: number; late: number; more: boolean
}
export const MISSING_EQAIME_LIMIT = 1000
/** The kinds that hold an e-qaimə: the supplier's and ours. */
const WITH_EQAIME: EqaimeKind[] = ["receipt", "sale", ...RETURN_KINDS, ADVANCE_INVOICE_KIND]
const handedBy = (kind: EqaimeKind, operation: string | null): Handed => (isReturnKind(kind) ? "return" : kind === ADVANCE_INVOICE_KIND ? "advance" : operation === "services" ? "services" : "goods")

const missing = (orgId: string, filters: { legalEntityId?: string; from?: string; to?: string }) => ({
  organizationId: orgId, kind: { in: WITH_EQAIME }, /** A supplier abroad writes none (card 047j). */ currency: "AZN", state: "posted", incomingNumber: "",
  ...(filters.legalEntityId ? { legalEntityId: filters.legalEntityId } : {}),
  ...(filters.from || filters.to ? { date: {
    ...(filters.from ? { gte: new Date(`${filters.from}T00:00:00.000Z`) } : {}), ...(filters.to ? { lte: new Date(`${filters.to}T23:59:59.000Z`) } : {}),
  } } : {}),
})

/** How many are late: the e-qaimə of goods is due the day they leave, of a service — five days after its act (card 036), of a return — three (card 040). */
const lateWhere = (orgId: string, filters: { legalEntityId?: string; from?: string; to?: string }, today: string) => {
  const before = (days: number) => ({ lt: new Date(Date.parse(`${today}T00:00:00.000Z`) - days * 86_400_000) })
  return { AND: [missing(orgId, filters), { OR: [
    { kind: { notIn: [...RETURN_KINDS] }, OR: [{ operation: null }, { operation: { not: "services" } }], date: before(EQAIME_DAYS.goods) }, { operation: "services", date: before(EQAIME_DAYS.services) },
    { kind: { in: [...RETURN_KINDS] }, date: before(EQAIME_DAYS.return) },
  ] }] }
}

export async function countLateEqaime(orgId: string, filters: { legalEntityId?: string } = {}): Promise<number> {
  return prisma.erpDocument.count({ where: lateWhere(orgId, filters, (await organizationNow(orgId)).slice(0, 10)) })
}

export async function listMissingEqaime(orgId: string, filters: { legalEntityId?: string; from?: string; to?: string }): Promise<MissingEqaimeList> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const where = missing(orgId, filters)
  const [rows, count, late] = await Promise.all([
    prisma.erpDocument.findMany({
      where, orderBy: [{ date: "asc" }, { number: "asc" }], take: MISSING_EQAIME_LIMIT,
      select: { id: true, kind: true, operation: true, number: true, date: true, legalEntityId: true, counterpartyId: true, amount: true },
    }) as Promise<{ id: string; kind: EqaimeKind; operation: string | null; number: string; date: Date; legalEntityId: string; counterpartyId: string | null; amount: unknown }[]>,
    prisma.erpDocument.count({ where }) as Promise<number>,
    prisma.erpDocument.count({ where: lateWhere(orgId, filters, today) }) as Promise<number>,
  ])
  const parties = [...new Set(rows.map((row) => row.counterpartyId).filter((id): id is string => Boolean(id)))]
  const [entities, companies, lines] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: parties } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpDocumentLine.findMany({
      where: { organizationId: orgId, documentId: { in: rows.map((row) => row.id) } }, select: { documentId: true, amount: true, vat: true, total: true, totalBefore: true },
    }) as Promise<{ documentId: string; amount: unknown; vat: unknown; total: unknown; totalBefore: unknown }[]>,
  ])
  const entity = new Map(entities.map((row) => [row.id, row.name]))
  const party = new Map(companies.map((row) => [row.id, row.name]))
  const money = (value: unknown) => fromUnits(toUnits(String(value), SCALE.money), SCALE.money)
  const sums = new Map<string, { amount: string; vatEntry: string; total: string }[]>()
  for (const line of lines) sums.set(line.documentId, [...(sums.get(line.documentId) ?? []), { amount: money(line.amount), vatEntry: money(line.vat), total: fromUnits(toUnits(money(line.total), SCALE.money) - toUnits(money(line.totalBefore ?? "0"), SCALE.money), SCALE.money) }])
  return {
    documents: rows.map((row) => {
      const date = row.date.toISOString().slice(0, 19)
      const due = eqaimeDue(handedBy(row.kind, row.operation), date)
      return {
        id: row.id, kind: row.kind, number: row.number, date, legalEntityName: entity.get(row.legalEntityId) ?? "",
        counterpartyName: row.counterpartyId ? party.get(row.counterpartyId) ?? "" : "", total: row.kind === ADVANCE_INVOICE_KIND ? money(row.amount) : documentTotals(sums.get(row.id) ?? []).total,
        due, late: isEqaimeLate(due, today),
      }
    }),
    count, late, more: count > rows.length,
  }
}

/** What the address asks for: each end of the period may be left out; null — a day that is not one, or an end before its start. */
export function eqaimeRequest(params: URLSearchParams): { legalEntityId?: string; from?: string; to?: string } | null {
  const [from, to] = [params.get("from") || undefined, params.get("to") || undefined]
  if ((from && !isDay(from)) || (to && !isDay(to)) || (from && to && from > to)) return null
  return { ...legalEntityFilter(params), from, to }
}
