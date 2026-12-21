import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { callerPhraseOrganizations, readCallerPhrases } from "@/lib/calls/station-caller-phrases"

/**
 * One line call's kept phrases of the pharmacy, to replay the call on the line stand
 * (scripts/zeytun-line/line-stand.ts --replay). Run on the production host only, by hand:
 *
 *   curl -s -X POST -H "x-cron-secret: $CRON_SECRET" "http://127.0.0.1:3002/api/cron/zeytun-call-phrases?call=<providerCallId>"
 *
 * (the full command, which reads the secret from app.env: scripts/zeytun-line/replay-scenario.mjs) piped over ssh into ~/inbox on the dev box, never into Git: the audio is a customer's. Nothing is
 * written on the host. The answer: { call, organizationId, phrases: [{ seq, audio: base64 PCM16 8 kHz mono }] }.
 */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  const call = req.nextUrl.searchParams.get("call") ?? ""
  const organizations = await callerPhraseOrganizations(call)
  if (organizations.length !== 1) return NextResponse.json({ error: organizations.length ? "ambiguous" : "not_found" }, { status: 404 })
  const phrases = await readCallerPhrases(organizations[0], call)
  return NextResponse.json({ call, organizationId: organizations[0],
    phrases: phrases.map((phrase) => ({ seq: phrase.seq, audio: phrase.pcm.toString("base64") })) })
}
