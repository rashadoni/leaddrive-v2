/**
 * An organization's own Gemini key for its phone calls (owner, 2026-11-23:
 * «по умолчанию ставь мой ключ; если клиент говорит „я сам буду платить“ —
 * чтоб была возможность заменять на его»).
 *
 * The conversation of an AI phone call (Gemini Live) is opened by the PBX
 * station, and the station holds one key — the platform's. An organization
 * that entered its own Gemini key in «Настройки → ИИ и расходы» gets its
 * calls' conversation on that key the way the browser voice assistant does:
 * the key never leaves the CRM, and the station is handed a short-lived Live
 * token minted with it, at the start of each call, in the answer to its
 * `session` request. No own key — no token, and the call runs on the
 * station's key exactly as before: that is the default.
 *
 * A Live token opens Live sessions and nothing else. The line's voice (Vertex)
 * goes to the organization's account by a token of its own, made from its
 * Google Cloud service-account file (station-speech-token.ts) and handed out
 * here, in the same answer, to a station that names that capability too.
 *
 *  - Only a station that says it can use a token gets one (the capability
 *    below, in the caps header). A core installed before this compares the
 *    answer `{enabled: false}` whole, and one more field in it would refuse
 *    the call.
 *  - The token is not locked to a setup: the station sends its own, as it
 *    does on its key. It lives as long as the longest call the station
 *    allows, so a dropped session can be resumed (a resume is not a use) or
 *    opened afresh (a use) to the call's end.
 *  - Nothing here can fail a call. No token for any reason — the key was
 *    refused, Google is slow, the answer is not a session — and the call runs
 *    on the platform's key, journaled as the platform's.
 */
import { timingSafeEqual } from "node:crypto"

import { isAiUnavailable, resolveAiKey } from "@/lib/ai/gateway/access"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { logOperationalFailure } from "@/lib/telemetry/operational-failure"
import { callOrganization } from "@/lib/voip/line-numbers"

import { PHONE_AGENT_VARIANT } from "./phone-agent/variant"
import { createAgentLiveChain, createStationLiveChain, STATION_LIVE_CHAIN_CAPABILITY, type StationLiveChain } from "./station-live-chain"
import { createStationLiveModel, STATION_LIVE_MODEL_CAPABILITY } from "./station-live-model"
import { createStationSpeechTokens, STATION_SPEECH_TOKEN_CAPABILITY, type StationSpeechToken } from "./station-speech-token"

/** What a station says, among its capabilities, when it can open Live with a token of the CRM's. */
export const STATION_LIVE_TOKEN_CAPABILITY = "live-token-1"
export const STATION_CAPS_HEADER = "x-voice-agent-caps"

/** The same API version the browser's token is minted and used with (GEMINI_LIVE_API_VERSION). */
export const STATION_TOKEN_API_VERSION = "v1beta"
const MINT_URL = `https://generativelanguage.googleapis.com/${STATION_TOKEN_API_VERSION}/auth_tokens`
/** The station's longest call (MAX_CALL_SECONDS, 15 minutes) and five more. */
export const STATION_TOKEN_LIFETIME_MS = 20 * 60_000
/** One session, and as many fresh ones as the core's recovery may open in a call. A resume is not a use. */
export const STATION_TOKEN_USES = 8
/** The station allows the whole session answer five seconds. */
const MINT_TIMEOUT_MS = 2_500
/** A session request is its action and the call's id; a search, an order or a caller's audio is not read here. */
const SESSION_BODY_MAX_BYTES = 512
/** As Google names a token; the station checks the same shape before putting it in a URL. */
export const STATION_TOKEN_PATTERN = /^auth_tokens\/[A-Za-z0-9._-]{8,400}$/
const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type Fetch = typeof fetch

/** A Live token of this key, usable for one call's sessions. Throws when Google gives none. */
export async function mintStationLiveToken(apiKey: string, now: Date = new Date(), doFetch: Fetch = fetch): Promise<string> {
  const expires = new Date(now.getTime() + STATION_TOKEN_LIFETIME_MS).toISOString()
  const response = await doFetch(MINT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    // No setup and no field mask: the effective setup is the one the station sends.
    body: JSON.stringify({ uses: STATION_TOKEN_USES, expireTime: expires, newSessionExpireTime: expires }),
    signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`station Live token mint failed (${response.status})`)
  const token = (await response.json() as { name?: unknown }).name
  if (typeof token !== "string" || !STATION_TOKEN_PATTERN.test(token)) throw new Error("station Live token response had no token")
  return token
}

export type StationLiveTokenDependencies = {
  /** The organization the call belongs to, or null when the call is not known. */
  organizationOf: (callId: string) => Promise<string | null>
  /** The organization's own Gemini key, or null when it runs on the platform's. */
  ownKey: (organizationId: string) => Promise<string | null>
  mint: (apiKey: string) => Promise<string>
  now: () => number
  /** The organization's Google Cloud token for the call's voice, or null; absent — no station is given one. */
  speech?: (organizationId: string) => Promise<StationSpeechToken | null>
  /** Our own voice service for this call, or null — Google; absent — no station is given one. */
  chain?: (callId: string) => Promise<StationLiveChain | null>
  /** The same service for a consultation of an organization named in its file. */
  agentChain?: (callId: string, organizationId: string) => Promise<StationLiveChain | null>
  /** The new Live model for this call, or null — the station's own; absent — no station is told one. */
  model?: (callId: string) => Promise<string | null>
}

const defaults: StationLiveTokenDependencies = {
  organizationOf: callOrganization,
  async ownKey(organizationId) {
    try {
      const key = await resolveAiKey(organizationId, "gemini")
      return key.keySource === "tenant" ? key.apiKey : null
    } catch (error) {
      // No key of its own and the platform's switched off for it: nothing to mint with.
      if (isAiUnavailable(error)) return null
      throw error
    }
  },
  mint: (apiKey) => mintStationLiveToken(apiKey),
  now: () => Date.now(),
  speech: createStationSpeechTokens(),
  chain: createStationLiveChain(),
  agentChain: createAgentLiveChain(),
  model: createStationLiveModel(),
}

/**
 * A started token: whether the request is a session at all (null until its body is read), and the token when it is.
 * `speech` — the voice's token, started only for a station that named its capability.
 */
export type StationLiveTokenPending = { session: boolean | null; token: Promise<string | null>; speech?: Promise<StationSpeechToken | null>; chain?: Promise<StationLiveChain | null>; agentChain?: Promise<StationLiveChain | null>; model?: Promise<string | null> }

/** A call's token is kept this long: the station asks for the session twice when the call is not yet marked answered. */
const KEEP_MS = 90_000
const KEEP_MAX = 200

export function createStationLiveTokens(runtimeToken: string, dependencies: StationLiveTokenDependencies = defaults) {
  const expected = Buffer.from(runtimeToken)
  type Kept = { at: number; token: Promise<string | null>; speech: () => Promise<StationSpeechToken | null>; chain: () => Promise<StationLiveChain | null>; agentChain: () => Promise<StationLiveChain | null>; model: () => Promise<string | null> }
  const kept = new Map<string, Kept>()

  function forCall(callId: string): Kept {
    const now = dependencies.now()
    for (const [id, entry] of kept) if (now - entry.at >= KEEP_MS) kept.delete(id)
    const known = kept.get(callId)
    if (known) return known
    const organization = Promise.resolve().then(() => dependencies.organizationOf(callId))
    const token = (async () => {
      const organizationId = await organization
      const key = organizationId ? await dependencies.ownKey(organizationId) : null
      return key ? await dependencies.mint(key) : null
    })().catch(() => {
      // The key's owner sees its state in «ИИ и расходы»; the call goes on, on the platform's key.
      logOperationalFailure("voice-station-live-token", "warn")
      return null
    })
    // Started only when a station asks for it, and then once for the call.
    let speech: Promise<StationSpeechToken | null> | null = null
    let chain: Promise<StationLiveChain | null> | null = null
    let agentChain: Promise<StationLiveChain | null> | null = null
    let model: Promise<string | null> | null = null
    const entry: Kept = {
      at: now,
      token,
      chain: () => chain ??= Promise.resolve(dependencies.chain?.(callId) ?? null).catch(() => {
        // The call runs on Google, as before.
        logOperationalFailure("voice-station-live-chain", "warn")
        return null
      }),
      agentChain: () => agentChain ??= (async () => {
        const organizationId = await organization
        return organizationId && dependencies.agentChain ? await dependencies.agentChain(callId, organizationId) : null
      })().catch(() => {
        logOperationalFailure("voice-station-live-chain", "warn")
        return null
      }),
      model: () => model ??= Promise.resolve(dependencies.model?.(callId) ?? null).catch(() => {
        // The call runs on the station's model, as before.
        logOperationalFailure("voice-station-live-model", "warn")
        return null
      }),
      speech: () => speech ??= (async () => {
        const organizationId = await organization
        return organizationId && dependencies.speech ? await dependencies.speech(organizationId) : null
      })().catch(() => {
        // The call is voiced on the station's own account, as before.
        logOperationalFailure("voice-station-speech-token", "warn")
        return null
      }),
    }
    if (kept.size >= KEEP_MAX) kept.delete(kept.keys().next().value as string)
    kept.set(callId, entry)
    return entry
  }

  return {
    /**
     * Starts the token for a station's `session` request, beside the handler
     * that answers it. Null — nothing is started and nothing of the request
     * is read — unless the station named the capability and proved itself,
     * and the request is as small as a session's (every other request of a
     * call — a search, a saved order, a phrase's audio — passes untouched).
     * Call it before the request's body is read: it takes its own copy.
     */
    begin(request: Request): StationLiveTokenPending | null {
      const caps = (request.headers.get(STATION_CAPS_HEADER) ?? "").split(",").map((value) => value.trim())
      if (!caps.includes(STATION_LIVE_TOKEN_CAPABILITY)) return null
      const auth = Buffer.from(request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._~-]{32,1024})$/i)?.[1] ?? "")
      if (expected.length < 32 || auth.length !== expected.length || !timingSafeEqual(auth, expected)) return null
      if (request.method !== "POST" || !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return null
      const declared = request.headers.get("content-length") ?? ""
      if (!/^\d{1,3}$/.test(declared) || Number(declared) < 2 || Number(declared) > SESSION_BODY_MAX_BYTES) return null
      const copy = request.clone()
      const pending: StationLiveTokenPending = { session: null, token: Promise.resolve(null) }
      const call = (async () => {
        const body = await readJsonRequestWithinLimit(copy, SESSION_BODY_MAX_BYTES)
        const value = body.ok && body.value && typeof body.value === "object" ? body.value as Record<string, unknown> : null
        pending.session = Boolean(value && value.action === "session" && typeof value.callId === "string" && CALL_ID.test(value.callId))
        return pending.session ? forCall((value as { callId: string }).callId) : null
      })().catch(() => {
        pending.session = false
        return null
      })
      pending.token = call.then((entry) => entry ? entry.token : null)
      if (caps.includes(STATION_SPEECH_TOKEN_CAPABILITY)) pending.speech = call.then((entry) => entry ? entry.speech() : null)
      if (caps.includes(STATION_LIVE_CHAIN_CAPABILITY)) {
        pending.chain = call.then((entry) => entry ? entry.chain() : null)
        pending.agentChain = call.then((entry) => entry ? entry.agentChain() : null)
      }
      if (caps.includes(STATION_LIVE_MODEL_CAPABILITY)) pending.model = call.then((entry) => entry ? entry.model() : null)
      return pending
    },

    /**
     * The handler's answer with the token in it — when it is a session's final
     * answer: the line's or the agent's session, or the plain «not ours» after
     * which the station runs the call the ordinary way. Not «ask again once it
     * is answered», and not a refusal.
     */
    async attach(response: Response, pending: StationLiveTokenPending | null): Promise<Response> {
      // Known not to be a session by the time a handler has answered: nothing of the answer is read.
      if (!pending || pending.session === false || response.status !== 200) return response
      let answer: unknown
      try {
        answer = await response.clone().json()
      } catch {
        return response
      }
      if (!answer || typeof answer !== "object" || Array.isArray(answer)) return response
      const session = answer as Record<string, unknown>
      const final = session.enabled === true || (session.enabled === false && session.status === undefined && session.error === undefined)
      if (!final) return response
      const token = await pending.token
      // The voice's token goes only where a voice is: the line's or the agent's own session.
      const speech = session.enabled === true && pending.speech ? await pending.speech : null
      // Our own service answers the order line's calls, and the consultations of an organization its file names — those
      // with nothing to run: it books nothing. Any other call's session stays with Google.
      const consultation = session.variant === PHONE_AGENT_VARIANT && Array.isArray(session.tools) && session.tools.length === 0
      const chain = session.enabled !== true ? null : session.variant === "pharmacy_inbound_preview" && pending.chain ? await pending.chain
        : consultation && pending.agentChain ? await pending.agentChain : null
      // Our own service has no use for it, and an agent's or another call's session keeps the station's model.
      const model = !chain && session.enabled === true && session.variant === "pharmacy_inbound_preview" && pending.model ? await pending.model : null
      if (!token && !speech && !chain && !model) return response
      const headers = new Headers(response.headers)
      headers.delete("content-length")
      return new Response(JSON.stringify({
        ...session, ...(token ? { liveToken: token } : {}), ...(speech ? { speechToken: speech } : {}), ...(chain ? { liveChain: chain } : {}),
        ...(model ? { liveModel: model } : {}),
      }), { status: 200, headers })
    },
  }
}
