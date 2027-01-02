/**
 * Whose money a call at our own voice service spends (owner, 2027-01-02: «для openrouter … ключи под каждый
 * тенант»): the organization's own key goes to the service for that one call, and the call's real cost comes back.
 */
import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { callOfPass, createLiveChainAccount } from "@/lib/voice-agent/live-chain-account"
import { liveChainPass } from "@/lib/voice-agent/station-live-chain"

const SECRET = "s".repeat(40), CALL = "aaaaaaaa-1111-4111-8111-111111111111", PART = "bbbbbbbb-2222-4222-8222-222222222222"
const NOW = Date.parse("2027-01-02T10:00:00Z")
const bearer = (secret = SECRET, at = NOW) => `Bearer ${liveChainPass(secret, CALL, at)}`

function desk(ownKey: string | null, organization: string | null = "org-1") {
  const rows: unknown[] = []
  return { rows, ask: createLiveChainAccount({
    secrets: async () => [SECRET], organizationOf: async () => organization, ownKey: async () => ownKey,
    journal: async (...row) => { rows.push(row) }, now: () => NOW,
  }) }
}

describe("the account of a call at our own voice service", () => {
  it("knows the call by the pass the CRM itself gave the station, and nobody else's", () => {
    expect(callOfPass(SECRET, bearer(), NOW)).toBe(CALL)
    expect(callOfPass(SECRET, bearer("x".repeat(40)), NOW)).toBeNull()
    expect(callOfPass(SECRET, bearer(SECRET, NOW - 3600_000), NOW)).toBeNull()
    const other = `${CALL}.1799999999`
    expect(callOfPass(SECRET, `Bearer ${other}.${createHmac("sha256", SECRET).update(other).digest("hex")}`, NOW)).toBeNull()
    for (const header of [null, "", "Bearer", "Bearer x.y.z"]) expect(callOfPass(SECRET, header, NOW)).toBeNull()
  })

  it("gives the organization's own key, or says there is none", async () => {
    expect(await desk("sk-or-own").ask(bearer(), { action: "key" })).toEqual({ status: 200, body: { key: "sk-or-own" } })
    expect(await desk(null).ask(bearer(), { action: "key" })).toEqual({ status: 200, body: { key: null } })
    expect((await desk("sk-or-own").ask("Bearer no", { action: "key" })).status).toBe(401)
    expect((await desk("sk-or-own", null).ask(bearer(), { action: "key" })).status).toBe(404)
  })

  it("knows a call by the pass of any line's secret", async () => {
    const other = "d".repeat(40), ask = createLiveChainAccount({ secrets: async () => [SECRET, other], organizationOf: async () => "org-2",
      ownKey: async () => null, journal: async () => {}, now: () => NOW })
    expect((await ask(bearer(other), { action: "key" })).status).toBe(200)
    expect((await ask(bearer("x".repeat(40)), { action: "key" })).status).toBe(401)
  })

  it("gives a consultation its whole rules beside the key, and the key alone when they cannot be read", async () => {
    const of = (rules: () => Promise<string | null>) => createLiveChainAccount({ secrets: async () => [SECRET], organizationOf: async () => "org-1",
      ownKey: async () => null, rules, journal: async () => {}, now: () => NOW })(bearer(), { action: "key" })
    expect((await of(async () => "Blok satıcısısan.")).body).toEqual({ key: null, rules: "Blok satıcısısan." })
    expect((await of(async () => null)).body).toEqual({ key: null })
    expect(await of(async () => { throw new Error("db") })).toEqual({ status: 200, body: { key: null } })
  })

  it("writes what the call cost once, a second session of the same call beside it, and nothing impossible", async () => {
    const { rows, ask } = desk("sk-or-own")
    await ask(bearer(), { action: "spend", part: PART, usd: 0.021, own: true })
    await ask(bearer(), { action: "spend", part: PART, usd: 0.021, own: true })
    await ask(bearer(), { action: "spend", part: CALL, usd: 0.004, own: false })
    await ask(bearer(), { action: "spend", part: SECRET, usd: 0.004, own: false })
    expect((await ask(bearer(), { action: "spend", part: PART, usd: 90, own: true })).status).toBe(400)
    expect(rows).toEqual([["org-1", 0.021, true, CALL], ["org-1", 0.004, false, CALL]])
  })
})
