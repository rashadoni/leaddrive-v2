// @vitest-environment jsdom
/**
 * The extension reading by itself (docs/mockups/e-qaime-auto): the real etaxes.js in jsdom against a stand-in of the portal
 * and of LeadDrive. It reads only when LeadDrive says so, keeps the pass alive only as long, and «not today» stops it.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const EXT = path.join(process.cwd(), "extensions/e-qaime")
const OURS = "1700987651"
type Turn = { on: boolean; until: number; every: number; due: boolean; keep: boolean; askIn: number }
let turn: Turn
let said: Record<string, unknown>[]
let calls: string[]
let lists: { from: string; to: string }[]
let begun: { id: string; from: string | null } | null
let renews: boolean
let panel: ShadowRoot
const pass = (minutes: number) => `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + minutes * 60, organizationName: "Nümunə", voen: OURS })).toString("base64url")}.y`

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T07:00:00Z") })
  turn = { on: true, until: 18, every: 15, due: false, keep: true, askIn: 300 }
  said = []; calls = []; lists = []; begun = { id: "r1", from: "2026-11-26" }; renews = true
  const attach = Element.prototype.attachShadow
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element) { panel = attach.call(this, { mode: "open" }); return panel })
  const kept = new Map<string, string>([["aztax-jwt", pass(10)]])
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const at = url.replace("https://new.e-taxes.gov.az/api/po/", "").split("?")[0]
    calls.push(at)
    if (at.endsWith("/v1/renew")) return new Response("", renews ? { status: 200, headers: { "x-authorization": `Bearer ${pass(10)}` } } : { status: 401 })
    if (/find\.(in|out)box$/.test(at)) { lists.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ invoices: [] }), { status: 200 }) }
    throw new Error(`unknown ${at}`)
  }))
  vi.stubGlobal("chrome", { runtime: {
    getURL: (file: string) => file, onMessage: { addListener: () => undefined },
    sendMessage: async (message: { type: string; body: Record<string, unknown> }) => {
      const ok = (data: unknown) => ({ ok: true, status: 200, json: { data } })
      if (message.type === "ld-session") return ok({ organization: "Nümunə", user: "Aysel", canImport: true })
      if (message.type === "ld-auto") {
        said.push(message.body)
        if (message.body.step === "ask") return ok(turn)
        if (message.body.step === "begin") { turn = { ...turn, due: false }; return ok(begun) }
        return ok({ fresh: 2 })
      }
      if (message.type === "take-auto-sync") return { ok: true, json: { autoSync: false, autoSend: false } }
      return message.type === "ld-queue" ? null : ok([])
    },
  } })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.documentElement.querySelectorAll(":scope > div").forEach((node) => node.remove()); delete (window as { __leaddriveEqaime?: boolean }).__leaddriveEqaime })

async function openPortal(ms = 6000) {
  for (const file of ["core.js", "etaxes.js"]) new Function("module", readFileSync(path.join(EXT, file), "utf8")).call(window, undefined)
  await vi.advanceTimersByTimeAsync(ms)
}
const steps = () => said.map((one) => one.step)
const text = (name: string) => panel.querySelector(name)!.textContent
const MIN = 60_000

describe("reading by itself", () => {
  it("reads when it is time, from the day LeadDrive names, and says what came", async () => {
    turn.due = true
    await openPortal(12_000)
    expect(said.slice(0, 3)).toEqual([{ step: "ask", ownVoen: OURS }, { step: "begin", ownVoen: OURS, byItself: true }, { step: "end", id: "r1", outcome: "done" }])
    expect(JSON.stringify(lists[0])).toContain("26-11-2026")
    expect(text(".auto-text")).toContain("yeni qaimə: 2")
    expect(text(".pill-text")).toBe("LeadDrive özü oxuyur")
  })
  it("leaves it to another tab whose turn it is", async () => {
    turn.due = true; begun = null
    await openPortal(12_000)
    expect([steps().includes("end"), lists]).toEqual([false, []])
  })
  it("keeps the pass alive for its hours, however long nobody touches the page", async () => {
    await openPortal()
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(calls.filter((one) => one.endsWith("renew")).length).toBeGreaterThanOrEqual(6)
    expect(steps().filter((one) => one === "ask").length).toBeLessThan(20)
  })
  it("neither reads nor keeps the pass outside them", async () => {
    turn = { ...turn, keep: false }
    await openPortal()
    await vi.advanceTimersByTimeAsync(9 * MIN)
    expect(calls).toEqual([])
    expect(panel.querySelector(".auto")!.classList.contains("hidden")).toBe(true)
  })
  it("the portal closed the door: it is told so, and nothing is asked of the portal again and again", async () => {
    renews = false
    await openPortal()
    await vi.advanceTimersByTimeAsync(8.5 * MIN)
    expect(text(".status")).toContain("sessiyası bitib")
  })
  it("«not today» stops it in this browser, and it can be taken back", async () => {
    await openPortal()
    const stop = panel.querySelector(".auto-stop") as HTMLButtonElement
    stop.click()
    turn.due = true
    await vi.advanceTimersByTimeAsync(20 * MIN)
    expect([steps().includes("begin"), text(".auto-text")]).toEqual([false, "Bu gün özü oxumur."])
    stop.click()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(steps()).toContain("begin")
  })
  it("a person's own press is known to LeadDrive too", async () => {
    await openPortal()
    ;(panel.querySelector(".pill") as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(500)
    ;(panel.querySelector(".start") as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(5000)
    expect(said.filter((one) => one.step !== "ask")).toEqual([{ step: "begin", ownVoen: OURS, byItself: false }, { step: "end", id: "r1", outcome: "done" }])
  })
})
