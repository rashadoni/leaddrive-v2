/** The code is right → the number is in the campaign, and this phone stays signed in. */
import type { NextRequest } from "next/server"
import { runWithTenant } from "@/lib/rls-context"
import { readJoinCode } from "@/lib/loyalty/self-join"
import { confirmCampaignCode, newDeviceKey } from "@/lib/loyalty/campaign/store"
import { forShopper, keepDevice, keepSession, say, type ShopperContext } from "@/lib/loyalty/campaign/shopper-http"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest, context: ShopperContext) {
  return forShopper(req, context, { name: "confirm", maxRequests: 120, windowMs: 10 * 60_000 }, async (shopper) => {
    const body = (await req.json().catch(() => null)) as { phone?: unknown; code?: unknown } | null
    const code = readJoinCode(body?.code)
    if (!code) return say(400, { code: "CODE_REQUIRED" })
    const deviceKey = shopper.deviceKey ?? newDeviceKey()
    const outcome = await runWithTenant(shopper.orgId, () => confirmCampaignCode(shopper.orgId, { campaignId: shopper.campaignId, phone: body?.phone, code, deviceKey }))
    switch (outcome.kind) {
      case "in":
        return keepDevice(keepSession(say(200, {}), shopper.campaignId, outcome.session), deviceKey)
      case "code":
        return say(400, { code: `CODE_${outcome.reason.toUpperCase()}`, attemptsLeft: outcome.attemptsLeft })
      case "bad_phone":
        return say(400, { code: "BAD_PHONE" })
      case "gone":
        return say(404, { code: "GONE" })
      default:
        return say(503, { code: "CODE_UNAVAILABLE" })
    }
  })
}
