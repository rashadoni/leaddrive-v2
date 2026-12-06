/**
 * The quote's PDF for whoever holds its link (`/q/<token>` → «Скачать PDF»): the same document the
 * manager downloads from the quote card, in the language the page is read in (`?lang=az|ru|en`).
 * A link that opens nothing answers 404 with no body of its own.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { clientQuotePdf } from "@/lib/cpq/client-link"

export const dynamic = "force-dynamic"

const PDF_RATE_LIMIT = { maxRequests: 10, windowMs: 60_000 }
const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" }

export async function GET(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!checkRateLimit(`quote-link-pdf:${clientIp(req)}:${token.slice(-12)}`, PDF_RATE_LIMIT)) {
    return NextResponse.json({ success: false, state: "rate_limited" }, { status: 429, headers: { ...HEADERS, "Retry-After": "60" } })
  }
  try {
    const file = await clientQuotePdf(token, new URL(req.url).searchParams.get("lang"))
    if (!file) return NextResponse.json({ success: false, state: "invalid" }, { status: 404, headers: HEADERS })
    return new NextResponse(Buffer.from(file.pdf), {
      headers: { ...HEADERS, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${file.filename}"` },
    })
  } catch (error) {
    console.error("[quote-link] pdf failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ success: false, state: "error" }, { status: 500, headers: HEADERS })
  }
}
