import { NextResponse } from "next/server"
import { withPlanograms } from "@/lib/mtm/planogram/access"
import { checkQueue } from "@/lib/mtm/planogram/checks"

/** The number beside «Planoqram» in the menu. */
export const GET = withPlanograms("read", async (_req, ctx) =>
  NextResponse.json({ success: true, data: { waiting: (await checkQueue(ctx)).length } }))
