/**
 * The order behind `/supplier/order/<token>` (src/lib/procurement/order-link/store.ts). No login: the token is the right.
 *   GET  what is ordered, at what price, until when, and what this supplier said. The first reading by a stranger marks it opened.
 *   POST { action: "confirm" | "other_day" | "refuse" | "ship", day?, note?, contact? }
 * A link that opens nothing is one answer, the same bytes each time.
 */
import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { answerOrder, readSupplierOrder } from "@/lib/procurement/order-link/store"

export const dynamic = "force-dynamic"
type Ctx = { params: Promise<{ token: string }> }
const HEADERS = { "Cache-Control": "no-store, private", "X-Robots-Tag": "noindex, nofollow" }
const refuse = (code: string, status: number) => NextResponse.json({ success: false, code }, { status, headers: HEADERS })
const allowed = (kind: string, req: NextRequest, token: string, maxRequests: number) => checkRateLimit(`supplier-order-${kind}:${clientIp(req)}:${token.slice(-12)}`, { maxRequests, windowMs: 60_000 })

export async function GET(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("view", req, token, 30)) return refuse("SLOW", 429)
  try {
    const staff = await auth().then((session) => !!session?.user, () => false)
    const view = await readSupplierOrder(token, { countOpen: !staff })
    return view ? NextResponse.json({ success: true, data: view }, { headers: HEADERS }) : refuse("INVALID", 404)
  } catch (error) {
    console.error("[supplier-order] read failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("answer", req, token, 10)) return refuse("SLOW", 429)
  try {
    const outcome = await answerOrder(token, await req.json().catch(() => null))
    return outcome.ok ? NextResponse.json({ success: true }, { headers: HEADERS }) : refuse(outcome.code, outcome.code === "INVALID" ? 404 : outcome.code === "CLOSED" ? 409 : 400)
  } catch (error) {
    console.error("[supplier-order] answer failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
