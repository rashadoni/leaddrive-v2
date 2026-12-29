/** What a supplier attaches to their answer: a price list, a certificate, a picture. Looked at by its bytes, kept sealed. */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { readIncomingFile } from "@/lib/procurement/files"
import { attachToOffer } from "@/lib/procurement/inquiry/supplier-page"

const HEADERS = { "Cache-Control": "no-store, private" }
const refuse = (code: string, status: number) => NextResponse.json({ success: false, code }, { status, headers: HEADERS })

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!checkRateLimit(`supplier-offer-file:${clientIp(req)}:${token.slice(-12)}`, { maxRequests: 10, windowMs: 60_000 })) return refuse("SLOW", 429)
  // A body the proxy has cut short is no longer a form.
  const form = await req.formData().catch(() => null)
  if (!form) return refuse("FILE_SIZE", 413)
  const file = await readIncomingFile(form.get("file"))
  if (typeof file === "string") return refuse(file, file === "FILE_SIZE" ? 413 : 400)
  try {
    const outcome = await attachToOffer(token, file)
    return outcome.ok ? NextResponse.json({ success: true, data: outcome.file }, { status: 201, headers: HEADERS }) : refuse(outcome.code, outcome.code === "INVALID" ? 404 : 409)
  } catch (error) {
    console.error("[supplier-offer] file not kept", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
