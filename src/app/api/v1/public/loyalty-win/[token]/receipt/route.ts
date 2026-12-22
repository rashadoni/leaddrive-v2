/** The photo of a receipt: kept sealed, read, and answered — accepted, refused with the reason, or left to a person. */
import type { NextRequest } from "next/server"
import { runWithTenant } from "@/lib/rls-context"
import { RECEIPT_PHOTO_MAX_BYTES, receiptPhotoType } from "@/lib/loyalty/campaign/photos"
import { submitReceipt } from "@/lib/loyalty/campaign/store"
import { forShopper, say, type ShopperContext } from "@/lib/loyalty/campaign/shopper-http"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 90

export async function POST(req: NextRequest, context: ShopperContext) {
  return forShopper(req, context, { name: "receipt", maxRequests: 40, windowMs: 10 * 60_000 }, async (shopper) => {
    // Nobody signed in: the photo is not even read off the wire.
    if (!shopper.session) return say(401, { code: "SIGNED_OUT" })
    if (Number(req.headers.get("content-length") ?? 0) > RECEIPT_PHOTO_MAX_BYTES + 64 * 1024) return say(413, { code: "PHOTO_TOO_BIG" })
    const file = (await req.formData().catch(() => null))?.get("photo")
    if (!(file instanceof File) || file.size === 0) return say(400, { code: "NO_PHOTO" })
    if (file.size > RECEIPT_PHOTO_MAX_BYTES) return say(413, { code: "PHOTO_TOO_BIG" })
    const bytes = Buffer.from(await file.arrayBuffer())
    const type = receiptPhotoType(bytes)
    if (!type) return say(400, { code: "PHOTO_TYPE" })
    const outcome = await runWithTenant(shopper.orgId, () => submitReceipt(shopper.orgId, { campaignId: shopper.campaignId, storeId: shopper.storeId, session: shopper.session, bytes, type }))
    switch (outcome.kind) {
      case "entry":
        return say(200, { entry: outcome.entry, usedToday: outcome.usedToday })
      case "signed_out":
        return say(401, { code: "SIGNED_OUT" })
      case "limit":
        return say(409, { code: "LIMIT" })
      case "closed":
        return say(409, { code: "CLOSED" })
      default:
        return say(404, { code: "GONE" })
    }
  })
}
