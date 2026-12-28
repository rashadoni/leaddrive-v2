/** Reads the invoices for the two views over them: «Analysis» and «Tax risks». */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readTaxChecks } from "@/lib/clm/counterparty-check-store"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { analyseEQaime, analysisSince, readPeriod, shiftMonths, type AnalysisInvoice, type AnalysisPeriod, type EQaimeAnalysis } from "@/lib/finance/e-qaime-analysis"
import { VOEN, eQaimeRisks, type EQaimeRisks } from "@/lib/finance/e-qaime-risks"

/** The newest ones are read; the answer says when there were more. */
export const INSIGHT_MAX_INVOICES = 10_000

/** The organization's own days. */
export async function eQaimeCalendar(orgId: string, now: Date) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const zone = organizationTimezone(org?.settings) ?? "Asia/Baku"
  return { dayOf: (at: Date) => zoneDay(at, zone).day, today: zoneDay(now, zone).day }
}
/** A day wider than asked: the invoice's own day is on the organization's calendar and is compared after. */
const since = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000)

export async function loadEQaimeAnalysis(orgId: string, query: { period: string | null; own: string | null }, now = new Date()): Promise<EQaimeAnalysis & { period: AnalysisPeriod; capped: boolean }> {
  const { dayOf, today } = await eQaimeCalendar(orgId, now)
  const period = readPeriod(query.period, today)
  const rows: Array<{
    id: string; serialNumber: string; direction: string; kind: string | null; status: string; issuedAt: Date
    counterpartyVoen: string | null; counterpartyName: string; netAmount: Prisma.Decimal; vatAmount: Prisma.Decimal; items: unknown
  }> = await prisma.eQaimeInvoice.findMany({
    where: { organizationId: orgId, ...(query.own ? { ownVoen: query.own } : {}), issuedAt: { gte: since(analysisSince(period, today)) } },
    select: { id: true, serialNumber: true, direction: true, kind: true, status: true, issuedAt: true, counterpartyVoen: true, counterpartyName: true, netAmount: true, vatAmount: true, items: true },
    orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
    take: INSIGHT_MAX_INVOICES + 1,
  })
  const invoices = rows.slice(0, INSIGHT_MAX_INVOICES).map((row): AnalysisInvoice => ({
    id: row.id, serialNumber: row.serialNumber, direction: row.direction, kind: row.kind, status: row.status, day: dayOf(row.issuedAt),
    counterpartyVoen: row.counterpartyVoen, counterpartyName: row.counterpartyName, net: row.netAmount.toString(), vat: row.vatAmount.toString(),
    items: Array.isArray(row.items) ? (row.items as AnalysisInvoice["items"]) : [],
  }))
  return { ...analyseEQaime(invoices, period, today), period, capped: rows.length > INSIGHT_MAX_INVOICES }
}

export async function loadEQaimeRisks(orgId: string, query: { own: string | null }, now = new Date()): Promise<EQaimeRisks & { capped: boolean }> {
  const { dayOf, today } = await eQaimeCalendar(orgId, now)
  const where = { organizationId: orgId, ...(query.own ? { ownVoen: query.own } : {}) }
  const [rows, companies]: [
    Array<{ direction: string; kind: string | null; status: string; issuedAt: Date; counterpartyVoen: string | null; counterpartyName: string; netAmount: Prisma.Decimal; vatAmount: Prisma.Decimal }>,
    Array<{ ownVoen: string; ownName: string }>,
  ] = await Promise.all([
    prisma.eQaimeInvoice.findMany({
      where: { ...where, issuedAt: { gte: since(shiftMonths(today, -12)) } },
      select: { direction: true, kind: true, status: true, issuedAt: true, counterpartyVoen: true, counterpartyName: true, netAmount: true, vatAmount: true },
      orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
      take: INSIGHT_MAX_INVOICES + 1,
    }),
    prisma.eQaimeInvoice.findMany({ where, distinct: ["ownVoen"], select: { ownVoen: true, ownName: true }, orderBy: [{ ownVoen: "asc" }, { portalSyncedAt: "desc" }] }),
  ])
  const own = companies.map((row) => ({ voen: row.ownVoen, name: row.ownName }))
  const invoices = rows.slice(0, INSIGHT_MAX_INVOICES)
  const checks = await readTaxChecks(orgId, [...own.map((company) => company.voen), ...invoices.map((row) => row.counterpartyVoen ?? "")])
  const view = eQaimeRisks(invoices.map((row) => ({
    direction: row.direction, kind: row.kind, status: row.status, day: dayOf(row.issuedAt), counterpartyVoen: row.counterpartyVoen,
    counterpartyName: row.counterpartyName, net: row.netAmount.toString(), vat: row.vatAmount.toString(),
  })), own, checks, now)
  return { ...view, capped: rows.length > INSIGHT_MAX_INVOICES }
}

/** The registry is asked only about those the organization has invoices with, and about its own companies. */
export async function isInvoiceParty(orgId: string, voen: string): Promise<boolean> {
  if (!VOEN.test(voen)) return false
  return (await prisma.eQaimeInvoice.findFirst({ where: { organizationId: orgId, OR: [{ counterpartyVoen: voen }, { ownVoen: voen }] }, select: { id: true } })) !== null
}
