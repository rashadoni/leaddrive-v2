/**
 * The station asks here, the moment an employee's own phone takes a call the CRM placed, whether to record it
 * (owner, 2026-12-21: «мне нужно чтоб все звонки попадали» → «Запись на станции»).
 *
 * The answer is the same leave the softphone relay gets for a call in the browser (`recordingGrantForCall`): one call
 * of one organization, signed with a secret the station does not hold, given only when the organization turned on
 * «record and analyse operators' calls». With it the station records the customer and the employee apart and, once
 * the call is over, posts them a minute at a time to `/api/internal/asterisk/call-tracks` — the relay's handler behind
 * the station's token (`receiveTrackPart`); from there the call is transcribed and analysed like a browser call.
 * Without it the station records nothing (scripts/pbx/fanum-phone-tracks-agi.py, fanum-phone-tracks.conf).
 *
 * Only the station's bearer token opens this, and only the call id is read from the request: the organization, the
 * channel and the switch come from the CRM's own row of the call.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { recordingGrantForCall } from "@/lib/calls/track-recordings"
import { withStationTiming } from "@/lib/station-timing"
import { stationTokenMatches } from "@/lib/voice-agent/pharmacy/zeytun-line-host"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/** A call answered now was placed minutes ago; one this old is not the call being answered. */
const CALL_WINDOW_MS = 4 * 60 * 60_000

const bodySchema = z.object({
  callId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u),
}).strict()

async function handlePost(request: Request): Promise<Response> {
  const token = process.env.FANUM_VOICE_RUNTIME_TOKEN?.trim() || ""
  if (!stationTokenMatches(request, token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 })

  // Outside tenant RLS because the station has no session — and safe because nothing but the call id comes from it.
  const grant = await runWithRlsBypass(async () => {
    const call: { id: string; organizationId: string; channelConfigId: string | null } | null = await prisma.callLog.findFirst({
      where: {
        provider: "asterisk",
        providerCallId: parsed.data.callId,
        // A person's call the CRM placed on their own phone. A call in the browser is the relay's to record, and one
        // that already has tracks is being recorded.
        callMode: "human",
        direction: "outbound",
        endedAt: null,
        trackRecording: { is: null },
        createdAt: { gte: new Date(Date.now() - CALL_WINDOW_MS) },
      },
      select: { id: true, organizationId: true, channelConfigId: true },
    })
    return call ? recordingGrantForCall(call.organizationId, call) : null
  })
  return NextResponse.json(grant ? { record: true, grant } : { record: false })
}

export const POST = withStationTiming("call-recording-grant", handlePost)
