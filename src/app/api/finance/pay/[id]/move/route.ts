import { NextResponse } from "next/server"
import { z } from "zod"
import { movePayment, payRefused } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }

/** POST — a draft goes into work; a payment is taken off the list and brought back; an e-qaimə needs no payment here. */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const { id } = await params
  const parsed = z.object({ to: z.enum(["send", "cancel", "restore", "hide", "show"]) }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    await movePayment(auth, id, parsed.data.to)
    return NextResponse.json({ success: true })
  } catch (error) { return payRefused(error) }
})
