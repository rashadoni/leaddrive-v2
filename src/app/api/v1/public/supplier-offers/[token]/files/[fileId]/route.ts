/** One file of the supplier's page: a drawing of the buyer, or their own. */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { fileResponse } from "@/lib/procurement/files"
import { detachFromOffer, fileOfOffer } from "@/lib/procurement/inquiry/supplier-page"

type Ctx = { params: Promise<{ token: string; fileId: string }> }
const HEADERS = { "Cache-Control": "no-store, private" }
const refuse = (code: string, status: number) => NextResponse.json({ success: false, code }, { status, headers: HEADERS })
const allowed = (req: NextRequest, token: string) => checkRateLimit(`supplier-offer-open:${clientIp(req)}:${token.slice(-12)}`, { maxRequests: 30, windowMs: 60_000 })

export async function GET(req: NextRequest, { params }: Ctx) {
  const { token, fileId } = await params
  if (!allowed(req, token)) return refuse("SLOW", 429)
  try {
    const found = await fileOfOffer(token, fileId)
    return found ? fileResponse(found.row, found.bytes) : refuse("INVALID", 404)
  } catch (error) {
    console.error("[supplier-offer] file not opened", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const { token, fileId } = await params
  if (!allowed(req, token)) return refuse("SLOW", 429)
  return (await detachFromOffer(token, fileId)) ? NextResponse.json({ success: true }, { headers: HEADERS }) : refuse("INVALID", 404)
}
