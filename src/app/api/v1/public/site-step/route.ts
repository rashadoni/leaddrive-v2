/**
 * POST /api/v1/public/site-step  body (text): { page, step, source }
 *
 * The marketing site says a page was opened or its button pressed (src/lib/site-steps). It is a beacon: the page reads
 * no answer, so there is always the same empty one. Only our own sites are listened to, only known words are kept,
 * and of the sender nothing is. Rate-limited per address in src/proxy.ts with its own bucket.
 */
import { NextResponse, type NextRequest } from "next/server"
import { isOwnSiteOrigin } from "@/lib/demo-request-cors"
import { readSiteStep } from "@/lib/site-steps/steps"
import { countSiteStep } from "@/lib/site-steps/store"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest) {
  if (isOwnSiteOrigin(req.headers.get("origin"))) {
    try {
      const seen = readSiteStep(await req.text())
      if (seen) await countSiteStep(seen)
    } catch (error) {
      console.error("[site-steps] a step was not counted", error instanceof Error ? error.name : typeof error)
    }
  }
  return new NextResponse(null, { status: 204 })
}
