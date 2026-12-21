/**
 * CLM Slice 7b — Contract Analytics XLSX Export.
 *
 * GET /api/v1/contract-analytics/export?from=&to=
 *
 * Auth: requireAuth(contracts, "read") + org-scoped.
 * Calls computeContractAnalytics (shared helper) to avoid data drift vs. the
 * analytics dashboard. Builds an ExcelJS workbook with 5 sheets:
 *
 *   1. summary            — KPI rows (no float: totalValue is the decimal string)
 *   2. by contract type   — count + amount per contract type (in force)
 *   3. ending by quarter  — quarter, count, amount
 *   4. contracts by status — status, count
 *   5. departures         — severity, count
 *
 * Language: the file is written in the language of the person exporting —
 * `?lang=ru|az|en`, else the interface language (the NEXT_LOCALE cookie), else
 * Russian. Sheet names, headings, contract types, statuses and severities are
 * words, never codes: type, status and severity are the words the analytics
 * page shows (`contracts.type*`, `contractAnalytics.status.*` / `.severity.*`).
 * Amounts are given for each currency separately — currencies are never added.
 *
 * Money is rendered as the decimal string from computeContractAnalytics —
 * never converted through Number() inside this file.
 *
 * Filename: contract-analytics-<from>-<to>.xlsx (or contract-analytics.xlsx
 * when no date range is supplied).
 */
import { NextResponse, type NextRequest } from "next/server"
import ExcelJS from "exceljs"
import { withRlsAuth } from "@/lib/with-rls"
import { computeContractAnalytics } from "@/lib/contract-lifecycle/analytics"
import { contractTypeLabel } from "@/lib/clm/contract-type-label"
import ruMessages from "../../../../../../messages/ru.json"
import enMessages from "../../../../../../messages/en.json"
import azMessages from "../../../../../../messages/az.json"

const CATALOGS = { ru: ruMessages, az: azMessages, en: enMessages } as const
type Lang = keyof typeof CATALOGS

/**
 * The words only this file has: sheet names (Excel takes 31 characters at most, so they are
 * shorter than the cards' titles), headings, the summary's rows and the notes of an empty sheet.
 */
const TEXT = {
  ru: {
    sheetSummary: "Сводка", sheetByType: "По виду договора", sheetCohorts: "Истекают по кварталам",
    sheetStatuses: "Договоры по статусам", sheetDepartures: "Отклонения",
    metric: "Показатель", value: "Значение", type: "Вид договора", contracts: "Договоров", amount: "Сумма",
    quarter: "Квартал", status: "Статус", severity: "Важность", openDepartures: "Открытых отклонений",
    live: "Действующих договоров", total: "Общая сумма", monthly: "Ежемесячная выручка",
    cycle: "Среднее время до подписи, дней", renewalRate: "Процент продления, %",
    endingSoon: "Истекают в ближайшие 30 дней", departures: "Отклонения от стандартных пунктов",
    renewed: "Продлено за период", expired: "Истекло за период", generatedAt: "Сформировано",
    noType: "Вид не указан", noLive: "Действующих договоров нет", noEnding: "Нет договоров, истекающих в ближайшие 12 месяцев",
    noContracts: "Нет договоров",
  },
  az: {
    sheetSummary: "Xülasə", sheetByType: "Müqavilə növünə görə", sheetCohorts: "Rüblər üzrə bitənlər",
    sheetStatuses: "Statuslar üzrə müqavilələr", sheetDepartures: "Kənarlaşmalar",
    metric: "Göstərici", value: "Dəyər", type: "Müqavilə növü", contracts: "Müqavilələr", amount: "Məbləğ",
    quarter: "Rüb", status: "Status", severity: "Vaciblik", openDepartures: "Açıq kənarlaşmalar",
    live: "Qüvvədə olan müqavilələr", total: "Ümumi məbləğ", monthly: "Aylıq gəlir",
    cycle: "İmzaya qədər orta müddət, gün", renewalRate: "Uzadılma faizi, %",
    endingSoon: "30 gündə bitir", departures: "Standartdan kənarlaşmalar",
    renewed: "Dövrdə uzadılıb", expired: "Dövrdə bitib", generatedAt: "Yaradılıb",
    noType: "Növ göstərilməyib", noLive: "Qüvvədə olan müqavilə yoxdur", noEnding: "Növbəti 12 ayda bitən müqavilə yoxdur",
    noContracts: "Müqavilə yoxdur",
  },
  en: {
    sheetSummary: "Summary", sheetByType: "By contract type", sheetCohorts: "Ending by quarter",
    sheetStatuses: "Contracts by status", sheetDepartures: "Departures",
    metric: "Metric", value: "Value", type: "Contract type", contracts: "Contracts", amount: "Amount",
    quarter: "Quarter", status: "Status", severity: "Severity", openDepartures: "Open departures",
    live: "Contracts in force", total: "Total amount", monthly: "Monthly revenue",
    cycle: "Average time to signature, days", renewalRate: "Renewal rate, %",
    endingSoon: "Ending within 30 days", departures: "Departures from standard clauses",
    renewed: "Renewed in the period", expired: "Expired in the period", generatedAt: "Generated at",
    noType: "No type", noLive: "No contracts in force", noEnding: "No contracts ending in the next 12 months",
    noContracts: "No contracts",
  },
} as const satisfies Record<Lang, Record<string, string>>

const isLang = (value: string | null | undefined): value is Lang => value === "ru" || value === "az" || value === "en"

/** `?lang=` wins, then the language the CRM is shown in, then Russian (the default locale). */
function exportLang(req: NextRequest, query: string | null): Lang {
  if (isLang(query)) return query
  const cookie = req.cookies.get("NEXT_LOCALE")?.value
  if (isLang(cookie)) return cookie
  const header = req.headers.get("x-locale")
  return isLang(header) ? header : "ru"
}

/** A word under `path` of the message catalog; one the catalog does not have gives `fallback` back. */
function catalogWord(lang: Lang, path: string[], fallback: string): string {
  let node: unknown = CATALOGS[lang]
  for (const key of path) {
    if (!node || typeof node !== "object") return fallback
    node = (node as Record<string, unknown>)[key]
  }
  return typeof node === "string" ? node : fallback
}

/** «90000.00 AZN · 3500.00 USD»; null when the row carries no per-currency figures. */
function amountsText(values: Array<{ currency: string; amount: string }> | undefined): string | null {
  if (!values || values.length === 0) return null
  return values.map((v) => `${v.amount} ${v.currency}`).join(" · ")
}

function parseOptionalDate(v: string | null): Date | undefined {
  if (!v) return undefined
  const d = new Date(v)
  return isNaN(d.getTime()) ? undefined : d
}

export const GET = withRlsAuth("contracts", "read", async (req, auth) => {
  const orgId = auth.orgId

  const { searchParams } = new URL(req.url)
  const fromStr = searchParams.get("from") ?? ""
  const toStr = searchParams.get("to") ?? ""
  const from = parseOptionalDate(fromStr || null)
  const to = parseOptionalDate(toStr || null)
  const lang = exportLang(req, searchParams.get("lang"))
  const text = TEXT[lang]
  // The same words the analytics page shows; a code the catalog does not know stays as written.
  const typeWord = (type: string) =>
    type === "unknown" ? text.noType : contractTypeLabel((key) => catalogWord(lang, ["contracts", key], type), type)
  const statusWord = (status: string) => catalogWord(lang, ["contractAnalytics", "status", status], status)
  const severityWord = (severity: string) => catalogWord(lang, ["contractAnalytics", "severity", severity], severity)

  try {
    const data = await computeContractAnalytics(orgId, { from, to })

    const wb = new ExcelJS.Workbook()
    wb.creator = "LeadDrive CLM"
    wb.created = new Date()

    // ─── Sheet 1: Summary ─────────────────────────────────────────────────────
    const wsSummary = wb.addWorksheet(text.sheetSummary)
    wsSummary.columns = [
      { header: text.metric, key: "metric", width: 38 },
      { header: text.value, key: "value", width: 22 },
    ]
    wsSummary.getRow(1).font = { bold: true }

    const s = data.summary
    // One row per currency: currencies are never added together (no rates).
    const perCurrency = s.byCurrency ?? []
    const valueRows: Array<[string, string | number]> = perCurrency.length > 0
      ? perCurrency.flatMap((c): Array<[string, string | number]> => [
          [`${text.total}, ${c.currency}`, c.total],   // decimal string — no float
          [`${text.monthly}, ${c.currency}`, c.mrr],
        ])
      : [[text.total, s.totalValue], [text.monthly, s.mrr]]
    const summaryRows = [
      [text.live, s.liveCount],
      ...valueRows,
      [text.cycle, s.avgCycleTimeDays ?? "—"],
      [text.renewalRate, s.renewalRate ?? "—"],
      [text.endingSoon, s.expiringSoon],
      [text.departures, s.openDeviations],
      [text.renewed, s.renewedCount],
      [text.expired, s.expiredCount],
      [text.generatedAt, data.generatedAt],
    ]
    for (const [metric, value] of summaryRows) {
      wsSummary.addRow({ metric, value })
    }

    // ─── Sheet 2: By Type ─────────────────────────────────────────────────────
    const wsByType = wb.addWorksheet(text.sheetByType)
    wsByType.columns = [
      { header: text.type, key: "type", width: 34 },
      { header: text.contracts, key: "count", width: 14 },
      { header: text.amount, key: "totalValue", width: 30 },
    ]
    wsByType.getRow(1).font = { bold: true }
    for (const row of data.byType) {
      wsByType.addRow({ type: typeWord(row.type), count: row.count, totalValue: amountsText(row.values) ?? row.totalValue })
    }
    if (data.byType.length === 0) {
      wsByType.addRow({ type: text.noLive, count: "", totalValue: "" })
    }

    // ─── Sheet 3: Expiry Cohorts ──────────────────────────────────────────────
    const wsCohorts = wb.addWorksheet(text.sheetCohorts)
    wsCohorts.columns = [
      { header: text.quarter, key: "period", width: 14 },
      { header: text.contracts, key: "count", width: 14 },
      { header: text.amount, key: "value", width: 30 },
    ]
    wsCohorts.getRow(1).font = { bold: true }
    for (const row of data.cohorts) {
      // value is already a number (cents/100 arithmetic, not a Decimal)
      wsCohorts.addRow({ period: row.period, count: row.count, value: amountsText(row.values) ?? row.value })
    }
    if (data.cohorts.length === 0) {
      wsCohorts.addRow({ period: text.noEnding, count: "", value: "" })
    }

    // ─── Sheet 4: Approval Funnel ─────────────────────────────────────────────
    const wsFunnel = wb.addWorksheet(text.sheetStatuses)
    wsFunnel.columns = [
      { header: text.status, key: "status", width: 22 },
      { header: text.contracts, key: "count", width: 14 },
    ]
    wsFunnel.getRow(1).font = { bold: true }
    for (const row of data.approvalFlow) {
      wsFunnel.addRow({ status: statusWord(row.status), count: row.count })
    }
    if (data.approvalFlow.length === 0) {
      wsFunnel.addRow({ status: text.noContracts, count: "" })
    }

    // ─── Sheet 5: Deviation Risk ──────────────────────────────────────────────
    const wsDeviation = wb.addWorksheet(text.sheetDepartures)
    wsDeviation.columns = [
      { header: text.severity, key: "severity", width: 20 },
      { header: text.openDepartures, key: "count", width: 22 },
    ]
    wsDeviation.getRow(1).font = { bold: true }
    for (const row of data.deviationRisk) {
      wsDeviation.addRow({ severity: severityWord(row.severity), count: row.count })
    }

    // ─── Build filename ────────────────────────────────────────────────────────
    const rangeSuffix =
      fromStr && toStr
        ? `-${fromStr}-${toStr}`
        : fromStr
          ? `-from-${fromStr}`
          : toStr
            ? `-to-${toStr}`
            : ""
    const filename = `contract-analytics${rangeSuffix}.xlsx`

    const buffer = await wb.xlsx.writeBuffer()
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    })
  } catch (err) {
    console.error("[contract-analytics/export] GET error:", err)
    return NextResponse.json(
      { error: "Failed to generate analytics export" },
      { status: 500 },
    )
  }
})
