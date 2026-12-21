/**
 * The station posts a minute of a call an employee's own phone took: the customer and the employee apart, the same
 * body the softphone relay posts for a call in the browser (src/lib/calls/track-part-upload.ts). Owner, 2026-12-21:
 * «мне нужно чтоб все звонки попадали» → «Запись на станции».
 *
 * Its own path under /api/internal/asterisk/ because the station reaches the CRM past Cloudflare, and only these
 * paths answer it there. Its bearer token says the station posts; the grant it was given for this call when the
 * call was answered (`/api/internal/asterisk/call-recording-grant`) says which call — the token alone records nothing.
 */
import { receiveTrackPart } from "@/lib/calls/track-part-upload"
import { withStationTiming } from "@/lib/station-timing"
import { stationTokenMatches } from "@/lib/voice-agent/pharmacy/zeytun-line-host"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

async function handlePost(request: Request): Promise<Response> {
  return receiveTrackPart(request, stationTokenMatches(request, process.env.FANUM_VOICE_RUNTIME_TOKEN?.trim() || ""))
}

export const POST = withStationTiming("call-tracks", handlePost)
