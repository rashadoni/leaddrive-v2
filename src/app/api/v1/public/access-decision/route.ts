/**
 * The page the owner's letter opens (`/allow/<token>`) asks here; src/lib/access-gate/asks.ts decides.
 *
 *   POST { token }            → the ask as it stands;
 *   POST { token, decision }  → «allow», «refuse» or «close», then the ask as it stands.
 *
 * The signed token is the right to decide, so it travels in the body: not in this address, not in a
 * log. Only a POST from the page itself does anything — a scanner that opens the letter's link opens
 * a page and presses nothing.
 */
import { NextRequest, NextResponse } from "next/server"
import { decideAsk, readAsk } from "@/lib/access-gate/asks"
import type { AskDecision } from "@/lib/access-gate/rules"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { clientIp } from "@/lib/request-ip"

export const dynamic = "force-dynamic"

const PER_ADDRESS = { maxRequests: 60, windowSeconds: 10 * 60 }
const DECISIONS: readonly AskDecision[] = ["allow", "refuse", "close"]

const answer = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private", "X-Robots-Tag": "noindex, nofollow" } })

export async function POST(request: NextRequest) {
  // Another site's page may not press the button with a token it got hold of.
  const from = request.headers.get("sec-fetch-site")
  if (from && from !== "same-origin") return answer(403, { success: false, code: "NOT_FROM_HERE" })
  if (!(await consumePublicRateLimit("access-decision", clientIp(request), PER_ADDRESS)).allowed) return answer(429, { success: false, code: "SLOW_DOWN" })
  const body = (await request.json().catch(() => null)) as { token?: unknown; decision?: unknown } | null
  try {
    if (body?.decision === undefined) {
      const view = await readAsk(body?.token)
      return view ? answer(200, { success: true, view }) : answer(404, { success: false, code: "BAD_LINK" })
    }
    const decision = DECISIONS.find((item) => item === body.decision)
    if (!decision) return answer(400, { success: false, code: "BAD_REQUEST" })
    const outcome = await decideAsk(body.token, decision)
    switch (outcome.kind) {
      case "bad_link":
        return answer(404, { success: false, code: "BAD_LINK" })
      case "already":
        return answer(409, { success: false, code: "ALREADY", view: outcome.view })
      case "letter_failed":
        return answer(502, { success: false, code: "LETTER_FAILED", view: outcome.view })
      case "done":
        return answer(200, { success: true, view: outcome.view })
    }
  } catch (error) {
    console.error("[access-gate] the decision failed", error)
    return answer(500, { success: false, code: "ERROR" })
  }
}
