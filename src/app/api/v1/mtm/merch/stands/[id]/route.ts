import { NextResponse } from "next/server"
import { merchDesk, refuse } from "@/lib/mtm/merch/access"
import { changeMerchStand } from "@/lib/mtm/merch/edit"
import { StandChange } from "@/lib/mtm/merch/inputs"
import { readInput } from "@/lib/mtm/planogram/inputs"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

type Route = { params: Promise<{ id: string }> }

export const PATCH = withRouteFieldWebRlsAuth<Route>("write", merchDesk<Route>(async (req, ctx, { params }) => {
  const input = await readInput(req, StandChange)
  if (!input) return refuse(400, "MTM_MERCH_INVALID")
  const result = await changeMerchStand(ctx, (await params).id, input)
  return result.ok ? NextResponse.json({ success: true }) : refuse(result.status, result.code)
}))

/** Taken back from the pharmacy. */
export const DELETE = withRouteFieldWebRlsAuth<Route>("write", merchDesk<Route>(async (_req, ctx, { params }) => {
  const result = await changeMerchStand(ctx, (await params).id, null)
  return result.ok ? NextResponse.json({ success: true }) : refuse(result.status, result.code)
}))
