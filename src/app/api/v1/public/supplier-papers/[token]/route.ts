/** The papers behind `/supplier/papers/<token>` (src/lib/procurement/supplier-card/supplier-page.ts). No login: the token is the right. */
import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { readIncomingFile } from "@/lib/procurement/files"
import { readPapers, sendPaper } from "@/lib/procurement/supplier-card/supplier-page"

export const dynamic = "force-dynamic"
type Ctx = { params: Promise<{ token: string }> }
const HEADERS = { "Cache-Control": "no-store, private", "X-Robots-Tag": "noindex, nofollow" }
const refuse = (code: string, status: number) => NextResponse.json({ success: false, code }, { status, headers: HEADERS })
const allowed = (kind: string, req: NextRequest, token: string, maxRequests: number) => checkRateLimit(`supplier-papers-${kind}:${clientIp(req)}:${token.slice(-12)}`, { maxRequests, windowMs: 60_000 })

export async function GET(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("view", req, token, 30)) return refuse("SLOW", 429)
  try {
    const staff = await auth().then((session) => !!session?.user, () => false)
    const view = await readPapers(token, { countOpen: !staff })
    return view ? NextResponse.json({ success: true, data: view }, { headers: HEADERS }) : refuse("INVALID", 404)
  } catch (error) {
    console.error("[supplier-papers] read failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}

/** Form fields: `paperId`, `file`, `validUntil` (empty — the paper has no end). */
export async function POST(req: NextRequest, { params }: Ctx) {
  const { token } = await params
  if (!allowed("send", req, token, 15)) return refuse("SLOW", 429)
  const form = await req.formData().catch(() => null)
  if (!form) return refuse("FILE_SIZE", 413)
  const file = await readIncomingFile(form.get("file"))
  if (typeof file === "string") return refuse(file, file === "FILE_SIZE" ? 413 : 400)
  try {
    const outcome = await sendPaper(token, String(form.get("paperId") ?? ""), String(form.get("validUntil") ?? ""), file)
    return outcome.ok ? NextResponse.json({ success: true }, { status: 201, headers: HEADERS }) : refuse(outcome.code, outcome.code === "INVALID" ? 404 : outcome.code === "DAY" ? 400 : 409)
  } catch (error) {
    console.error("[supplier-papers] file not kept", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
