import { NextResponse } from "next/server"
import { refuse, withPlanograms } from "@/lib/mtm/planogram/access"
import { checkItem } from "@/lib/mtm/planogram/checks"

export const GET = withPlanograms("read", async (req, ctx) => {
  const query = new URL(req.url).searchParams
  const planogramId = query.get("planogramId"), customerId = query.get("customerId")
  if (!planogramId || !customerId) return refuse(400, "MTM_PLANOGRAM_INVALID")
  const item = await checkItem(ctx, planogramId, customerId)
  return item ? NextResponse.json({ success: true, data: item }) : refuse(404, "MTM_PLANOGRAM_CHECK_NOT_WAITING")
})
