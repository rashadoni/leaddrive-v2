import { NextResponse } from "next/server"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { agentTakesOrders, searchOrderClients } from "@/lib/pharmacy-orders/agent-orders"
import { withMobileRls } from "@/lib/with-mobile-rls"

/** «Kim sifariş verir?» — 1C's clients (the organization's companies when it has no 1C), by name, city or address. */
export const GET = withMobileRls(async (req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  if (!(await agentTakesOrders(auth.orgId, auth.agentId))) return NextResponse.json({ error: "MTM_ORDER_DISABLED", code: "MTM_ORDER_DISABLED" }, { status: 403 })
  const clients = await searchOrderClients(auth.orgId, auth.agentId, req.nextUrl.searchParams.get("q") ?? "")
  return NextResponse.json({ success: true, data: { clients } })
})
