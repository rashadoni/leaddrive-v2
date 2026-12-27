// @vitest-environment jsdom
/** «Parametrlər» on real React, in Azerbaijani, with the network stubbed; what is saved is proved in social-findings-postgres.test.ts. */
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

import { SettingsBoard } from "@/components/social/findings/settings-board"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PAGE = {
  write: true, tone: null, legal: true,
  notice: { enabled: false, mail: false, when: "now", people: [{ id: "u1", name: "Aynur" }, { id: "u2", name: "Kamran" }], gets: ["u1", "u2"] },
  places: [{ place: "instagram", state: "ok", at: "2026-12-20T10:00:00.000Z", missing: [] }, { place: "tiktok", state: "part", at: null, missing: ["Nümunə Su"] }, { place: "web", state: "none", at: null, missing: [] }],
}

describe("«Parametrlər»", () => {
  let root: Root | null = null, host: HTMLDivElement, data: Json, news: Json[], fails: boolean
  let sent: Array<{ address: string; method: string; body: Json }>
  const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const el = (id: string) => { const node = find(id); if (!node) throw new Error(`not on the screen: ${id}`); return node }
  const draw = async () => { await act(async () => { root!.render(createElement(SettingsBoard, { search: window.location.search.slice(1) })) }); await settle() }
  // The page hands the board its address again after every press.
  const press = async (id: string) => { await act(async () => { el(id).click() }); await settle(); await draw() }
  const open = async (more = "") => {
    window.history.replaceState(null, "", `/social-monitoring?scope=all&view=settings${more}`)
    host = document.createElement("div"); document.body.append(host); root = createRoot(host); await draw()
  }
  beforeEach(() => {
    data = structuredClone(PAGE); sent = []; fails = false
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
    news = [{ kind: "site", name: "Oxu.az", address: "oxu.az", url: "https://oxu.az/feed", on: true, own: false, silent: true }, { kind: "telegram", name: "Mənim kanal", address: "t.me/menim", url: "https://t.me/s/menim", on: true, own: true, silent: false }]
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => {
      if (address === "/api/v1/social/news-places") {
        const body = init?.body ? JSON.parse(String(init.body)) : null
        if (body) sent.push({ address, method: init!.method!, body })
        if (body?.add === "sakit.az") return new Response(JSON.stringify({ code: "NO_FEED" }), { status: 422 })
        if (body?.add) news = [{ kind: "site", name: "Yeni", address: "yeni.az", url: "https://yeni.az/rss", on: true, own: true, silent: false }, ...news]
        if (body?.remove) news = news.filter((place) => place.url !== body.url)
        if (body && "on" in body) news = news.map((place) => (place.url === body.url ? { ...place, on: body.on } : place))
        return new Response(JSON.stringify({ data: news }))
      }
      if (fails) return new Response("{}", { status: 500 })
      if (init?.method) {
        const body = JSON.parse(String(init.body)); sent.push({ address, method: init.method, body })
        if (body.notice) { const { people, ...rest } = body.notice; data.notice = { ...data.notice, ...rest, ...(people ? { gets: people } : {}) } }
        if ("tone" in body) data.tone = body.tone
      }
      return new Response(JSON.stringify({ data }))
    }))
  })
  afterEach(async () => { await act(async () => root?.unmount()); host.remove(); vi.unstubAllGlobals() })

  it("each tile says how it stands; pressed it opens, pressed again it closes", async () => {
    await open()
    expect(["notice", "where", "tone", "legal"].map((tile) => el(`now-${tile}`).textContent)).toEqual(["İndi heç kimə xəbər getmir", "1 yerdə axtarılmır", "AI yazıya görə özü seçir", "Yeni yazılar siyahıya özü düşür"])
    expect(find("open-where")).toBeNull()
    data.places = data.places.filter((one: Json) => one.state !== "none")
    await act(async () => root?.unmount()); host.remove(); await open()
    expect(el("now-where").textContent).toBe("1 yerdə bütün brendlər axtarılmır")
    data.places = structuredClone(PAGE.places)
    await act(async () => root?.unmount()); host.remove(); await open()
    await press("tile-where")
    expect(window.location.search).toContain("open=where")
    expect(el("where-tiktok").textContent).toContain("Nümunə Su")
    expect(el("where-web").textContent).toContain("Hələ qoşulmayıb.")
    await press("tile-where")
    expect(find("open-where")).toBeNull()
  })

  it("whom, when and how are chosen after switching on, and the tile repeats it; the last person stays", async () => {
    await open("&open=notice")
    expect(find("told-u1")).toBeNull()
    await press("notice-switch"); await press("told-u2"); await press("when-morning"); await press("notice-mail")
    expect(sent.map((one) => one.body)).toEqual([{ notice: { enabled: true } }, { notice: { people: ["u1"] } }, { notice: { when: "morning" } }, { notice: { mail: true } }])
    expect(el("now-notice").textContent).toBe("Aynur: CRM bildirişi və e-poçt, hər səhər")
    expect((el("told-u1") as HTMLButtonElement).disabled).toBe(true)
    expect(el("said").textContent).toBe("Yadda saxlandı.")
  })

  it("shows how the chosen tone sounds, and says so when nothing was saved", async () => {
    await open("&open=tone")
    expect(find("tone-sample")).toBeNull()
    await press("tone-short")
    expect(el("tone-sample").textContent).toContain("Üzr istəyirik")
    fails = true
    await press("tone-warm")
    expect(el("said").getAttribute("role")).toBe("alert")
    expect(el("tone-short").getAttribute("aria-pressed")).toBe("true")
  })

  it("the legal list is switched by its own route and is not there for whoever may not see it", async () => {
    await open("&open=legal")
    await press("legal-switch")
    expect(sent).toEqual([{ address: "/api/v1/social/legal-policy", method: "PATCH", body: { enabled: false } }])
    expect(el("now-legal").textContent).toBe("Yeni yazılar siyahıya özü düşmür")
    await act(async () => root?.unmount()); host.remove()
    data.legal = null
    await open("&open=legal")
    expect([find("tile-legal"), find("open-legal")]).toEqual([null, null])
  })

  it("whoever may only read sees everything and changes nothing", async () => {
    data.write = false; data.notice.enabled = true
    await open("&open=notice")
    for (const id of ["notice-switch", "told-u1", "when-morning", "notice-mail"]) expect((el(id) as HTMLButtonElement).disabled, id).toBe(true)
    expect(find("expert-sources")).toBeNull()
  })

  it("the pages for a specialist are one press away", async () => {
    await open()
    expect(["sources", "media", "agent", "advanced"].map((view) => el(`expert-${view}`).getAttribute("href"))).toEqual(["sources", "media", "agent", "advanced"].map((view) => `/social-monitoring?scope=all&view=${view}`))
  })

  it("the news places: switched off, added after a check, deleted when they are the company's own", async () => {
    await open("&open=where"); await press("news-open")
    const names = () => [...host.querySelectorAll('[data-testid="news-place"] b')].map((one) => one.textContent)
    const type = async (id: string, value: string) => { await act(async () => { const input = el(id) as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }) }
    expect([names(), find("news-remove"), el("news-silent").textContent]).toEqual([["Oxu.az"], null, "Son dəfə oxunmadı"])
    await press("news-switch"); expect(sent.at(-1)!.body).toEqual({ url: "https://oxu.az/feed", on: false })
    expect([el("news-kind-site").textContent, find("news-silent")]).toEqual(["Saytlar: 0", null])
    await type("news-address", "sakit.az"); await press("news-add")
    expect([el("news-said").textContent, (el("news-address") as HTMLInputElement).value]).toEqual(["Saytda xəbər lenti (RSS) tapılmadı, ona görə oxuya bilmirik.", "sakit.az"])
    await type("news-address", "yeni.az"); await press("news-add")
    expect([el("news-said").textContent, names()]).toEqual(["Əlavə olundu: Yeni", ["Yeni", "Oxu.az"]])
    await press("news-kind-telegram"); await press("news-edit"); await type("news-edit-name", "Başqa ad"); await press("news-keep")
    expect(sent.at(-1)!.body).toEqual({ url: "https://t.me/s/menim", name: "Başqa ad" })
    await press("news-remove"); expect([sent.at(-1)!.body, names()]).toEqual([{ url: "https://t.me/s/menim", remove: true }, []])
  })
})
