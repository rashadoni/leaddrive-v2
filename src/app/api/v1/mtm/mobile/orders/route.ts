import { NextResponse } from "next/server"
import { z } from "zod"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { readInput } from "@/lib/mtm/planogram/inputs"
import { AGENT_ORDER_MAX_LINES, agentOrdersPage, saveAgentOrder } from "@/lib/pharmacy-orders/agent-orders"
import { PhoneOrderError } from "@/lib/pharmacy-orders/order-error"
import { withMobileRls } from "@/lib/with-mobile-rls"

const id = z.string().trim().min(1).max(128)
const OrderBody = z.object({
  clientOrderId: z.uuid(),
  companyId: id,
  visitId: id.nullish(),
  takenAt: z.iso.datetime(),
  lines: z.array(z.object({
    externalId: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(300),
    quantity: z.number().int().min(1).max(100_000),
  })).min(1).max(AGENT_ORDER_MAX_LINES),
})

/** The agent's own orders and what the phone keeps for a place with no coverage; `enabled: false` — his card has no «Sifariş». */
export const GET = withMobileRls(async (_req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  return NextResponse.json({ success: true, data: await agentOrdersPage(auth.orgId, auth.agentId) })
})

// 404 — the visit is still on its way from the phone: try again. 403 and 409 will not change by waiting;
// the phone keeps the order and shows why it did not go.
const REFUSALS = { DISABLED: 403, CLIENT_GONE: 409, VISIT_NOT_FOUND: 404 } as const

/** One order, as the agent wrote it. Sent twice with one `clientOrderId`, it is one order. */
export const POST = withMobileRls(async (req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  const input = await readInput(req, OrderBody)
  if (!input) return NextResponse.json({ error: "MTM_ORDER_INVALID", code: "MTM_ORDER_INVALID" }, { status: 400 })
  try {
    const result = await saveAgentOrder(auth.orgId, auth.agentId, { ...input, visitId: input.visitId ?? null, takenAt: new Date(input.takenAt) })
    if (!result.ok) return NextResponse.json({ error: `MTM_ORDER_${result.code}`, code: `MTM_ORDER_${result.code}` }, { status: REFUSALS[result.code] })
    return NextResponse.json({ success: true, data: { order: result.order } }, { status: result.created ? 201 : 200 })
  } catch (error) {
    if (error instanceof PhoneOrderError) return NextResponse.json({ error: error.code, code: "MTM_ORDER_CATALOG_UNAVAILABLE" }, { status: 503 })
    throw error
  }
})
