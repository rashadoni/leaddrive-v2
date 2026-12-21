/**
 * The relay posts a minute of a call's two tracks (src/lib/calls/track-recordings.ts).
 *
 * Two proofs, and each covers what the other cannot. The relay's shared secret says the request comes from
 * the relay. The grant says WHICH call: it was issued by this app when that call's browser joined, it is
 * signed with the ticket secret the relay does not hold, and it names one call of one organization. So a relay
 * that is compromised can send audio only for the calls it was asked to record — never file a recording under
 * a call of its choosing.
 *
 * The body is the audio itself: the customer's half, then the operator's, G.711 mu-law. Nothing about the call
 * is taken from the request but its part number and whether it is the last.
 */

import { NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { acceptTrackPart, readRecordingGrant, TRACK_PART_MAX_BYTES, type TrackPartRefusal } from "@/lib/calls/track-recordings"

export const dynamic = "force-dynamic"

/** A grant is for a call that is happening; a call this old is not. */
const CALL_WINDOW_MS = 4 * 60 * 60_000

const REFUSAL_STATUS: Record<TrackPartRefusal, number> = { bad_part: 400, out_of_order: 409, closed: 409, too_long: 413 }

function relayAuthorized(request: Request): boolean {
  const expected = process.env.SOFTPHONE_RELAY_SECRET
  if (!expected || expected.length < 32) return false
  const received = request.headers.get("x-relay-secret") || ""
  const left = Buffer.from(received)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The body, or null once it grows past `limit` — read in chunks, never buffered whole first. */
async function readBody(request: Request, limit: number): Promise<Buffer | null> {
  if (!request.body) return Buffer.alloc(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!relayAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const claims = readRecordingGrant(request.headers.get("x-recording-grant"))
  // One answer for every way a grant can be wrong, as for the ticket.
  if (!claims) return NextResponse.json({ error: "invalid_grant" }, { status: 403 })

  const query = new URL(request.url).searchParams
  const part = Number(query.get("part"))
  if (!/^\d{1,3}$/u.test(query.get("part") ?? "")) return NextResponse.json({ error: "bad_part" }, { status: 400 })
  if (Number(request.headers.get("content-length") ?? "0") > TRACK_PART_MAX_BYTES) {
    return NextResponse.json({ error: "bad_part" }, { status: 413 })
  }
  const body = await readBody(request, TRACK_PART_MAX_BYTES)
  if (!body) return NextResponse.json({ error: "bad_part" }, { status: 413 })

  // Outside tenant RLS because the relay has no session — and safe because the call and its organization come
  // from the signed grant, not from the caller.
  const outcome = await runWithRlsBypass(async () => {
    const call: { id: string } | null = await prisma.callLog.findFirst({
      where: {
        id: claims.callLogId,
        organizationId: claims.orgId,
        // A call the AI handed to a person counts from the moment it rings for them: `callMode` turns human
        // then, and back to «ai» if nobody answers — so the person's half is taken, the AI's never.
        callMode: "human",
        createdAt: { gte: new Date(Date.now() - CALL_WINDOW_MS) },
      },
      select: { id: true },
    })
    if (!call) return null
    return acceptTrackPart({
      orgId: claims.orgId,
      callLogId: call.id,
      part,
      last: query.get("last") === "1",
      truncated: query.get("truncated") === "1",
      body,
    })
  })
  if (!outcome) return NextResponse.json({ error: "unknown_call" }, { status: 404 })
  if (!outcome.ok) return NextResponse.json({ error: outcome.refusal }, { status: REFUSAL_STATUS[outcome.refusal] })
  return NextResponse.json({ ok: true })
}
