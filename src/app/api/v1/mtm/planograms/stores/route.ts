import { NextResponse } from "next/server"
import { planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { searchStores } from "@/lib/mtm/planogram/publish"

/** Single stores for the publish dialog, by name, address or code. */
export const GET = withRouteFieldWebRlsAuth("read", planogramDesk(async (req, ctx) =>
  NextResponse.json({ success: true, data: await searchStores(ctx, (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80)) })))
