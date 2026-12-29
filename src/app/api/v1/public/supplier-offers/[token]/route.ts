/**
 * The asking behind `/supplier/offer/<token>` (src/lib/procurement/inquiry/supplier-page.ts). No login: the token is the right.
 *   GET  what is asked, until when, and what this supplier answered. The first reading by a stranger marks the invitation opened.
 *   POST { action: "bid", items | total } in an auction
 *   POST { action: "answer", … } | { action: "decline", reason? }
 * A link that opens nothing is one answer, the same bytes each time.
 */
import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { answerInquiry, bidAtLink, askInquiry, declineInquiry, readSupplierOffer } from "@/lib/procurement/inquiry/supplier-page"

export const dynamic = "force-dynamic"
type Ctx = { params: Promise<{ token: string }> }
const HEADERS = { "Cache-Control": "no-store, private", "X-Robots-Tag": "noindex, nofollow" }
const refuse = (code: string, status: number, itemId?: string) => NextResponse.json({ success: false, code, ...(itemId ? { itemId } : {}) }, { status, headers: HEADERS })
const allowed = (kind: string, req: NextRequest, token: string, maxRequests: number) => checkRateLimit(`supplier-offer-${kind}:${clientIp(req)}:${token.slice(-12)}`, { maxRequests, windowMs: 60_000 })

export async function GET(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("view", req, token, 60)) return refuse("SLOW", 429)
  try {
    const staff = await auth().then((session) => !!session?.user, () => false)
    const view = await readSupplierOffer(token, { countOpen: !staff })
    return view ? NextResponse.json({ success: true, data: view }, { headers: HEADERS }) : refuse("INVALID", 404)
  } catch (error) {
    console.error("[supplier-offer] read failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("answer", req, token, 30)) return refuse("SLOW", 429)
  const body = await req.json().catch(() => null) as { action?: unknown; reason?: unknown; text?: unknown; items?: unknown; total?: unknown; contactName?: unknown } | null
  if (body?.action !== "answer" && body?.action !== "decline" && body?.action !== "ask" && body?.action !== "bid") return refuse("BAD_REQUEST", 400)
  try {
    const outcome = body.action === "answer" ? await answerInquiry(token, body, undefined, await auth().then((session) => !!session?.user, () => false)) : body.action === "bid" ? await bidAtLink(token, body, await auth().then((session) => !!session?.user, () => false)) : body.action === "ask" ? await askInquiry(token, body.text) : await declineInquiry(token, body.reason)
    if (outcome.ok) return NextResponse.json({ success: true }, { headers: HEADERS })
    return refuse(outcome.code, outcome.code === "INVALID" ? 404 : outcome.code === "ENDED" || outcome.code === "ORDERED" || ["TOO_MANY", "NOT_STARTED", "TOO_HIGH"].includes(outcome.code) ? 409 : outcome.code === "STAFF" ? 403 : 400, outcome.itemId)
  } catch (error) {
    console.error("[supplier-offer] answer failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
