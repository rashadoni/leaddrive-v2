import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import { createInboundPilotHandler, FINAL_READ_WAIT_MS, type InboundPilotCatalog, type InboundPilotDependencies } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { createLiveOrderReader, LIVE_READER_FORGET_MS, READ_EVERY_MS, type LiveReading } from "@/lib/voice-agent/pharmacy/zeytun-live-reader"
import { TRANSCRIPT_LINE_MARK } from "@/lib/voice-agent/pharmacy/zeytun-transcript-recovery"

// Plan task 17, step 2 (owner 2026-12-07, «Да, начни»): the second reader keeps the order while the call goes on.

const item = (n: number, name: string) => ({ externalId: `cccccccc-${String(n).padStart(4, "0")}-4111-8111-111111111111`, itemCode: `I${n}`, name, nameAz: null })
const ADEFA = item(1, "Адефа 10 мг № 30"), NOSPA = item(2, "Но-шпа 40 мг № 24"), KREON = item(3, "Креон 10000 № 20")
const SYRUP = item(4, "Нурофен 100 мг/5 мл 150 мл (Суспензия)"), TABLETS = item(5, "Нурофен 200 мг № 10 (Таблетки)")
const search = (text: string) => /^adefa/i.test(text) ? [ADEFA] : /^no.?[sş]pa/i.test(text) ? [NOSPA] : /^kreon/i.test(text) ? [KREON]
  : /^nurofen/i.test(text) ? [SYRUP, TABLETS] : []

/** The text model as the reader asks it: the lines first, then which candidate; answers in that order. */
function model(answers: (string | null | Promise<string | null>)[]) {
  const asked: string[] = []
  const generate = vi.fn(async (request: { contents: unknown }) => {
    asked.push(JSON.stringify(request.contents))
    return await (answers[asked.length - 1] ?? null)
  })
  return { asked, generate }
}
const LINES = (...lines: [string, number][]) => JSON.stringify({ lines: lines.map(([name, quantity]) => ({ name, quantity, unit: "qutu" })) })
const CHOICES = (...choices: number[]) => JSON.stringify({ choices: choices.map((candidate, i) => ({ line: i + 1, candidate })) })
const reading = (generate: LiveReading["generate"]): LiveReading => ({ generate, search: (name) => search(name) })

describe("the live order reader", () => {
  it("reads the newest conversation behind the call, one reading at a time, and keeps the latest lines", async () => {
    let release: (value: string) => void = () => undefined
    const slow = new Promise<string>((resolve) => { release = resolve })
    const { asked, generate } = model([slow, CHOICES(1), LINES(["Adefa", 5], ["Noşpa", 2]), CHOICES(1, 1)])
    const reader = createLiveOrderReader({ readEveryMs: 0 })
    expect(reader.heard("c1", 1, "Müştəri: Adefa beş qutu", reading(generate))).toBe(true)
    // Two more answers while the first reading runs: the newest one is read next, the middle one never.
    expect(reader.heard("c1", 2, "Müştəri: Adefa beş qutu\nAI operator: Adefa, 5 qutu", reading(generate))).toBe(true)
    expect(reader.heard("c1", 3, "Müştəri: Adefa beş qutu\nMüştəri: Noşpa iki qutu", reading(generate))).toBe(true)
    // An older conversation than the one held, or an empty one, is not taken.
    expect(reader.heard("c1", 2, "Müştəri: köhnə", reading(generate))).toBe(false)
    expect(reader.heard("c2", 1, "   ", reading(generate))).toBe(false)
    expect(await reader.lines("c1", 0)).toBeNull()
    release(LINES(["Adefa", 5]))
    await vi.waitFor(() => expect(asked).toHaveLength(4))
    expect(await reader.lines("c1", 1000)).toEqual([
      { name: "Adefa", quantity: 5, unit: "qutu", externalId: ADEFA.externalId },
      { name: "Noşpa", quantity: 2, unit: "qutu", externalId: NOSPA.externalId }])
    expect(asked[2]).toContain("Noşpa iki qutu")
    expect(asked.join()).not.toContain("AI operator: Adefa, 5 qutu")
    expect(await reader.lines("unknown", 1000)).toBeNull()
  })

  it("chooses first among what the assistant looked up, and keeps what it had when a reading has no answer", async () => {
    const { asked, generate } = model([LINES(["Kreon", 3]), CHOICES(1), null])
    const reader = createLiveOrderReader({ readEveryMs: 0 })
    reader.lookedUp("c1", "Kreon 10000", [KREON, item(9, "Креон 25000 № 20")])
    reader.lookedUp("c1", "  ", [ADEFA])
    reader.heard("c1", 1, "Müştəri: Kreon üç qutu", reading(generate))
    await vi.waitFor(async () => expect(await reader.lines("c1", 0)).toHaveLength(1))
    expect(asked[1]).toContain("Креон 25000")
    reader.heard("c1", 2, "Müştəri: Kreon üç qutu\nMüştəri: ...", reading(generate))
    await vi.waitFor(() => expect(asked).toHaveLength(3))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(await reader.lines("c1", 0)).toEqual([{ name: "Kreon", quantity: 3, unit: "qutu", externalId: KREON.externalId }])
  })

  it("starts a reading at most every READ_EVERY_MS, and then reads the newest conversation", async () => {
    // Owner 2026-12-20, «начни все»: a reading after every answer read the whole conversation each time.
    expect(READ_EVERY_MS).toBe(40_000)
    const { asked, generate } = model([LINES(["Adefa", 5]), CHOICES(1), LINES(["Adefa", 5], ["Noşpa", 2]), CHOICES(1, 1)])
    const reader = createLiveOrderReader({ readEveryMs: 300 })
    reader.heard("c1", 1, "Müştəri: Adefa beş qutu", reading(generate))
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    // Three answers within the gap: none is read at once, the newest is read when it has passed.
    reader.heard("c1", 2, "Müştəri: Adefa beş qutu\nAI operator: 5 qutu", reading(generate))
    reader.heard("c1", 3, "Müştəri: Adefa beş qutu\nMüştəri: Noşpa", reading(generate))
    reader.heard("c1", 4, "Müştəri: Adefa beş qutu\nMüştəri: Noşpa iki qutu", reading(generate))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(asked).toHaveLength(2)
    await vi.waitFor(() => expect(asked).toHaveLength(4))
    expect(asked[2]).toContain("Noşpa iki qutu")
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(asked).toHaveLength(4)
    expect(await reader.lines("c1", 0)).toHaveLength(2)
  })

  it("waits for a reading that runs only as long as it is told, and forgets a call no one has heard of for long", async () => {
    let clock = 0
    const never = new Promise<string | null>(() => undefined)
    const { generate } = model([never])
    const reader = createLiveOrderReader({ clock: () => clock })
    reader.heard("c1", 1, "Müştəri: Adefa beş qutu", reading(generate))
    const started = Date.now()
    expect(await reader.lines("c1", 50)).toBeNull()
    expect(Date.now() - started).toBeLessThan(1000)
    const quick = model([LINES(["Adefa", 5]), CHOICES(1)])
    reader.heard("c2", 1, "Müştəri: Adefa beş qutu", reading(quick.generate))
    await vi.waitFor(async () => expect(await reader.lines("c2", 0)).toHaveLength(1))
    clock = LIVE_READER_FORGET_MS + 1
    reader.heard("c3", 1, "Müştəri: Noşpa", reading(quick.generate))
    expect(await reader.lines("c2", 0)).toBeNull()
  })
})

// ---- The line's route with the reader ----

const now = Date.parse("2026-12-07T12:00:00Z"), token = "t".repeat(48)
const callId = "bbbbbbbb-1111-4111-8111-111111111111"
const line = {
  version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
  organizationId: "tenant-test", channelConfigId: "line-test",
  issuedAt: new Date(now - 60_000).toISOString(), approvalReference: "owner",
  approvedSource: { organizationId: "inspection-test", scopeKey: "a".repeat(64) }, orderOrganizationId: "org-zeytun",
}
const liveCall = {
  id: "call-test", organizationId: line.organizationId, channelConfigId: line.channelConfigId, providerCallId: callId,
  provider: "asterisk", direction: "inbound", callMode: "ai", status: "in-progress", wasAnswered: true, endedAt: null as string | null,
  startedAt: new Date(now).toISOString(), fromNumber: "+994552223344", targetPhoneE164: "+994552223344",
}

function routeFixture(options: { answers?: (string | null)[]; reader?: boolean } = {}) {
  const catalog: InboundPilotCatalog = {
    organizationId: line.approvedSource.organizationId, scopeKey: line.approvedSource.scopeKey, version: "e".repeat(64),
    observedAt: new Date(now).toISOString(), source: "live",
    search: vi.fn((query: { text?: string; externalId?: string }) => {
      const rows = query.externalId ? [ADEFA, NOSPA, KREON, SYRUP, TABLETS].filter((found) => found.externalId === query.externalId) : search(query.text ?? "")
      return { status: rows.length ? "candidates_only" : "not_found_in_snapshot", candidateCount: rows.length, candidates: rows }
    }),
  }
  const saved: { lines: unknown[]; final?: boolean }[] = []
  const { asked, generate } = model(options.answers ?? [])
  const organizations: string[] = []
  const call = structuredClone(liveCall)
  const dependencies: InboundPilotDependencies = {
    loadConfig: vi.fn(async (): Promise<unknown> => structuredClone(line)),
    loadCall: vi.fn(async (): Promise<unknown> => structuredClone(call)),
    loadCatalog: vi.fn(async () => catalog), claim: vi.fn(async () => true), isClaimed: vi.fn(async () => true),
    clock: () => now,
    saveOrder: vi.fn<NonNullable<InboundPilotDependencies["saveOrder"]>>(async (_config, _call, _catalog, lines, _pharmacy, delivery) => {
      saved.push({ lines, final: delivery?.final })
      const notFound = lines.filter((entry) => !entry.externalId).map((entry) => entry.spoken)
      return { status: "saved", orderId: "o1", number: 1009, revision: saved.length, created: saved.length === 1, changed: true,
        total: "10.00", currency: "AZN", priced: lines.length - notFound.length, unpriced: [], notFound }
    }),
    ...(options.reader === false ? {} : {
      liveReader: createLiveOrderReader(),
      liveGenerate: (organizationId: string) => { organizations.push(organizationId); return generate },
    }),
  }
  const handle = createInboundPilotHandler(token, dependencies)
  const send = (body: unknown) => handle(new Request("https://crm.example.test/internal", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }))
  return { send, saved, asked, organizations, call, catalog }
}
const listen = (seq: number, turns: [string, string][]) => ({ action: "listen", callId, seq, turns: turns.map(([role, text]) => ({ role, text })) })
const order = (lines: unknown[], final = false) => ({ action: "order", callId, lines, ...(final ? { final: true } : {}) })
const ADEFA_LINE = { externalId: ADEFA.externalId, quantity: 5, unit: "qutu", spoken: "Adefa beş qutu" }

describe("the line keeps the order from the conversation", () => {
  afterEach(() => vi.restoreAllMocks())

  it("tells the station to send the conversation only with the reader, and the station reads the flag", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    expect(await (await routeFixture().send({ action: "session", callId })).json()).toMatchObject({ enabled: true, listen: true })
    const off = await (await routeFixture({ reader: false }).send({ action: "session", callId })).json()
    expect(off.enabled).toBe(true)
    expect(off).not.toHaveProperty("listen")
    const bridge = readFileSync(join(process.cwd(), "scripts/pbx/fanum-zeytun-inbound.py"), "utf8")
    expect(bridge).toContain('value.get("listen") is True')
    expect(bridge).toContain('"action": "listen"')
  })

  it("answers 202 at once and reads behind, with the order organization's model and the call's lookups", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    const f = routeFixture({ answers: [LINES(["Adefa", 5], ["Kreon 10000", 3]), CHOICES(1, 1)] })
    await f.send({ action: "search", callId, query: { text: "Kreon 10000" } })
    const answer = await f.send(listen(1, [["caller", "Salam, Zəfər aptekindən."], ["agent", "Buyurun."],
      ["caller", "Adefa beş qutu, Kreon on min üç qutu."], ["agent", "  "]]))
    expect(answer.status).toBe(202)
    expect(await answer.json()).toEqual({ status: "accepted" })
    await vi.waitFor(() => expect(f.asked).toHaveLength(2))
    expect(f.organizations).toEqual(["org-zeytun"])
    // The conversation in the transcript's own labels; an empty turn is left out.
    expect(f.asked[0]).toContain("Müştəri: Salam, Zəfər aptekindən.\\nAI operator: Buyurun.\\nMüştəri: Adefa beş qutu, Kreon on min üç qutu.\\n</transcript>")
    // An older conversation is not read again.
    expect(await (await f.send(listen(1, [["caller", "x"]]))).json()).toEqual({ status: "stale" })
  })

  it("adds what the reader read to the final save, as the managers' to check, and says nothing of it to the agent", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    const f = routeFixture({ answers: [LINES(["Adefa", 5], ["Noşpa", 2], ["Smekta", 4]), CHOICES(1, 1, 0)] })
    // An ordinary save takes nothing of the reader.
    await f.send(order([ADEFA_LINE]))
    expect(f.saved[0].lines).toEqual([ADEFA_LINE])
    await f.send(listen(1, [["caller", "Adefa beş qutu, Noşpa iki qutu, Smekta dörd qutu."], ["agent", "Adefa, 5 qutu."]]))
    const final = await (await f.send(order([ADEFA_LINE], true))).json()
    expect(f.saved[1]).toEqual({ final: true, lines: [ADEFA_LINE,
      { spoken: `Noşpa 2 qutu${TRANSCRIPT_LINE_MARK}`, quantity: 2, unit: "qutu", externalId: NOSPA.externalId },
      { spoken: `Smekta 4 qutu${TRANSCRIPT_LINE_MARK}`, quantity: 4, unit: "qutu" }] })
    // The agent is told what its own list left open only: the reader's Smekta is the managers'.
    expect(final).toMatchObject({ status: "saved", orderNumber: "TS-1009", notFound: [] })
  })

  // Call b01eda41 (TS-1015, 2026-12-12): the pharmacy chose tablets, heard «Nurofen 200 mq № 10-u qeyd etdim» and
  // agreed; the voice model's save carried the suspension's id. The order is what was said.
  it("saves the product the assistant confirmed aloud when the voice model's id is another candidate of that lookup", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    const f = routeFixture({ answers: [] })
    const wrong = { externalId: SYRUP.externalId, quantity: 10, unit: "qutu", spoken: "Nurofen on qutu" }
    await f.send({ action: "search", callId, query: { text: "Nurofen" } })
    // Saved before the confirmation is heard: nothing says otherwise yet, the line is the voice model's.
    await f.send(order([wrong, ADEFA_LINE]))
    expect(f.saved[0].lines).toEqual([wrong, ADEFA_LINE])
    await f.send(listen(1, [["caller", "Nurofen on qutu."], ["agent", "Hansı formasını istəyirsiniz?"], ["caller", "Həb olsun."],
      ["agent", "Nurofen 200 mq № 10-u qeyd etdim. Daha nə əlavə edək?"]]))
    await f.send(order([wrong, ADEFA_LINE], true))
    expect(f.saved[1]).toEqual({ final: true, lines: [{ ...wrong, externalId: TABLETS.externalId }, ADEFA_LINE] })
    // How many were corrected is logged; which product, never.
    const logged = log.mock.calls.map((call) => call.join(" ")).filter((entry) => entry.includes("said product"))
    expect(logged).toEqual([`[zeytun-line] said product {"call":"${callId}","corrected":1}`])
    // Without the reader the save is the voice model's list, as before.
    const none = routeFixture({ reader: false })
    await none.send(order([wrong], true))
    expect(none.saved[0].lines).toEqual([wrong])
  })

  // Call 7585d3b7 (TS-1024, 2026-12-21): the caller corrected the product, the misheard one stayed on the order.
  it("leaves a product nobody counted to the managers, in words, on the final save only", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    const f = routeFixture({ answers: [] })
    const misheard = { externalId: TABLETS.externalId, quantity: 1, unit: "qutu", spoken: "Nurofen həb" }
    await f.send({ action: "search", callId, query: { text: "Nurofen" } })
    await f.send({ action: "search", callId, query: { text: "Adefa" } })
    await f.send(listen(1, [["caller", "Nurofen"], ["agent", "Nurofen həb, neçə qutu edək?"], ["caller", "Yox, Adefa dedim."],
      ["agent", "Adefa neçə qutu edək?"], ["caller", "beş qutu"], ["agent", "Adefa, 5 qutu. Daha?"]]))
    await f.send(order([misheard, ADEFA_LINE]))
    expect(f.saved[0].lines).toEqual([misheard, ADEFA_LINE])
    const final = await (await f.send(order([misheard, ADEFA_LINE], true))).json()
    expect(f.saved[1].lines).toEqual([{ ...misheard, externalId: undefined, spoken: `Nurofen həb${TRANSCRIPT_LINE_MARK}` }, ADEFA_LINE])
    expect(final.notFound).toEqual([])
    expect(log.mock.calls.map((call) => call.join(" ")).filter((entry) => entry.includes("uncounted"))).toEqual([`[zeytun-line] uncounted lines {"call":"${callId}","lines":1}`])
  })

  // Owner's call bc4985f9 (TS-1017, 2026-12-13): eight lookups answered, eight wordings saved, a total of 0.00.
  it("gives a line the voice model saved in words alone the product it looked up, on every save and without the reader too", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    const f = routeFixture({ answers: [] })
    await f.send({ action: "search", callId, query: { text: "Nurofen 200 mg tablet" } })
    const bare = { quantity: 3, unit: "qutu", spoken: "Nurofen 3 qutu" }
    const nobody = { quantity: 2, unit: "qutu", spoken: "Ferson 2 qutu" }
    const invented = { externalId: "dddddddd-0000-4111-8111-111111111111", quantity: 4, unit: "qutu", spoken: "No-şpa 4 qutu" }
    await f.send(order([bare, ADEFA_LINE, nobody, invented]))
    expect(f.saved[0].lines).toEqual([{ ...bare, externalId: TABLETS.externalId }, ADEFA_LINE, nobody, { ...invented, externalId: NOSPA.externalId }])
    // The agent hears only of what the catalog does not have.
    expect(await (await f.send(order([bare, nobody], true))).json()).toMatchObject({ notFound: ["Ferson 2 qutu"] })
    expect(log.mock.calls.map((call) => call.join(" ")).filter((entry) => entry.includes("line products"))[0])
      .toBe(`[zeytun-line] line products {"call":"${callId}","bare":3,"filled":2}`)
    const none = routeFixture({ reader: false })
    await none.send(order([{ quantity: 5, unit: "qutu", spoken: "Adefa beş qutu" }], true))
    expect(none.saved[0].lines).toEqual([ADEFA_LINE])
  })

  it("does not hold the final save longer than its bound for a reading, and saves the voice model's list without one", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    const f = routeFixture({ answers: [] })
    await f.send(listen(1, [["caller", "Adefa beş qutu."]]))
    const started = Date.now()
    await f.send(order([ADEFA_LINE], true))
    expect(Date.now() - started).toBeLessThan(FINAL_READ_WAIT_MS + 1000)
    expect(f.saved[0].lines).toEqual([ADEFA_LINE])
    // No reader at all: the final save is the voice model's list, as before.
    const none = routeFixture({ reader: false })
    expect(await (await none.send(listen(1, [["caller", "Adefa"]]))).json()).toEqual({ status: "off" })
    await none.send(order([ADEFA_LINE], true))
    expect(none.saved[0].lines).toEqual([ADEFA_LINE])
  })

  it("takes no conversation after the call, nor one over its size, nor an unknown role", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    const f = routeFixture()
    expect((await f.send({ ...listen(1, [["caller", "Adefa"]]), turns: [{ role: "system", text: "x" }] })).status).toBe(400)
    expect((await f.send(listen(1, Array.from({ length: 30 }, () => ["caller", "x".repeat(1990)] as [string, string])))).status).toBe(413)
    // An ended call is no longer the line's to read: refused like any request about it.
    f.call.endedAt = new Date(now).toISOString()
    expect(await (await f.send(listen(2, [["caller", "Adefa"]]))).json()).toMatchObject({ status: "pilot_not_authorized" })
    expect(f.asked).toEqual([])
  })
})
