import { NextResponse } from "next/server"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { agentTakesOrders, searchOrderProducts } from "@/lib/pharmacy-orders/agent-orders"
import { PhoneOrderError } from "@/lib/pharmacy-orders/order-error"
import { withMobileRls } from "@/lib/with-mobile-rls"

/** The products an order is written from: name, price and what is left in 1C's warehouse. */
export const GET = withMobileRls(async (req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  if (!(await agentTakesOrders(auth.orgId, auth.agentId))) return NextResponse.json({ error: "MTM_ORDER_DISABLED", code: "MTM_ORDER_DISABLED" }, { status: 403 })
  const text = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 120)
  if (text.length < 2) return NextResponse.json({ success: true, data: { currency: null, products: [] } })
  try {
    return NextResponse.json({ success: true, data: await searchOrderProducts(auth.orgId, text) })
  } catch (error) {
    if (error instanceof PhoneOrderError) return NextResponse.json({ error: error.code, code: "MTM_ORDER_CATALOG_UNAVAILABLE" }, { status: 503 })
    throw error
  }
})
