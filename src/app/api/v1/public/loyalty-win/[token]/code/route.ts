/** Send the code that confirms the shopper's number: by SMS when the company has a provider, else in WhatsApp. */
import type { NextRequest } from "next/server"
import { runWithTenant } from "@/lib/rls-context"
import { readJoinLocale } from "@/lib/loyalty/self-join"
import { requestCampaignCode } from "@/lib/loyalty/campaign/store"
import { forShopper, say, type ShopperContext } from "@/lib/loyalty/campaign/shopper-http"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest, context: ShopperContext) {
  return forShopper(req, context, { name: "code", maxRequests: 60, windowMs: 10 * 60_000 }, async (shopper) => {
    const body = (await req.json().catch(() => null)) as { phone?: unknown; locale?: unknown } | null
    const outcome = await runWithTenant(shopper.orgId, () => requestCampaignCode(shopper.orgId, { campaignId: shopper.campaignId, storeId: shopper.storeId, phone: body?.phone, locale: readJoinLocale(body?.locale) }))
    switch (outcome.kind) {
      case "sent":
        return say(200, { sentTo: outcome.sentTo, resendInSeconds: outcome.resendInSeconds })
      case "gone":
        return say(404, { code: "GONE" })
      case "closed":
        return say(409, { code: "CLOSED" })
      case "bad_phone":
        return say(400, { code: "BAD_PHONE" })
      case "busy":
        return say(429, { code: "BUSY" })
      case "refused":
        return say(429, { code: outcome.reason === "too_soon" ? "CODE_TOO_SOON" : "CODE_TOO_MANY", retryAfterSeconds: outcome.retryAfterSeconds, sentTo: outcome.sentTo })
      case "not_sent":
        return say(502, { code: "CODE_NOT_SENT", noWhatsApp: outcome.noWhatsApp })
      default:
        return say(503, { code: "CODE_UNAVAILABLE" })
    }
  })
}
