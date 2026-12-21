import { storeStationRecording } from "@/lib/calls/station-recordings"
import { createStationRecordingHandler } from "@/lib/calls/station-recording-upload"
import { withStationTiming } from "@/lib/station-timing"
import { lineRegistry, stationTokenMatches, zeytunLineHost } from "@/lib/voice-agent/pharmacy/zeytun-line-host"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/** A finished line call's recording from the station (owner, 2026-10-31). */
async function handlePost(request: Request) {
  const token = process.env.FANUM_VOICE_RUNTIME_TOKEN?.trim() || ""
  // The line of the call's organization (another organization's line keeps its own calls'
  // recordings); the call is looked up only for the station's own request.
  const callId = new URL(request.url).searchParams.get("callId")?.toLowerCase() ?? ""
  const host = /^[0-9a-f-]{36}$/u.test(callId) && stationTokenMatches(request, token) ? await lineRegistry().forCall(callId) : zeytunLineHost()
  return createStationRecordingHandler({
    token,
    loadConfig: () => host.loadConfig(),
    loadCall: (config, callId) => host.loadCall(config, callId),
    store: storeStationRecording,
  })(request)
}

export const POST = withStationTiming("call-recording", handlePost)
