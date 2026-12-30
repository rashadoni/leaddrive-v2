/** The questions behind `/supplier/info/<token>` (src/lib/procurement/info/supplier.ts). No login: the token is the right, and a link that opens nothing is one answer. */
import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { answerInfo, declineInfo, readSupplierInfo } from "@/lib/procurement/info/supplier"

export const dynamic = "force-dynamic"
type Ctx = { params: Promise<{ token: string }> }
const HEADERS = { "Cache-Control": "no-store, private", "X-Robots-Tag": "noindex, nofollow" }
const refuse = (code: string, status: number, questionId?: string) => NextResponse.json({ success: false, code, ...(questionId ? { questionId } : {}) }, { status, headers: HEADERS })
const allowed = (kind: string, req: NextRequest, token: string, maxRequests: number) => checkRateLimit(`supplier-info-${kind}:${clientIp(req)}:${token.slice(-12)}`, { maxRequests, windowMs: 60_000 })

export async function GET(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("view", req, token, 60)) return refuse("SLOW", 429)
  try {
    const staff = await auth().then((session) => !!session?.user, () => false)
    const view = await readSupplierInfo(token, { countOpen: !staff })
    return view ? NextResponse.json({ success: true, data: view }, { headers: HEADERS }) : refuse("INVALID", 404)
  } catch (error) {
    console.error("[supplier-info] read failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("answer", req, token, 30)) return refuse("SLOW", 429)
  const body = await req.json().catch(() => null) as { action?: unknown; answers?: unknown; contactName?: unknown; reason?: unknown } | null
  if (body?.action !== "answer" && body?.action !== "decline") return refuse("BAD_REQUEST", 400)
  try {
    const outcome = body.action === "answer" ? await answerInfo(token, body) : await declineInfo(token, body.reason)
    return outcome.ok ? NextResponse.json({ success: true }, { headers: HEADERS }) : refuse(outcome.code, outcome.code === "INVALID" ? 404 : outcome.code === "ENDED" ? 409 : 400, outcome.questionId)
  } catch (error) {
    console.error("[supplier-info] answer failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
