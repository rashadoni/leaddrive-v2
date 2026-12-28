import { NextResponse } from "next/server"
import { merchDesk, refuse, runsWholeField } from "@/lib/mtm/merch/access"
import { changeMerchProduct } from "@/lib/mtm/merch/edit"
import { ProductChange } from "@/lib/mtm/merch/inputs"
import { readInput } from "@/lib/mtm/planogram/inputs"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

type Route = { params: Promise<{ id: string }> }

export const PATCH = withRouteFieldWebRlsAuth<Route>("write", merchDesk<Route>(async (req, ctx, { params }) => {
  if (!runsWholeField(ctx)) return refuse(403, "MTM_MERCH_WHOLE_FIELD_REQUIRED")
  const input = await readInput(req, ProductChange)
  if (!input) return refuse(400, "MTM_MERCH_INVALID")
  const result = await changeMerchProduct(ctx, (await params).id, input)
  return result.ok ? NextResponse.json({ success: true }) : refuse(result.status, result.code)
}))

/** Off the list; what was counted stays, and the product comes back with it. */
export const DELETE = withRouteFieldWebRlsAuth<Route>("write", merchDesk<Route>(async (_req, ctx, { params }) => {
  if (!runsWholeField(ctx)) return refuse(403, "MTM_MERCH_WHOLE_FIELD_REQUIRED")
  const result = await changeMerchProduct(ctx, (await params).id, null)
  return result.ok ? NextResponse.json({ success: true }) : refuse(result.status, result.code)
}))
