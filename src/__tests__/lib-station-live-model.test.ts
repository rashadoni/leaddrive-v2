/**
 * The new Live model for the order line's listed callers (owner, 2027-01-01).
 * Who is given it: only a listed number, only on a station that can, only the
 * order line's session — and every failure leaves the CRM's answer as it was.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/ai/gateway/access", () => ({ resolveAiKey: vi.fn(), isAiUnavailable: () => false }))
vi.mock("@/lib/voip/line-numbers", () => ({ callOrganization: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { createStationLiveModel, parseLiveModel, STATION_LIVE_MODEL_CAPABILITY, STATION_NEW_LIVE_MODEL, type LiveModelDependencies } from "@/lib/voice-agent/station-live-model"
import { createStationLiveTokens } from "@/lib/voice-agent/station-live-token"

const RUNTIME = "station-runtime-token-0123456789abcdef0123456789"
const CALL_ID = "9f5fa15c-a6f0-4f6f-af73-c5049e3d9de7"
const FILE = { phones: ["+994500000001"] }
const LINE = { enabled: true, variant: "pharmacy_inbound_preview", prompt: "p" }
const CHAIN = { host: "voice.example", port: 8444, certSha256: "ab".repeat(32), pass: "p" }

const modelOf = (over: Partial<LiveModelDependencies> = {}) =>
  createStationLiveModel({ config: async () => FILE, callerOf: async () => "+994500000001", ...over })

async function answer(model: ReturnType<typeof modelOf>, session: Record<string, unknown>, caps = "live-token-1, live-chain-1, live-model-1", chain = false) {
  const live = createStationLiveTokens(RUNTIME, { organizationOf: async () => "org", ownKey: async () => null, mint: async () => "", now: () => 0,
    model, ...(chain ? { chain: async () => CHAIN } : {}) })
  const text = JSON.stringify({ action: "session", callId: CALL_ID })
  const pending = live.begin(new Request("https://crm.test/x", { method: "POST", body: text,
    headers: { "content-type": "application/json", "content-length": String(text.length), authorization: `Bearer ${RUNTIME}`, "x-voice-agent-caps": caps } }))
  return await (await live.attach(Response.json(session), pending)).json()
}

describe("the new Live model for a listed caller", () => {
  it("is named in the order line's session and changes nothing else in it", async () => {
    expect(await answer(modelOf(), LINE)).toEqual({ ...LINE, liveModel: "gemini-live-1" })
  })

  it("is not given to another caller, another station or another kind of session", async () => {
    expect(await answer(modelOf({ callerOf: async () => "+994500000002" }), LINE)).toEqual(LINE)
    expect(await answer(modelOf({ callerOf: async () => null }), LINE)).toEqual(LINE)
    expect(await answer(modelOf({ config: async () => ({ phones: [] }) }), LINE)).toEqual(LINE)
    expect(await answer(modelOf(), LINE, "live-token-1, live-chain-1")).toEqual(LINE)
    expect(await answer(modelOf(), { ...LINE, variant: "agent_tools" })).toEqual({ ...LINE, variant: "agent_tools" })
    expect(await answer(modelOf(), { enabled: false })).toEqual({ enabled: false })
  })

  it("gives way to our own voice service when the same caller is listed for both", async () => {
    expect(await answer(modelOf(), LINE, undefined, true)).toEqual({ ...LINE, liveChain: CHAIN })
  })

  it("leaves the call as it was when anything fails", async () => {
    for (const over of [{ config: async () => null }, { config: async () => { throw new Error("ENOENT") } }, { callerOf: async () => { throw new Error("db") } }]) {
      expect(await answer(modelOf(over), LINE)).toEqual(LINE)
    }
  })

  it("reads only a list of phone numbers", () => {
    expect(parseLiveModel(FILE)).toEqual(FILE.phones)
    for (const bad of [null, [], {}, { phones: "+994500000001" }, { phones: ["0500000001"] }, { phones: Array(51).fill("+994500000001") }]) expect(parseLiveModel(bad)).toBeNull()
  })

  it("speaks the station's own words", () => {
    const station = readFileSync(join(process.cwd(), "scripts/pbx/fanum-zeytun-inbound.py"), "utf8")
    expect(station).toContain(`ZEYTUN_LIVE_MODEL_CAPABILITY = "${STATION_LIVE_MODEL_CAPABILITY}"`)
    expect(station).toContain(`ZEYTUN_NEW_LIVE_MODEL = "${STATION_NEW_LIVE_MODEL}"`)
  })
})
