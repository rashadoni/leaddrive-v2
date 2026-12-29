import { NextResponse } from "next/server"
import { merchDesk, refuse } from "@/lib/mtm/merch/access"
import { giveMerchStands } from "@/lib/mtm/merch/edit"
import { StandsGive } from "@/lib/mtm/merch/inputs"
import { readInput } from "@/lib/mtm/planogram/inputs"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

export const POST = withRouteFieldWebRlsAuth("write", merchDesk(async (req, ctx) => {
  const input = await readInput(req, StandsGive)
  if (!input) return refuse(400, "MTM_MERCH_INVALID")
  const result = await giveMerchStands(ctx, input)
  return result.ok ? NextResponse.json({ success: true, data: { given: result.given } }, { status: 201 }) : refuse(result.status, result.code)
}))
