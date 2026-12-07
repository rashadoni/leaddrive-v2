/**
 * POST /api/v1/loyalty-accounts/till/purchase/:id/cancel
 *
 * «Отменить покупку» (owner 2026-12-07, mockup «Касса делает всё» — «Давай»): the
 * cashier who made the purchase, or an administrator, within 30 minutes. The
 * points the purchase spent go back, the points it earned go out, the promo
 * code's use is given back; the purchase stays, saying who cancelled it. When
 * the customer already spent the earned points, the purchase is not cancelled —
 * an administrator corrects the balance by hand.
 */
import { NextRequest, NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"
import { cancelTillPurchase } from "@/lib/loyalty/till-purchase-store"

type Context = { params: Promise<{ id: string }> }

export const POST = withRlsAuth("loyalty", "read", async (_req: NextRequest, auth, context: Context) => {
  if (!mayOperateTill(auth.role)) {
    return NextResponse.json({ error: "Only the till's staff do this", code: "NOT_TILL_STAFF" }, { status: 403 })
  }
  const { id } = await context.params
  let outcome: Awaited<ReturnType<typeof cancelTillPurchase>>
  try {
    outcome = await cancelTillPurchase({ orgId: auth.orgId, userId: auth.userId, role: auth.role, purchaseId: id, now: new Date() })
  } catch (error) {
    console.error("[loyalty till cancel purchase] failed:", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Failed to cancel the purchase" }, { status: 500 })
  }
  if (!outcome.done) {
    const status = { NOT_FOUND: 404, CANCELLED: 409, TOO_LATE: 409, NOT_YOURS: 403, POINTS_SPENT: 409 }[outcome.refused]
    return NextResponse.json(
      { error: "This purchase cannot be cancelled", code: outcome.refused, ...(outcome.refused === "POINTS_SPENT" ? { missing: outcome.missing } : {}) },
      { status },
    )
  }
  return NextResponse.json({ success: true, purchase: outcome.purchase, balance: outcome.balance })
})
