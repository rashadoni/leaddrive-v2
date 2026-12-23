import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { blankWorkbook, FileRefusal, readTable } from "@/lib/erp/nomenclature-file"
import { OPENING_TABLE } from "@/lib/erp/opening-stock"
import { readOpeningRows } from "@/lib/erp/documents-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ kind: string }> }
const MAX_BYTES = 5 * 1024 * 1024

/** The table of «Ввод остатков» to fill in (rule A-82, ERP card 017). */
export const GET = withRlsAuth<Ctx>("warehouse", "write", (_req, _auth, { params }) => answer(async () => {
  if ((await params).kind !== "opening") return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  return new NextResponse(new Uint8Array(await blankWorkbook(OPENING_TABLE)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="opening-stock.xlsx"',
      "Cache-Control": "private, no-store",
    },
  })
}))

/** The filled table read into lines for the document on the screen: nothing is written, the file is not kept. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId }, { params }) => answer(async () => {
  if ((await params).kind !== "opening") return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const file = (await req.formData().catch(() => null))?.get("file")
  if (!(file instanceof File)) return refuse("INVALID", 400)
  if (file.size > MAX_BYTES) return refuse("FILE_TOO_BIG", 413, { maxBytes: MAX_BYTES })
  try {
    const table = await readTable(OPENING_TABLE, file.name, Buffer.from(await file.arrayBuffer()))
    return ok({ ...(await readOpeningRows(orgId, table.rows)), ignored: table.ignored })
  } catch (error) {
    if (error instanceof FileRefusal) return refuse(error.code, 400, error.more)
    throw error
  }
}))
