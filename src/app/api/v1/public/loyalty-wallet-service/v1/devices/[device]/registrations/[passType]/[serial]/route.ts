/**
 * Apple's pass web service: an iPhone asks to be told when a card changes (POST)
 * or says the card was removed (DELETE). src/lib/loyalty/wallet/apple-service.ts.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { registerAppleDevice, unregisterAppleDevice } from "@/lib/loyalty/wallet/apple-service"

export const dynamic = "force-dynamic"

const RATE_LIMIT = { maxRequests: 60, windowMs: 60_000 }
type Params = { params: Promise<{ device: string; passType: string; serial: string }> }

const answer = (status: number) => new NextResponse(null, { status })

export async function POST(req: NextRequest, context: Params) {
  if (!checkRateLimit(`loyalty-wallet-device:${clientIp(req)}`, RATE_LIMIT)) return answer(429)
  const { device, passType, serial } = await context.params
  const body = (await req.json().catch(() => null)) as { pushToken?: unknown } | null
  try {
    return answer(await registerAppleDevice(device, passType, serial, req.headers.get("authorization"), body?.pushToken))
  } catch (error) {
    console.error("[loyalty-wallet] register failed", error instanceof Error ? error.name : typeof error)
    return answer(500)
  }
}

export async function DELETE(req: NextRequest, context: Params) {
  if (!checkRateLimit(`loyalty-wallet-device:${clientIp(req)}`, RATE_LIMIT)) return answer(429)
  const { device, passType, serial } = await context.params
  try {
    return answer(await unregisterAppleDevice(device, passType, serial, req.headers.get("authorization")))
  } catch (error) {
    console.error("[loyalty-wallet] unregister failed", error instanceof Error ? error.name : typeof error)
    return answer(500)
  }
}
