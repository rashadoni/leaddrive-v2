import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { LOADABLE_NOW } from "@/lib/erp/nomenclature"
import { blankWorkbook, FileRefusal, readTable, type FileCatalog } from "@/lib/erp/nomenclature-file"
import { applyLoad, planLoad } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** A table is at most this big: a catalog of thousands of rows is a few hundred kilobytes. */
const MAX_BYTES = 5 * 1024 * 1024
const catalogOf = (value: unknown): FileCatalog | null => (LOADABLE_NOW as readonly unknown[]).includes(value) ? (value as FileCatalog) : null

/** «Загрузка данных из файла», step 2: the blank of a directory to fill in. */
export const GET = withRlsAuth("warehouse", "write", (req, { orgId, role, erpProfile }) => answer(async () => {
  if (!rights({ orgId, role, erpProfile }).mayLoad) return refuse("SETTINGS_RIGHT", 403)
  const catalog = catalogOf(req.nextUrl.searchParams.get("catalog"))
  if (!catalog) return refuse("INVALID", 400)
  return new NextResponse(new Uint8Array(await blankWorkbook(catalog)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${catalog}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  })
}))

/**
 * Steps 2 and 3: the table read and checked row by row (`apply` empty — nothing is written), then written: the good
 * rows go in, each bad one is named with its row number. The file is read again on writing, not taken from the screen.
 */
export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId, role, erpProfile }) => answer(async () => {
  if (!rights({ orgId, role, erpProfile }).mayLoad) return refuse("SETTINGS_RIGHT", 403)
  const form = await req.formData().catch(() => null)
  const file = form?.get("file")
  const catalog = catalogOf(form?.get("catalog"))
  if (!catalog || !(file instanceof File)) return refuse("INVALID", 400)
  if (file.size > MAX_BYTES) return refuse("FILE_TOO_BIG", 413, { maxBytes: MAX_BYTES })
  let table: Awaited<ReturnType<typeof readTable>>
  try {
    table = await readTable(catalog, file.name, Buffer.from(await file.arrayBuffer()))
  } catch (error) {
    if (error instanceof FileRefusal) return refuse(error.code, 400, error.more)
    throw error
  }
  const done = form?.get("apply") === "1" ? await applyLoad(orgId, userId, catalog, table.rows) : { ...(await planLoad(orgId, catalog, table.rows)), created: null }
  return ok({ ...done, ignored: table.ignored })
}))
