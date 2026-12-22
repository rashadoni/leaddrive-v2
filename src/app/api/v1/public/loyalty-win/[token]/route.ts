/** A receipt campaign as the shopper sees it (`/k/win/<token>`), with their own receipts when they are signed in. */
import type { NextRequest } from "next/server"
import { runWithTenant } from "@/lib/rls-context"
import { campaignOffer } from "@/lib/loyalty/campaign/store"
import { forShopper, keepVisit, say, type ShopperContext } from "@/lib/loyalty/campaign/shopper-http"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest, context: ShopperContext) {
  return forShopper(req, context, { name: "view", maxRequests: 120, windowMs: 60_000 }, async (shopper) => {
    const offer = await runWithTenant(shopper.orgId, () => campaignOffer(shopper.orgId, shopper))
    return offer ? keepVisit(say(200, { data: offer }), shopper) : say(404, { code: "GONE" })
  })
}
