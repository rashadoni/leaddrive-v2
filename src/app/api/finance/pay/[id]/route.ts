import { NextResponse } from "next/server"
import { changePayment, payFormSchema, payRefused } from "@/lib/finance/pay/actions"
import { loadPayCard } from "@/lib/finance/pay/card"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }

/** GET — one payment: `bill-…`, `order-…` or `eqaime-…`. */
export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, auth, { params }) => {
  const card = await loadPayCard(auth, (await params).id)
  return card ? NextResponse.json({ data: card }) : NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
})

/** PUT — correct it; a draft goes into work unless it is kept as one. */
export const PUT = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const parsed = payFormSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten().fieldErrors }, { status: 400 })
  try {
    return NextResponse.json({ data: await changePayment(auth, (await params).id, parsed.data) })
  } catch (error) { return payRefused(error) }
})
