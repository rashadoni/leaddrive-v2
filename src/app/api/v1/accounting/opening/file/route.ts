import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { blankWorkbook, FileRefusal, readTable } from "@/lib/erp/nomenclature-file"
import { readDebtFile } from "@/lib/erp/opening-balances-store"
import { DEBT_TABLE } from "@/lib/erp/opening-debts"

const MAX_BYTES = 5 * 1024 * 1024

/** The table of debts and advances to fill in (rules A-79, A-82, ERP card 042). */
export const GET = withRlsAuth("accounting", "write", () => answer(async () => new NextResponse(new Uint8Array(await blankWorkbook(DEBT_TABLE)), {
  headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="opening-debts.xlsx"', "Cache-Control": "private, no-store" },
})))

/** The filled table read into rows for the screen: nothing is written, the file is not kept. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId }) => answer(async () => {
  const form = await req.formData().catch(() => null), file = form?.get("file")
  if (!(file instanceof File)) return refuse("INVALID", 400)
  if (file.size > MAX_BYTES) return refuse("FILE_TOO_BIG", 413, { maxBytes: MAX_BYTES })
  try {
    const table = await readTable(DEBT_TABLE, file.name, Buffer.from(await file.arrayBuffer()))
    return ok({ ...(await readDebtFile(orgId, table.rows, form?.get("section") === "customers" ? "customers" : "suppliers")), ignored: table.ignored })
  } catch (error) {
    if (error instanceof FileRefusal) return refuse(error.code, 400, error.more)
    throw error
  }
}))
