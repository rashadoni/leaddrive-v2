import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readOpeningCheck, writeOldBalances } from "@/lib/erp/opening-check-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Сверка остатков» of an organization (ERP card 042a, rules A-76, O-03, I-09). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  return ok({ check: await readOpeningCheck(auth.orgId, req.nextUrl.searchParams.get("organization") ?? ""), mayWrite: may.operations, maySign: may.settings })
}))

const schema = z.object({
  legalEntityId: z.string().min(1).max(64),
  balances: z.array(z.object({ account: z.string().trim().min(1).max(20), name: z.string().trim().max(200).default(""), balance: z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/) })).max(1000)
    .refine((rows) => new Set(rows.map((row) => row.account)).size === rows.length),
}).strict()
/** What the previous program says of each account: the whole list at once. */
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ check: await writeOldBalances(orgId, userId, parsed.data.legalEntityId, parsed.data.balances) })
}))
