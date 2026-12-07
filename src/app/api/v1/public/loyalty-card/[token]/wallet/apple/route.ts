/**
 * «Добавить в Apple Wallet» on the member's card (`/k/<token>`, owner 2026-12-07).
 * GET → the signed .pkpass; Safari on the iPhone opens it in Wallet.
 * The token is the right to the card, as everywhere on that page.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { issueApplePass } from "@/lib/loyalty/wallet/issue"

export const dynamic = "force-dynamic"

const RATE_LIMIT = { maxRequests: 10, windowMs: 60_000 }
const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }

export async function GET(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!checkRateLimit(`loyalty-wallet-apple:${clientIp(req)}`, RATE_LIMIT)) {
    return NextResponse.json({ success: false, code: "RATE_LIMITED" }, { status: 429, headers: { ...HEADERS, "Retry-After": "60" } })
  }
  const issued = await issueApplePass(token)
  if (!issued.ok) {
    const status = issued.code === "INVALID" ? 404 : issued.code === "UNAVAILABLE" ? 503 : 502
    return NextResponse.json({ success: false, code: issued.code }, { status, headers: HEADERS })
  }
  return new NextResponse(new Uint8Array(issued.value), {
    headers: {
      ...HEADERS,
      "Content-Type": "application/vnd.apple.pkpass",
      "Content-Disposition": 'attachment; filename="card.pkpass"',
    },
  })
}
