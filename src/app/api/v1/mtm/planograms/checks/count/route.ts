import { NextResponse } from "next/server"
import { planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { checkQueue } from "@/lib/mtm/planogram/checks"

/** The number beside «Planoqram» in the menu. */
export const GET = withRouteFieldWebRlsAuth("read", planogramDesk(async (_req, ctx) =>
  NextResponse.json({ success: true, data: { waiting: (await checkQueue(ctx)).length } })))
