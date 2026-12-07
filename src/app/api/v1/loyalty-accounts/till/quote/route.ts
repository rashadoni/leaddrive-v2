/**
 * POST /api/v1/loyalty-accounts/till/quote
 *   body: { contactId, amount, promoCode?, pointsToSpend? }
 *
 * What a purchase at the till comes to, before it is recorded (owner 2026-12-07,
 * mockup «Касса делает всё» — «Давай»): the promo code checked for this customer
 * and this bill, the most points the customer can pay with, what is left to pay,
 * and the points that earns. The till's summary draws this answer, and the write
 * (`…/till/purchase`) calls the same plan — what the cashier saw is what is
 * written. Reads only.
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"
import { planTillPurchase } from "@/lib/loyalty/till-purchase-store"
import { planJson, readTillPurchaseBody } from "@/lib/loyalty/till-purchase-http"
import { tillPolicy } from "@/lib/loyalty/till"

export const POST = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  if (!mayOperateTill(auth.role)) {
    return NextResponse.json({ error: "Only the till's staff do this", code: "NOT_TILL_STAFF" }, { status: 403 })
  }
  const input = readTillPurchaseBody(await req.json().catch(() => null))
  if ("error" in input) return NextResponse.json(input, { status: 400 })

  const contact: { id: string } | null = await prisma.contact.findFirst({
    where: { id: input.contactId, organizationId: auth.orgId },
    select: { id: true },
  })
  if (!contact) return NextResponse.json({ error: "Member not found" }, { status: 404 })

  const [plan, policy] = await Promise.all([planTillPurchase({ orgId: auth.orgId, ...input, now: new Date() }), tillPolicy(auth.orgId)])
  return NextResponse.json({
    success: true,
    ...planJson(plan),
    /** Paying with points is confirmed like a reward: the customer's code, unless the company turned it off. */
    pointsNeedCode: plan.price.pointsSpent > 0 && policy.guard.rewardCode,
  })
})
