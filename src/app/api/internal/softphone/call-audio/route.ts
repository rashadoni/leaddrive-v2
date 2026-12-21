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

import { timingSafeEqual } from "node:crypto"
import { receiveTrackPart } from "@/lib/calls/track-part-upload"

export const dynamic = "force-dynamic"

function relayAuthorized(request: Request): boolean {
  const expected = process.env.SOFTPHONE_RELAY_SECRET
  if (!expected || expected.length < 32) return false
  const received = request.headers.get("x-relay-secret") || ""
  const left = Buffer.from(received)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

export async function POST(request: Request) {
  return receiveTrackPart(request, relayAuthorized(request))
}
