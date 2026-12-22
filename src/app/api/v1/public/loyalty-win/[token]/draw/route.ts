/** Open the box of an accepted receipt. The server draws once; asking again answers what the box held. */
import type { NextRequest } from "next/server"
import { runWithTenant } from "@/lib/rls-context"
import { openBox } from "@/lib/loyalty/campaign/store"
import { forShopper, say, type ShopperContext } from "@/lib/loyalty/campaign/shopper-http"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest, context: ShopperContext) {
  return forShopper(req, context, { name: "draw", maxRequests: 120, windowMs: 10 * 60_000 }, async (shopper) => {
    const body = (await req.json().catch(() => null)) as { entryId?: unknown } | null
    const outcome = await runWithTenant(shopper.orgId, () => openBox(shopper.orgId, { campaignId: shopper.campaignId, session: shopper.session, entryId: body?.entryId }))
    switch (outcome.kind) {
      case "drawn":
        return say(200, { entry: outcome.entry })
      case "signed_out":
        return say(401, { code: "SIGNED_OUT" })
      case "not_ready":
        return say(409, { code: "NOT_READY" })
      default:
        return say(404, { code: "GONE" })
    }
  })
}
