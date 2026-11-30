/**
 * An organization's own Google Cloud project for the voice of its phone calls
 * (owner, 2026-11-30: «все расходы по звонку нужно на него поставить… будем
 * его API подключать, каждый тенант отдельно»).
 *
 * The CRM hands the PBX station an access token made from the organization's
 * service-account file, in the answer to a call's `session` request. What is
 * checked here is what reaches the station and what the station's own bridge —
 * the real Python, run on the CRM's real answer — makes of it. Google is the
 * one stand-in.
 */
import { execFileSync } from "node:child_process"
import { generateKeyPairSync } from "node:crypto"
import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it, vi } from "vitest"

const gateway = vi.hoisted(() => ({
  resolveAiKey: vi.fn(),
  tenantAiAccess: vi.fn(),
  unavailable: class AiUnavailableError extends Error {},
  failures: vi.fn(),
  callOrganization: vi.fn(),
}))
vi.mock("@/lib/ai/gateway/access", () => ({
  resolveAiKey: gateway.resolveAiKey,
  isAiUnavailable: (error: unknown) => error instanceof gateway.unavailable,
}))
vi.mock("@/lib/ai/gateway/credentials", () => ({ tenantAiAccess: gateway.tenantAiAccess }))
vi.mock("@/lib/telemetry/operational-failure", () => ({ logOperationalFailure: gateway.failures }))
vi.mock("@/lib/voip/line-numbers", () => ({ callOrganization: gateway.callOrganization }))

import { serviceAccountSecret, type GoogleServiceAccount } from "@/lib/ai/gateway/google-service-account"
import { createStationLiveTokens, STATION_CAPS_HEADER, STATION_LIVE_TOKEN_CAPABILITY, type StationLiveTokenDependencies } from "@/lib/voice-agent/station-live-token"
import {
  createStationSpeechTokens, STATION_SPEECH_PROJECT_PATTERN, STATION_SPEECH_TOKEN_CAPABILITY, STATION_SPEECH_TOKEN_MIN_LEFT_MS,
  STATION_SPEECH_TOKEN_PATTERN, type StationSpeechToken,
} from "@/lib/voice-agent/station-speech-token"

const RUNTIME = "station-runtime-token-0123456789abcdef0123456789"
const CALL_ID = "9f5fa15c-a6f0-4f6f-af73-c5049e3d9de7"
const OTHER_CALL = "aaaaaaaa-1111-4111-8111-111111111111"
const LIVE_TOKEN = "auth_tokens/3f1c9a7e5b2d4c6f8a0b1c2d3e4f5a6b7c8d9e0f"
const ACCESS_TOKEN = `ya29.c.${"A1b2-C3_d4".repeat(40)}`
const SPEECH: StationSpeechToken = { project: "client-project-1", token: ACCESS_TOKEN }
const NOW = Date.parse("2026-11-30T09:00:00.000Z")
const HOUR = 3_600_000
const BRIDGE = readFileSync("scripts/pbx/fanum-zeytun-inbound.py", "utf8")
const STATION_CAPS = BRIDGE.match(/^ZEYTUN_STATION_CAPS = \(([^)]+)\)$/m)![1]
  .split("+").map((part) => part.trim()).filter((part) => /^ZEYTUN_\w+_CAPABILITY$/.test(part))
  .map((name) => BRIDGE.match(new RegExp(`^${name} = "([^"]+)"$`, "m"))![1]).join(", ")

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const account = (overrides: Partial<GoogleServiceAccount> = {}): GoogleServiceAccount => ({
  type: "service_account", project_id: "client-project-1", client_email: "line@client-project-1.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), ...overrides,
})

function request(body: unknown, caps = STATION_CAPS) {
  const text = JSON.stringify(body)
  return new Request("https://app.leaddrivecrm.org/api/internal/voice-agent/pharmacy-inbound", {
    method: "POST",
    headers: { authorization: `Bearer ${RUNTIME}`, "content-type": "application/json", "content-length": String(Buffer.byteLength(text)),
      [STATION_CAPS_HEADER]: caps },
    body: text,
  })
}
const sessionOf = (callId = CALL_ID) => ({ action: "session", callId })
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" } })
const LINE_SESSION = { enabled: true, variant: "pharmacy_inbound_preview", prompt: "Line rules", opening: "Salam!", maxSeconds: 900 }

function tokens(overrides: Partial<StationLiveTokenDependencies> = {}) {
  const dependencies = {
    organizationOf: vi.fn(async (callId: string) => (callId === CALL_ID ? "org-own-cloud" : callId === OTHER_CALL ? "org-platform" : null)),
    ownKey: vi.fn(async () => null),
    mint: vi.fn(async () => LIVE_TOKEN),
    now: () => NOW,
    speech: vi.fn(async (organizationId: string) => (organizationId === "org-own-cloud" ? SPEECH : null)),
    ...overrides,
  } satisfies StationLiveTokenDependencies
  return { dependencies, live: createStationLiveTokens(RUNTIME, dependencies) }
}

async function answered(live: ReturnType<typeof tokens>["live"], req: Request, handlerAnswer: Response) {
  const pending = live.begin(req)
  const response = await live.attach(handlerAnswer, pending)
  return { response, body: await response.clone().json() as Record<string, unknown> }
}

/** What the station's own bridge makes of a session answer: open(), then whose project voices the call. */
function stationOpens(sessionAnswer: unknown): { opened: "session" | "ordinary" | "refused"; speech: [string, string] | null; liveToken: string | null } {
  const script = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("bridge", "scripts/pbx/fanum-zeytun-inbound.py")
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
answer = json.load(sys.stdin)
bridge = module.ZeytunInboundBridge("https://app.leaddrivecrm.org/api/internal/voice-agent/runtime-config", "t" * 48,
    "${CALL_ID}", lambda body: answer, lambda: 100)
try:
    opened = "session" if bridge.open() else "ordinary"
except module.ZeytunPilotUnavailable:
    opened = "refused"
print(json.dumps({"opened": opened, "speech": bridge.speech_token(), "liveToken": bridge.live_token()}))
`
  return JSON.parse(execFileSync("python3", ["-I", "-c", script], { input: JSON.stringify(sessionAnswer), encoding: "utf8" }))
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("the token made from an organization's service-account file", () => {
  function speechTokens(secret: string | null, grants: Array<{ value: string; expiresAt: number }>, clock = { now: NOW }) {
    const mint = vi.fn(async (_account: GoogleServiceAccount) => {
      const granted = grants.shift()
      if (!granted) throw new Error("token_http_400")
      return granted
    })
    const ownKey = vi.fn(async () => secret)
    return { mint, ownKey, clock, forOrganization: createStationSpeechTokens({ ownKey, mint, now: () => clock.now }) }
  }

  it("names the file's project and Google's token, and asks Google once for many calls", async () => {
    const { forOrganization, mint } = speechTokens(serviceAccountSecret(account()), [{ value: ACCESS_TOKEN, expiresAt: NOW + HOUR }])
    await expect(forOrganization("org-1")).resolves.toEqual(SPEECH)
    await expect(forOrganization("org-1")).resolves.toEqual(SPEECH)
    expect(mint).toHaveBeenCalledTimes(1)
    expect(mint.mock.calls[0][0]).toMatchObject({ project_id: "client-project-1", client_email: "line@client-project-1.iam.gserviceaccount.com" })
  })

  it("is not handed to a call it would not outlast: a new one is made when the kept one is near its end", async () => {
    const second = `ya29.c.${"Z9y8-X7_w6".repeat(40)}`
    const clock = { now: NOW }
    const { forOrganization, mint } = speechTokens(serviceAccountSecret(account()),
      [{ value: ACCESS_TOKEN, expiresAt: NOW + HOUR }, { value: second, expiresAt: NOW + 2 * HOUR }], clock)
    await forOrganization("org-1")
    // The station's longest call is fifteen minutes: a token with less than that and a margin left is not reused.
    expect(STATION_SPEECH_TOKEN_MIN_LEFT_MS).toBeGreaterThanOrEqual(15 * 60_000 + 5 * 60_000)
    clock.now = NOW + HOUR - STATION_SPEECH_TOKEN_MIN_LEFT_MS - 1
    await expect(forOrganization("org-1")).resolves.toEqual(SPEECH)
    clock.now = NOW + HOUR - STATION_SPEECH_TOKEN_MIN_LEFT_MS
    await expect(forOrganization("org-1")).resolves.toEqual({ project: "client-project-1", token: second })
    expect(mint).toHaveBeenCalledTimes(2)
  })

  it("is never another organization's, and a replaced file starts a new token at once", async () => {
    const other = `ya29.c.${"Q1w2-E3_r4".repeat(40)}`
    const secrets: Record<string, string> = {
      "org-1": serviceAccountSecret(account()),
      "org-2": serviceAccountSecret(account({ project_id: "second-client-7", client_email: "voice@second-client-7.iam.gserviceaccount.com" })),
    }
    const mint = vi.fn(async (asked: GoogleServiceAccount) => ({ value: asked.project_id === "client-project-1" ? ACCESS_TOKEN : other, expiresAt: NOW + HOUR }))
    const forOrganization = createStationSpeechTokens({ ownKey: async (organizationId) => secrets[organizationId] ?? null, mint, now: () => NOW })
    await expect(forOrganization("org-1")).resolves.toEqual(SPEECH)
    await expect(forOrganization("org-2")).resolves.toEqual({ project: "second-client-7", token: other })
    await expect(forOrganization("org-3")).resolves.toBeNull()
    expect(mint).toHaveBeenCalledTimes(2)
    // The first organization replaces its file with the second's account: the kept token is not passed on.
    secrets["org-1"] = secrets["org-2"]
    await expect(forOrganization("org-1")).resolves.toEqual({ project: "second-client-7", token: other })
    expect(mint).toHaveBeenCalledTimes(3)
  })

  it("is none without a file, with something that is not one, or for a project the station would not ask", async () => {
    for (const secret of [null, "", "AIza-a-typed-key-is-not-a-file-000000000000", "{}", JSON.stringify({ ...account(), type: "authorized_user" }),
      serviceAccountSecret(account({ project_id: "a-project-id-longer-than-thirty-characters-is-not-googles" }))]) {
      const { forOrganization, mint } = speechTokens(secret, [{ value: ACCESS_TOKEN, expiresAt: NOW + HOUR }])
      await expect(forOrganization("org-1"), String(secret).slice(0, 30)).resolves.toBeNull()
      expect(mint).not.toHaveBeenCalled()
    }
  })

  it("is refused when Google gives none, gives something else, or gives one too short-lived for a call", async () => {
    const refused = speechTokens(serviceAccountSecret(account()), [])
    await expect(refused.forOrganization("org-1")).rejects.toThrow("token_http_400")
    for (const value of ["", "short", "with space ".repeat(4), "line\nbreak".repeat(4), "a".repeat(4097)]) {
      const odd = speechTokens(serviceAccountSecret(account()), [{ value, expiresAt: NOW + HOUR }])
      await expect(odd.forOrganization("org-1"), JSON.stringify(value.slice(0, 20))).rejects.toThrow("unexpected shape")
    }
    const brief = speechTokens(serviceAccountSecret(account()), [{ value: ACCESS_TOKEN, expiresAt: NOW + 10 * 60_000 }])
    await expect(brief.forOrganization("org-1")).resolves.toBeNull()
  })
})

describe("the session answer of an organization with its own Google Cloud project", () => {
  it("carries the project and the token, and the handler's answer is otherwise the handler's", async () => {
    const { live, dependencies } = tokens()
    const { response, body } = await answered(live, request(sessionOf()), answer(LINE_SESSION))
    expect(body).toEqual({ ...LINE_SESSION, speechToken: SPEECH })
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(dependencies.speech).toHaveBeenCalledExactlyOnceWith("org-own-cloud")
    // The station's real bridge takes the same session it took without the token, and voices it in that project.
    expect(stationOpens(body)).toEqual({ opened: "session", speech: [SPEECH.project, SPEECH.token], liveToken: null })
    expect(stationOpens(LINE_SESSION)).toEqual({ opened: "session", speech: null, liveToken: null })
  })

  it("travels beside the conversation's token, each from its own key", async () => {
    const { live } = tokens({ ownKey: vi.fn(async () => "own-gemini-key-of-the-organization-0001") }) // gitleaks:allow — not a key
    const { body } = await answered(live, request(sessionOf()), answer(LINE_SESSION))
    expect(body).toEqual({ ...LINE_SESSION, liveToken: LIVE_TOKEN, speechToken: SPEECH })
    expect(stationOpens(body)).toEqual({ opened: "session", speech: [SPEECH.project, SPEECH.token], liveToken: LIVE_TOKEN })
  })

  it("is asked for once per call: «ask again once it is answered» gets none, the answer after it gets the same one", async () => {
    const { live, dependencies } = tokens()
    const waiting = { enabled: false, status: "awaiting_answered" }
    expect((await answered(live, request(sessionOf()), answer(waiting))).body).toEqual(waiting)
    expect((await answered(live, request(sessionOf()), answer(LINE_SESSION))).body).toEqual({ ...LINE_SESSION, speechToken: SPEECH })
    expect(dependencies.speech).toHaveBeenCalledTimes(1)
  })
})

describe("no voice token", () => {
  it("for a call that has no voice of the CRM's: the plain «not ours» answer stays as it is", async () => {
    const { live } = tokens()
    const { body } = await answered(live, request(sessionOf()), answer({ enabled: false }))
    expect(body).toEqual({ enabled: false })
    // A core compares this answer whole; a field more in it would refuse the call.
    expect(stationOpens(body).opened).toBe("ordinary")
  })

  it("for an organization on the platform's account — the default", async () => {
    const { live } = tokens()
    const { response, body } = await answered(live, request(sessionOf(OTHER_CALL)), answer(LINE_SESSION))
    expect(body).toEqual(LINE_SESSION)
    expect(await response.text()).toBe(JSON.stringify(LINE_SESSION))
  })

  it("for a station that did not say it can use one — the core installed today: Google is not asked", async () => {
    const { live, dependencies } = tokens()
    const today = `tools-1, ${STATION_LIVE_TOKEN_CAPABILITY}`
    const { body } = await answered(live, request(sessionOf(), today), answer(LINE_SESSION))
    expect(body).toEqual(LINE_SESSION)
    expect(dependencies.speech).not.toHaveBeenCalled()
    // And a station that names only the voice's capability gets nothing either: it is not a station the CRM knows.
    expect(live.begin(request(sessionOf(), STATION_SPEECH_TOKEN_CAPABILITY))).toBeNull()
  })

  it("in an answer that is not a session's final one", async () => {
    const { live } = tokens()
    for (const [body, status] of [[{ enabled: false, status: "awaiting_answered" }, 200], [{ enabled: false, error: "busy" }, 200],
      [{ error: "unauthorized" }, 401], [{ success: true }, 200]] as const) {
      expect((await answered(live, request(sessionOf()), answer(body, status))).body, JSON.stringify(body)).toEqual(body)
    }
  })

  it("when Google refuses the organization's file or is slow: the call is voiced on the platform's account, and it is logged", async () => {
    const { live } = tokens({ speech: vi.fn(async () => { throw new Error("token_http_400") }), ownKey: vi.fn(async () => "own-gemini-key-of-the-organization-0001") }) // gitleaks:allow — not a key
    const { body } = await answered(live, request(sessionOf()), answer(LINE_SESSION))
    // The conversation's token is its own matter: one failing does not take the other with it.
    expect(body).toEqual({ ...LINE_SESSION, liveToken: LIVE_TOKEN })
    expect(gateway.failures).toHaveBeenCalledExactlyOnceWith("voice-station-speech-token", "warn")
  })

  it("when the call's organization cannot be read", async () => {
    const { live } = tokens({ organizationOf: vi.fn(async () => { throw new Error("database is down") }) })
    const { body } = await answered(live, request(sessionOf()), answer(LINE_SESSION))
    expect(body).toEqual(LINE_SESSION)
  })
})

describe("the station and the CRM name the same things", () => {
  it("the capability, and what a token and a project look like", () => {
    expect(STATION_CAPS.split(", ")).toContain(STATION_SPEECH_TOKEN_CAPABILITY)
    expect(STATION_CAPS.split(", ")).toContain(STATION_LIVE_TOKEN_CAPABILITY)
    const station = (name: string) => BRIDGE.match(new RegExp(`${name} = re\\.compile\\(r"([^"]+)"\\)`))![1]
    expect(station("OWN_TOKEN")).toBe(STATION_SPEECH_TOKEN_PATTERN.source.replace(/\\\//g, "/"))
    expect(station("VERTEX_PROJECT")).toBe(STATION_SPEECH_PROJECT_PATTERN.source)
  })

  it("what the CRM would not pass on is not a token for the station either", () => {
    for (const bad of [{ ...SPEECH, token: "short" }, { ...SPEECH, token: "with space ".repeat(4) }, { ...SPEECH, project: "Bad_Project!" },
      { project: SPEECH.project }, SPEECH.token, { ...SPEECH, extra: 1 }]) {
      expect(stationOpens({ ...LINE_SESSION, speechToken: bad }), JSON.stringify(bad).slice(0, 60)).toEqual({ opened: "session", speech: null, liveToken: null })
    }
  })
})
