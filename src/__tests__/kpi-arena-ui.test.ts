// @vitest-environment jsdom
// The KPI Arena on screen (owner, 2026-12-29, mock-up docs/mockups/kpi-arena — «Давай»). What gives a place and a percent —
// lib-leaderboard-aggregators.test.ts and crm-metrics-parity-postgres.test.ts.
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never, onError: (error) => { throw error } }))
      return translators.get(namespace)
    },
  }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import LeaderboardPage from "@/app/(dashboard)/leaderboard/page"

const seller = (rank: number, name: string, pct: number, previousPct: number | null, status = "on_track") => ({
  id: name, name, avatar: null, rank, volume: pct * 300, volumeFormat: "currency", currency: "AZN", attainmentPct: pct, status, previousPct,
  parts: [{ key: "plan", done: pct * 300, total: 30000, pct, format: "currency" }], metrics: [{ key: "actualAmount", value: 1, format: "currency" }],
})
const board = (group: string, over = {}) => ({ group, period: "month", agents: [], waiting: [], daysLeft: 2, rankFrom: 3, ...over })
const SALES = board("sales", {
  agents: [seller(1, "Aysel Quliyeva", 118, 97, "exceeding"), seller(2, "Orxan Səfərov", 96, 101), seller(3, "Günay Hüseynova", 81, 59, "behind"), seller(4, "Rauf Məmmədov", 43, null, "critical")],
  waiting: [{ id: "n", name: "Nigar Hacıyeva", avatar: null, reason: "no_plan", count: 0 }, { id: "f", name: "Vüsal Əhmədov", avatar: null, reason: "few", count: 2 }],
})
const FIELD = board("mtm", { agents: [{ ...seller(1, "Anar", 95, null), volumeFormat: "count", parts: [{ key: "visits", done: 57, total: 60, pct: 95, format: "count" }, { key: "photos", done: 0, total: 0, pct: null, format: "count" }], metrics: [{ key: "visits", value: 61, format: "count" }] }] })

let root: Root, host: HTMLElement, asked: string[], answers: Record<string, unknown>, broken: boolean
const text = (node: Element | null = document.body) => (node?.textContent ?? "").replace(/\u00a0/g, " ").replace(/\u2011/g, "-")
const find = (selector: string) => document.querySelector<HTMLElement>(selector)!
const press = (node: Element) => act(async () => { (node as HTMLElement).click(); await new Promise((resolve) => setTimeout(resolve, 20)) })
const button = (label: string) => [...document.querySelectorAll("button")].find((node) => text(node) === label)!
const show = () => act(async () => { root.render(createElement(LeaderboardPage)); await new Promise((resolve) => setTimeout(resolve, 40)) })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  asked = []; broken = false
  answers = { sales: SALES, mtm: FIELD, projects: board("projects") }
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url)
    if (broken) return new Response("{}", { status: 500 })
    const query = new URL(url, "http://localhost").searchParams
    if (url.includes("/groups")) return Response.json({ groups: Object.keys(answers), isManager: true })
    if (url.includes("/history")) return Response.json({ points: ["07", "08", "09", "10", "11", "12"].map((month, index) => ({ month: `2026-${month}`, attainmentPct: index < 2 ? null : 40 + index * 10 })) })
    if (url.includes("/agent-items")) return Response.json({ labelKey: "items.sales", capped: false, total: 2, items: [{ id: "t", title: "Gecikən iş", date: "2026-12-10T00:00:00Z", open: true, onTime: false }, { id: "d", title: "Kafe Ulduz", value: 14200, valueFormat: "currency", currency: "AZN", date: "2026-12-22T09:00:00Z", href: "/deals/d" }] })
    return Response.json({ ...(answers[query.get("group")!] as object), period: query.get("period") })
  }))
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

describe("KPI Arena", () => {
  it("says who is ahead, who grew and who needs help", async () => {
    await show()
    const hero = text(find("[data-testid='arena-hero']"))
    for (const words of ["Aysel öndədir: planın 118%-i", "100%-ə çatan: 1 nəfər.", "Dövrün bitməsinə 2 gün qalıb.", "Ən çox irəliləyən: Günay +22", "Kömək lazımdır: Rauf", "1-ci yer"]) expect(hero).toContain(words)
    expect(text(find("[data-group='mtm']"))).toContain("öndə Anar, 95%")
    expect(text(find("[data-group='projects']"))).toContain("hələ rəqəm yoxdur")
  })
  it("the track shows the sum, the word and where the person stood; whoever is new has no dashed line", async () => {
    await show()
    const lane = find("[data-person='Aysel Quliyeva']")
    expect(text(lane)).toContain("35 400 / 30 000 ₼")
    expect(text(lane)).toContain("Hədəfə çatıb")
    expect(lane.querySelector("[data-testid='stood']")).not.toBeNull()
    expect(find("[data-person='Rauf Məmmədov']").querySelector("[data-testid='stood']")).toBeNull()
  })
  it("the same percent is one place, and at nought nobody is ahead", async () => {
    answers = { sales: { ...SALES, agents: [seller(1, "Anar", 100, 100), seller(1, "Günel", 100, 100), seller(3, "Kamran", 60, 50)] }, tickets: board("tickets", { agents: [seller(1, "Aysu", 0, null, "critical"), seller(1, "Elnur", 0, null, "critical")] }) }
    await show()
    const hero = text(find("[data-testid='arena-hero']"))
    expect(hero).toContain("Birinci yerdə 2 nəfərdir: planın 100%-i")
    expect(hero.match(/1-ci yer/g)).toHaveLength(2)
    expect(hero).toContain("3-cü yer")
    expect(text(find("[data-group='sales']"))).toContain("öndə 2 nəfər, 100%")
    expect(text(find("[data-group='tickets']"))).toContain("hələ hamı 0%-dədir")
    await press(find("[data-group='tickets']"))
    expect(text(find("[data-testid='arena-hero']"))).toContain("Bu dövrdə hələ heç kim irəliləməyib")
    expect(find("[data-testid='arena-hero'] ol")).toBeNull()
  })
  it("nothing to measure is a reason, never a zero", async () => {
    await show()
    const waiting = text(find("[data-testid='arena-waiting']"))
    expect(waiting).toContain("Bu günlər üçün satış planı qoyulmayıb")
    expect(waiting).toContain("Cəmi 2 iş olub. Yer üçün ən azı 3 iş lazımdır")
    expect(waiting).not.toMatch(/Kritik/)
  })
  it("an empty department explains itself and leads to the work", async () => {
    await show()
    await press(find("[data-group='projects']"))
    expect(text(find("[data-testid='arena-empty']"))).toContain("Yarış hələ başlamayıb")
    expect(find("[data-testid='arena-empty'] a").getAttribute("href")).toBe("/projects")
  })
  it("a person opens into the parts, half a year and the work, the late one first", async () => {
    await show()
    await press(find("[data-person='Rauf Məmmədov']"))
    const card = text(find("[data-testid='arena-person']"))
    for (const words of ["43%", "Bu faiz haradan gəlir?", "Plana qalıb: 17 100 ₼", "Altı ay", "gecikir", "14 200 ₼"]) expect(card).toContain(words)
    expect(card.indexOf("Gecikən iş")).toBeLessThan(card.indexOf("Kafe Ulduz"))
    expect(find("[data-testid='arena-person'] a[href='/deals/d']")).not.toBeNull()
  })
  it("a part nobody asked for is said to weigh nothing", async () => {
    await show()
    await press(find("[data-group='mtm']"))
    await press(find("[data-person='Anar']"))
    expect(text(find("[data-part='photos']"))).toContain("Bu dövrdə tələb olunmayıb, faizə təsir etmir")
    expect(text(find("[data-part='visits']"))).toContain("57 / 60 vizit")
  })
  it("the period is asked of the server and both kinds of bubbles hold the same people", async () => {
    await show()
    await press(button("Rüb"))
    expect(asked).toContain("/api/v1/leaderboard/arena?group=sales&period=quarter")
    await press(button("Qabarcıqlar"))
    expect(document.querySelectorAll("[data-person]")).toHaveLength(4)
    await press(button("Canlı qabarcıqlar"))
    // They float in their own field, and a press opens the same card.
    expect(find("[data-testid='arena-live-bubbles'] [data-person='Rauf Məmmədov']").style.transform).toMatch(/^translate3d\(/)
    await press(find("[data-person='Rauf Məmmədov']"))
    expect(text(find("[data-testid='arena-person']"))).toContain("43%")
  })
  it("a failure says so and can be tried again", async () => {
    broken = true
    await show()
    expect(text(find("[role='alert']"))).toContain("Reytinqi yükləmək alınmadı")
    broken = false
    await press(button("Yenidən cəhd et"))
    expect(find("[data-testid='arena-hero']")).not.toBeNull()
  })
})
