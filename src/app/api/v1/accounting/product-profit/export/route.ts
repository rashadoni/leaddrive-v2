import ExcelJS from "exceljs"
import { createTranslator } from "next-intl"
import { answer, refuse } from "@/lib/erp/http"
import { readProductProfit } from "@/lib/erp/product-profit-store"
import { orgDay } from "@/lib/erp/warehouses-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { isProfitPeriod, marginOf } from "@/lib/reports/product-profit"
import { withRlsAuth } from "@/lib/with-rls"

/** The same figures as a table of Excel, in the reader's words; what has no cost stands below with that cell empty. */
export const GET = withRlsAuth("accounting", "export", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost || !may.salePrices) return refuse("COST_HIDDEN", 403)
  const params = new URL(req.url).searchParams
  const period = params.get("period") ?? "month"
  if (!isProfitPeriod(period)) return refuse("REPORT_PERIOD", 400)
  const locale = ["az", "ru", "en"].includes(params.get("lang") ?? "") ? params.get("lang")! : "az"
  const t = createTranslator({ locale, messages: (await import(`../../../../../../../messages/${locale}.json`)).default, namespace: "productProfit" }) as unknown as (key: string) => string
  const report = await readProductProfit(auth.orgId, period, (await orgDay(auth.orgId)).today)
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet(t("title").slice(0, 31))
  sheet.columns = [{ width: 44 }, { width: 12 }, { width: 10 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 12 }]
  sheet.addRow([`${report.from} – ${report.to}, ${report.currency}`])
  sheet.addRow(["product", "quantity", "unit", "sales", "cost", "profit", "margin"].map((key) => t(`file.${key}`))).font = { bold: true }
  for (const one of report.items) sheet.addRow([one.name, one.quantity, one.unit, one.revenue, one.cost, one.profit, marginOf(one)])
  for (const one of report.unknown) sheet.addRow([one.name, one.quantity, one.unit, one.revenue, null, null, null])
  return new Response(new Uint8Array(await book.xlsx.writeBuffer() as ArrayBuffer), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="product-profit-${report.from}-${report.to}.xlsx"`, "Cache-Control": "private, no-store" } })
}))
