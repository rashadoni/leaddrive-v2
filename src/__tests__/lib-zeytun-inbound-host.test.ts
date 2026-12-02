import { createHash } from "node:crypto"
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createInboundPilotHost } from "@/lib/voice-agent/pharmacy/zeytun-inbound-host"
import { type InboundPilotCall, type InboundPilotConfig } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { type ZeytunCallDatabase } from "@/lib/voice-agent/pharmacy/zeytun-call-loader"
import { ZeytunSnapshotStore } from "@/lib/voice-agent/pharmacy/zeytun-snapshot-store"
import { SalesHistoryStore } from "@/lib/voice-agent/pharmacy/zeytun-sales-history"
import { getRlsContext, runWithRlsBypass } from "@/lib/rls-context"
import { payload } from "./fixtures/zeytun-balances"
import { clientRow, clientsXml } from "./fixtures/zeytun-clients"

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "zeytun-inbound-host-")); roots.push(root)
  const configFile = join(root, "grant.json"), snapshotDirectory = join(root, "catalog")
  const bytes = Buffer.from(payload()), version = createHash("sha256").update(bytes).digest("hex")
  const config: InboundPilotConfig = {
    version: 1, enabled: true, purpose: "owner_inbound_preview", id: "aaaaaaaa-1111-4111-8111-111111111111",
    organizationId: "tenant-test", channelConfigId: "line-test", testPhoneE164: "+994500000001",
    issuedAt: "2026-10-22T12:00:00Z", expiresAt: "2026-10-22T12:20:00Z", approvalReference: "synthetic-approval",
    approvedSource: { organizationId: "inspection-test", scopeKey: "a".repeat(64), catalogVersion: version },
  }
  const call: InboundPilotCall = { id: "call-test", organizationId: config.organizationId, channelConfigId: config.channelConfigId,
    providerCallId: "bbbbbbbb-1111-4111-8111-111111111111", provider: "asterisk", direction: "inbound", callMode: "ai",
    status: "in-progress", wasAnswered: true, endedAt: null, startedAt: config.issuedAt,
    fromNumber: config.testPhoneE164, targetPhoneE164: config.testPhoneE164 }
  const state = { rows: [{ ...call, startedAt: new Date(call.startedAt) }] as unknown[],
    writes: [{ id: call.id }], queries: [] as { sql: string; values: unknown[]; rls: unknown }[] }
  const database: ZeytunCallDatabase = { async $transaction(read) {
    return read({ async $queryRaw<T>(parts: TemplateStringsArray, ...values: unknown[]) {
      const sql = parts.join("?"); state.queries.push({ sql, values, rls: getRlsContext() })
      return (sql.includes("WITH candidates") ? state.rows : sql.includes("UPDATE call_logs") ? (state.writes.length ? [{ id: values[1] }] : []) : []) as T
    } })
  } }
  const options = { configFile, snapshotDirectory, runtimeOrganizationId: config.organizationId, database }
  await writeFile(configFile, JSON.stringify(config), { mode: 0o600 })
  await new ZeytunSnapshotStore(snapshotDirectory, config.approvedSource.organizationId, config.approvedSource.scopeKey).save({
    payload: bytes, version, context: { organizationId: config.approvedSource.organizationId, observedAt: config.issuedAt, source: "live" },
  })
  return { root, configFile, config, call, state, options, host: createInboundPilotHost(options) }
}

describe("private inbound pilot host", () => {
  it("reads a private grant, permits explicit disabling and rejects public/symlink files", async () => {
    const f = await fixture()
    expect(await f.host.loadConfig()).toEqual(f.config)
    await chmod(f.configFile, 0o644)
    await expect(f.host.loadConfig()).rejects.toThrow()
    await chmod(f.configFile, 0o600)
    await writeFile(f.configFile, JSON.stringify({ enabled: false }))
    expect(await f.host.loadConfig()).toBeNull()
    const link = join(f.root, "link.json"); await symlink(f.configFile, link)
    await expect(createInboundPilotHost({ ...f.options, configFile: link }).loadConfig()).rejects.toThrow()
    expect(await createInboundPilotHost({ ...f.options, configFile: "" }).loadConfig()).toBeNull()
  })
  it("binds one grant to one call across host instances and persists the sales-analysis exclusion", async () => {
    const f = await fixture(), second = createInboundPilotHost(f.options)
    const other = { ...f.call, id: "other-call", providerCallId: "cccccccc-1111-4111-8111-111111111111" }
    const claims = await Promise.all([f.host.claim(f.config, f.call), second.claim(f.config, other)])
    expect(claims.filter(Boolean)).toHaveLength(1)
    const winner = claims[0] ? f.call : other
    expect(await second.isClaimed(f.config, winner)).toBe(true)
    expect(await second.claim(f.config, { ...f.call, id: "wrong-log" })).toBe(false)
    const writes = f.state.queries.filter(q => q.sql.includes("UPDATE call_logs"))
    expect(writes).toHaveLength(1)
    expect(writes[0].sql).toContain('"endedAt" IS NULL')
    expect(writes[0].sql).toContain("jsonb_build_object('pharmacyInboundPreview'")
    expect(writes[0].values).toContain(f.config.organizationId)
    expect(writes[0].values).not.toContain(f.config.testPhoneE164)
    const persisted = await readFile(join(f.root, `inbound-${f.config.id}.claim`), "utf8")
    expect(persisted).not.toContain(f.config.testPhoneE164)
  })
  it("on the line claims every call by itself and reads the newest snapshot", async () => {
    const f = await fixture()
    const line: InboundPilotConfig = { version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
      organizationId: f.config.organizationId, channelConfigId: f.config.channelConfigId, issuedAt: f.config.issuedAt,
      expiresAt: "2026-10-29T12:00:00Z", approvalReference: "owner", orderOrganizationId: "org-zeytun",
      approvedSource: { organizationId: f.config.approvedSource.organizationId, scopeKey: f.config.approvedSource.scopeKey } }
    const other = { ...f.call, id: "other-call", providerCallId: "cccccccc-1111-4111-8111-111111111111" }
    f.state.writes = [{ id: f.call.id }, { id: other.id }]
    expect(await Promise.all([f.host.claim(line, f.call), f.host.claim(line, other)])).toEqual([true, true])
    expect(await f.host.isClaimed(line, other)).toBe(true)
    await readFile(join(f.root, `line-${line.id}-${other.providerCallId}.claim`), "utf8")
    // No version in the grant: the snapshot on disk is taken as it is.
    const catalog = await f.host.loadCatalog(line)
    expect(catalog.version).toMatch(/^[a-f0-9]{64}$/)
  })
  // Owner 2026-11-28: «Smekta» heard as «Demək olar» — the line's own orders gave the recognizer a handful of hints.
  it("hints the recognizer with what 1C sold most, also before the line has any order of its own", async () => {
    const f = await fixture()
    const orders = { pharmacyPhoneOrderLine: { findMany: async () => [] } }
    const host = createInboundPilotHost({ ...f.options, orders: orders as never })
    const line: InboundPilotConfig = { version: 1, enabled: true, purpose: "zeytun_line", id: "eeeeeeee-1111-4111-8111-111111111111",
      organizationId: f.config.organizationId, channelConfigId: f.config.channelConfigId, issuedAt: f.config.issuedAt,
      expiresAt: "2026-10-29T12:00:00Z", approvalReference: "owner", orderOrganizationId: "org-zeytun",
      approvedSource: { organizationId: f.config.approvedSource.organizationId, scopeKey: f.config.approvedSource.scopeKey } }
    const pharmacy = "3ed36d74-0000-11e9-80cb-0894ef5e9ba2", sold = "05bf4b43-5c22-11e9-80c5-0894ef5e9ba2"
    // The nightly job writes under the 1C source's organization, not the order organization (prod, 2026-11-28).
    const store = new SalesHistoryStore(f.options.snapshotDirectory, line.approvedSource.organizationId)
    await new SalesHistoryStore(f.options.snapshotDirectory, "org-zeytun").saveIndex({})
    await store.save(pharmacy, new Map([["ZN1", { date: new Date().toISOString().slice(0, 10), products: [sold] }]]))
    await store.saveIndex({ [pharmacy]: { at: Date.now(), complete: true } })
    // The first call starts both readings in the background and waits for neither.
    expect(host.learnedNames!(line)).toBeNull()
    await vi.waitFor(() => expect(host.learnedNames!(line)?.ordered(5)).toEqual([sold]))
  })

  it("runs the line in the organization that holds its number, and the rehearsal only in the default one", async () => {
    const f = await fixture()
    // Owner, 2026-10-26: «переноси линию Зейтуна в его организацию».
    const line: InboundPilotConfig = { version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
      organizationId: "org-zeytun", channelConfigId: "channel-zeytun", issuedAt: f.config.issuedAt,
      expiresAt: "2026-10-29T12:00:00Z", approvalReference: "owner", orderOrganizationId: "org-zeytun",
      approvedSource: { organizationId: f.config.approvedSource.organizationId, scopeKey: f.config.approvedSource.scopeKey } }
    const call = { ...f.call, organizationId: "org-zeytun", channelConfigId: "channel-zeytun" }
    // Without a number of its own the other organization's grant reads and claims nothing.
    expect(await f.host.loadCall(line, call.providerCallId)).toBeNull()
    expect(await f.host.claim(line, call)).toBe(false)
    const asked: string[] = []
    const holdsLine = async (organizationId: string, channelConfigId: string) => {
      asked.push(`${organizationId}/${channelConfigId}`)
      return organizationId === "org-zeytun" && channelConfigId === "channel-zeytun"
    }
    const host = createInboundPilotHost({ ...f.options, holdsLine })
    f.state.rows = [{ ...call, startedAt: new Date(call.startedAt) }]
    expect(await host.loadCall(line, call.providerCallId)).toMatchObject({ organizationId: "org-zeytun", channelConfigId: "channel-zeytun" })
    // The call is read under its own organization's context, not the default one.
    expect(f.state.queries.at(-1)?.rls).toEqual({ orgId: "org-zeytun" })
    expect(await host.claim(line, call)).toBe(true)
    expect(asked).toContain("org-zeytun/channel-zeytun")
    // A number routed to another channel does not open this one.
    expect(await host.loadCall({ ...line, channelConfigId: "channel-other" }, call.providerCallId)).toBeNull()
    // The rehearsal never moves: another organization's rehearsal grant is refused even with a number.
    expect(await host.loadCall({ ...f.config, organizationId: "org-zeytun", channelConfigId: "channel-zeytun" }, call.providerCallId)).toBeNull()
  })
  it("finds the pharmacies 1C lists for the caller's number, and none from a stale or absent list", async () => {
    const f = await fixture()
    const pharmacySource = { organizationId: "clients-test", scopeKey: "c".repeat(64) }
    const line: InboundPilotConfig = { version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
      organizationId: f.config.organizationId, channelConfigId: f.config.channelConfigId, issuedAt: f.config.issuedAt,
      expiresAt: "2026-10-29T12:00:00Z", approvalReference: "owner", orderOrganizationId: "org-zeytun",
      approvedSource: { organizationId: f.config.approvedSource.organizationId, scopeKey: f.config.approvedSource.scopeKey }, pharmacySource }
    expect(await f.host.findPharmacies!(line, "+994500000001")).toEqual([])
    const xml = clientsXml([
      clientRow(),
      clientRow({ GUIDE: "55555555-6666-4777-8888-999999999999", Name: "Nur Aptek", Phone: "994500000002" }),
      clientRow({ GUIDE: "66666666-6666-4777-8888-999999999999", Name: "Səfa", Phone: "994500000002" }),
    ])
    await new ZeytunSnapshotStore(join(f.root, "catalog"), pharmacySource.organizationId, pharmacySource.scopeKey).save({
      payload: xml, version: createHash("sha256").update(xml).digest("hex"),
      context: { organizationId: pharmacySource.organizationId, observedAt: new Date().toISOString(), source: "live" } })
    const host = createInboundPilotHost(f.options)
    expect(await host.findPharmacies!(line, "+994500000001")).toEqual([
      { guid: "33333333-4444-4555-8666-777777777777", name: "Sınaq aptek", address: "Synthetic address" }])
    expect((await host.findPharmacies!(line, "+994500000002")).map((p) => p.name).sort()).toEqual(["Nur Aptek", "Səfa"])
    expect(await host.findPharmacies!(line, "+994500000009")).toEqual([])
    // The rehearsal grant has no pharmacy list.
    expect(await host.findPharmacies!(f.config, "+994500000001")).toEqual([])

    // Owner 2026-11-28: an operator's own number orders for the pilot pharmacies it is bound to,
    // in the file's order; a GUID the 1C list no longer has is left out.
    await writeFile(join(f.root, "zeytun-operator-phones.json"), JSON.stringify({ phones: {
      "+994500000007": ["66666666-6666-4777-8888-999999999999", "33333333-4444-4555-8666-777777777777", "77777777-6666-4777-8888-999999999999"],
    } }), { mode: 0o600 })
    const withOperator = createInboundPilotHost(f.options)
    expect((await withOperator.findPharmacies!(line, "+994500000007")).map((p) => p.name)).toEqual(["Səfa", "Sınaq aptek"])
    // Every other number is read from 1C as before.
    expect((await withOperator.findPharmacies!(line, "+994500000002")).map((p) => p.name).sort()).toEqual(["Nur Aptek", "Səfa"])
    // A file that is not the expected shape binds nothing.
    await writeFile(join(f.root, "zeytun-operator-phones.json"), JSON.stringify({ phones: { "+994500000007": ["not-a-guid"] } }), { mode: 0o600 })
    expect(await createInboundPilotHost(f.options).findPharmacies!(line, "+994500000007")).toEqual([])

    // Zeytun's «Aptek Metro» shops are not in 1C's list (2026-12-02): the private list beside the grant
    // adds them, so an operator's number bound to one names it.
    await writeFile(join(f.root, "zeytun-operator-phones.json"), JSON.stringify({ phones: {
      "+994500000008": ["aaaaaaaa-2222-4333-8444-555555555555"] } }), { mode: 0o600 })
    expect(await createInboundPilotHost(f.options).findPharmacies!(line, "+994500000008")).toEqual([])
    await writeFile(join(f.root, "zeytun-metro-shops.json"), JSON.stringify({ shops: [
      { guid: "AAAAAAAA-2222-4333-8444-555555555555", name: "Aptek Metro 28 May" }] }), { mode: 0o600 })
    const withMetro = createInboundPilotHost(f.options)
    expect(await withMetro.findPharmacies!(line, "+994500000008")).toEqual([
      { guid: "aaaaaaaa-2222-4333-8444-555555555555", name: "Aptek Metro 28 May", address: null }])
    expect((await withMetro.findPharmacies!(line, "+994500000002")).map((p) => p.name).sort()).toEqual(["Nur Aptek", "Səfa"])
    // An unreadable list leaves the line on 1C's own list.
    await writeFile(join(f.root, "zeytun-metro-shops.json"), "{not json", { mode: 0o600 })
    expect(await createInboundPilotHost(f.options).findPharmacies!(line, "+994500000008")).toEqual([])
    expect((await createInboundPilotHost(f.options).findPharmacies!(line, "+994500000001")).map((p) => p.name)).toEqual(["Sınaq aptek"])
  })
  it("reads only the snapshot header to learn whether it changed", async () => {
    const f = await fixture()
    const store = new ZeytunSnapshotStore(join(f.root, "catalog"), f.config.approvedSource.organizationId, f.config.approvedSource.scopeKey)
    expect(await store.peek()).toEqual({ version: (f.config as { approvedSource: { catalogVersion: string } }).approvedSource.catalogVersion,
      observedAt: f.config.issuedAt })
    expect(await new ZeytunSnapshotStore(join(f.root, "catalog"), f.config.approvedSource.organizationId, "b".repeat(64)).peek()).toBeNull()
  })
  it("refuses to open a session when the durable test marker cannot be written", async () => {
    const f = await fixture(); f.state.writes = []
    expect(await f.host.claim(f.config, f.call)).toBe(false)
  })
  it("queries the runtime tenant under RLS without loading CRM history", async () => {
    const f = await fixture()
    const actual = await runWithRlsBypass(() => f.host.loadCall(f.config, f.call.providerCallId))
    expect(actual).toEqual({ ...f.call, startedAt: new Date(f.call.startedAt).toISOString() })
    expect(f.state.queries.every(q => JSON.stringify(q.rls) === JSON.stringify({ orgId: f.config.organizationId }))).toBe(true)
    expect(f.state.queries[1].values).toEqual([f.config.organizationId, f.call.providerCallId, f.config.channelConfigId])
    expect(f.state.queries[1].sql).not.toMatch(/contacts|leads|companies|transcription|password/)
    f.state.queries = []
    expect(await f.host.loadCall({ ...f.config, organizationId: "wrong" }, f.call.providerCallId)).toBeNull()
    expect(f.state.queries).toHaveLength(0)
    f.state.rows = []
    expect(await f.host.loadCall(f.config, f.call.providerCallId)).toBeNull()
  })
  it("parses the pinned catalog once and does not reread a changed file during a call", async () => {
    const f = await fixture(), first = await f.host.loadCatalog(f.config)
    const snapshot = join(f.options.snapshotDirectory, `${f.config.approvedSource.scopeKey}.snapshot`)
    await writeFile(snapshot, "corrupt")
    expect(await f.host.loadCatalog(f.config)).toBe(first)
    expect(first.search({ text: "Тестмедин" }).candidateCount).toBe(1)
    await expect(createInboundPilotHost(f.options).loadCatalog(f.config)).rejects.toThrow()
  })
})
