/**
 * The quote behind `/q/<token>` (owner 2026-12-06, mock «КП клиенту по ссылке» — «Давай»). No login: the
 * token is the right to see this one quote and to answer it.
 *
 *   GET  → the quote as its customer sees it (src/lib/cpq/client-quote.ts decides what is in it). The
 *          first reading by somebody who is not signed in to the CRM marks the quote «viewed».
 *   POST { action: "accept", name, title? } | { action: "reject", text?, name? } |
 *        { action: "question", text, name? } → the customer's answer.
 *
 * A link that opens nothing — forged, of a deleted quote, of a draft nobody sent — is one answer, the
 * same bytes each time.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { auth } from "@/lib/auth"
import { answerClientQuote, loadClientQuote } from "@/lib/cpq/client-link"
import { readClientAnswer } from "@/lib/cpq/client-quote"

export const dynamic = "force-dynamic"

const VIEW_RATE_LIMIT = { maxRequests: 30, windowMs: 60_000 }
const ANSWER_RATE_LIMIT = { maxRequests: 8, windowMs: 60_000 }

const ANSWER_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow",
}

const invalid = () => NextResponse.json({ success: false, state: "invalid" }, { status: 404, headers: ANSWER_HEADERS })
const slowDown = () => NextResponse.json({ success: false, state: "rate_limited" }, { status: 429, headers: { ...ANSWER_HEADERS, "Retry-After": "60" } })
const limiterKey = (kind: string, req: NextRequest, token: string) => `quote-link-${kind}:${clientIp(req)}:${token.slice(-12)}`

export async function GET(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!checkRateLimit(limiterKey("view", req, token), VIEW_RATE_LIMIT)) return slowDown()
  try {
    // Someone signed in to the CRM is our own person checking the link, not the customer opening it.
    const staff = await auth().then((session) => !!session?.user, () => false)
    const read = await loadClientQuote(token, { countOpen: !staff })
    if (read.state !== "ok") return invalid()
    return NextResponse.json({ success: true, data: read.view }, { headers: ANSWER_HEADERS })
  } catch (error) {
    console.error("[quote-link] read failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ success: false, state: "error" }, { status: 500, headers: ANSWER_HEADERS })
  }
}

export async function POST(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!checkRateLimit(limiterKey("answer", req, token), ANSWER_RATE_LIMIT)) return slowDown()
  const read = readClientAnswer(await req.json().catch(() => null))
  if (!read.ok) return NextResponse.json({ success: false, code: read.problem }, { status: 400, headers: ANSWER_HEADERS })
  try {
    const result = await answerClientQuote(token, read.answer)
    if (!result.ok && result.code === "INVALID") return invalid()
    if (!result.ok) return NextResponse.json({ success: false, code: result.code, state: result.state ?? null }, { status: result.code === "TOO_MANY" ? 429 : 409, headers: ANSWER_HEADERS })
    return NextResponse.json({ success: true, data: { state: result.state } }, { headers: ANSWER_HEADERS })
  } catch (error) {
    console.error("[quote-link] answer failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ success: false, state: "error" }, { status: 500, headers: ANSWER_HEADERS })
  }
}
