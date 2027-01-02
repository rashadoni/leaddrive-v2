import { NextResponse } from "next/server"
import { z } from "zod"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { checkRateLimit, hashForRateLimit } from "@/lib/rate-limit"
import { guardInteractiveJsonMutation } from "@/lib/social/review-apply-request"
import { roadJourney } from "@/lib/mtm/road-router"

/**
 * POST /api/v1/mtm/routes/path — lines along the streets through the places
 * the live map already shows: what an employee has behind him and what is
 * still ahead (owner 2027-01-02, mock-up «Route & Field»).
 *
 * Like the planner's own question (routes/order), it hears coordinates only,
 * reads and writes nothing in the database, and where the roads give no
 * answer it says so: the map then keeps the straight dashed line.
 */
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" }
const RATE_LIMIT = { maxRequests: 60, windowMs: 60_000 }

const Place = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
}).strict()
const Body = z.object({ lines: z.array(z.array(Place).min(2).max(60)).min(1).max(2) }).strict()

export const POST = withRouteFieldRlsAuth("read", async (req, auth) => {
  const guard = guardInteractiveJsonMutation(req)
  if (guard) {
    guard.headers.set("Cache-Control", NO_STORE["Cache-Control"])
    return guard
  }
  if (!checkRateLimit(await hashForRateLimit(`mtm-route-path:${auth.orgId}:${auth.userId}`), RATE_LIMIT)) {
    return NextResponse.json({ error: "Too many requests", code: "MTM_ROUTE_PATH_RATE_LIMITED" }, { status: 429, headers: NO_STORE })
  }
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid places", code: "MTM_ROUTE_PATH_INVALID" }, { status: 400, headers: NO_STORE })
  }
  const lines = await Promise.all(parsed.data.lines.map((places) => roadJourney(places)))
  return NextResponse.json({ success: true, data: { lines } }, { headers: NO_STORE })
})
