import { NextResponse } from "next/server"
import { merchDesk } from "@/lib/mtm/merch/access"
import { searchMerchStores } from "@/lib/mtm/merch/edit"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

/** Pharmacies and stores a stand can be given to. */
export const GET = withRouteFieldWebRlsAuth("read", merchDesk(async (req, ctx) =>
  NextResponse.json({ success: true, data: await searchMerchStores(ctx, (new URL(req.url).searchParams.get("q") ?? "").slice(0, 80)) })))
