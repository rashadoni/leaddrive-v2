// @vitest-environment jsdom
/**
 * «Brendlər» on real React, in Azerbaijani, with the network stubbed (owner 2026-12-25, docs/mockups/social-monitoring).
 * What a save does to the searches is proved in social-findings-postgres.test.ts; here — what the screen sends and says.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Json
const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => { const router = { push }; return { useRouter: () => router } })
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

import { BrandsBoard } from "@/components/social/findings/brands-board"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const place = (name: string, on = true, state = "ok") => ({ place: name, on, state, at: null })
const BRAND = { id: "b1", name: "Nümunə Çay", logoUrl: null, active: true, words: ["Nümunə Çay", "Numune Cay"], not: ["çay dəsgahı"], pages: [{ url: "https://instagram.com/numune", place: "instagram" }], places: [place("instagram"), place("facebook", true, "paused"), place("tiktok", false), place("youtube"), place("web", false, "none")], comments: false, newsWatch: false, newsHomeOnly: false, newsLink: false, version: "v1", write: true }

describe("«Brendlər»", () => {
  let root: Root | null = null
  let host: HTMLDivElement
  let brand: Json
  let refusal: Json | null
  let sent: Array<{ address: string; method: string; body: Json }>
  const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const el = (id: string) => { const node = find(id); if (!node) throw new Error(`not on the screen: ${id}`); return node }
  const press = async (node: HTMLElement) => { await act(async () => { node.click() }); await settle() }
  const type = async (id: string, value: string) => { await act(async () => { const input = el(id) as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }) }
  const open = async (search: string) => {
    window.history.replaceState(null, "", `/social-monitoring?${search}`)
    host = document.createElement("div"); document.body.append(host); root = createRoot(host)
    await act(async () => { root!.render(createElement(BrandsBoard, { search })) }); await settle()
  }
  beforeEach(() => {
    brand = structuredClone(BRAND); refusal = null; sent = []; push.mockClear()
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => {
      if (init?.method) {
        const body = init.body ? JSON.parse(String(init.body)) : {}
        sent.push({ address, method: init.method, body })
        if (refusal) return new Response(JSON.stringify(refusal), { status: 409 })
        if (init.method === "PATCH") brand = { ...brand, active: body.active, version: "v2" }
        else brand = { ...brand, ...body, id: "b1", version: "v2", pages: (body.pages ?? []).map((url: string) => ({ url, place: "instagram" })), places: brand.places.map((one: Json) => ({ ...one, on: (body.places ?? []).includes(one.place) })) }
        return new Response(JSON.stringify({ data: brand }))
      }
      const week = { total: 4, bad: 1, neu: 3, good: 0 }
      return new Response(JSON.stringify({ data: address.endsWith("/brands") ? { capped: false, write: brand.write, brands: [{ ...brand, week }, { ...brand, id: "b2", name: "Nümunə Su", active: false, week: { total: 0, bad: 0, neu: 0, good: 0 } }] } : brand }))
    }))
  })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; host?.remove(); vi.unstubAllGlobals() })

  it("shows the followed first, the stopped apart, and says where nobody looks", async () => {
    await open("view=monitors")
    expect(el("brands-stopped").textContent).toContain("Nümunə Su")
    expect(el("brands-stopped").textContent).not.toContain("Nümunə Çay")
    expect(el("brand-b1").querySelector("[data-testid=brand-state]")!.textContent).toBe("İndi avtomatik axtarılmır: Facebook.")
    expect(el("brand-week-bad").getAttribute("href")).toBe("/social-monitoring?scope=all&view=mentions&subjectId=b1&shelf=any&days=7&tone=bad")
    expect(el("brand-open").getAttribute("href")).toBe("/social-monitoring?view=monitors&brand=b1")
  })

  it("sends the whole brand with the word still in the field, and comments off as they stand", async () => {
    await open("view=monitors&brand=b1")
    expect(find("brand-save")).toBeNull()
    await type("type-words", "Нумуне Чай")
    await press(el("brand-save"))
    expect(sent).toEqual([{ address: "/api/v1/social/brands/b1", method: "PUT", body: { name: "Nümunə Çay", words: ["Nümunə Çay", "Numune Cay", "Нумуне Чай"], not: ["çay dəsgahı"], pages: ["https://instagram.com/numune"], places: ["instagram", "facebook", "youtube"], comments: false, newsWatch: false, newsHomeOnly: false, version: "v1" } }])
    expect(el("brand-save-bar").textContent).toContain("Yadda saxlanıldı.")
    await type("type-words", "Beşinci")
    await press(el("add-words")); await press(el("brand-save"))
    expect(sent[1].body.version).toBe("v2")
  })

  it("says a word is on the list already, and a save is not held by one left in the field", async () => {
    await open("view=monitors&brand=b1")
    await type("type-words", "numunecay"); await press(el("add-words"))
    expect(el("wrong-words").textContent).toBe("«numunecay» artıq siyahıdadır.")
    await type("type-not", "yeni söz"); await press(el("brand-save"))
    expect(sent[0].body).toMatchObject({ words: ["Nümunə Çay", "Numune Cay"], not: ["çay dəsgahı", "yeni söz"] })
  })

  it("news sites switched on bring the free watch with them, and it can be left without the place", async () => {
    await open("view=monitors&brand=b1")
    expect(find("news-watch")).toBeNull()
    await press(el("place-web").querySelector("button")!)
    expect([el("news-watch").getAttribute("aria-checked"), el("place-web").textContent!.includes("Pulsuzdur")]).toEqual(["true", true])
    expect(el("news-home-only").getAttribute("aria-checked")).toBe("false")
    await press(el("news-home-only"))
    await press(el("brand-save"))
    expect([sent[0].body.newsWatch, sent[0].body.newsHomeOnly, sent[0].body.places.includes("web")]).toEqual([true, true, true])
    await press(el("news-watch")); await press(el("brand-save"))
    expect(sent[1].body.newsWatch).toBe(false)
  })

  it("keeps the name among the words, removes the others by a press", async () => {
    await open("view=monitors&brand=b1")
    const remove = [...el("words").querySelectorAll("button")]
    expect(remove.map((button) => button.getAttribute("aria-label"))).toEqual(["Sil: Numune Cay"])
    await press(remove[0]); await press(el("brand-save"))
    expect(sent[0].body.words).toEqual(["Nümunə Çay"])
  })

  it("warns about the price of comments before they are on; only a press switches them on", async () => {
    await open("view=monitors&brand=b1")
    expect(el("comments-price").textContent).toContain("ödənişlidir")
    expect(el("comments").getAttribute("aria-checked")).toBe("false")
    await press(el("comments")); await press(el("brand-save"))
    expect(sent[0].body.comments).toBe(true)
  })

  it("stops and follows the whole brand by one button, never over unsaved changes", async () => {
    await open("view=monitors&brand=b1")
    await type("type-words", "Yeni")
    expect((el("brand-turn") as HTMLButtonElement).disabled).toBe(true)
    await type("type-words", "")
    await press(el("brand-turn"))
    expect(sent).toEqual([{ address: "/api/v1/social/brands/b1", method: "PATCH", body: { active: false } }])
    expect(el("brand-switch").dataset.active).toBe("false")
    expect(el("brand-turn").textContent).toBe("İzləməyə başla")
    expect(find("brand-remove")).not.toBeNull()
  })

  it("does not say «we look» of a brand searched only by hand", async () => {
    await open("view=monitors&brand=b1")
    expect(el("brand-switch").textContent).toContain("axtarırıq")
    await act(async () => { root?.unmount() }); host.remove()
    brand.places = [place("instagram", true, "paused"), place("web", true, "none")]
    await open("view=monitors&brand=b1")
    expect(el("brand-switch").textContent).toContain("yalnız əl ilə")
  })

  it("says a refusal at its field and in words, and keeps what was typed", async () => {
    await open("view=monitors&brand=b1")
    await type("type-pages", "sadəcə söz"); await press(el("brand-save"))
    expect(el("wrong-pages").textContent).toContain("sadəcə söz"); expect(sent).toEqual([])
    await type("type-pages", "instagram.com/basqa")
    refusal = { code: "PAGE_TAKEN", detail: { page: "https://instagram.com/basqa", brand: "Nümunə Su" } }
    await press(el("brand-save"))
    expect(el("wrong-pages").textContent).toContain("«Nümunə Su»")
    refusal = { code: "STALE" }
    await press(el("brand-save"))
    expect(el("wrong-all").textContent).toContain("başqası dəyişib")
    expect((el("type-pages") as HTMLInputElement).value).toBe("instagram.com/basqa")
  })

  it("a new brand starts with the name the company card gave, comments off, and opens once made", async () => {
    await open("view=monitors&newMonitoringName=N%C3%BCmun%C9%99%20Su")
    expect((el("brand-name") as HTMLInputElement).value).toBe("Nümunə Su")
    await press(el("brand-save"))
    expect(sent[0]).toMatchObject({ address: "/api/v1/social/brands", method: "POST", body: { name: "Nümunə Su", words: [], comments: false, places: ["instagram", "facebook", "tiktok", "youtube"] } })
    expect(sent[0].body).not.toHaveProperty("version")
    expect(push).toHaveBeenCalledWith("/social-monitoring?view=monitors&brand=b1")
  })

  it("asks before leaving with unsaved changes; a reader sees the brand and changes nothing", async () => {
    await open("view=monitors&brand=b1")
    await type("type-not", "başqa"); await press(el("brands-back"))
    expect(document.body.textContent).toContain("Dəyişikliklər yadda saxlanılmayıb")
    await act(async () => { root?.unmount() }); host.remove()
    brand.write = false
    await open("view=monitors&brand=b1")
    for (const id of ["brand-turn", "brand-save", "type-words", "brand-by-hand"]) expect(find(id), id).toBeNull()
    expect((el("comments") as HTMLButtonElement).disabled).toBe(true)
  })
})
