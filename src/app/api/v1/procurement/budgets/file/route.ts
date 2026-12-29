import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { readSpreadsheet, SpreadsheetError } from "@/lib/imports/spreadsheet"
import { reportLang } from "@/lib/procurement/report-files"
import { budgetSheets, fileBudgets, readBudgetFile } from "@/lib/procurement/budget/file"
import { answered, refuse } from "@/lib/procurement/budget/http"
import { addDepartment, createBudgets, listBudgets, maySetBudgets, type Department } from "@/lib/procurement/budget/store"

/** The board as an Excel file: the same file, with the sums of the next period, is what POST takes back. */
export const GET = withRlsAuth("procurement-costs", "export", async (req, { orgId }) => {
  const { budgets, today } = await listBudgets(orgId, { all: true })
  const buffer = await buildXlsxWorkbook(budgetSheets(budgets, reportLang(req.nextUrl.searchParams.get("lang")))).xlsx.writeBuffer()
  return new NextResponse(Buffer.from(buffer as ArrayBuffer), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": contentDispositionAttachment(`budgets-${today}.xlsx`), "Cache-Control": "private, no-store" } })
})

/** `apply=1` writes the good lines; without it the file is only read and every line says what is wrong with it. */
export const POST = withRlsAuth("procurement-costs", "read", async (req, { orgId, userId, role }) => {
  if (!maySetBudgets(role)) return refuse("FORBIDDEN", 403)
  const form = await req.formData().catch(() => null), file = form?.get("file")
  if (!(file instanceof File)) return refuse("UNREADABLE", 400)
  let rows: ReturnType<typeof readBudgetFile>
  try {
    rows = readBudgetFile(await readSpreadsheet(file.name, Buffer.from(await file.arrayBuffer())), (await listBudgets(orgId, { all: true })).budgets)
  } catch (error) {
    if (error instanceof SpreadsheetError) return refuse(error.code, 400)
    throw error
  }
  if (!rows) return refuse("COLUMNS", 400)
  const good = rows.filter((row) => !row.problem)
  if (form!.get("apply") !== "1") return NextResponse.json({ success: true, data: { rows, good: good.length } })
  if (!good.length) return refuse("EMPTY", 400)
  return answered(async () => {
    const departments: Department[] = []
    for (const name of new Set(good.map((row) => row.department))) departments.push({ ...(await addDepartment(orgId, userId, name)), name })
    return NextResponse.json({ success: true, data: { made: (await createBudgets(orgId, userId, fileBudgets(good, departments))).length } }, { status: 201 })
  })
})
