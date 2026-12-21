/**
 * Apple's pass web service: the card as it is now, for the iPhone that keeps
 * it. src/lib/loyalty/wallet/apple-service.ts.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { latestApplePass } from "@/lib/loyalty/wallet/apple-service"

export const dynamic = "force-dynamic"

const RATE_LIMIT = { maxRequests: 60, windowMs: 60_000 }

export async function GET(req: NextRequest, context: { params: Promise<{ passType: string; serial: string }> }) {
  if (!checkRateLimit(`loyalty-wallet-pass:${clientIp(req)}`, RATE_LIMIT)) return new NextResponse(null, { status: 429 })
  const { passType, serial } = await context.params
  try {
    const found = await latestApplePass(passType, serial, req.headers.get("authorization"), req.headers.get("if-modified-since"))
    if (found.status !== 200) return new NextResponse(null, { status: found.status })
    return new NextResponse(new Uint8Array(found.pass), {
      headers: {
        "Content-Type": "application/vnd.apple.pkpass",
        "Last-Modified": found.lastModified.toUTCString(),
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    console.error("[loyalty-wallet] pass failed", error instanceof Error ? error.name : typeof error)
    return new NextResponse(null, { status: 500 })
  }
}
