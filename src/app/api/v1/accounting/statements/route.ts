import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { loadStatement, readStatements } from "@/lib/erp/statement-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { COLUMN_ROLES } from "@/lib/finance/bank-statement/columns"
import { STATEMENT_MAX_BYTES, StatementReadError } from "@/lib/finance/bank-statement/model"
import { BankError } from "@/lib/finance/bank-statement/store"

const columns = z.object(Object.fromEntries(COLUMN_ROLES.map((role) => [role, z.number().int().min(0).max(199).optional()]))).strict()

/** The days that are loaded and the lines that wait (ERP card 034a); `statement` — the one that is looked at, the last one without it. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const view = await readStatements(auth.orgId, { legalEntityId: query.get("organization")?.slice(0, 64) || undefined, statementId: query.get("statement")?.slice(0, 64) || undefined })
  return ok({ ...view, mayWrite: rightsOf(auth).money })
}))

/** «Загрузить выписку» (rule D-37a): the file of the bank; `{ kind: "account" }` and `{ kind: "columns" }` ask a person and wait for the same file again. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const form = await req.formData().catch(() => null)
  const file = form?.get("file")
  // A body the proxy has cut short is no longer a form.
  if (!(file instanceof File) || file.size > STATEMENT_MAX_BYTES) return refuse("FILE_TOO_BIG", 413)
  const account = form?.get("account"), raw = form?.get("columns")
  const named = typeof raw === "string" && raw ? columns.safeParse((() => { try { return JSON.parse(raw) } catch { return null } })()) : null
  if (named && !named.success) return refuse("COLUMNS_UNKNOWN", 400)
  try {
    const done = await loadStatement(orgId, userId, { fileName: file.name, bytes: Buffer.from(await file.arrayBuffer()), bankAccountId: typeof account === "string" && account ? account.slice(0, 64) : undefined, columns: named?.data ?? null })
    return ok(done, done.kind === "imported" ? 201 : 200)
  } catch (error) {
    if (error instanceof StatementReadError) return refuse(error.code, 400)
    if (error instanceof BankError) return refuse(error.code === "ACCOUNT_MISMATCH" ? "STATEMENT_OTHER_ACCOUNT" : error.code === "CURRENCY_MISMATCH" ? "STATEMENT_CURRENCY" : error.code, 409, { account: error.details.file })
    throw error
  }
}))
