/**
 * An organization's own Google Cloud project for the voice of its phone calls
 * (owner, 2026-11-30: «все расходы по звонку нужно на него поставить… будем
 * его API подключать, каждый тенант отдельно»).
 *
 * The line's voice is synthesized by the PBX station (Vertex AI), on the
 * platform's account. An organization that entered its Google Cloud
 * service-account file in «Настройки → ИИ и расходы» gets the voice in its own
 * project the way it gets the conversation on its own Gemini key
 * (station-live-token.ts): the file never leaves the CRM, and the station is
 * handed an access token made from it, in the answer to a call's `session`
 * request, with the project to ask.
 *
 *  - Only a station that says it can use one gets it (the capability below).
 *  - The token is Google's ordinary hour-long access token. What it can do is
 *    what the service account's roles allow, which is why the help article
 *    asks for an account with two roles and nothing else.
 *  - A token is reused across calls while it outlasts the station's longest
 *    call with a margin, so a call seldom waits for Google here.
 *  - Nothing here can fail a call. No token for any reason and the station
 *    voices the call on its own account, as before; a token Google then
 *    refuses is the station's to give up (it falls back by itself).
 */
import { createHash } from "node:crypto"

import { tenantAiAccess } from "@/lib/ai/gateway/credentials"
import { parseServiceAccount, requestServiceAccountToken, type GoogleServiceAccount } from "@/lib/ai/gateway/google-service-account"

/** What a station says, among its capabilities, when it can voice a call with a token of the CRM's. */
export const STATION_SPEECH_TOKEN_CAPABILITY = "speech-token-1"
/** The station's longest call (MAX_CALL_SECONDS, 15 minutes) and ten more: a token handed out lasts at least this long. */
export const STATION_SPEECH_TOKEN_MIN_LEFT_MS = 25 * 60_000
/** The station allows the whole session answer five seconds. */
const MINT_TIMEOUT_MS = 2_500
/** As Google writes an access token; the station checks the same shape before putting it in a header. */
export const STATION_SPEECH_TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{20,4096}$/
/** A Google Cloud project id as the station accepts one in a Vertex URL (VERTEX_PROJECT in the bridge). */
export const STATION_SPEECH_PROJECT_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
const KEEP_MAX = 200

export type StationSpeechToken = { project: string; token: string }

export type StationSpeechTokenDependencies = {
  /** The organization's own Google Cloud key as it was saved, or null when it has none. */
  ownKey: (organizationId: string) => Promise<string | null>
  mint: (account: GoogleServiceAccount) => Promise<{ value: string; expiresAt: number }>
  now: () => number
}

const defaults: StationSpeechTokenDependencies = {
  ownKey: async (organizationId) => (await tenantAiAccess(organizationId, "google_speech")).secret,
  mint: (account) => requestServiceAccountToken(account, { signal: AbortSignal.timeout(MINT_TIMEOUT_MS) }),
  now: () => Date.now(),
}

/**
 * The organization's token for a call that starts now, or null: no key of its
 * own, a key that is not a service-account file, a project the station would
 * not put in a URL. Throws when Google gives no token — the caller logs it and
 * the call goes on without one.
 */
export function createStationSpeechTokens(dependencies: StationSpeechTokenDependencies = defaults) {
  const kept = new Map<string, { key: string; token: string; expiresAt: number }>()
  return async function forOrganization(organizationId: string): Promise<StationSpeechToken | null> {
    const secret = await dependencies.ownKey(organizationId)
    const account = secret ? parseServiceAccount(secret) : null
    if (!account || !STATION_SPEECH_PROJECT_PATTERN.test(account.project_id)) return null
    // Which key the kept token was made with: a replaced file starts a new token at once.
    const key = createHash("sha256").update(account.client_email).update("\n").update(account.private_key).digest("hex")
    const known = kept.get(organizationId)
    if (known && known.key === key && dependencies.now() < known.expiresAt - STATION_SPEECH_TOKEN_MIN_LEFT_MS) {
      return { project: account.project_id, token: known.token }
    }
    const granted = await dependencies.mint(account)
    if (!STATION_SPEECH_TOKEN_PATTERN.test(granted.value)) throw new Error("station speech token had an unexpected shape")
    if (!known && kept.size >= KEEP_MAX) kept.delete(kept.keys().next().value as string)
    kept.set(organizationId, { key, token: granted.value, expiresAt: granted.expiresAt })
    // Google's own hour is longer than a call; a shorter grant is not handed to a call it would not outlast.
    if (dependencies.now() >= granted.expiresAt - STATION_SPEECH_TOKEN_MIN_LEFT_MS) return null
    return { project: account.project_id, token: granted.value }
  }
}
