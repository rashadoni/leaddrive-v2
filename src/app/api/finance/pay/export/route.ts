import ExcelJS from "exceljs"
import { createTranslator } from "next-intl"
import { NextResponse } from "next/server"
import { contentDispositionAttachment } from "@/lib/export/tabular"
import { matches, PAY_GROUPS, type PayGroup, type PayRow } from "@/lib/finance/pay/board"
import { loadPayBoard, loadRequisites } from "@/lib/finance/pay/store"
import { withRlsAuth } from "@/lib/with-rls"

type Column = { title: string; width: number; value: (row: PayRow) => string | number | Date | null; format?: string }

/**
 * GET — an Excel file in the reader's language. `?for=bank&keys=…` — the ticked payments with what the bank asks for each;
 * otherwise the list as it is picked on the screen (`group`, `search`).
 */
export const GET = withRlsAuth("finance", "read", async (req, auth) => {
  const query = req.nextUrl.searchParams
  const locale = ["az", "ru", "en"].includes(query.get("lang") ?? "") ? query.get("lang")! : "az"
  const t = createTranslator({ locale, messages: (await import(`../../../../../../messages/${locale}.json`)).default, namespace: "payBoard" })
  const forBank = query.get("for") === "bank"
  const board = await loadPayBoard(auth, { allPaid: query.get("paid") === "all" })
  const keys = new Set((query.get("keys") ?? "").split(",").filter(Boolean))
  const group = PAY_GROUPS.find((one) => one === query.get("group")) as PayGroup | undefined
  const search = (query.get("search") ?? "").trim()
  const rows = board.rows.filter((row) => (forBank ? keys.has(row.key) : (!group || row.group === group) && (!search || matches(row, search))))
  const cards = await loadRequisites(auth, rows.map((row) => row.party))
  const card = (row: PayRow) => cards.get(row.party.companyId ?? row.party.name)
  const date = (day: string | null) => (day ? new Date(`${day}T00:00:00.000Z`) : null)
  const purpose = (row: PayRow) => t("requisites.purposeText", { number: row.number, title: row.title })

  const bank: Column[] = [
    { title: t("requisites.payee"), width: 34, value: (row) => row.party.name },
    { title: "VÖEN", width: 14, value: (row) => card(row)?.voen ?? "" },
    { title: "IBAN", width: 32, value: (row) => card(row)?.account ?? "" },
    { title: t("requisites.bank"), width: 26, value: (row) => card(row)?.bank ?? "" },
    { title: t("requisites.code"), width: 12, value: (row) => card(row)?.bankCode ?? "" },
    { title: "SWIFT", width: 14, value: (row) => card(row)?.swift ?? "" },
    { title: t("file.sum"), width: 14, value: (row) => row.balance, format: "#,##0.00" },
    { title: t("file.currency"), width: 9, value: (row) => row.currency },
    { title: t("requisites.purpose"), width: 48, value: purpose },
  ]
  const list: Column[] = [
    { title: t("file.supplier"), width: 34, value: (row) => row.party.name },
    { title: t("file.what"), width: 40, value: (row) => row.title },
    { title: t("file.number"), width: 18, value: (row) => row.number },
    { title: t("file.day"), width: 13, value: (row) => date(row.day), format: "dd.mm.yyyy" },
    { title: t("file.due"), width: 13, value: (row) => date(row.dueDate), format: "dd.mm.yyyy" },
    { title: t("file.state"), width: 20, value: (row) => t(`group.${row.group}`) },
    { title: t("file.total"), width: 14, value: (row) => row.total, format: "#,##0.00" },
    { title: t("file.paid"), width: 14, value: (row) => row.paid, format: "#,##0.00" },
    { title: t("file.left"), width: 14, value: (row) => (row.group === "off" ? 0 : row.balance), format: "#,##0.00" },
    { title: t("file.currency"), width: 9, value: (row) => row.currency },
    { title: t("file.agreed"), width: 24, value: (row) => (row.consent.state === "given" ? row.consent.by ?? "" : "") },
    { title: t("file.paidOn"), width: 13, value: (row) => date(row.payment?.at ?? null), format: "dd.mm.yyyy" },
  ]
  const columns = forBank ? bank : list
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet(t(forBank ? "file.bankSheet" : "title").slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] })
  sheet.columns = columns.map((column) => ({ width: column.width }))
  const head = sheet.addRow(columns.map((column) => column.title))
  head.font = { bold: true }
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFBE6DA" } }
  for (const row of rows) {
    const line = sheet.addRow(columns.map((column) => column.value(row)))
    columns.forEach((column, index) => { if (column.format) line.getCell(index + 1).numFmt = column.format })
  }
  return new NextResponse(await book.xlsx.writeBuffer() as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDispositionAttachment(`${t(forBank ? "file.bankSheet" : "title")} ${board.today}.xlsx`),
      "Cache-Control": "private, no-store",
    },
  })
})
