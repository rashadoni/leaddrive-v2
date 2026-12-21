/**
 * Which VoIP channel the phone order line stands on, read from the line's real private grant files
 * (owner, 2026-12-14: the VoIP page offered a greeting the line's calls never read). The page shows the line's
 * own first phrase, so what is asserted is that it equals the one the line builds, for each line's own channel
 * and for no other.
 */
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, fail: false }))
vi.mock("@/lib/prisma", () => ({ prisma: { organization: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
  if (db.fail) throw new Error("database")
  return { settings: db.settings[where.id] ?? null }
}) } } }))
vi.mock("@/lib/api-auth", () => ({ getOrgModuleContext: vi.fn(async () => ({ plan: "enterprise", addons: [], modules: {} })) }))

const grant = (organizationId: string, scope: string) => ({ version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
  organizationId, channelConfigId: `channel-${organizationId}`, issuedAt: "2026-12-01T00:00:00.000Z", approvalReference: "owner-2026-12-13",
  approvedSource: { organizationId, scopeKey: scope.repeat(64) }, orderOrganizationId: organizationId })
const QUESTION = "Sifarişinizi qəbul etməyə hazıram. Hansı aptekdən zəng edirsiniz?"

describe("the phone order line of a VoIP channel", () => {
  let root: string
  let orderLineOfChannel: typeof import("@/lib/voice-agent/pharmacy/order-line-of-channel").orderLineOfChannel
  const file = async (path: string, value: unknown) => { await writeFile(path, JSON.stringify(value), { mode: 0o600 }); await chmod(path, 0o600) }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "order-line-channel-"))
    await chmod(root, 0o700)
    await file(join(root, "inbound-grant.json"), grant("org-first", "a"))
    await mkdir(join(root, "lines", "demo"), { recursive: true })
    for (const folder of [join(root, "lines"), join(root, "lines", "demo")]) await chmod(folder, 0o700)
    await file(join(root, "lines", "demo", "inbound-grant.json"), grant("org-demo", "d"))
    vi.stubEnv("ZEYTUN_INBOUND_PILOT_FILE", join(root, "inbound-grant.json"))
    // One host and one registry per process: each case starts a process of its own.
    for (const key of ["leaddrive.zeytunLineHost", "leaddrive.zeytunLineRegistry"]) delete (globalThis as Record<symbol, unknown>)[Symbol.for(key)]
    db.settings = {}; db.fail = false
    ;({ orderLineOfChannel } = await import("@/lib/voice-agent/pharmacy/order-line-of-channel"))
  })
  afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) })

  it("gives each line's channel the phrase that line says now", async () => {
    expect(await orderLineOfChannel("org-first", "channel-org-first")).toEqual({ opening: `Zeytun Pharmaceuticals, satış şöbəsi, salam! ${QUESTION}` })
    db.settings["org-demo"] = { pharmacyPhoneOrders: { lineSpeech: { company: "Avromed", greeting: "", closing: "", manner: "", knowledge: "", rules: "" } } }
    expect(await orderLineOfChannel("org-demo", "channel-org-demo")).toEqual({ opening: `Avromed, satış şöbəsi, salam! ${QUESTION}` })
    db.settings["org-demo"] = { pharmacyPhoneOrders: { lineSpeech: { company: "Avromed", greeting: "Salam, buyurun!", closing: "", manner: "", knowledge: "", rules: "" } } }
    expect(await orderLineOfChannel("org-demo", "channel-org-demo")).toEqual({ opening: `Salam, buyurun! ${QUESTION}` })
  })

  it("is nobody else's: another channel, another organization, no line, or a read that failed", async () => {
    expect(await orderLineOfChannel("org-first", "another-channel")).toBeNull()
    expect(await orderLineOfChannel("org-other", "channel-org-first")).toBeNull()
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    db.fail = true
    expect(await orderLineOfChannel("org-first", "channel-org-first")).toBeNull()
    db.fail = false
    await rm(join(root, "inbound-grant.json"))
    expect(await orderLineOfChannel("org-first", "channel-org-first")).toBeNull()
  })
})
