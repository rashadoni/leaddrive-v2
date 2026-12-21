/**
 * A key the organization types into «ИИ и расходы» is checked at its provider
 * before it is saved (src/lib/ai/gateway/verify-key.ts): at the provider's own
 * address, in a header and never in the URL, with a request that costs nothing
 * (Voyage: one word). Refused → not saved; no answer → "try again", not saved.
 */
import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it } from "vitest"
import { verifyProviderKey } from "@/lib/ai/gateway/verify-key"

const KEY = "test-key-0123456789-ABCDEFGHIJ" // gitleaks:allow — not a key

function recorder(status: number, body = "{}") {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(body, { status })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

const HOSTS = {
  anthropic: "https://api.anthropic.com/",
  gemini: "https://generativelanguage.googleapis.com/",
  openai: "https://api.openai.com/",
  voyage: "https://api.voyageai.com/",
  google_vision: "https://vision.googleapis.com/",
} as const

describe("checking an organization's own key at its provider", () => {
  it.each(Object.entries(HOSTS))("%s: asks the provider's own address, the key in a header only", async (provider, host) => {
    const { calls, fetchImpl } = recorder(200)
    expect(await verifyProviderKey(provider as keyof typeof HOSTS, KEY, fetchImpl)).toBe("ok")
    expect(calls).toHaveLength(1)
    expect(calls[0].url.startsWith(host)).toBe(true)
    expect(calls[0].url).not.toContain(KEY)
    expect(Object.values(calls[0].init.headers as Record<string, string>).some((v) => v.includes(KEY))).toBe(true)
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal)
  })

  it.each(Object.keys(HOSTS))("%s: 401/403 is a refused key, 429 a real but busy one, 5xx no answer", async (provider) => {
    const p = provider as keyof typeof HOSTS
    expect(await verifyProviderKey(p, KEY, recorder(401).fetchImpl)).toBe("invalid")
    expect(await verifyProviderKey(p, KEY, recorder(403).fetchImpl)).toBe("invalid")
    expect(await verifyProviderKey(p, KEY, recorder(429).fetchImpl)).toBe("ok")
    expect(await verifyProviderKey(p, KEY, recorder(503).fetchImpl)).toBe("unreachable")
    const failing = (async () => { throw new Error("network") }) as unknown as typeof fetch
    expect(await verifyProviderKey(p, KEY, failing)).toBe("unreachable")
  })

  it.each(["gemini", "google_vision"] as const)("%s: Google's 400 is a bad key only when Google says so", async (provider) => {
    const bad = JSON.stringify({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] } })
    expect(await verifyProviderKey(provider, KEY, recorder(400, bad).fetchImpl)).toBe("invalid")
    expect(await verifyProviderKey(provider, KEY, recorder(400, JSON.stringify({ error: { message: "Empty request" } })).fetchImpl)).toBe("ok")
  })

})

describe("checking an organization's own Google Cloud service-account file", () => {
  // Owner, 2026-11-30: «все расходы по звонку нужно на него поставить… каждый тенант отдельно». The line's
  // Speech-to-Text takes no typed key: it takes this file, and Google says whether the file is real by
  // exchanging its signed assertion for a token — a free request.
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
  const file = (over: Record<string, unknown> = {}) => JSON.stringify({
    type: "service_account", project_id: "client-project-1", private_key_id: "0123abcd", private_key: pem,
    client_email: "line@client-project-1.iam.gserviceaccount.com", token_uri: "https://oauth2.googleapis.com/token", ...over,
  })

  it("asks Google's token address with a signed assertion, and the private key goes nowhere", async () => {
    const { calls, fetchImpl } = recorder(200, JSON.stringify({ access_token: "ya29.token", expires_in: 3599 }))
    expect(await verifyProviderKey("google_speech", file(), fetchImpl)).toBe("ok")
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token")
    const sent = String(calls[0].init.body)
    expect(sent).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer")
    const assertion = new URLSearchParams(sent).get("assertion") ?? ""
    const claims = JSON.parse(Buffer.from(assertion.split(".")[1], "base64url").toString())
    expect(claims.iss).toBe("line@client-project-1.iam.gserviceaccount.com")
    expect(claims.aud).toBe("https://oauth2.googleapis.com/token")
    // Neither the request nor its address carries a line of the key itself.
    const body = pem.split("\n")[1]
    expect(sent).not.toContain(body)
    expect(decodeURIComponent(sent)).not.toContain(body)
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([
    [400, "invalid"], // invalid_grant: the key was deleted or disabled
    [401, "invalid"],
    [403, "invalid"],
    [500, "unreachable"],
    [503, "unreachable"],
  ])("Google answering %i for the assertion is %s", async (status, verdict) => {
    expect(await verifyProviderKey("google_speech", file(), recorder(status, JSON.stringify({ error: "invalid_grant" })).fetchImpl)).toBe(verdict)
  })

  it("is not asked about something that is not a service-account file, or whose key cannot sign", async () => {
    for (const text of [KEY, "{}", "not json at all", file({ type: "authorized_user" }), file({ project_id: "X" }),
      file({ client_email: "nobody" }), file({ private_key: "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n" })]) { // gitleaks:allow — not a key
      const { calls, fetchImpl } = recorder(200, JSON.stringify({ access_token: "ya29.token" }))
      expect(await verifyProviderKey("google_speech", text, fetchImpl)).toBe("invalid")
      expect(calls).toHaveLength(0)
    }
  })

  it("Google not answering is no verdict on the key", async () => {
    const down = (async () => { throw new TypeError("fetch failed") }) as unknown as typeof fetch
    expect(await verifyProviderKey("google_speech", file(), down)).toBe("unreachable")
  })
})
