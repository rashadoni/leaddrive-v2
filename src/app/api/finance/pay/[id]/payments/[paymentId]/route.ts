import { NextResponse } from "next/server"
import { payRefused, takePayBack } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string; paymentId: string }> }

/** DELETE — «Geri al»: a payment written by mistake; an administrator's, as every deletion here. */
export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, auth, { params }) => {
  const { id, paymentId } = await params
  try {
    await takePayBack(auth, id, paymentId)
    return NextResponse.json({ success: true })
  } catch (error) { return payRefused(error) }
})
