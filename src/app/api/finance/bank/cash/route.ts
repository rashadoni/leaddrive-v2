/** PUT — how much is in the cash desk now, counted by a person; what is paid in cash later is added to it (accounts-now.ts). */
import { NextResponse } from "next/server"
import { z } from "zod"
import { saveCashDesk } from "@/lib/finance/accounts-now"
import { BILL_CURRENCIES } from "@/lib/finance/bills"
import { withRlsAuth } from "@/lib/with-rls"

const schema = z.object({ amount: z.number().min(0).max(999_999_999), currency: z.string().trim().toUpperCase().refine((code) => BILL_CURRENCIES.includes(code)) }).strict()

export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  await saveCashDesk(orgId, userId || null, parsed.data.amount, parsed.data.currency)
  return NextResponse.json({ data: { success: true } })
})
