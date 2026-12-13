import { createInboundPilotHandler, LINE_REQUEST_MAX_BYTES } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { lineForStationRequest, lineRegistry, zeytunLineHost } from "@/lib/voice-agent/pharmacy/zeytun-line-host"
import { PHONE_AGENT_CAPS_HEADER } from "@/lib/voice-agent/phone-agent/handler"
import { phoneAgentRoute } from "@/lib/voice-agent/phone-agent/host"
import { createStationLiveTokens } from "@/lib/voice-agent/station-live-token"
import { withStationTiming } from "@/lib/station-timing"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// Disabled unless a private operator grant is installed. No 1C credentials or
// network refresh in this web process. The normal customer search is separate.
// The host is the process's one (zeytunLineHost): start-up and the refresh
// cron parse its catalog ahead of the calls.
const RUNTIME_TOKEN = process.env.FANUM_VOICE_RUNTIME_TOKEN ?? ""
type LineHost = ReturnType<typeof zeytunLineHost>
const handler = createInboundPilotHandler(RUNTIME_TOKEN, zeytunLineHost())
// Owner, 2026-12-13: another organization may have an order line of its own (a
// grant folder beside the first line's, zeytun-line-host.ts). Each line has its
// own handler over its own host, made on its first request; the first line's is
// the one above. With one line installed the request goes straight to it, unread.
const handlers = new Map<LineHost, ReturnType<typeof createInboundPilotHandler>>([[zeytunLineHost(), handler]])
function handlerOf(host: LineHost) {
  let known = handlers.get(host)
  if (!known) { known = createInboundPilotHandler(RUNTIME_TOKEN, host); handlers.set(host, known) }
  return known
}

// Owner, 2026-11-22: a call of an organization with «ИИ записывает на приём по
// телефону» takes this same station branch (src/lib/voice-agent/phone-agent).
// The agent looks only at a request from a station that names the capability,
// and only at a call whose channel has the switch and is not the line's own;
// everything else reaches the line's handler as the same request, unread.
const agent = phoneAgentRoute(async (call) => (await lineRegistry().forOrganization(call?.organizationId)).loadConfig())

// Owner, 2026-11-23: an organization with its own Gemini key has its calls'
// conversation on that key. The token is minted beside the handlers, not after
// them, and goes into the answer of a session — the line's, the agent's or the
// plain «not ours» — for a station that said it can use one. No own key, an
// older station, any failure: the answer is the handler's, untouched.
const liveTokens = createStationLiveTokens(process.env.FANUM_VOICE_RUNTIME_TOKEN ?? "")

export const POST = withStationTiming("pharmacy-inbound", async (request: Request) => {
  const token = liveTokens.begin(request)
  const line = await lineForStationRequest(lineRegistry(), request, RUNTIME_TOKEN, LINE_REQUEST_MAX_BYTES)
  const answer = (request.headers.has(PHONE_AGENT_CAPS_HEADER) ? await agent(request.clone()) : null) ?? await handlerOf(line)(request)
  return liveTokens.attach(answer, token)
})
