/**
 * Apple's pass web service: which of this iPhone's cards changed since the tag
 * it holds. src/lib/loyalty/wallet/apple-service.ts.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { appleDeviceUpdates } from "@/lib/loyalty/wallet/apple-service"

export const dynamic = "force-dynamic"

const RATE_LIMIT = { maxRequests: 60, windowMs: 60_000 }

export async function GET(req: NextRequest, context: { params: Promise<{ device: string; passType: string }> }) {
  if (!checkRateLimit(`loyalty-wallet-updates:${clientIp(req)}`, RATE_LIMIT)) return new NextResponse(null, { status: 429 })
  const { device, passType } = await context.params
  try {
    const found = await appleDeviceUpdates(device, passType, req.nextUrl.searchParams.get("passesUpdatedSince"))
    if (found.status !== 200) return new NextResponse(null, { status: found.status })
    return NextResponse.json(found.body, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[loyalty-wallet] updates failed", error instanceof Error ? error.name : typeof error)
    return new NextResponse(null, { status: 500 })
  }
}
