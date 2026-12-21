/**
 * The ACTUAL relay records an actual call's two halves — and only a call it was asked to.
 *
 * The recorder's own behaviour is proven in lib-call-tracks.test.ts with a clock that is stepped by hand.
 * This starts the real program (scripts/softphone-relay/relay.mjs), plays a browser on one end and the station
 * on the other, and looks at what arrives at the CRM: which call, on whose leave, and whose voice is in which
 * half of a part.
 *
 * Nothing here reaches the station or the CRM: the relay's two questions to the CRM (who is this browser;
 * here is a minute of audio) are answered by a stub in this file, and both peers are sockets on loopback.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { spawn, type ChildProcess } from "node:child_process"
import { createServer, type Server } from "node:http"
import net from "node:net"
import { join } from "node:path"
import { WebSocket } from "ws"
import { decodeMulaw } from "@/lib/calls/phone-audio"

const RELAY = join(process.cwd(), "scripts/softphone-relay/relay.mjs")
const RELAY_SECRET = "r".repeat(48)
const PBX_SECRET = "p".repeat(48)
const CALL_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"
const TICKET = "Z29vZC10aWNrZXQ.c2lnbmF0dXJl"
const GRANT = `${"g".repeat(40)}.${"s".repeat(43)}`
/** 20 ms of 8 kHz signed-linear mono. */
const FRAME_SAMPLES = 160

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(predicate: () => boolean, ms = 8_000): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(25)
  }
  return predicate()
}
function frame(value: number): Buffer {
  const buffer = Buffer.alloc(FRAME_SAMPLES * 2)
  for (let index = 0; index < FRAME_SAMPLES; index += 1) buffer.writeInt16LE(value, index * 2)
  return buffer
}

interface Part { part: number; last: boolean; secret: string; grant: string; body: Buffer }

let crm: Server
let relay: ChildProcess
let relayOut = ""
let parts: Part[] = []
/** Whether the CRM asks for this call to be recorded, and what it says to a part. */
let record = true
let partStatus = 200
let portBase = 18700
let relayPort = 0
let pbxPort = 0

beforeEach(async () => {
  parts = []
  record = true
  partStatus = 200
  portBase += 10
  relayPort = portBase
  pbxPort = portBase + 1

  crm = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      const body = Buffer.concat(chunks)
      const url = new URL(req.url ?? "/", "http://crm.invalid")
      if (url.pathname === "/api/internal/softphone/verify-ticket") {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ orgId: "o", userId: "u", callLogId: "c", correlationId: CALL_ID, ...(record ? { recording: { grant: GRANT } } : {}) }))
        return
      }
      if (url.pathname === "/api/internal/softphone/call-audio") {
        if (partStatus === 200) {
          parts.push({
            part: Number(url.searchParams.get("part")), last: url.searchParams.get("last") === "1",
            secret: String(req.headers["x-relay-secret"]), grant: String(req.headers["x-recording-grant"]), body,
          })
        }
        res.writeHead(partStatus, { "content-type": "application/json" })
        res.end(JSON.stringify(partStatus === 200 ? { ok: true } : { error: "invalid_grant" }))
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise<void>((resolve) => crm.listen(0, resolve))
  const crmPort = (crm.address() as net.AddressInfo).port

  relay = spawn("node", [RELAY], {
    env: {
      ...process.env,
      // The relay does not listen under NODE_ENV=test; the child here is the real program.
      NODE_ENV: "production",
      SOFTPHONE_RELAY_PORT: String(relayPort),
      SOFTPHONE_PBX_PORT: String(pbxPort),
      SOFTPHONE_RELAY_SECRET: RELAY_SECRET,
      SOFTPHONE_PBX_SECRET: PBX_SECRET,
      CRM_ORIGIN: `http://127.0.0.1:${crmPort}`,
      // A part is a minute in production; the behaviour under test is whose audio is in which half, not the minute.
      SOFTPHONE_RECORDING_PART_MS: "300",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  relayOut = ""
  relay.stdout?.on("data", (chunk) => { relayOut += String(chunk) })
  const accepts = (port: number) => new Promise<boolean>((resolve) => {
    const probe = net.connect(port, "127.0.0.1")
    probe.on("connect", () => { probe.destroy(); resolve(true) })
    probe.on("error", () => resolve(false))
  })
  const deadline = Date.now() + 15_000
  for (;;) {
    if (await accepts(relayPort) && await accepts(pbxPort)) break
    if (Date.now() > deadline) throw new Error("the relay never started")
    await sleep(100)
  }
})

afterEach(async () => {
  relay?.kill()
  await new Promise<void>((resolve) => {
    if (!relay || relay.exitCode !== null) return resolve()
    relay.once("exit", () => resolve())
    setTimeout(() => resolve(), 3_000)
  })
  await new Promise<void>((resolve) => crm.close(() => resolve()))
})

/** A call: the browser parks, the station dials in, and both talk for `ms` — the customer says `1000`, the operator `-2000`. */
async function call(ms: number) {
  const heardByBrowser: Buffer[] = []
  const browser = new WebSocket(`ws://127.0.0.1:${relayPort}/browser?ticket=${TICKET}`)
  browser.on("message", (data: unknown) => heardByBrowser.push(data as Buffer))
  await new Promise<void>((resolve, reject) => { browser.once("open", () => resolve()); browser.once("error", reject) })
  expect(await waitFor(() => relayOut.includes('"event":"parked"'))).toBe(true)

  const heardByStation: Buffer[] = []
  const station = net.connect(pbxPort, "127.0.0.1")
  station.on("data", (chunk) => heardByStation.push(chunk))
  station.on("error", () => undefined)
  await new Promise<void>((resolve) => station.once("connect", () => resolve()))
  station.write(`AUTH ${PBX_SECRET} ${CALL_ID}\n`)
  expect(await waitFor(() => relayOut.includes('"event":"paired"'))).toBe(true)

  const started = Date.now()
  let sent = 0
  while (Date.now() - started < ms) {
    // In step with the clock, as a microphone and a telephone line are.
    const due = Math.floor((Date.now() - started) / 20)
    for (; sent < due; sent += 1) {
      station.write(frame(1000))
      browser.send(frame(-2000))
    }
    await sleep(10)
  }
  station.destroy()
  await waitFor(() => relayOut.includes('"event":"unpaired"'))
  return { sentMs: sent * 20, heardByBrowser: Buffer.concat(heardByBrowser), heardByStation: Buffer.concat(heardByStation), browser }
}

describe("a browser call the CRM asked to have recorded", () => {
  it("arrives as two tracks — the customer in one half of each part, the operator in the other — on that call's leave", async () => {
    const { sentMs, heardByBrowser, heardByStation } = await call(1_300)
    expect(await waitFor(() => parts.some((part) => part.last))).toBe(true)

    // In order, none missing, each with the relay's secret and the grant the CRM gave for THIS call.
    expect(parts.map((part) => part.part)).toEqual(parts.map((_, index) => index))
    expect(parts.filter((part) => part.last)).toHaveLength(1)
    expect(parts[parts.length - 1].last).toBe(true)
    for (const part of parts) {
      expect(part.secret).toBe(RELAY_SECRET)
      expect(part.grant).toBe(GRANT)
      expect(part.body.length % 2).toBe(0)
    }

    const customer = decodeMulaw(Buffer.concat(parts.map((part) => part.body.subarray(0, part.body.length / 2))))
    const operator = decodeMulaw(Buffer.concat(parts.map((part) => part.body.subarray(part.body.length / 2))))
    expect(customer.length).toBe(operator.length)
    // About as long as the call was.
    expect(Math.abs(customer.length / 8 - sentMs)).toBeLessThan(400)
    // Whose voice is where: every sample that is not padding is that side's own.
    const spoken = (samples: Int16Array) => Array.from(samples).filter((sample) => sample !== 0)
    expect(spoken(customer).length).toBeGreaterThan(sentMs * 8 * 0.8)
    expect(spoken(customer).every((sample) => Math.abs(sample - 1000) < 40)).toBe(true)
    expect(spoken(operator).length).toBeGreaterThan(sentMs * 8 * 0.8)
    expect(spoken(operator).every((sample) => Math.abs(sample + 2000) < 80)).toBe(true)

    // Recording changed nothing of the call itself: each side heard the other.
    expect(heardByBrowser.length).toBeGreaterThan(0)
    expect(heardByBrowser.readInt16LE(0)).toBe(1000)
    expect(heardByStation.readInt16LE(0)).toBe(-2000)
    // And the log says a call was recorded, with counts — never the grant, a secret or the ticket.
    expect(relayOut).toContain('"event":"recording_finished"')
    expect(relayOut).not.toContain(GRANT)
    expect(relayOut).not.toContain(RELAY_SECRET)
    expect(relayOut).not.toContain(TICKET)
  }, 30_000)
})

describe("a browser call nobody asked to have recorded", () => {
  it("is carried exactly as before, and nothing of it is posted anywhere", async () => {
    record = false
    const { heardByBrowser, heardByStation } = await call(700)
    await sleep(600)
    expect(parts).toEqual([])
    expect(relayOut).not.toContain("recording_")
    expect(heardByBrowser.readInt16LE(0)).toBe(1000)
    expect(heardByStation.readInt16LE(0)).toBe(-2000)
  }, 30_000)
})

describe("a recording the CRM refuses", () => {
  it("is given up, and the call goes on to its end", async () => {
    partStatus = 403
    const { heardByBrowser, heardByStation, sentMs } = await call(1_000)
    expect(await waitFor(() => relayOut.includes('"event":"recording_abandoned"'))).toBe(true)
    expect(parts).toEqual([])
    // The whole call was still carried, after the refusal as before it.
    expect(heardByBrowser.length).toBeGreaterThan(sentMs * 16 * 0.8)
    expect(heardByStation.length).toBeGreaterThan(sentMs * 16 * 0.8)
  }, 30_000)
})
