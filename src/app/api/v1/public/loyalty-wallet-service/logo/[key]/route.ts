/**
 * The company's mark for its card in Google Wallet: Google fetches the
 * programme logo from an address. Two letters on the company's colour
 * (src/lib/loyalty/wallet/images.ts); the address is signed, so it names only
 * a company that has one.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { readLogoKey } from "@/lib/loyalty/wallet/card-face"
import { walletCompany } from "@/lib/loyalty/wallet/card-face-store"
import { markPng } from "@/lib/loyalty/wallet/images"

export const dynamic = "force-dynamic"

const RATE_LIMIT = { maxRequests: 60, windowMs: 60_000 }

export async function GET(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  if (!checkRateLimit(`loyalty-wallet-logo:${clientIp(req)}`, RATE_LIMIT)) return new NextResponse(null, { status: 429 })
  const { key } = await context.params
  const organizationId = readLogoKey(key)
  const company = organizationId ? await walletCompany(organizationId) : null
  if (!company) return new NextResponse(null, { status: 404 })
  const png = await markPng(company.company, company.color, 660, true)
  return new NextResponse(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" } })
}
