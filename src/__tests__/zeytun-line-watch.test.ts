import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { describe, expect, it, vi } from "vitest"

import { createLineHealthCheck, type InboundPilotCatalog } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { loadStationReport, recordStationHeartbeat, stationState } from "@/lib/voice-agent/pharmacy/station-heartbeat"
import * as watch from "../../scripts/zeytun-line/watch.mjs"

// Owner, 2026-10-28: «сторож линии с сообщением в Telegram».
const now = Date.parse("2026-10-29T08:00:00Z")
const line = {
  version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
  organizationId: "tenant-test", channelConfigId: "line-test", issuedAt: new Date(now - 60_000).toISOString(),
  approvalReference: "owner-2026-10-24", approvedSource: { organizationId: "inspection-test", scopeKey: "a".repeat(64) },
  orderOrganizationId: "org-zeytun",
}
function dependencies(overrides: { catalogAgeMs?: number; unchangedSince?: string | null; config?: unknown; call?: () => Promise<unknown> } = {}) {
  const state = { now }
  const catalog = { organizationId: "inspection-test", scopeKey: "a".repeat(64), version: "e".repeat(64),
    observedAt: new Date(now - (overrides.catalogAgeMs ?? 60_000)).toISOString(), source: "live",
    unchangedSince: overrides.unchangedSince } as InboundPilotCatalog
  return {
    state,
    loadConfig: vi.fn(async () => ("config" in overrides ? overrides.config : structuredClone(line))),
    loadCatalog: vi.fn(async () => catalog),
    loadCall: vi.fn(async (_config: unknown, _callId: string): Promise<unknown> => (overrides.call ? overrides.call() : null)),
    clock: () => state.now,
  }
}

describe("whether the line would take a call now", () => {
  it("is ready with an active grant, a fresh live catalog and a database that answers", async () => {
    const d = dependencies()
    expect(await createLineHealthCheck(d)()).toEqual({ ok: true, checks: { grant: true, catalog: true, database: true }, station: null, stock: "ok" })
    // The call lookup ran with a call id nobody has.
    expect(d.loadCall.mock.calls[0]?.[1]).toMatch(/^[0-9a-f-]{36}$/)
  })

  it("names what is missing: no grant, a stale catalog, a database that fails", async () => {
    expect(await createLineHealthCheck(dependencies({ config: null }))()).toEqual({ ok: false, checks: { grant: false, catalog: false, database: false }, station: null, stock: null })
    expect((await createLineHealthCheck(dependencies({ catalogAgeMs: 25 * 3600_000 }))()).checks).toEqual({ grant: true, catalog: false, database: true })
    expect((await createLineHealthCheck(dependencies({ call: async () => { throw new Error("db") } }))()).checks)
      .toEqual({ grant: true, catalog: true, database: false })
    // The rehearsal grant is not the line.
    const rehearsal = { ...line, purpose: "owner_inbound_preview", testPhoneE164: "+994500000001", expiresAt: new Date(now + 600_000).toISOString(),
      approvedSource: { ...line.approvedSource, catalogVersion: "e".repeat(64) } }
    expect((await createLineHealthCheck(dependencies({ config: rehearsal }))()).ok).toBe(false)
  })

  // 2026-12-14: 1C answered 5 products of 8 978, then nothing; the line must say so before its copy is a day old.
  it("takes calls on a catalog 1C has not renewed for hours, and says it is late", async () => {
    expect(await createLineHealthCheck(dependencies({ catalogAgeMs: 3.5 * 3600_000 }))()).toMatchObject({ ok: true, stock: "ok" })
    const late = await createLineHealthCheck(dependencies({ catalogAgeMs: 5 * 3600_000 }))()
    expect(late).toMatchObject({ ok: true, stock: "late" })
    const told = (body: unknown) => watch.evaluate({ status: 200, body, ms: 100 }).map((p: { id: string; severity: string }) => [p.id, p.severity])
    expect(told({ ...late, proc: "line" })).toEqual([["catalog-late", "warning"]])
    // A copy over a day old is one message, the critical one; a release without the field says nothing.
    const refused = await createLineHealthCheck(dependencies({ catalogAgeMs: 25 * 3600_000 }))()
    expect(watch.evaluate({ status: 503, body: { ...refused, proc: "line" }, ms: 100 }).map((p: { id: string }) => p.id)).toEqual(["line-not-ready"])
    expect(told({ ok: true, checks: { grant: true, catalog: true, database: true }, proc: "line" })).toEqual([])
  })

  // 2026-12-09…14: one and the same list for 130 hours, every read a success.
  it("says the catalog is frozen when 1C repeats one list for over a day, not over a weekend night", async () => {
    const since = (hours: number) => new Date(now - hours * 3600_000).toISOString()
    for (const unchangedSince of [undefined, null, since(13)]) {
      expect((await createLineHealthCheck(dependencies({ unchangedSince }))()).stock).toBe("ok")
    }
    const frozen = await createLineHealthCheck(dependencies({ unchangedSince: since(25) }))()
    expect(frozen).toMatchObject({ ok: true, stock: "frozen" })
    expect(watch.evaluate({ status: 200, body: { ...frozen, proc: "line" }, ms: 100 }).map((p: { id: string; severity: string }) => [p.id, p.severity]))
      .toEqual([["catalog-frozen", "warning"]])
  })

  it("asks at most once in ten seconds, whoever asks", async () => {
    const d = dependencies()
    const check = createLineHealthCheck(d)
    await Promise.all([check(), check(), check()])
    d.state.now += 9_000
    await check()
    expect(d.loadConfig).toHaveBeenCalledTimes(1)
    d.state.now += 1_000
    await check()
    expect(d.loadConfig).toHaveBeenCalledTimes(2)
  })

  it("is reachable without a session and sends only the three answers", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/internal/voice-agent/line-health/route.ts"), "utf8")
    expect(route).toContain("{ ...health, proc: processRole() }")
    expect(readFileSync(join(process.cwd(), "src/proxy.ts"), "utf8")).toContain('"/api/internal/voice-agent/line-health"')
  })
})

// Owner, 2026-10-29: the watch could not see the station behind Fanum's VPN.
describe("the station's once-a-minute report", () => {
  it("is kept next to the grant, readable only by the app, and read back as one word", async () => {
    const dir = mkdtempSync(join(tmpdir(), "station-heartbeat-"))
    chmodSync(dir, 0o700)
    const grant = join(dir, "inbound-grant.json")
    try {
      expect(await loadStationReport(grant)).toBeNull()
      await recordStationHeartbeat({ trunkRegistered: true, voiceActive: true }, new Date(now), grant)
      const report = await loadStationReport(grant)
      expect(report).toEqual({ trunkRegistered: true, voiceActive: true, at: new Date(now).toISOString() })
      expect(stationState(report, now + 60_000)).toBe("ok")
      expect(stationState(report, now + 3 * 60_000 + 1)).toBe("silent")
      await recordStationHeartbeat({ trunkRegistered: false, voiceActive: true }, new Date(now), grant)
      expect(stationState(await loadStationReport(grant), now)).toBe("trunk_down")
      await recordStationHeartbeat({ trunkRegistered: true, voiceActive: false }, new Date(now), grant)
      expect(stationState(await loadStationReport(grant), now)).toBe("voice_down")
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it("reaches the line health answer; a report that cannot be read is a silent station", async () => {
    const d = dependencies()
    const report = { trunkRegistered: false, voiceActive: true, at: new Date(now).toISOString() }
    expect((await createLineHealthCheck({ ...d, loadStation: async () => report })()).station).toBe("trunk_down")
    expect((await createLineHealthCheck({ ...d, loadStation: async () => { throw new Error("perm") } })()).station).toBe("silent")
  })

  it("is a station route: timed, reachable without a session, same token", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/internal/asterisk/station-heartbeat/route.ts"), "utf8")
    expect(route).toContain('withStationTiming("station-heartbeat"')
    expect(route).toContain("FANUM_VOICE_RUNTIME_TOKEN")
    expect(readFileSync(join(process.cwd(), "src/proxy.ts"), "utf8")).toContain('"/api/internal/asterisk/station-heartbeat"')
  })
})

describe("the line watch", () => {
  const ready = { status: 200, body: { ok: true, checks: { grant: true, catalog: true, database: true }, proc: "line" }, ms: 120 }

  it("sees nothing on a ready line", () => {
    expect(watch.evaluate(ready)).toEqual([])
  })

  it("tells an unreachable line, a line that would refuse a call, the web fallback and slowness apart", () => {
    expect(watch.evaluate({ error: "ECONNREFUSED" }).map((p: { id: string }) => p.id)).toEqual(["line-unreachable"])
    // A Cloudflare page is not the CRM's answer.
    expect(watch.evaluate({ status: 502, body: null, ms: 40 }).map((p: { id: string }) => p.id)).toEqual(["line-unreachable"])
    const refused = watch.evaluate({ ...ready, status: 503, body: { ok: false, checks: { grant: true, catalog: false, database: true }, proc: "line" } })
    expect(refused).toHaveLength(1)
    expect(refused[0]).toMatchObject({ id: "line-not-ready", severity: "critical" })
    expect(refused[0].detail).toContain("каталог Зейтуна")
    expect(refused[0].detail).not.toContain("база")
    expect(watch.evaluate({ ...ready, body: { ...ready.body, proc: "web" } }).map((p: { id: string }) => p.id)).toEqual(["line-on-web"])
    expect(watch.evaluate({ ...ready, ms: 3500 }).map((p: { id: string; severity: string }) => [p.id, p.severity])).toEqual([["line-slow", "warning"]])
  })

  it("tells a problem after two passes, reminds hourly while the line is down, and tells its end after two clean passes", () => {
    const down = watch.evaluate({ error: "ECONNREFUSED" })
    let state: { incidents?: Record<string, unknown> } = {}
    const pass = (problems: unknown[], at: number) => {
      const next = watch.step(state, problems, at)
      const out = watch.messages(next)
      for (const message of out) watch.applySent(next.incidents, message, at)
      state = { incidents: next.incidents }
      return out.map((m: { kind: string; title: string }) => [m.kind, m.title])
    }
    expect(pass(down, now)).toEqual([])
    expect(pass(down, now + 60_000)).toEqual([["raise", "❗ Линия Зейтуна не отвечает станции"]])
    expect(pass(down, now + 120_000)).toEqual([])
    expect(pass(down, now + 60_000 + 3600_000)).toEqual([["remind", "⏰ Линия Зейтуна: всё ещё не исправлено"]])
    expect(pass([], now + 3720_000)).toEqual([])
    expect(pass([], now + 3780_000)).toEqual([["clear", "✅ Линия Зейтуна: снова в порядке"]])
    expect(state.incidents).toEqual({})
    // A single bad pass is never told.
    expect(pass(down, now + 4000_000)).toEqual([])
    expect(pass([], now + 4060_000)).toEqual([])
    expect(state.incidents).toEqual({})
  })

  it("alarms on a silent station, a lost trunk or a stopped voice program, and not before the first report", () => {
    for (const [station, id] of [["silent", "station-silent"], ["trunk_down", "station-trunk"], ["voice_down", "station-voice"]]) {
      expect(watch.evaluate({ ...ready, body: { ...ready.body, station } }).map((p: { id: string; severity: string }) => [p.id, p.severity]))
        .toEqual([[id, "critical"]])
    }
    expect(watch.evaluate({ ...ready, body: { ...ready.body, station: null } })).toEqual([])
    expect(watch.evaluate({ ...ready, body: { ...ready.body, station: "ok" } })).toEqual([])
  })

  it("the backup stands by while the workstation's heartbeat is fresh, and says so when it is not", () => {
    expect(watch.primarySilence(now - 11 * 60_000, now)).toBeNull()
    expect(watch.primarySilence(now - 13 * 60_000, now)).toMatchObject({ id: "primary-watch-silent", severity: "critical" })
    expect(watch.primarySilence(Number.NaN, now)?.detail).toContain("с момента установки")
    expect(watch.BACKUP_PREFIX).toBe("[запасной сторож] ")
  })

  it("asks the line by the station's road, and reads a timeout as no answer", async () => {
    expect(watch.HEALTH_URL).toBe("https://app.leaddrivecrm.org/api/internal/voice-agent/line-health")
    const fetchOk = vi.fn(async () => new Response(JSON.stringify(ready.body), { status: 200 }))
    expect(await watch.ask("https://x.test", fetchOk, () => 0)).toEqual({ status: 200, body: ready.body, ms: 0 })
    const timeout = vi.fn(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }) })
    expect(await watch.ask("https://x.test", timeout)).toEqual({ error: "нет ответа за 10 с" })
  })

  it("finds the backup host in the operator inventory, and stays quiet about it when it cannot", () => {
    const dir = mkdtempSync(join(tmpdir(), "ld-line-watch-inv-"))
    try {
      const inventory = join(dir, "inventory.json")
      const write = (value: unknown) => writeFileSync(inventory, typeof value === "string" ? value : JSON.stringify(value))
      write({ hosts: { "kafka-p-broker-gra": { publicAddress: "198.51.100.7" }, "kafka-p-ctrl-gra": { publicAddress: "203.0.113.9" } } })
      expect(watch.backupWatchAddress(inventory)).toBe("198.51.100.7")
      // Every way the inventory can fail ends the same: no heartbeat, and the
      // line is still watched. The backup then calls this watch silent, which
      // is the truth — a watch that cannot reach its backup is half blind.
      expect(watch.backupWatchAddress(join(dir, "gone.json"))).toBeNull()
      write({ hosts: { "kafka-p-ctrl-gra": { publicAddress: "203.0.113.9" } } })
      expect(watch.backupWatchAddress(inventory)).toBeNull()
      write({ hosts: { "kafka-p-broker-gra": {} } })
      expect(watch.backupWatchAddress(inventory)).toBeNull()
      write("{ half written")
      expect(watch.backupWatchAddress(inventory)).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("leaves the heartbeat with the forced command alone, host key pinned", () => {
    const args = watch.heartbeatArgs("198.51.100.7", { key: "/k/id", knownHosts: "/k/known_hosts" })
    // The host answers nothing else, so the command is the whole payload.
    expect(args.at(-1)).toBe("heartbeat")
    expect(args.at(-2)).toBe("root@198.51.100.7")
    expect(args).toContain("StrictHostKeyChecking=yes")
    expect(args).toContain("UserKnownHostsFile=/k/known_hosts")
    expect(args).toContain("BatchMode=yes")
    // The name lives here, the address in the inventory: this repository is
    // public and must not learn where the host is.
    expect(watch.BACKUP_WATCH_HOST).toBe("kafka-p-broker-gra")
    expect(readFileSync(join(process.cwd(), "scripts/zeytun-line/watch.mjs"), "utf8")).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/)
  })

  it("runs every minute and tells its own failure", () => {
    const timer = readFileSync(join(process.cwd(), "ops/zeytun-line/watch/ld-line-watch.timer"), "utf8")
    expect(timer).toContain("OnCalendar=*-*-* *:*:20")
    expect(readFileSync(join(process.cwd(), "ops/zeytun-line/watch/ld-line-watch.service"), "utf8")).toContain("OnFailure=ld-line-watch-failed.service")
  })
})

describe("the watch as systemd runs it: no HOME (backup host, 2026-12-21)", () => {
  it("starts and tells the owner it failed, without HOME in its environment", () => {
    const dir = mkdtempSync(join(tmpdir(), "line-watch-home-"))
    try {
      const told = join(dir, "told.txt")
      const notify = join(dir, "notify.sh")
      writeFileSync(notify, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${told}'\n`)
      chmodSync(notify, 0o755)
      const env = { PATH: process.env.PATH ?? "", LD_LINE_WATCH_ROLE: "backup", LD_LINE_WATCH_STATE: join(dir, "state"),
        LD_LINE_WATCH_NOTIFY: notify, LD_LINE_WATCH_HEARTBEAT: join(dir, "heartbeat") }
      execFileSync(process.execPath, [join(process.cwd(), "scripts/zeytun-line/watch.mjs"), "--notify-failure"], { env, timeout: 20_000 })
      expect(readFileSync(told, "utf8")).toContain("Сторож линии Зейтуна сам сломался")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
