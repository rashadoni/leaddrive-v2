import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { parseOverviewRange } from "@/lib/finance/date-range"
import { daysOverdue, openBillsWhere, openInvoicesWhere } from "@/lib/finance/open-items"
import { loadFinanceOverview } from "@/lib/finance/overview-store"
import ExcelJS from "exceljs"

// ── Palette ──────────────────────────────────────────────────────────────────
const TEAL = "FF0891B2"
const GREEN = "FF16A34A"
const RED = "FFDC2626"
const AMBER = "FFF59E0B"
const GRAY_HEADER = "FFF8FAFC"
const GRAY_BORDER = "FFE2E8F0"
const DARK_TEXT = "FF1E293B"

// Number format for currency columns (numeric cells — Excel can SUM/sort these)
const CURRENCY_FMT = '#,##0.00'

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

type InvoiceRow = { invoiceNumber: string; totalAmount: unknown; balanceDue: unknown; currency: string; dueDate: Date | null; status: string }
type BillRow = { billNumber: string; vendorName: string; totalAmount: unknown; balanceDue: unknown; currency: string; dueDate: Date | null; status: string }

function hdrStyle(argb: string = TEAL): Partial<ExcelJS.Style> {
  return {
    font: { bold: true, color: { argb: "FFFFFFFF" }, size: 11 },
    fill: { type: "pattern", pattern: "solid", fgColor: { argb: argb } },
    alignment: { horizontal: "center", vertical: "middle" },
    border: { bottom: { style: "thin", color: { argb: argb } } },
  }
}

function totalStyle(): Partial<ExcelJS.Style> {
  return {
    font: { bold: true, color: { argb: DARK_TEXT }, size: 11 },
    fill: { type: "pattern", pattern: "solid", fgColor: { argb: GRAY_HEADER } },
    border: { top: { style: "double", color: { argb: DARK_TEXT } }, bottom: { style: "thin", color: { argb: GRAY_BORDER } } },
  }
}

/** Format date as deterministic YYYY-MM-DD for Excel export (server-locale-independent). */
function isoDate(d: Date | null | string | undefined): string {
  if (!d) return ""
  const dt = typeof d === "string" ? new Date(d) : d
  return isNaN(dt.getTime()) ? "" : dt.toISOString().slice(0, 10)
}

/** Assign a numeric value with currency format to a cell, so Excel can SUM/sort it. */
function setMoney(cell: ExcelJS.Cell, value: number): void {
  cell.value = value
  cell.numFmt = CURRENCY_FMT
  cell.alignment = { horizontal: "right", vertical: "middle" }
}

/** GET — the overview as an Excel file: the screen's own figures (lib/finance/overview), one row a currency. */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const range = parseOverviewRange(req)
  if (range.errorResponse) return range.errorResponse

  // Build a safe filename suffix (YYYY-MM-DD sliced, no colons for Windows)
  const filenameSuffix = range.days
    ? `${isoDate(range.days.gte)}_${isoDate(range.days.lte)}`
    : String(range.year)

  const now = new Date()
  const owed = { totalAmount: true, balanceDue: true, currency: true, dueDate: true, status: true }
  const [overview, invoices, bills] = await Promise.all([
    loadFinanceOverview(orgId, range, now),
    prisma.invoice.findMany({ where: openInvoicesWhere(orgId, range.days), select: { invoiceNumber: true, ...owed }, orderBy: { dueDate: "asc" } }),
    prisma.bill.findMany({ where: openBillsWhere(orgId, range.days), select: { billNumber: true, vendorName: true, ...owed }, orderBy: { dueDate: "asc" } }),
  ])
  const { figures, today } = overview

  // === Build workbook ===========================================================
  const wb = new ExcelJS.Workbook()
  wb.creator = "LeadDrive Finance"
  wb.created = now

  // ── Sheet 1: KPI Summary ──────────────────────────────────────────────────────
  {
    const ws = wb.addWorksheet("KPI Summary")
    ws.columns = [
      { header: "Metric", key: "metric", width: 34 },
      { header: "Currency", key: "currency", width: 12 },
      { header: "Plan", key: "plan", width: 18 },
      { header: "Actual", key: "actual", width: 18 },
      { header: "Variance", key: "variance", width: 18 },
      { header: "Variance %", key: "variancePct", width: 16 },
    ]
    ws.getRow(1).eachCell((cell) => { cell.style = hdrStyle() })
    ws.getRow(1).height = 22

    for (const one of figures) {
      const dataRows = [
        { label: "Received", plan: one.plan, actual: one.received },
        { label: "  of it without a payment date", plan: null, actual: one.undated.received.amount },
        { label: "Paid out", plan: null, actual: one.paid },
        { label: "  of it without a payment date", plan: null, actual: one.undated.paid.amount },
        { label: "Received minus paid out", plan: null, actual: one.net },
        { label: "A/R Outstanding", plan: null, actual: one.receivables.total },
        { label: "A/P Outstanding", plan: null, actual: one.payables.total },
      ]
      dataRows.forEach(({ label, plan, actual }) => {
        const row = ws.addRow([label, one.currency, null, null, null, null])
        row.getCell(1).alignment = { vertical: "middle" }
        row.getCell(1).border = { bottom: { style: "hair", color: { argb: GRAY_BORDER } } }
        setMoney(row.getCell(4), actual)
        if (plan !== null) {
          setMoney(row.getCell(3), plan)
          setMoney(row.getCell(5), actual - plan)
          row.getCell(6).value = (actual - plan) / plan
          row.getCell(6).numFmt = "+0%;-0%;0%"
          row.getCell(6).alignment = { horizontal: "center", vertical: "middle" }
        }
      })
    }
  }

  // ── Sheet 2: Money by month ───────────────────────────────────────────────────
  {
    const ws = wb.addWorksheet("Money by Month")
    ws.columns = [
      { header: "Month", key: "month", width: 14 },
      { header: "Currency", key: "currency", width: 12 },
      { header: "Received", key: "received", width: 20 },
      { header: "Sales forecast", key: "forecast", width: 20 },
      { header: "Paid out", key: "paid", width: 20 },
      { header: "Net", key: "net", width: 18 },
    ]
    ws.getRow(1).eachCell((cell) => { cell.style = hdrStyle() })
    ws.getRow(1).height = 22

    for (const one of figures) {
      for (const month of one.months) {
        const row = ws.addRow([`${MONTH_NAMES[month.month - 1]} ${month.year}`, one.currency, null, null, null, null])
        setMoney(row.getCell(3), month.received)
        if (month.plan !== null) setMoney(row.getCell(4), month.plan)
        setMoney(row.getCell(5), month.paid)
        setMoney(row.getCell(6), month.net)
      }
    }
  }

  // ── Sheet 3: Expense Breakdown ────────────────────────────────────────────────
  {
    const ws = wb.addWorksheet("Expense Breakdown")
    ws.columns = [
      { header: "Category", key: "category", width: 28 },
      { header: "Currency", key: "currency", width: 12 },
      { header: "Paid out", key: "amount", width: 20 },
      { header: "% of Total", key: "pct", width: 14 },
    ]
    ws.getRow(1).eachCell((cell) => { cell.style = hdrStyle(AMBER) })
    ws.getRow(1).height = 22

    for (const one of figures) {
      if (one.categories.length === 0) continue
      for (const { category, amount } of one.categories) {
        const row = ws.addRow([category ?? "Other", one.currency, null, null])
        setMoney(row.getCell(3), amount)
        row.getCell(4).value = one.paid > 0 ? amount / one.paid : 0
        row.getCell(4).numFmt = "0.0%"
        row.getCell(4).alignment = { horizontal: "center", vertical: "middle" }
      }
      const totalRow = ws.addRow(["TOTAL", one.currency, null, null])
      for (let cell = 1; cell <= 4; cell++) totalRow.getCell(cell).style = totalStyle()
      setMoney(totalRow.getCell(3), one.paid)
      totalRow.getCell(4).value = 1
      totalRow.getCell(4).numFmt = "0%"
      totalRow.getCell(4).alignment = { horizontal: "center", vertical: "middle" }
    }
  }

  // ── Sheet 4: A/R Outstanding ──────────────────────────────────────────────────
  {
    const ws = wb.addWorksheet("AR Outstanding")
    ws.columns = [
      { header: "Invoice #", key: "invoiceNumber", width: 18 },
      { header: "Currency", key: "currency", width: 12 },
      { header: "Total", key: "totalAmount", width: 18 },
      { header: "Balance Due", key: "balanceDue", width: 18 },
      { header: "Due Date", key: "dueDate", width: 15 },
      { header: "Status", key: "status", width: 16 },
      { header: "Days Overdue", key: "daysOverdue", width: 14 },
    ]
    ws.getRow(1).eachCell((cell) => { cell.style = hdrStyle(GREEN) })
    ws.getRow(1).height = 22
    ;(invoices as InvoiceRow[]).forEach((inv) => {
      const row = ws.addRow([inv.invoiceNumber || "", inv.currency, null, null, isoDate(inv.dueDate), inv.status, daysOverdue(inv.dueDate, today) || ""])
      setMoney(row.getCell(3), decimalToNumber(inv.totalAmount))
      setMoney(row.getCell(4), decimalToNumber(inv.balanceDue))
    })
  }

  // ── Sheet 5: A/P Outstanding ──────────────────────────────────────────────────
  {
    const ws = wb.addWorksheet("AP Outstanding")
    ws.columns = [
      { header: "Bill #", key: "billNumber", width: 18 },
      { header: "Vendor", key: "vendorName", width: 24 },
      { header: "Currency", key: "currency", width: 12 },
      { header: "Total", key: "totalAmount", width: 18 },
      { header: "Balance Due", key: "balanceDue", width: 18 },
      { header: "Due Date", key: "dueDate", width: 15 },
      { header: "Status", key: "status", width: 16 },
      { header: "Days Overdue", key: "daysOverdue", width: 14 },
    ]
    ws.getRow(1).eachCell((cell) => { cell.style = hdrStyle(RED) })
    ws.getRow(1).height = 22
    ;(bills as BillRow[]).forEach((b) => {
      const row = ws.addRow([b.billNumber, b.vendorName, b.currency, null, null, isoDate(b.dueDate), b.status, daysOverdue(b.dueDate, today) || ""])
      setMoney(row.getCell(4), decimalToNumber(b.totalAmount))
      setMoney(row.getCell(5), decimalToNumber(b.balanceDue))
    })
  }

  // ── Serialize & return ────────────────────────────────────────────────────────
  const buf = await wb.xlsx.writeBuffer()

  return new NextResponse(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="finance-${filenameSuffix}.xlsx"`,
    },
  })
})
