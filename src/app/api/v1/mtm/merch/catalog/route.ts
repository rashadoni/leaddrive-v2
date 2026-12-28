import { NextResponse } from "next/server"
import { merchDesk, refuse, runsWholeField } from "@/lib/mtm/merch/access"
import { searchMerchCatalog } from "@/lib/mtm/merch/edit"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

export const GET = withRouteFieldWebRlsAuth("read", merchDesk(async (req, ctx) => {
  if (!runsWholeField(ctx)) return refuse(403, "MTM_MERCH_WHOLE_FIELD_REQUIRED")
  return NextResponse.json({ success: true, data: await searchMerchCatalog(ctx.orgId, (new URL(req.url).searchParams.get("q") ?? "").slice(0, 120)) })
}))
