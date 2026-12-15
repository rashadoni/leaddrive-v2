/** GET — the «Bank» tab: the accounts with their balance from the last statement, the statements and the lines. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadBank } from "@/lib/finance/bank-statement/store"

export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const view = req.nextUrl.searchParams.get("view") === "done" ? "done" : "todo"
  const account = req.nextUrl.searchParams.get("account")
  return NextResponse.json({ data: await loadBank(orgId, view, account || null) })
})
