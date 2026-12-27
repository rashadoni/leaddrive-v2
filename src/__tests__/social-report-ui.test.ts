// @vitest-environment jsdom
/** «Hesabat» on real React, in Azerbaijani, with the network stubbed; the figures are proved in social-findings-postgres.test.ts. */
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
    ...actual,
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: (error) => { throw error } }))
      return translators.get(namespace)
    },
    useLocale: () => "az",
  }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { ReportBoard } from "@/components/social/findings/report-board"
import { onePerStory, shortText, periodText } from "@/lib/social/report/model"
import { printable, reportPdf } from "@/lib/social/report/pdf"
import { reportWords } from "@/lib/social/report/words"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const POST = { id: "p1", place: "tiktok", tone: "bad", brands: ["Nümunə Çay"], author: "Aytən", at: "2026-12-20T10:00:00.000Z", text: "Nümunə pisdir", url: "https://video.example/1", decision: null, handle: "ayten", found: false, reactions: 12, views: 3400, alike: 0, reprints: 0 }
const REPORT = { brand: null, brands: ["Nümunə Çay", "Nümunə Su"], days: 7, first: "2026-12-19", last: "2026-12-25", zone: "Asia/Baku", total: 10, tones: { bad: 3, neu: 5, good: 2 }, before: 1, reactions: 320, views: 12400, byDay: ["19", "20", "21", "22", "23", "24", "25"].map((day, index) => ({ day: `2026-12-${day}`, total: [0, 4, 1, 2, 0, 1, 2][index], bad: [0, 2, 0, 1, 0, 0, 0][index] })), places: [{ place: "tiktok", total: 10, bad: 3 }, { place: "web", total: 0, bad: 0 }], silent: ["instagram", "web"], topic: "növbə", decided: 1, waiting: 2, posts: [POST, { ...POST, id: "p2", decision: "replied" }], capped: false }
const MAIL = { enabled: false, chosen: [], people: [{ id: "u1", name: "Aynur" }, { id: "u2", name: "Kamran" }], gets: ["u1"], nextDay: "2026-12-28" }

describe("«Hesabat»", () => {
  let root: Root | null = null, host: HTMLDivElement, data: Json, fails: boolean
  let sent: Array<{ address: string; method: string; body: Json | null }>
  const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const el = (id: string) => { const node = find(id); if (!node) throw new Error(`not on the screen: ${id}`); return node }
  const press = async (id: string) => { await act(async () => { el(id).click() }); await settle() }
  const open = async (search = "scope=all&view=reports") => {
    window.history.replaceState(null, "", `/social-monitoring?${search}`)
    host = document.createElement("div"); document.body.append(host); root = createRoot(host)
    await act(async () => { root!.render(createElement(ReportBoard, { search })) }); await settle()
  }
  beforeEach(() => {
    data = { report: structuredClone(REPORT), brands: [{ id: "b1", name: "Nümunə Çay", active: true }, { id: "b2", name: "Nümunə Su", active: true }], mail: structuredClone(MAIL) }
    sent = []; fails = false
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      sent.push({ address, method: init?.method ?? "GET", body })
      if (fails) return new Response("{}", { status: 500 })
      if (init?.method === "PUT") { data.mail = { ...data.mail, ...(body.people ? { gets: body.people } : { enabled: body.enabled }) }; return new Response(JSON.stringify({ data: data.mail })) }
      if (init?.method === "POST") return new Response(JSON.stringify({ data: { sentTo: "men@example.test" } }))
      return new Response(JSON.stringify({ data }))
    }))
  })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; host?.remove(); vi.unstubAllGlobals() })

  it("says it in sentences, names where nobody looks, and opens the posts a figure counted", async () => {
    await open()
    expect(el("report-lead").textContent).toBe("Bu dövrdə 10 yazı tapıldı, onlardan 3 mənfidir. Mənfi yazılar əvvəlki eyni dövrdən 2 çoxdur. Mənfi yazılarda ən çox təkrarlanan söz: «növbə».")
    expect(el("report-silent").textContent).toContain("Instagram, Xəbər saytları")
    expect(el("report-days").children).toHaveLength(7)
    expect(el("where-tiktok").textContent).toBe("TikTok103 mənfi")
    expect(el("report-did").textContent).toBe("Mənfi yazılar üzrə qərar verilib: 1. Qərar gözləyir: 2.")
    expect(el("report-bad").getAttribute("href")).toBe("/social-monitoring?scope=all&view=mentions&shelf=any&days=7&tone=bad")
    expect(el("report-sheet").textContent).toContain("Daha 1 mənfi yazı var.")
  })

  it("keeps the brand and the period in the address, and shows a past week without wrong links", async () => {
    await open("scope=all&view=reports&days=7&to=2026-12-20&subjectId=b1")
    expect(sent[0].address).toBe("/api/v1/social/report?days=7&brand=b1&to=2026-12-20")
    expect(el("report-bad").tagName).toBe("DIV")
    expect(el("days-7").getAttribute("aria-pressed")).toBe("false")
    await press("days-14")
    expect(window.location.search).toBe("?scope=all&view=reports&days=14&subjectId=b1")
  })

  it("takes any dates of the last thirty days, never back to front, and says why others are not taken", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T09:00:00Z") })
    try {
      await open("scope=all&view=reports&days=7&subjectId=b1")
      const type = async (id: string, value: string) => { await act(async () => { const input = el(id) as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })) }); await settle() }
      const value = (id: string) => (el(id) as HTMLInputElement).value
      expect([value("report-from"), value("report-to"), el("report-from").getAttribute("min"), el("report-to").getAttribute("max")]).toEqual(["2026-12-19", "2026-12-25", "2026-11-26", "2026-12-25"])
      await type("report-from", "2026-12-21")
      expect(window.location.search).toBe("?scope=all&view=reports&days=7&from=2026-12-21&to=2026-12-25&subjectId=b1")
      const before = window.location.search
      await type("report-from", "2025-01-01")
      expect([el("dates-wrong").textContent, window.location.search]).toEqual(["Son 30 gün içində tarix seçin: köhnə yazılar saxlanılmır.", before])
      await type("report-from", "2026-12-20"); await type("report-to", "2026-12-10")
      expect(window.location.search).toContain("from=2026-12-10&to=2026-12-10")
      expect(find("dates-wrong")).toBeNull()
    } finally { vi.useRealTimers() }
    await act(async () => { root?.unmount() }); host.remove()
    await open("scope=all&view=reports&days=7&from=2026-12-10&to=2026-12-12"); expect(sent.at(-1)!.address).toBe("/api/v1/social/report?days=7&from=2026-12-10&to=2026-12-12")
    await press("days-14"); expect(window.location.search).toBe("?scope=all&view=reports&days=14")
  })

  it("switches the weekly letter on, chooses who gets it, never leaves nobody chosen, and sends one to the presser", async () => {
    await open()
    expect(el("mail-state").textContent).toBe("İndi göndərilmir.")
    await press("mail-switch")
    expect(sent.at(-1)).toEqual({ address: "/api/v1/social/report/mail", method: "PUT", body: { enabled: true } })
    expect(el("mail-state").textContent).toContain("28.12.2026")
    expect((el("gets-u1") as HTMLButtonElement).disabled).toBe(true)
    await press("gets-u2")
    expect(sent.at(-1)!.body).toEqual({ people: ["u1", "u2"] })
    await press("mail-me")
    expect(el("said-mail").textContent).toBe("Göndərildi: men@example.test")
  })

  it("says that a file or a setting did not come out; a reader sees no letter setting", async () => {
    await open()
    fails = true
    await press("take-pdf"); expect(el("said-file").textContent).toContain("alınmadı")
    await press("mail-switch"); expect(el("said-mail").textContent).toContain("alınmadı")
    expect(el("mail-state").textContent).toBe("İndi göndərilmir.")
    await act(async () => { root?.unmount() }); host.remove(); fails = false; data.mail = null
    await open(); expect(find("report-mail")).toBeNull()
  })
})

describe("the sheet as a file", () => {
  it("keeps letters and drops signs the font cannot draw", () => {
    expect(printable("𝗕𝗮𝗸ı 😡👍🏽, çox bahadır 🇦🇿")).toBe("Bakı, çox bahadır")
    expect(shortText("bir iki üç", 7)).toBe("bir…")
    expect(periodText({ first: "2026-12-28", last: "2027-01-03" })).toBe("28.12.2026 – 03.01.2027")
  })
  it("one poster on three pages is one card, short lines and decided ones stand alone", () => {
    const poster = "Diqqət! Mağazalarda köhnə tarixli Nümunə Çay qutuları satılır, alarkən son istifadə tarixinə mütləq baxın"
    const facts = [["a", poster, null], ["b", "Dəm qazından zəhərləndi", null], ["c", `${poster}!!`, null], ["d", "Dəm qazından zəhərləndi", null], ["e", poster, "seen"], ["f", poster.toUpperCase(), null]].map(([id, text, decision]) => ({ id, text, decision }))
    expect(onePerStory(facts as never).map(({ fact, alike }) => [fact.id, alike])).toEqual([["a", 2], ["b", 0], ["d", 0], ["e", 0]])
  })
  it("draws a month, an empty period and a report without reactions", async () => {
    const words = await reportWords("az")
    const month = { ...REPORT, days: 30, reactions: 0, views: 0, byDay: Array.from({ length: 30 }, (_, index) => ({ day: `2026-11-${String(index + 1).padStart(2, "0")}`, total: index % 5, bad: 0 })) }
    const none = { ...REPORT, total: 0, tones: { bad: 0, neu: 0, good: 0 }, places: [], posts: [], reactions: 0, views: 0, byDay: [] }
    for (const report of [month, none]) expect(reportPdf(report as never, words).length).toBeGreaterThan(1000)
  })
  it("takes as many pages as thirty long posts need, in the three languages", async () => {
    const posts = Array.from({ length: 30 }, (_, index) => ({ ...POST, id: String(index), text: "Uzun yazı ".repeat(60) }))
    for (const locale of ["az", "ru", "en"] as const) {
      const bytes = Buffer.from(reportPdf({ ...REPORT, posts } as never, await reportWords(locale))).toString("latin1")
      expect((bytes.match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBeGreaterThan(3)
    }
  })
})
