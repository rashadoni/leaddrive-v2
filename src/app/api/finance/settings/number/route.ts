import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { generateInvoiceNumber } from "@/lib/invoice-number"

/** The number the next invoice would take with this beginning: another beginning counts from one again. */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const typed = new URL(req.url).searchParams.get("prefix") ?? ""
  return NextResponse.json({ data: { number: await generateInvoiceNumber(orgId, undefined, typed.slice(0, 40)) } })
})
