import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { changeNewsPlaces, listNewsPlaces, type NewsPlaceChange } from "@/lib/social/news-watch/list"
import { withRlsAuth } from "@/lib/with-rls"

/** The news sites and open Telegram channels this company reads. */
export const GET = withRlsAuth("social", "read", async (_req: NextRequest, auth) => NextResponse.json({ success: true, data: await listNewsPlaces(auth.orgId) }))

const words = (value: unknown, most: number) => typeof value === "string" && value.trim().length > 0 && value.length <= most
/** { add } — an address; { url, on } — read it or not; { url, remove: true }, { url, name?, address? } — the company's own ones only. */
function readChange(body: unknown): NewsPlaceChange | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null
  const sent = body as Record<string, unknown>
  const keys = Object.keys(sent).sort().join(",")
  if (keys === "add") return words(sent.add, 300) ? sent as NewsPlaceChange : null
  if (!words(sent.url, 500)) return null
  if (keys === "on,url") return typeof sent.on === "boolean" ? sent as NewsPlaceChange : null
  if (keys === "remove,url") return sent.remove === true ? sent as NewsPlaceChange : null
  if (keys === "name,url" || keys === "address,name,url") return words(sent.name, 80) && (sent.address === undefined || words(sent.address, 300)) ? sent as NewsPlaceChange : null
  return null
}

export const POST = withRlsAuth("social", "write", async (req: NextRequest, auth) => {
  if (auth.principalType !== "session") return NextResponse.json({ error: "A person only", code: "SESSION_ONLY" }, { status: 403 })
  const change = readChange(await req.json().catch(() => null))
  if (!change) return NextResponse.json({ error: "Not understood", code: "INVALID" }, { status: 400 })
  // Each new address is asked over the network.
  if ((change.add !== undefined || change.address !== undefined) && !checkRateLimit(`social-news-places:${auth.orgId}`, { maxRequests: 20, windowMs: 600_000 })) return NextResponse.json({ error: "Too often", code: "RATE_LIMITED" }, { status: 429 })
  const done = await changeNewsPlaces(auth.orgId, auth.userId, change)
  if (done !== "ok") return NextResponse.json({ error: "Not changed", code: done }, { status: done === "NOT_FOUND" ? 404 : done === "ALREADY" ? 409 : 422 })
  return NextResponse.json({ success: true, data: await listNewsPlaces(auth.orgId) })
})
