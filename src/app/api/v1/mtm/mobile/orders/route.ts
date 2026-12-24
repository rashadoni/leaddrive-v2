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
  // Where the phone stood at «Göndər» («Sifariş qaydaları»); an old app sends none.
  point: z.object({
    latitude: z.number().gte(-90).lte(90),
    longitude: z.number().gte(-180).lte(180),
    accuracyMeters: z.number().gte(0).max(100_000).nullish(),
  }).nullish(),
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
// the phone keeps the order and shows why it did not go. A rule of «Sifariş qaydaları» set to «Məcburi»
// answers 422 with its code: an app from before the rules reads 422 as «did not go» and keeps the order for
// «Yenidən göndər» (409 it would call a client gone, 404 it would retry for ever without a word); the app
// that knows the rules shows the reason, and resends by itself a shelf photo it still has to upload.
const REFUSALS = {
  DISABLED: 403, CLIENT_GONE: 409, VISIT_NOT_FOUND: 404,
  NOT_AT_CLIENT: 422, NOT_ON_ROUTE: 422, SHELF_PHOTO_REQUIRED: 422,
} as const

/** One order, as the agent wrote it. Sent twice with one `clientOrderId`, it is one order. */
export const POST = withMobileRls(async (req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  const input = await readInput(req, OrderBody)
  if (!input) return NextResponse.json({ error: "MTM_ORDER_INVALID", code: "MTM_ORDER_INVALID" }, { status: 400 })
  try {
    const point = input.point ? { latitude: input.point.latitude, longitude: input.point.longitude, accuracyMeters: input.point.accuracyMeters ?? null } : null
    const result = await saveAgentOrder(auth.orgId, auth.agentId, { ...input, visitId: input.visitId ?? null, takenAt: new Date(input.takenAt), point })
    if (!result.ok) return NextResponse.json({ error: `MTM_ORDER_${result.code}`, code: `MTM_ORDER_${result.code}` }, { status: REFUSALS[result.code] })
    return NextResponse.json({ success: true, data: { order: result.order } }, { status: result.created ? 201 : 200 })
  } catch (error) {
    if (error instanceof PhoneOrderError) return NextResponse.json({ error: error.code, code: "MTM_ORDER_CATALOG_UNAVAILABLE" }, { status: 503 })
    throw error
  }
})
