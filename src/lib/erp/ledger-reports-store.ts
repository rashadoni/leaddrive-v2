/**
 * What the accountant's reports are formed from (ERP card 028, rules D-7.1–D-7.9): the entries in force up to the last
 * day of the period, the days before it summed into the opening balance. No turnover is kept anywhere: a report reads the
 * entries themselves, so a corrected document changes it at once. Saved settings are the only thing written here.
 */
import { prisma } from "@/lib/prisma"
import { readChart } from "@/lib/erp/chart-store"
import { readAccountSums, readEntries, readSums } from "@/lib/erp/entries-store"
import {
  accountCard, accountsKeeping, accountSheet, analysisSheet, balanceSheet, chartOf, ofOneAccount, reportSettingsSchema, subkontoSheet, within,
  type AccountReport, type AnalysisRow, type CardReport, type ReportSettings, type SavedSettings, type TableReport,
} from "@/lib/erp/ledger-reports"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { isDay } from "@/lib/erp/stock-reports"

export interface LedgerPeriod { from: string; to: string }
export interface LedgerRequest { period: LedgerPeriod; legalEntityId?: string; settings: ReportSettings }
export interface LedgerReportData {
  report: AccountReport
  period: LedgerPeriod
  /** The organization's name; "" — all of them. */
  organization: string
  legalEntityId: string
  settings: ReportSettings
  account: { code: string; name: string; quantity: boolean } | null
  /** One of the three by the report: the rows of a sheet, of «Анализ счета», of «Карточка счета». */
  table: TableReport | null
  analysis: AnalysisRow[] | null
  card: CardReport | null
}

const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

export async function formLedgerReport(orgId: string, report: AccountReport, { period, legalEntityId, settings }: LedgerRequest): Promise<LedgerReportData> {
  const chart = chartOf(await readChart(orgId))
  const account = ofOneAccount(report) ? chart.get(settings.account) : undefined
  if (ofOneAccount(report) && !account) throw new ErpRefusal("REPORT_ACCOUNT", 400)
  if (report === "subkonto" && !accountsKeeping(chart, settings.about).length) throw new ErpRefusal("REPORT_SUBKONTO", 400)
  const entity = legalEntityId ? ((await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true } })) as { name: string } | null) : null
  if (legalEntityId && !entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  const asked = { start: period.from, to: period.to, legalEntityId }
  const formed: LedgerReportData = {
    report, period, organization: entity?.name ?? "", legalEntityId: legalEntityId ?? "", settings,
    account: account ? { code: account.code, name: account.name, quantity: account.quantity } : null, table: null, analysis: null, card: null,
  }
  switch (report) {
    case "balance": {
      const inside = settings.detail.flatMap((one) => within(chart, one.account))
      const [sums, detailed] = [await readAccountSums(orgId, asked), inside.length ? await readSums(orgId, { ...asked, codes: inside }) : []]
      return { ...formed, table: balanceSheet(chart, sums, settings, detailed) }
    }
    case "account": return { ...formed, table: accountSheet(chart, await readSums(orgId, { ...asked, codes: within(chart, settings.account) }), settings) }
    case "analysis": return { ...formed, analysis: analysisSheet(chart, await readSums(orgId, { ...asked, codes: within(chart, settings.account) }), settings).rows }
    case "subkonto": return { ...formed, table: subkontoSheet(chart, await readSums(orgId, { ...asked, codes: accountsKeeping(chart, settings.about) }), settings) }
    case "card": {
      const codes = within(chart, settings.account)
      const [before, entries] = [await readSums(orgId, { ...asked, to: dayBefore(period.from), codes }), await readEntries(orgId, { from: period.from, to: period.to, legalEntityId, codes })]
      return { ...formed, card: accountCard(chart, before, entries, settings) }
    }
  }
}

/** What the address asks for; null — the period or the settings are not ones. */
export function ledgerRequest(params: URLSearchParams): LedgerRequest | null {
  const [from, to] = [params.get("from") ?? "", params.get("to") ?? ""]
  if (!isDay(from) || !isDay(to) || from > to) return null
  let said: unknown
  try { said = JSON.parse(params.get("settings") || "{}") } catch { return null }
  const settings = reportSettingsSchema.safeParse(said)
  return settings.success ? { period: { from, to }, ...legalEntityFilter(params), settings: settings.data } : null
}

// «Сохранить настройки…», «Выбрать настройки…» (rule D-7.9)

/** The saved settings of the reports: a person's own first, then the colleagues'. */
export async function readSavedSettings(orgId: string, userId: string): Promise<SavedSettings[]> {
  const rows: { id: string; report: string; name: string; authorId: string; settings: unknown; updatedAt: Date }[] = await prisma.erpReportSettings.findMany({ where: { organizationId: orgId }, orderBy: { name: "asc" } })
  const authors: { id: string; name: string | null }[] = rows.length ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...new Set(rows.map((row) => row.authorId))] } }, select: { id: true, name: true } }) : []
  const nameOf = new Map(authors.map((one) => [one.id, one.name ?? ""]))
  return rows.flatMap((row): SavedSettings[] => {
    // Settings an older version of the program wrote in another form are not offered.
    const settings = reportSettingsSchema.safeParse(row.settings)
    return settings.success ? [{ id: row.id, report: row.report as AccountReport, name: row.name, authorName: nameOf.get(row.authorId) ?? "", mine: row.authorId === userId, settings: settings.data, updatedAt: row.updatedAt.toISOString() }] : []
  }).sort((a, b) => Number(b.mine) - Number(a.mine))
}

/** Under a name the person already has for this report the new settings take the place of the old. */
export async function saveSettings(orgId: string, userId: string, input: { report: AccountReport; name: string; settings: ReportSettings }): Promise<SavedSettings> {
  const key = { organizationId: orgId, report: input.report, authorId: userId, name: input.name }
  const row: { id: string } = await prisma.erpReportSettings.upsert({ where: { organizationId_report_authorId_name: key }, create: { ...key, settings: input.settings }, update: { settings: input.settings }, select: { id: true } })
  return (await readSavedSettings(orgId, userId)).find((one) => one.id === row.id)!
}

/** A person takes away their own; an administrator — anyone's. */
export async function removeSettings(orgId: string, userId: string, id: string, anyone: boolean): Promise<void> {
  const { count } = (await prisma.erpReportSettings.deleteMany({ where: { organizationId: orgId, id, ...(anyone ? {} : { authorId: userId }) } })) as { count: number }
  if (!count) throw new ErpRefusal("SETTINGS_NOT_FOUND", 404)
}
