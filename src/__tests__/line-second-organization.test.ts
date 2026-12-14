/**
 * A second organization's order line (owner, 2026-12-13: the demo organization
 * takes orders by phone too — «телефонию также настрой туда чтоб через звонки
 * принимали также в том тенанте»).
 *
 * The first line is a client's working line. What is asserted here is that it
 * is not touched: with no other line installed nothing reads a request or a
 * call, and with one installed only a call of that line's organization reaches
 * it. The demo catalog is made on a real private directory with the real
 * snapshot store and read back by the real feed.
 */
import { createHash } from "node:crypto"
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/api-auth", () => ({ getOrgModuleContext: vi.fn(async () => ({ plan: "enterprise", addons: [], modules: {} })) }))

import { DEMO_CATALOG_FILE, demoCatalogPayload, refreshDemoCatalogs } from "@/lib/voice-agent/pharmacy/line-demo-catalog"
import { ensureLineTemplates, lineHosts } from "@/lib/voice-agent/pharmacy/line-order-organizations"
import { ZeytunAvailableBalances } from "@/lib/voice-agent/pharmacy/zeytun-available-balances"
import { createLineRegistry, lineForStationRequest, stationTokenMatches } from "@/lib/voice-agent/pharmacy/zeytun-line-host"
import { ZeytunSnapshotStore } from "@/lib/voice-agent/pharmacy/zeytun-snapshot-store"
import { payload, row } from "./fixtures/zeytun-balances"

const TOKEN = "t".repeat(48)
const CALL = "bbbbbbbb-1111-4111-8111-111111111111"
const SOURCE = { organizationId: "inspection", scopeKey: "a".repeat(64) }
const DEMO = { organizationId: "org-demo", scopeKey: "d".repeat(64) }
const grant = (organizationId: string, approvedSource: { organizationId: string; scopeKey: string }) => ({
  version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
  organizationId, channelConfigId: `channel-${organizationId}`, issuedAt: "2026-12-01T00:00:00.000Z",
  approvalReference: "owner-2026-12-13", approvedSource, orderOrganizationId: organizationId,
})

let root: string, firstGrantFile: string
async function privateFile(path: string, value: unknown) {
  await writeFile(path, JSON.stringify(value), { mode: 0o600 })
  await chmod(path, 0o600)
}
async function lineFolder(name: string, files: Record<string, unknown>) {
  const folder = join(root, "lines", name)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await chmod(join(root, "lines"), 0o700)
  await chmod(folder, 0o700)
  for (const [file, value] of Object.entries(files)) await privateFile(join(folder, file), value)
  return folder
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "line-second-org-"))
  await chmod(root, 0o700)
  firstGrantFile = join(root, "inbound-grant.json")
  await privateFile(firstGrantFile, grant("org-first", SOURCE))
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

type FakeHost = { name: string; loadConfig: () => Promise<unknown> }
function registryOf(callOrganization = vi.fn<(callId: string) => Promise<string | null>>(async () => "org-demo"), clock = { now: 1_000_000 }) {
  const first: FakeHost = { name: "first", loadConfig: async () => JSON.parse(await readFile(firstGrantFile, "utf8")) }
  const hostOf = vi.fn((file: string): FakeHost => ({ name: file, loadConfig: async () => JSON.parse(await readFile(file, "utf8")) }))
  const registry = createLineRegistry({ firstGrantFile, first: () => first, hostOf, callOrganization, now: () => clock.now })
  return { registry, first, hostOf, callOrganization, clock }
}
const stationRequest = (body: unknown, token = TOKEN) => new Request("https://crm.test/api/internal/voice-agent/pharmacy-inbound", {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) })

describe("the installation's order lines", () => {
  it("is one line, with nothing read, until another line's folder is there", async () => {
    const { registry, first, hostOf, callOrganization } = registryOf()
    expect(await registry.extras()).toEqual([])
    expect(await registry.forCall(CALL)).toBe(first)
    expect(await registry.forOrganization("org-demo")).toBe(first)
    const request = stationRequest({ action: "session", callId: CALL })
    const clone = vi.spyOn(request, "clone")
    expect(await lineForStationRequest(registry, request, TOKEN, 4096)).toBe(first)
    // The request went on to the first line's handler unread, and no call was looked up.
    expect(clone).not.toHaveBeenCalled()
    expect(callOrganization).not.toHaveBeenCalled()
    expect(hostOf).not.toHaveBeenCalled()
  })

  it("gives a call to the line of its own organization, and every other call to the first line", async () => {
    const folder = await lineFolder("avromed", { "inbound-grant.json": grant("org-demo", DEMO) })
    // Not line folders: a name the installer would not write, and a stray file.
    await lineFolder("Not.A.Line", { "inbound-grant.json": grant("org-other", DEMO) })
    await privateFile(join(root, "lines", "notes.json"), {})
    const owners: Record<string, string | null> = { [CALL]: "org-demo", "cccccccc-1111-4111-8111-111111111111": "org-first",
      "eeeeeeee-1111-4111-8111-111111111111": null }
    const { registry, first, hostOf, callOrganization } = registryOf(vi.fn(async (callId: string) => owners[callId] ?? null))
    const extras = await registry.extras()
    expect(extras.map(host => host.name)).toEqual([join(folder, "inbound-grant.json")])
    expect(await registry.forCall(CALL)).toBe(extras[0])
    expect(await registry.forCall("cccccccc-1111-4111-8111-111111111111")).toBe(first)
    // A call nobody knows yet is the first line's, and is asked about again next time.
    expect(await registry.forCall("eeeeeeee-1111-4111-8111-111111111111")).toBe(first)
    owners["eeeeeeee-1111-4111-8111-111111111111"] = "org-demo"
    expect(await registry.forCall("eeeeeeee-1111-4111-8111-111111111111")).toBe(extras[0])
    // A known call is not looked up again; a line's host is made once.
    await registry.forCall(CALL)
    expect(callOrganization.mock.calls.filter(([callId]) => callId === CALL)).toHaveLength(1)
    expect(hostOf).toHaveBeenCalledTimes(1)
    // A line whose grant was removed or switched off names no organization: its calls are the first line's again.
    await privateFile(join(folder, "inbound-grant.json"), { ...grant("org-demo", DEMO), organizationId: "org-moved" })
    expect(await registry.forOrganization("org-demo")).toBe(first)
  })

  it("looks for other lines on disk no more than once a minute", async () => {
    const { registry, hostOf, clock } = registryOf()
    expect(await registry.extras()).toHaveLength(0)
    await lineFolder("avromed", { "inbound-grant.json": grant("org-demo", DEMO) })
    clock.now += 59_000
    expect(await registry.extras()).toHaveLength(0)
    clock.now += 2_000
    expect(await registry.extras()).toHaveLength(1)
    expect(hostOf).toHaveBeenCalledTimes(1)
  })

  it("reads only the station's own request to find the call, and leaves it whole for the handler", async () => {
    await lineFolder("avromed", { "inbound-grant.json": grant("org-demo", DEMO) })
    const { registry, first, callOrganization } = registryOf()
    const [demo] = await registry.extras()
    // Somebody else's request: not read, no call looked up, the first line refuses it as it always did.
    const stranger = stationRequest({ action: "session", callId: CALL }, "x".repeat(48))
    expect(stationTokenMatches(stranger, TOKEN)).toBe(false)
    expect(await lineForStationRequest(registry, stranger, TOKEN, 4096)).toBe(first)
    expect(callOrganization).not.toHaveBeenCalled()
    // The station's request for a call of the demo organization.
    const request = stationRequest({ action: "session", callId: CALL })
    expect(await lineForStationRequest(registry, request, TOKEN, 4096)).toBe(demo)
    expect(await request.json()).toEqual({ action: "session", callId: CALL })
    // No call id, a malformed one, a body over the limit: the first line's.
    for (const body of [{ action: "session" }, { action: "session", callId: "not-a-call" }, { action: "listen", callId: CALL, pad: "x".repeat(5000) }]) {
      expect(await lineForStationRequest(registry, stationRequest(body), TOKEN, 4096)).toBe(first)
    }
  })
})

describe("what is done for a line's orders", () => {
  it("is done for every line, the first one first", async () => {
    const folder = await lineFolder("avromed", { "inbound-grant.json": grant("org-demo", DEMO) })
    const { registry, first } = registryOf()
    const hosts = await lineHosts(registry as never) as unknown as FakeHost[]
    expect(hosts.map(host => host.name)).toEqual([first.name, join(folder, "inbound-grant.json")])
  })

  it("asks for the WhatsApp templates of each line's organization, and one's failure costs the others nothing", async () => {
    await lineFolder("avromed", { "inbound-grant.json": grant("org-demo", DEMO) })
    await lineFolder("broken", { "inbound-grant.json": { version: 1 } })
    // A second line saving orders to the same organization asks once.
    await lineFolder("twin", { "inbound-grant.json": { ...grant("org-twin", DEMO), orderOrganizationId: "org-demo" } })
    const { registry } = registryOf()
    const ensure = vi.fn(async (organizationId: string) => {
      if (organizationId === "org-first") throw new Error("Meta is down")
      return ["phone_order_received", "phone_order_new"]
    })
    expect(await ensureLineTemplates(registry as never, ensure)).toEqual([{ organizationId: "org-first", templates: 0 }, { organizationId: "org-demo", templates: 2 }])
    expect(ensure.mock.calls).toEqual([["org-first"], ["org-demo"]])
  })
})

describe("a demo line's catalog", () => {
  const products = [
    { ...row(), Номенклатура: { ...row().Номенклатура, Guid: "11111111-2222-4333-8444-555555555555", Наименование: "Тестмедин 500 мг №20", Номер: "SN-TEST-001" } },
    { ...row(), Номенклатура: { ...row().Номенклатура, Guid: "22222222-2222-4333-8444-555555555555", Наименование: "Пробафен 200 мг №10", Номер: "SN-TEST-002" },
      Количество: 40, Цена: 7.5 },
  ]
  let cache: string
  async function sourceSnapshot(observedAt: string, rows: unknown[] = products) {
    const bytes = Buffer.from(payload(rows))
    await new ZeytunSnapshotStore(cache, SOURCE.organizationId, SOURCE.scopeKey).save({ payload: bytes,
      version: createHash("sha256").update(bytes).digest("hex"), context: { organizationId: SOURCE.organizationId, observedAt, source: "live" } })
    return readFile(join(cache, `${SOURCE.scopeKey}.snapshot`))
  }
  const demoStore = () => new ZeytunSnapshotStore(cache, DEMO.organizationId, DEMO.scopeKey)
  const goodsOf = (bytes: Uint8Array) => (JSON.parse(Buffer.from(bytes).toString("utf8")) as
    { data: { goods: Array<{ Номенклатура: { Guid: string; Наименование: string }; Цена: number; Количество: number }> } }).data.goods
  beforeEach(() => { cache = join(root, "cache") })

  it("is the source's products with other prices and stock, saved as the line's own snapshot", async () => {
    const before = await sourceSnapshot("2026-12-13T08:00:00.000Z")
    await lineFolder("avromed", { "inbound-grant.json": grant("org-demo", DEMO), [DEMO_CATALOG_FILE]: { version: 1, source: SOURCE } })
    const at = Date.parse("2026-12-13T08:30:00.000Z")
    expect(await refreshDemoCatalogs({ grantFile: firstGrantFile, cacheDir: cache }, () => at)).toEqual([{ line: "avromed", outcome: "made" }])
    const made = await demoStore().load()
    expect(made?.context).toEqual({ organizationId: "org-demo", observedAt: "2026-12-13T08:30:00.000Z", source: "live" })
    // The same products by the same names; no price and no stock figure of the source.
    const goods = goodsOf(made!.payload)
    expect(goods.map(item => item.Номенклатура.Наименование)).toEqual(products.map(item => item.Номенклатура.Наименование))
    goods.forEach((item, index) => {
      expect(item.Цена).not.toBe(products[index].Цена)
      expect(item.Цена).toBeGreaterThanOrEqual(Math.floor(products[index].Цена * 80) / 100)
      expect(item.Цена).toBeLessThanOrEqual(Math.ceil(products[index].Цена * 130) / 100)
      expect(Number(item.Цена.toFixed(2))).toBe(item.Цена)
      expect(Number.isInteger(item.Количество) && item.Количество >= 5 && item.Количество <= 94).toBe(true)
    })
    // The line's own feed reads it and finds the product by its name.
    const feed = await ZeytunAvailableBalances.build(made!.payload, made!.context)
    expect(feed.search("org-demo", { text: "Пробафен" })).toMatchObject({ candidateCount: 1 })
    // The source's file is byte for byte what it was.
    expect((await readFile(join(cache, `${SOURCE.scopeKey}.snapshot`))).equals(before)).toBe(true)
  })

  it("carries none of the real client's batches, and stays readable when 1C writes a row per batch (2026-12-14)", async () => {
    const batch = (quantity: number) => ({ ...products[0], Количество: quantity, Номенклатура: { ...products[0].Номенклатура,
      МассивСроков: [{ Количество: 1, СрокГодности: "2028-02-01T00:00:00" }, { Количество: 4386, СрокГодности: "2029-02-01T00:00:00" }] } })
    const made = demoCatalogPayload(Buffer.from(payload([batch(1), batch(100)])), "org-demo")
    expect(made.toString("utf8")).not.toMatch(/МассивСроков|4386/)
    const feed = await ZeytunAvailableBalances.build(made, { organizationId: "org-demo", observedAt: "2026-12-14T08:00:00Z", source: "live" })
    expect(feed.summary("org-demo")).toMatchObject({ itemCount: 1, leftOutRowCount: 0 })
  })

  it("is made again only when the source was observed anew or the demo one is getting old", async () => {
    await sourceSnapshot("2026-12-13T08:00:00.000Z")
    await lineFolder("avromed", { "inbound-grant.json": grant("org-demo", DEMO), [DEMO_CATALOG_FILE]: { version: 1, source: SOURCE } })
    const env = { grantFile: firstGrantFile, cacheDir: cache }
    const tick = async (time: string) => (await refreshDemoCatalogs(env, () => Date.parse(time)))[0].outcome
    expect(await tick("2026-12-13T08:30:00.000Z")).toBe("made")
    const first = await demoStore().load()
    expect(await tick("2026-12-13T09:00:00.000Z")).toBe("fresh")
    expect((await demoStore().peek())?.observedAt).toBe("2026-12-13T08:30:00.000Z")
    // 1C answered again: the same products cost what they cost an hour ago.
    await sourceSnapshot("2026-12-13T09:20:00.000Z")
    expect(await tick("2026-12-13T09:30:00.000Z")).toBe("made")
    const second = await demoStore().load()
    expect(second?.version).toBe(first?.version)
    expect(second?.context.observedAt).toBe("2026-12-13T09:30:00.000Z")
    // The source standing still for hours: the demo line must not run out of its day.
    expect(await tick("2026-12-13T14:00:00.000Z")).toBe("fresh")
    expect(await tick("2026-12-13T15:31:00.000Z")).toBe("made")
    // Another organization's demo would price the same product differently.
    expect(goodsOf(demoCatalogPayload(Buffer.from(payload(products)), "org-other"))[1].Цена).not.toBe(goodsOf(second!.payload)[1].Цена)
  })

  it("never writes over the catalog it was made from, and says what is missing", async () => {
    const before = await sourceSnapshot("2026-12-13T08:00:00.000Z")
    const env = { grantFile: firstGrantFile, cacheDir: cache }
    // The demo line's grant names the source's own scope: refused, nothing written.
    await lineFolder("same-scope", { "inbound-grant.json": grant("org-demo", { organizationId: "org-demo", scopeKey: SOURCE.scopeKey }),
      [DEMO_CATALOG_FILE]: { version: 1, source: SOURCE } })
    // …or the source's own organization.
    await lineFolder("same-org", { "inbound-grant.json": grant("org-demo", { organizationId: SOURCE.organizationId, scopeKey: DEMO.scopeKey }),
      [DEMO_CATALOG_FILE]: { version: 1, source: SOURCE } })
    // A source nobody saved; a folder without a grant; a line that is no demo line.
    await lineFolder("no-source", { "inbound-grant.json": grant("org-demo", DEMO), [DEMO_CATALOG_FILE]: { version: 1, source: { organizationId: "nobody", scopeKey: "b".repeat(64) } } })
    await lineFolder("no-grant", { [DEMO_CATALOG_FILE]: { version: 1, source: SOURCE } })
    await lineFolder("real-line", { "inbound-grant.json": grant("org-real", { organizationId: "org-real", scopeKey: "c".repeat(64) }) })
    expect(await refreshDemoCatalogs(env, () => Date.parse("2026-12-13T08:30:00.000Z"))).toEqual([
      { line: "no-grant", outcome: "not_configured" }, { line: "no-source", outcome: "no_source" },
      { line: "same-org", outcome: "invalid_configuration" }, { line: "same-scope", outcome: "invalid_configuration" },
    ])
    expect((await readFile(join(cache, `${SOURCE.scopeKey}.snapshot`))).equals(before)).toBe(true)
    expect(await demoStore().peek()).toBeNull()
    // No other line installed, or no cache: nothing to do.
    expect(await refreshDemoCatalogs({ grantFile: join(root, "elsewhere", "inbound-grant.json"), cacheDir: cache })).toEqual([])
    expect(await refreshDemoCatalogs({ grantFile: firstGrantFile })).toEqual([])
  })
})
