// @vitest-environment jsdom
/**
 * «Panel» of social monitoring on real React, in Azerbaijani, with the network stubbed (owner 2026-12-25,
 * docs/mockups/social-monitoring). That a figure equals what it opens is proved in social-findings-postgres.test.ts; here —
 * where each press leads, and that the screen never calls a place nobody searches quiet.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Json
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: Json) => createElement("a", { href, ...rest }, children) }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: (error) => { throw error } }))
      return translators.get(namespace)
    },
    useLocale: () => "az",
  }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { SocialPanel } from "@/components/social/findings/social-panel"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const place = (name: string, over: Json = {}): Json => ({ place: name, total: 0, bad: 0, neu: 0, good: 0, state: "ok", at: "2026-12-20T10:00:00.000Z", missing: [], ...over })
const FIRST = { id: "f1", shelf: "new", tone: "bad", place: "tiktok", kind: "video", brands: ["b1"], words: ["Nümunə"], author: "Aytən", handle: null, at: "2026-12-20T10:00:00.000Z", title: null, text: "Nümunə pisdir", url: "https://video.example/1", parentUrl: null, image: null, views: null, reprints: [], phone: null, wantsToBuy: false, decision: null, undo: false }
const full = (over: Json = {}): Json => ({
  brands: [{ id: "b1", name: "Nümunə Çay", active: true }, { id: "b2", name: "Nümunə Su", active: true }], any: true, tones: { bad: 3, neu: 5, good: 2 }, before: 1,
  places: [place("youtube", { total: 10, bad: 3, neu: 5, good: 2 }), place("web"), place("tiktok", { state: "paused" }), place("instagram", { state: "part", missing: ["Nümunə Su"], total: 1, neu: 1 })],
  days: Array.from({ length: 7 }, (_, index) => ({ day: `2026-12-${15 + index}`, total: index === 6 ? 10 : 0, bad: index === 6 ? 3 : 0 })),
  topics: [{ word: "növbə", count: 2 }], own: 4, waiting: 3, first: FIRST, capped: false, write: true, ...over,
})

describe("«Panel»", () => {
  let root: Root | null = null
  let host: HTMLDivElement
  let data: Json
  let asked: URL[]
  const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const el = (id: string) => { const node = host.querySelector<HTMLElement>(`[data-testid="${id}"]`); if (!node) throw new Error(`not on the screen: ${id}`); return node }
  const leads = (id: string) => Object.fromEntries(new URL(el(id).getAttribute("href")!, "http://localhost").searchParams)
  const open = async (search = "scope=all&view=overview") => {
    window.history.replaceState(null, "", `/social-monitoring?${search}`)
    host = document.createElement("div"); document.body.append(host); root = createRoot(host)
    await act(async () => { root!.render(createElement(SocialPanel, { search })) }); await settle()
  }
  beforeEach(() => {
    data = full(); asked = []
    vi.stubGlobal("fetch", vi.fn(async (input: string) => { asked.push(new URL(input, "http://localhost")); return new Response(JSON.stringify({ success: true, data })) }))
  })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; host?.remove(); vi.unstubAllGlobals() })

  it("puts the one thing to decide first, and opens the unhappy one by one", async () => {
    await open()
    // A news channel is no unhappy customer: the post is negative, not its author.
    expect(el("panel-step").textContent).toContain("Mənfi yazı: Aytən")
    expect(el("panel-waiting").textContent).toBe("Son 30 gündə qərar gözləyən 3 narazı yazı var.")
    expect(leads("panel-step-go")).toEqual({ scope: "all", view: "mentions", tone: "bad", one: "1" })
  })

  it("every figure leads to its own findings, under the same brand and period", async () => {
    await open("scope=all&view=overview&subjectId=b1&days=30")
    expect(Object.fromEntries(asked[0].searchParams)).toEqual({ days: "30", brand: "b1" })
    const same = { scope: "all", view: "mentions", subjectId: "b1" }
    expect(leads("tone-bad")).toEqual({ ...same, shelf: "any", days: "30", tone: "bad" })
    expect(leads("place-youtube")).toEqual({ ...same, shelf: "any", days: "30", platform: "youtube" })
    expect(leads("panel-day")).toEqual({ ...same, shelf: "any", day: "2026-12-21" })
    expect(leads("panel-topic")).toEqual({ ...same, shelf: "any", days: "30", tone: "bad", q: "növbə" })
    expect(leads("panel-own")).toEqual({ ...same, shelf: "own", days: "30" })
  })

  it("names the places nobody searches and the brands left out, and does not call them empty", async () => {
    await open()
    expect(el("panel-silent").textContent).toContain("İndi burada avtomatik axtarılmır: TikTok")
    expect(el("panel-silent").textContent).toContain("Instagram: bu brendlər axtarılmır: Nümunə Su")
    expect(el("place-tiktok").textContent).toContain("Avtomatik axtarılmır")
    expect(el("place-tiktok").textContent).not.toContain(az.socialPanel.noNew)
    expect(el("place-web").textContent).toContain("Bu dövrdə yazı yoxdur")
  })

  it("is calm only where somebody searches", async () => {
    data = full({ first: null, waiting: 0 })
    await open()
    expect(el("panel-step").textContent).toContain(az.socialPanel.step.calm)
    await act(async () => { root!.unmount() }); host.remove()
    data = full({ first: null, waiting: 0, places: [place("youtube", { state: "paused" })] })
    await open()
    expect(el("panel-step").textContent).toContain(az.socialPanel.step.nowhere)
  })

  it("says which brands the company has paused", async () => {
    data = full({ brands: [{ id: "b1", name: "Nümunə Çay", active: true }, { id: "b2", name: "Nümunə Su", active: false }] })
    await open()
    expect(el("brands-paused").textContent).toBe("Dayandırılıb:Nümunə Su")
  })

  it("a company without a brand is told what this is and where to begin", async () => {
    data = full({ brands: [] })
    await open()
    expect(el("panel-empty").querySelector("a")?.getAttribute("href")).toBe("/social-monitoring?view=monitors&brand=new")
    expect(host.querySelector('[data-testid="social-panel"]')).toBeNull()
  })

  it("keeps the brand and the period in the address", async () => {
    await open()
    await act(async () => { el("period-30").click() })
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({ scope: "all", view: "overview", days: "30" })
  })
})
