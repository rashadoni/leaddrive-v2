import { NextResponse } from "next/server"
import { merchDesk } from "@/lib/mtm/merch/access"
import { merchBoard } from "@/lib/mtm/merch/office"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

/** The whole section at once: its tiles and its lists are the same numbers. */
export const GET = withRouteFieldWebRlsAuth("read", merchDesk(async (_req, ctx) => NextResponse.json({ success: true, data: await merchBoard(ctx) })))
