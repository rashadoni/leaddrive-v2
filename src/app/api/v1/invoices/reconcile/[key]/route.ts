import { NextResponse } from "next/server"
import { keyFromAddress } from "@/lib/invoices/reconcile/rules"
import { actAddress, loadReconcileCard } from "@/lib/invoices/reconcile/store"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ key: string }> }

/**
 * One customer: the act of the period, their answer and what explains a difference. `key` is the customer as the list names
 * them («c-<company>», «p-<contact>», «n-<name>»), with `?period=` and `?currency=` — or «act-<id>», as a notice does.
 */
export const GET = withRlsAuth<RouteContext>("invoices", "read", async (req, { orgId }, { params }) => {
  const { key } = await params
  try {
    const query = req.nextUrl.searchParams, customer = keyFromAddress(key)
    const asked = key.startsWith("act-") ? await actAddress(orgId, key.slice(4))
      : customer ? { key: customer, currency: query.get("currency")?.toUpperCase() || await resolveOrgDefaultCurrency(orgId), period: query.get("period") } : null
    const card = asked && await loadReconcileCard(orgId, asked)
    return card ? NextResponse.json({ success: true, data: card }) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (error) {
    console.error("[invoices/reconcile/card]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
