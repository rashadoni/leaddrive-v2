import { NextResponse } from "next/server"
import { addPayment, payFormSchema, payRefused } from "@/lib/finance/pay/actions"
import { loadPayBoard } from "@/lib/finance/pay/store"
import { withRlsAuth } from "@/lib/with-rls"

/** GET — «Biz ödəyirik»: everything to be paid and this month's payments; `?paid=all` — the earlier ones too. */
export const GET = withRlsAuth("finance", "read", async (req, auth) => {
  return NextResponse.json({ data: await loadPayBoard(auth, { allPaid: req.nextUrl.searchParams.get("paid") === "all" }) })
})

/** POST — a new payment. */
export const POST = withRlsAuth("finance", "write", async (req, auth) => {
  const parsed = payFormSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten().fieldErrors }, { status: 400 })
  try {
    return NextResponse.json({ data: await addPayment(auth, parsed.data) }, { status: 201 })
  } catch (error) { return payRefused(error) }
})
