/**
 * Whether a key the organization typed in opens the provider at all — asked
 * before it is saved. The key goes only to the provider's own address, in a
 * header, never in a URL, and the request costs nothing (a list of models, an
 * empty request) or next to nothing (Voyage has no free call: one embedding
 * of one word, a millionth of a cent).
 */
import type { AiProvider } from "./features"
import { parseServiceAccount, requestServiceAccountToken, serviceAccountKeyUsable } from "./google-service-account"

export type KeyCheck = "ok" | "invalid" | "unreachable"

const CHECK_TIMEOUT_MS = 10_000

type Probe = { url: string; init: RequestInit }

function probe(provider: AiProvider, secret: string): Probe {
  switch (provider) {
    case "anthropic":
      return { url: "https://api.anthropic.com/v1/models?limit=1", init: { method: "GET", headers: { "x-api-key": secret, "anthropic-version": "2023-06-01" } } }
    case "gemini":
      return { url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", init: { method: "GET", headers: { "x-goog-api-key": secret } } }
    case "openai":
      return { url: "https://api.openai.com/v1/models", init: { method: "GET", headers: { Authorization: `Bearer ${secret}` } } }
    case "openrouter":
      // What the key is and what is left of its limit; /models answers anybody.
      return { url: "https://openrouter.ai/api/v1/key", init: { method: "GET", headers: { Authorization: `Bearer ${secret}` } } }
    case "voyage":
      return {
        url: "https://api.voyageai.com/v1/embeddings",
        init: { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: "voyage-3-lite", input: ["ok"] }) },
      }
    case "google_vision":
      // An empty batch: Vision answers it without reading an image.
      return {
        url: "https://vision.googleapis.com/v1/images:annotate",
        init: { method: "POST", headers: { "x-goog-api-key": secret, "Content-Type": "application/json" }, body: JSON.stringify({ requests: [] }) },
      }
    default:
      throw new Error(`verifyProviderKey: no check for ${provider}`)
  }
}

/** Google answers a bad key with 400 and says so in the body; other 400s are about the request, not the key. */
const GOOGLE_BAD_KEY = /API_KEY_INVALID|API key not valid|API key expired/i

/**
 * A Google Cloud service-account file is real when Google exchanges its signed
 * assertion for a token: free, and it proves the key exists and is enabled.
 * Which APIs its project has switched on, and which roles the account holds,
 * the first call of each service says — a token is given regardless.
 */
async function verifyServiceAccount(secret: string, fetchImpl: typeof fetch): Promise<KeyCheck> {
  const account = parseServiceAccount(secret)
  if (!account || !serviceAccountKeyUsable(account)) return "invalid"
  try {
    await requestServiceAccountToken(account, { fetch: fetchImpl, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
    return "ok"
  } catch (error) {
    const status = /^token_http_(\d+)$/.exec(error instanceof Error ? error.message : "")?.[1]
    // 400 `invalid_grant`, 401, 403: Google does not accept this key (deleted, disabled, not its own).
    return status === "400" || status === "401" || status === "403" ? "invalid" : "unreachable"
  }
}

export async function verifyProviderKey(
  provider: AiProvider,
  secret: string,
  fetchImpl: typeof fetch = fetch,
): Promise<KeyCheck> {
  if (provider === "google_speech") return verifyServiceAccount(secret, fetchImpl)
  const { url, init } = probe(provider, secret)
  try {
    const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
    // 429: the key is real, only busy right now.
    if (res.ok || res.status === 429) return "ok"
    if (res.status === 401 || res.status === 403) return "invalid"
    if (res.status === 400 && (provider === "gemini" || provider === "google_vision")) {
      const body = await res.text().catch(() => "")
      return GOOGLE_BAD_KEY.test(body) ? "invalid" : "ok"
    }
    return "unreachable"
  } catch {
    return "unreachable"
  }
}
