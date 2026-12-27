import { NextResponse } from "next/server"
import { createTranslator } from "next-intl"
import { withRlsAuth } from "@/lib/with-rls"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { listSearchTerm } from "@/lib/list-view"
import { BOARD_GROUPS, type AgeBucket, type BoardGroup } from "@/lib/invoices/board"
import { loadBoardForFile } from "@/lib/invoices/board-store"

const LANGUAGES = ["az", "ru", "en"]

/** The invoices of the screen as an Excel file, in the reader's language (`lang`), narrowed as the screen is. Sums stay numbers: Excel adds them. */
export const GET = withRlsAuth("invoices", "export", async (req, { orgId }) => {
  const params = req.nextUrl.searchParams
  const group = params.get("group")
  const age = params.get("age")
  const locale = LANGUAGES.includes(params.get("lang") ?? "") ? params.get("lang")! : "az"
  try {
    const t = createTranslator({ locale, messages: (await import(`../../../../../../../messages/${locale}.json`)).default, namespace: "invoiceBoard" })
    const rows = await loadBoardForFile(orgId, {
      group: (BOARD_GROUPS as readonly string[]).includes(group ?? "") ? (group as BoardGroup) : null, age: age && /^[0-3]$/.test(age) ? (Number(age) as AgeBucket) : null,
      currency: params.get("currency")?.toUpperCase() || null, search: listSearchTerm(params), dealId: params.get("dealId"),
    })
    const workbook = buildXlsxWorkbook([{
      name: t("title"),
      headers: ["number", "customer", "for", "issued", "due", "state", "late", "total", "paid", "left", "currency"].map((key) => t(`file.${key}`)),
      rows: rows.map((row) => [
        row.number, row.customer.name ?? "", row.title, row.issueDate ?? "", row.dueDate ?? "", t(`group.${row.group}`), row.group === "late" ? row.late : "",
        row.total, row.paid, row.group === "late" || row.group === "wait" ? row.balance : 0, row.currency,
      ]),
    }])
    const file = await workbook.xlsx.writeBuffer()
    return new NextResponse(new Uint8Array(file as ArrayBuffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": contentDispositionAttachment(`${t("title")}.xlsx`), "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    console.error("[invoices/board/export]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
