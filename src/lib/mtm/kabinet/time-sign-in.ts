/**
 * The kabinet signs in through Time's own handlers, in this process: the same password check, the same limits per
 * address and per number, the same WhatsApp code and the same audit. Nothing about who may sign in is written twice.
 *
 * What comes back is Time's answer. A token in it is put into the kabinet's cookie and never into the answer the
 * page reads; everything else is passed on by its code.
 */
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { clearKabinetCookie, kabinetAuthOfToken, kabinetJson, kabinetRefusal, setKabinetCookie } from "@/lib/mtm/kabinet/session"

type TimeHandler = (req: NextRequest) => Promise<Response>

/** The request's own address travels with it: Time limits each address, and must see the person's, not ours. */
const FORWARDED = ["user-agent", "accept-language", "x-real-ip", "cf-connecting-ip", "x-forwarded-for", "x-forwarded-proto", "host"] as const

export const KabinetCompany = z.string().trim().toLowerCase().min(1).max(63).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/)
export const KabinetPhone = z.string().trim().min(5).max(40)
export const KabinetLanguage = z.enum(["az", "ru", "en"])

type TimeAnswer = { status: number; body: Record<string, unknown> | null; retryAfter: string | null }

export async function askTime(req: NextRequest, handler: TimeHandler, path: string, body: Record<string, unknown>): Promise<TimeAnswer> {
  const headers = new Headers({ "content-type": "application/json" })
  for (const name of FORWARDED) {
    const value = req.headers.get(name)
    if (value) headers.set(name, value)
  }
  const inner = new NextRequest(new URL(path, req.nextUrl.origin), { method: "POST", headers, body: JSON.stringify(body) })
  const response = await handler(inner)
  const parsed = await response.json().catch(() => null) as unknown
  return {
    status: response.status,
    body: parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null,
    retryAfter: response.headers.get("retry-after"),
  }
}

/** Time's refusal, as the kabinet says it: its own code where Time gave one, a kabinet word where it did not. */
export function timeRefusal(answer: TimeAnswer): NextResponse {
  const retry = answer.retryAfter ? { "Retry-After": answer.retryAfter } : undefined
  const code = typeof answer.body?.code === "string" ? answer.body.code : null
  if (code) return kabinetRefusal(code, answer.status, retry)
  if (answer.status === 401) return kabinetRefusal("KABINET_WRONG_PASSWORD", 401)
  if (answer.status === 429) return kabinetRefusal("KABINET_TOO_MANY", 429, retry)
  if (answer.status === 400 || answer.status === 413) return kabinetRefusal("KABINET_INVALID", 400)
  return kabinetRefusal("KABINET_UNAVAILABLE", answer.status >= 500 ? 503 : answer.status, retry)
}

function tokenOf(answer: TimeAnswer): string | null {
  const data = answer.body?.data
  const token = data && typeof data === "object" ? (data as Record<string, unknown>).token : null
  return typeof token === "string" && token.length > 0 && token.length <= 4096 ? token : null
}

/**
 * Time let the person in. The kabinet keeps the token only if its own check lets them in too — Personnel on, and
 * not a field agent — so the page never shows a panel the next request would close.
 */
export async function keepTimeSession(req: NextRequest, answer: TimeAnswer): Promise<NextResponse> {
  const token = tokenOf(answer)
  if (answer.status !== 200 || !token) return timeRefusal(answer)
  if (!(await kabinetAuthOfToken(token, req.nextUrl.origin))) {
    return clearKabinetCookie(kabinetRefusal("KABINET_NOT_FOR_YOU", 403))
  }
  return setKabinetCookie(kabinetJson({ success: true }), token)
}
