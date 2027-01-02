import ExcelJS from "exceljs"
import { aiFeatureLabel } from "@/lib/ai/gateway/features"
import type { SpendReport } from "@/lib/ai/gateway/spend-report"

/**
 * A client's AI spend as an Excel workbook: one sheet by service and agent, one by period. LeadDrive's own paper
 * (owner, 2027-01-02: «цены … не пиши нигде, потому что я буду сам корректировать, где кому почём продавать»).
 */
const TEXT = {
  ru: { rows: "По сервисам", periods: "По периодам", service: "Сервис", agent: "ИИ-агент", provider: "Провайдер", model: "Модель", key: "Чей ключ", basis: "Как посчитано", estimated: "оценка по длительности", calls: "Вызовов", input: "Токены: вход", output: "Токены: ответ", cost: "Сумма, $", period: "Начало периода", total: "Итого", platform: "LeadDrive", tenant: "Ключ клиента" },
  az: { rows: "Xidmətlər üzrə", periods: "Dövrlər üzrə", service: "Xidmət", agent: "AI agent", provider: "Provayder", model: "Model", key: "Kimin açarı", basis: "Necə hesablanıb", estimated: "müddətə görə təxmini", calls: "Çağırış", input: "Tokenlər: giriş", output: "Tokenlər: cavab", cost: "Məbləğ, $", period: "Dövrün başlanğıcı", total: "Cəmi", platform: "LeadDrive", tenant: "Müştərinin açarı" },
  en: { rows: "By service", periods: "By period", service: "Service", agent: "AI agent", provider: "Provider", model: "Model", key: "Whose key", basis: "How it was counted", estimated: "estimate by length", calls: "Calls", input: "Tokens: input", output: "Tokens: output", cost: "Cost, $", period: "Period start", total: "Total", platform: "LeadDrive", tenant: "The client's key" },
} as const

export async function spendWorkbook(report: SpendReport, locale: string | null): Promise<Buffer> {
  const lang = locale === "az" || locale === "en" ? locale : "ru"
  const t = TEXT[lang]
  const wb = new ExcelJS.Workbook()
  wb.creator = "LeadDrive"
  wb.created = new Date()

  const byRow = wb.addWorksheet(t.rows)
  byRow.columns = [
    { header: t.service, key: "service", width: 36 },
    { header: t.agent, key: "agent", width: 26 },
    { header: t.provider, key: "provider", width: 14 },
    { header: t.model, key: "model", width: 28 },
    { header: t.key, key: "key", width: 14 },
    { header: t.calls, key: "calls", width: 10 },
    { header: t.input, key: "input", width: 16 },
    { header: t.output, key: "output", width: 16 },
    { header: t.cost, key: "cost", width: 12 },
    { header: t.basis, key: "basis", width: 26 },
  ]
  byRow.getRow(1).font = { bold: true }
  for (const r of report.rows) {
    byRow.addRow({
      service: aiFeatureLabel(r.feature, lang),
      agent: r.agentName ?? "",
      provider: r.provider,
      model: r.model ?? "",
      key: r.keySource === "tenant" ? t.tenant : t.platform,
      calls: r.calls,
      input: r.inputTokens,
      output: r.outputTokens,
      cost: r.costUsd,
      // Empty for a cost the provider counted; named for one priced by the calls' length.
      basis: r.estimated ? t.estimated : "",
    })
  }
  const totalRow = byRow.addRow({ service: t.total, calls: report.totals.calls, cost: report.totals.costUsd })
  totalRow.font = { bold: true }
  byRow.getColumn("cost").numFmt = "0.0000"

  const features = [...new Set(report.rows.map((r) => r.feature))]
  const byPeriod = wb.addWorksheet(t.periods)
  byPeriod.columns = [
    { header: t.period, key: "period", width: 16 },
    ...features.map((f) => ({ header: aiFeatureLabel(f, lang), key: f, width: 22 })),
    { header: t.total, key: "__total", width: 12 },
  ]
  byPeriod.getRow(1).font = { bold: true }
  for (const p of report.periods) {
    byPeriod.addRow({ period: p.period, ...Object.fromEntries(features.map((f) => [f, p.byFeature[f] ?? 0])), __total: p.costUsd })
  }

  return Buffer.from(await wb.xlsx.writeBuffer())
}
