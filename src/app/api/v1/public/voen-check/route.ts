/**
 * POST /api/v1/public/voen-check  body: { voen, challenge }  →  { success, state, … }  (src/lib/access-gate/voen-page.ts)
 *
 * The free page «VÖEN yoxlama» of the selling site. Anybody may ask, so the registry is guarded four ways: only our
 * own sites are answered; every check carries a fresh solved bot check (lib/demo-center/form-challenge.ts), good once;
 * one address asks ten times in ten minutes and all of them together a thousand a day; no more than four questions are
 * with the registry at once. An answer kept from before costs none of the last two.
 *
 * Codes: VOEN_REQUIRED (400), NOT_OURS (403), CHECK_AGAIN (409 — the page solves a new bot check and repeats),
 * SLOW_DOWN (429 — this address), BUSY (503 — everybody together).
 */
import { NextRequest, NextResponse } from "next/server"
import { voenDigits, VOEN_LENGTH } from "@/lib/access-gate/rules"
import { askVoen, knownVoen, voenBeingAsked } from "@/lib/access-gate/voen-page"
import { verifyDemoFormSolution } from "@/lib/demo-center/form-challenge"
import { DEMO_REQUEST_ALLOWED_HEADERS, DEMO_REQUEST_ALLOWED_METHODS, DEMO_REQUEST_PREFLIGHT_MAX_AGE_SECONDS, isOwnSiteOrigin, withDemoRequestCors } from "@/lib/demo-request-cors"
import { acquirePublicConcurrencySlot, consumePublicRateLimit, releasePublicConcurrencySlot } from "@/lib/public-abuse-guard"
import { clientIp } from "@/lib/request-ip"

export const dynamic = "force-dynamic"

const PER_ADDRESS = { maxRequests: 10, windowSeconds: 10 * 60 }
const PER_PLATFORM = { maxRequests: 1_000, windowSeconds: 24 * 60 * 60 }
const AT_ONCE = { maxConcurrent: 4, leaseSeconds: 30 }
/** As long as a solved check stays valid: it is good once. */
const ONCE = { maxRequests: 1, windowSeconds: 2 * 60 * 60 }

function answer(request: NextRequest, status: number, body: Record<string, unknown>) {
  return withDemoRequestCors(request, NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } }))
}

export function OPTIONS(request: NextRequest) {
  return withDemoRequestCors(request, new NextResponse(null, {
    status: 204,
    headers: {
      Allow: DEMO_REQUEST_ALLOWED_METHODS,
      "Access-Control-Allow-Methods": DEMO_REQUEST_ALLOWED_METHODS,
      "Access-Control-Allow-Headers": DEMO_REQUEST_ALLOWED_HEADERS,
      "Access-Control-Max-Age": String(DEMO_REQUEST_PREFLIGHT_MAX_AGE_SECONDS),
    },
  }))
}

export async function POST(request: NextRequest) {
  if (!isOwnSiteOrigin(request.headers.get("origin"))) return answer(request, 403, { success: false, code: "NOT_OURS" })
  const body = (await request.json().catch(() => null)) as { voen?: unknown; challenge?: unknown } | null
  const voen = typeof body?.voen === "string" ? voenDigits(body.voen) : ""
  if (voen.length !== VOEN_LENGTH) return answer(request, 400, { success: false, code: "VOEN_REQUIRED" })

  if (verifyDemoFormSolution(body?.challenge) !== "ok") return answer(request, 409, { success: false, code: "CHECK_AGAIN" })
  const once = await consumePublicRateLimit("voen-check-once", (body!.challenge as { salt: string }).salt, ONCE)
  if (!once.allowed) return answer(request, once.unavailable ? 503 : 409, { success: false, code: once.unavailable ? "BUSY" : "CHECK_AGAIN" })

  const known = knownVoen(voen) ?? await voenBeingAsked(voen)
  if (known) return answer(request, 200, { success: true, ...known })

  const address = await consumePublicRateLimit("voen-check", clientIp(request), PER_ADDRESS)
  if (!address.allowed) return answer(request, address.unavailable ? 503 : 429, { success: false, code: address.unavailable ? "BUSY" : "SLOW_DOWN" })
  if (!(await consumePublicRateLimit("voen-check-all", "platform", PER_PLATFORM)).allowed) return answer(request, 503, { success: false, code: "BUSY" })
  const slot = await acquirePublicConcurrencySlot("voen-check", "platform", AT_ONCE)
  if (!slot.allowed) return answer(request, 503, { success: false, code: "BUSY" })
  try {
    return answer(request, 200, { success: true, ...(await askVoen(voen)) })
  } finally {
    await releasePublicConcurrencySlot(slot)
  }
}
