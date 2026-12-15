/**
 * POST — a statement file from the bank, for one account. A table whose columns are not recognized comes back as
 * `{ columns: shape }`; the screen asks the person and sends the same file again with `columns`.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { COLUMN_ROLES } from "@/lib/finance/bank-statement/columns"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { STATEMENT_MAX_BYTES } from "@/lib/finance/bank-statement/model"
import { importStatement } from "@/lib/finance/bank-statement/store"

const columnsSchema = z.object(Object.fromEntries(COLUMN_ROLES.map((role) => [role, z.number().int().min(0).max(199).optional()]))).strict()

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const form = await req.formData().catch(() => null)
  const file = form?.get("file")
  const bankAccountId = form?.get("bankAccountId")
  // A body the proxy has cut short is no longer a form.
  if (!(file instanceof File)) return NextResponse.json({ error: "FILE_TOO_BIG", code: "FILE_TOO_BIG" }, { status: 413 })
  if (typeof bankAccountId !== "string" || !bankAccountId) return NextResponse.json({ error: "ACCOUNT_NOT_FOUND", code: "ACCOUNT_NOT_FOUND" }, { status: 404 })
  if (file.size > STATEMENT_MAX_BYTES) return NextResponse.json({ error: "FILE_TOO_BIG", code: "FILE_TOO_BIG" }, { status: 413 })
  const rawColumns = form?.get("columns")
  let columns = null
  if (typeof rawColumns === "string" && rawColumns) {
    const parsed = columnsSchema.safeParse((() => { try { return JSON.parse(rawColumns) } catch { return null } })())
    if (!parsed.success) return NextResponse.json({ error: "COLUMNS_UNKNOWN", code: "COLUMNS_UNKNOWN" }, { status: 400 })
    columns = parsed.data
  }
  try {
    const result = await importStatement(orgId, userId || null, { bankAccountId, fileName: file.name, bytes: Buffer.from(await file.arrayBuffer()), columns })
    return NextResponse.json({ data: result }, { status: result.kind === "imported" ? 201 : 200 })
  } catch (error) {
    return bankRefused(error)
  }
})
