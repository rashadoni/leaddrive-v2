/** One file the supplier sent with this order, back to them. */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { fileResponse } from "@/lib/procurement/files"
import { fileOfOrder } from "@/lib/procurement/order-link/store"

const refuse = (code: string, status: number) => NextResponse.json({ success: false, code }, { status, headers: { "Cache-Control": "no-store, private" } })

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string; fileId: string }> }) {
  const { token, fileId } = await params
  if (!checkRateLimit(`supplier-order-open:${clientIp(req)}:${token.slice(-12)}`, { maxRequests: 30, windowMs: 60_000 })) return refuse("SLOW", 429)
  try {
    const found = await fileOfOrder(token, fileId)
    return found ? fileResponse(found.row, found.bytes) : refuse("INVALID", 404)
  } catch (error) {
    console.error("[supplier-order] file not opened", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
