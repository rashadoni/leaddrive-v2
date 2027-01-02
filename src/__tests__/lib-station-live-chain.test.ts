/**
 * Our own voice service for the order line (owner, 2026-12-31). What matters
 * here is who is sent to it: only a call from a listed number, only on a
 * station that can, only the order line's session — and that every failure
 * leaves the CRM's answer as it was, so the call runs on Google.
 */
import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/ai/gateway/access", () => ({ resolveAiKey: vi.fn(), isAiUnavailable: () => false }))
vi.mock("@/lib/voip/line-numbers", () => ({ callOrganization: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { agentOnLiveChain, createAgentLiveChain, createStationLiveChain, LIVE_CHAIN_PASS_MS, parseLiveChain, type LiveChainDependencies } from "@/lib/voice-agent/station-live-chain"
import { createStationLiveTokens } from "@/lib/voice-agent/station-live-token"

const RUNTIME = "station-runtime-token-0123456789abcdef0123456789"
const CALL_ID = "9f5fa15c-a6f0-4f6f-af73-c5049e3d9de7"
const NOW = Date.parse("2026-12-31T18:00:00.000Z")
const SECRET = "s".repeat(40)
const FILE = { host: "voice.example.test", port: 8444, certSha256: "ab".repeat(32), secret: SECRET, phones: ["+994500000001"] }

const chainOf = (over: Partial<LiveChainDependencies> = {}) =>
  createStationLiveChain({ config: async () => FILE, callerOf: async () => "+994500000001", now: () => NOW, ...over })

async function answer(chain: ReturnType<typeof chainOf>, session: Record<string, unknown>, caps = "live-token-1, live-chain-1", agents: string[] | "all" = []) {
  const agentChain = createAgentLiveChain({ config: async () => ({ ...FILE, agents }), now: () => NOW })
  const live = createStationLiveTokens(RUNTIME, { organizationOf: async () => "org-plant", ownKey: async () => null, mint: async () => "", now: () => NOW, chain, agentChain })
  const text = JSON.stringify({ action: "session", callId: CALL_ID })
  const pending = live.begin(new Request("https://crm.test/x", { method: "POST", body: text,
    headers: { "content-type": "application/json", "content-length": String(text.length), authorization: `Bearer ${RUNTIME}`, "x-voice-agent-caps": caps } }))
  return await (await live.attach(Response.json(session), pending)).json()
}
const LINE = { enabled: true, variant: "pharmacy_inbound_preview", prompt: "p" }

describe("our own voice service for a listed caller", () => {
  it("names the service and a pass for this one call, never the secret", async () => {
    const { liveChain, ...rest } = await answer(chainOf(), LINE)
    expect(rest).toEqual(LINE)
    const signed = `${CALL_ID}.${Math.floor((NOW + LIVE_CHAIN_PASS_MS) / 1000)}`
    expect(liveChain).toEqual({ host: FILE.host, port: 8444, certSha256: FILE.certSha256,
      pass: `${signed}.${createHmac("sha256", SECRET).update(`live-chain-1.${signed}`).digest("hex")}` })
    expect(JSON.stringify(liveChain)).not.toContain(SECRET)
  })

  it("leaves every other call exactly as it was", async () => {
    expect(await answer(chainOf({ callerOf: async () => "+994500000002" }), LINE)).toEqual(LINE)
    expect(await answer(chainOf({ callerOf: async () => null }), LINE)).toEqual(LINE)
    expect(await answer(chainOf({ config: async () => ({ ...FILE, phones: [] }) }), LINE)).toEqual(LINE)
    expect(await answer(chainOf(), LINE, "live-token-1")).toEqual(LINE)
    expect(await answer(chainOf(), { ...LINE, variant: "agent_tools" })).toEqual({ ...LINE, variant: "agent_tools" })
    expect(await answer(chainOf(), { enabled: false })).toEqual({ enabled: false })
  })

  it("sends every call of the line there when the file says all, and only the line's", async () => {
    const all = { config: async () => ({ ...FILE, phones: "all" }) }
    const callerOf = vi.fn(async () => null)
    expect((await answer(chainOf({ ...all, callerOf }), LINE)).liveChain).toMatchObject({ host: FILE.host, port: 8444 })
    expect(callerOf).not.toHaveBeenCalled()
    expect(await answer(chainOf(all), { ...LINE, variant: "agent_tools" })).toEqual({ ...LINE, variant: "agent_tools" })
    expect(await answer(chainOf(all), { enabled: false })).toEqual({ enabled: false })
    expect(await answer(chainOf(all), LINE, "live-token-1")).toEqual(LINE)
  })

  it("holds the consultations of an organization the file names, and no call that has something to run", async () => {
    const TALK = { enabled: true, variant: "agent_tools", prompt: "p", tools: [] }, caps = "live-token-1, live-chain-1"
    expect((await answer(chainOf(), TALK, caps, ["org-plant"])).liveChain).toMatchObject({ host: FILE.host, port: 8444 })
    expect(await answer(chainOf(), TALK, caps, ["org-other"])).toEqual(TALK)
    expect(await answer(chainOf(), TALK, "live-token-1", ["org-plant"])).toEqual(TALK)
    expect((await answer(chainOf(), TALK, caps, "all")).liveChain).toMatchObject({ host: FILE.host })
    const booking = { ...TALK, tools: [{ name: "book_appointment" }] }
    expect(await answer(chainOf(), booking, caps, ["org-plant"])).toEqual(booking)
    expect(await agentOnLiveChain("org-plant", async () => ({ ...FILE, agents: ["org-plant"] }))).toBe(true)
    expect(await agentOnLiveChain("org-plant", async () => FILE)).toBe(false)
    expect(await agentOnLiveChain("org-plant", async () => { throw new Error("ENOENT") })).toBe(false)
  })

  it("never opens a second line at a service that holds the first one's catalog", async () => {
    const config = async () => ({ ...FILE, phones: "all", lines: ["org-first"] })
    expect((await answer(chainOf({ config, organizationOf: async () => "org-first" }), LINE)).liveChain).toMatchObject({ host: FILE.host })
    expect(await answer(chainOf({ config, organizationOf: async () => "org-second" }), LINE)).toEqual(LINE)
    expect(await answer(chainOf({ config, organizationOf: async () => null }), LINE)).toEqual(LINE)
  })

  it("signs a second line's pass with that line's own secret: it is how the service tells whose catalog the call is for", async () => {
    const own = "d".repeat(40), config = async () => ({ ...FILE, phones: "all", lines: ["org-first"], catalogs: { "org-demo-1": own } })
    const passOf = async (organization: string) => (await answer(chainOf({ config, organizationOf: async () => organization }), LINE)).liveChain?.pass
    const signed = `${CALL_ID}.${Math.floor((NOW + LIVE_CHAIN_PASS_MS) / 1000)}`
    const by = (secret: string) => `${signed}.${createHmac("sha256", secret).update(`live-chain-1.${signed}`).digest("hex")}`
    expect(await passOf("org-demo-1")).toBe(by(own))
    expect(await passOf("org-first")).toBe(by(SECRET))
    expect(await passOf("org-third")).toBeUndefined()
    expect(await passOf("constructor")).toBeUndefined()
  })

  it("fails to Google: no file, an unreadable file, a database that does not answer", async () => {
    expect(await answer(chainOf({ config: async () => null }), LINE)).toEqual(LINE)
    expect(await answer(chainOf({ config: async () => { throw new Error("ENOENT") } }), LINE)).toEqual(LINE)
    expect(await answer(chainOf({ callerOf: async () => { throw new Error("db") } }), LINE)).toEqual(LINE)
  })

  it("takes only a whole and well-formed file", () => {
    expect(parseLiveChain(FILE)).toEqual({ ...FILE, agents: [], lines: null, catalogs: {} })
    expect(parseLiveChain({ ...FILE, phones: "all" })).toEqual({ ...FILE, phones: "all", agents: [], lines: null, catalogs: {} })
    for (const change of [{ host: "a/b" }, { host: "" }, { port: 80 }, { port: "8444" }, { certSha256: "ab" }, { secret: "short" }, { phones: ["0501234567"] }, { phones: "+994500000001" }, { phones: "ALL" }, { phones: ["all"] }, { agents: "ALL" }, { agents: ["a b"] }, { lines: "all" }, { catalogs: [] }, { catalogs: { "org-demo-1": "short" } }, { catalogs: { "org-demo-1": SECRET } }, { catalogs: { "org-demo-1": "d".repeat(40), "org-demo-2": "d".repeat(40) } }])
      expect(parseLiveChain({ ...FILE, ...change }), JSON.stringify(change)).toBeNull()
  })
})
