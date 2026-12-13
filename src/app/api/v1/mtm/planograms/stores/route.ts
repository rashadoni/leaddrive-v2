import { NextResponse } from "next/server"
import { withPlanograms } from "@/lib/mtm/planogram/access"
import { searchStores } from "@/lib/mtm/planogram/publish"

/** Single stores for the publish dialog, by name, address or code. */
export const GET = withPlanograms("read", async (req, ctx) =>
  NextResponse.json({ success: true, data: await searchStores(ctx, (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80)) }))
