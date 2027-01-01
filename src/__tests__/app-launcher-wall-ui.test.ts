// @vitest-environment jsdom
/**
 * «Все модули» — the menu as a wall of modules (owner 2026-12-13, after an Odoo
 * advert: «красиво сгруппированы и очень понятны… чтоб у нас так же»).
 *
 * The real component is mounted with the real menu and the Azerbaijani words a
 * client reads. What is checked is what a person does there: sees the blocks
 * and their modules, presses a module and gets its sections, follows one (the
 * wall closes and remembers the visit), types a word on a Latin keyboard and
 * finds the Azerbaijani section — and never sees what the role may not open.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { OrgNavContext } from "@/lib/nav-items"
import az from "../../messages/az.json"

const prefs = vi.hoisted(() => ({
  favorites: [] as string[],
  recents: [] as string[],
  visited: [] as string[],
  toggled: [] as string[],
}))
const pushed = vi.hoisted(() => [] as string[])

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (href: string) => { pushed.push(href) } }) }))
vi.mock("next/link", async () => {
  const React = await import("react")
  return {
    default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
      React.createElement("a", { href, ...rest }, children),
  }
})
vi.mock("@/contexts/launcher-prefs-context", () => ({
  useLauncherPrefs: () => ({
    favorites: prefs.favorites,
    recents: prefs.recents,
    isFavorite: (href: string) => prefs.favorites.includes(href),
    toggleFavorite: (href: string) => { prefs.toggled.push(href) },
    recordVisit: (href: string) => { prefs.visited.push(href) },
  }),
}))
const wallpaper = vi.hoisted(() => ({ active: false }))
vi.mock("@/hooks/use-wallpaper", () => ({
  useWallpaper: () => ({
    isWallpaperActive: wallpaper.active,
    wallpaperDef: wallpaper.active ? { id: "alpine", src: "/wallpapers/alpine-v4.mp4" } : null,
  }),
}))

import { AppLauncher } from "@/components/app-launcher"

// Everything the product has: the wall is checked against the whole menu.
const ADMIN: OrgNavContext = { plan: "enterprise", role: "superadmin", addons: ["ai", "voip"] }

let root: Root
let container: HTMLElement
let closed: boolean[]

async function mount(org: OrgNavContext = ADMIN, userName: string | null = "Rəşad Rəhimov") {
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, {
      locale: "az",
      messages: az,
      children: createElement(AppLauncher, { org, open: true, onOpenChange: (open: boolean) => { closed.push(open) }, userName }),
    } as ComponentProps<typeof NextIntlClientProvider>))
  })
  await act(async () => { await new Promise((done) => setTimeout(done, 30)) })
}

// The wall is portalled to <body>, outside the container.
const screen = () => document.querySelector<HTMLElement>(".mw-screen")!
const text = (node: Element | null = screen()) => (node?.textContent ?? "").replace(/\s+/g, " ").trim()
const tile = (id: string) => screen().querySelector<HTMLElement>(`[data-module="${id}"]`)
const block = (id: string) => screen().querySelector<HTMLElement>(`[data-testid="module-block-${id}"]`)
const panel = () => screen().querySelector<HTMLElement>('[data-testid="module-sections"]')
const click = async (node: Element | null | undefined) => {
  expect(node, "the thing to press is on the screen").toBeTruthy()
  await act(async () => { node!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })) })
}
async function type(value: string) {
  const input = screen().querySelector<HTMLInputElement>('input[type="search"]')!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  prefs.favorites = []
  prefs.recents = []
  prefs.visited = []
  prefs.toggled = []
  pushed.length = 0
  closed = []
  wallpaper.active = false
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
})

describe("«Bütün modullar»: the wall of modules", () => {
  it("greets the person and lays the menu out as blocks of modules, each with its own icon", async () => {
    await mount()
    expect(text()).toContain("Bütün modullar")
    expect(text()).toContain("Xoş gəldiniz, Rəşad")

    expect(text(block("sales"))).toContain("Müştərilər və satış")
    expect(text(block("sales"))).toContain("4 modul")
    expect([...block("sales")!.querySelectorAll("[data-module]")].map((node) => node.getAttribute("data-module")))
      .toEqual(["crm", "sales", "contracts", "meetings"])
    expect(text(tile("contracts"))).toContain("Müqavilələr")
    expect(text(tile("contracts"))).toContain("Şablondan imzaya və ödənişə qədər")
    expect(tile("contracts")!.querySelector("img")!.getAttribute("src")).toBe("/icons/modules/contracts.svg")

    for (const id of ["talk", "marketing", "money", "team", "insight"]) expect(block(id), id).toBeTruthy()
    // Nothing is unfolded until a module is pressed.
    expect(panel()).toBeNull()
  })

  it("opens a module's sections under its block, and folds them on a second press", async () => {
    await mount()
    await click(tile("contracts"))
    expect(tile("contracts")!.getAttribute("aria-expanded")).toBe("true")
    expect(text(panel())).toContain("Müqavilələr")
    expect(text(panel())).toContain("Modulu aç")
    const links = [...panel()!.querySelectorAll<HTMLAnchorElement>("a.mw-sec-tile")].map((a) => a.getAttribute("href"))
    expect(links).toContain("/contracts")
    expect(links).toContain("/contracts/templates")
    // The sections row follows its own block, not the end of the page.
    expect(block("sales")!.nextElementSibling).toBe(panel())

    // Another module takes the row over; the same one pressed again folds it.
    await click(tile("sales"))
    expect(tile("contracts")!.getAttribute("aria-expanded")).toBe("false")
    expect(panel()!.querySelector('a.mw-sec-tile[href="/deals"]')).toBeTruthy()
    await click(tile("sales"))
    expect(panel()).toBeNull()
  })

  it("gathers a large module's sections by what one comes to do, each group with its own set-up under it", async () => {
    await mount()
    await click(tile("sales"))
    const groups = [...panel()!.querySelectorAll<HTMLElement>("[data-group]")]
    expect(groups.map((g) => text(g.querySelector("h4")))).toEqual(["Yeni müştəri tapmaq", "Satışı aparmaq", "Planı və nəticəni görmək"])
    const hrefs = (g: HTMLElement, setup: boolean) =>
      [...g.querySelectorAll(`a.mw-sec-tile[data-setup="${setup}"]`)].map((a) => a.getAttribute("href"))
    expect(hrefs(groups[0], false)).toEqual(["/leads", "/ai-scoring"])
    expect(hrefs(groups[0], true)).toEqual(["/settings/web-to-lead", "/settings/lead-rules"])
    expect(text(groups[2])).toContain("Dövr ərzində nə dəyişdi")
    expect([...groups[2].querySelectorAll('[role="img"]')].map((mark) => mark.getAttribute("aria-label"))).toEqual(["Tənzimləmə", "Tənzimləmə"])

    await click(tile("field"))
    const setup = [...panel()!.querySelectorAll('a.mw-sec-tile[data-setup="true"]')].map((a) => a.getAttribute("href"))
    expect(setup).toContain("/mtm/settings")
  })

  it("draws every section as a tile with a picture of its own (owner 2027-01-01)", async () => {
    await mount()
    await click(tile("accounting"))
    const tiles = [...panel()!.querySelectorAll<HTMLElement>("a.mw-sec-tile")]
    expect(tiles).toHaveLength(16)
    const pictures = tiles.map((a) => a.querySelector("img")!.getAttribute("src"))
    expect(new Set(pictures).size).toBe(16)
    const bank = panel()!.querySelector('a.mw-sec-tile[href="/accounting/bank"]')!
    expect(bank.querySelector("img")!.getAttribute("src")).toBe("/icons/accounting/bank.svg")
    expect(text(bank)).toContain("Bank hesablarımızda nə qədər pul var")
    expect([...panel()!.querySelectorAll("h4")].map((h) => text(h)))
      .toEqual(["Pul", "Borclar və vergilər", "Ayın sonu və hesabatlar", "Əmlak və gömrük", "Panel və sazlanmalar"])
    // «Modulu aç» still leads to the panel, though money stands first.
    expect(panel()!.querySelector("a.mw-btn-main")!.getAttribute("href")).toBe("/accounting")
  })

  it("a small module stays one list, its set-up pages after the working ones", async () => {
    await mount()
    await click(tile("boards"))
    expect(panel()!.querySelector("[data-group]")).toBeNull()
    const links = [...panel()!.querySelectorAll("a.mw-sec-tile")].map((a) => a.getAttribute("data-setup"))
    expect(links).toEqual(["false", "false", "true"])
  })

  it("following a section closes the wall and remembers the visit; the star only pins", async () => {
    await mount()
    await click(tile("contracts"))
    const star = panel()!.querySelector('a.mw-sec-tile[href="/contracts/templates"]')!.parentElement!.querySelector("button.mw-pin")
    await click(star)
    expect(prefs.toggled).toEqual(["/contracts/templates"])
    expect(closed).toEqual([])

    await click(panel()!.querySelector('a.mw-sec-tile[href="/contracts/templates"]'))
    expect(prefs.visited).toEqual(["/contracts/templates"])
    expect(closed).toEqual([false])
  })

  it("a module of one section opens it straight away", async () => {
    await mount()
    const projects = tile("projects")!
    expect(projects.tagName).toBe("A")
    expect(projects.getAttribute("href")).toBe("/projects")
    await click(projects)
    expect(panel()).toBeNull()
    expect(prefs.visited).toEqual(["/projects"])
    expect(closed).toEqual([false])
  })

  it("finds an Azerbaijani section typed on a Latin keyboard, and Enter opens the first found", async () => {
    await mount()
    await type("muqavile")
    const results = screen().querySelector<HTMLElement>('[data-testid="module-wall-results"]')!
    expect(text(results)).toMatch(/^Tapıldı: \d+/)
    const first = results.querySelector<HTMLAnchorElement>("a.mw-sec")!
    expect(text(first)).toContain("Müqavilələr")
    expect(block("sales")).toBeNull()

    const input = screen().querySelector<HTMLInputElement>('input[type="search"]')!
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })) })
    expect(pushed).toEqual([first.getAttribute("href")])
    expect(closed).toEqual([false])
  })

  it("says so when nothing is found, and «Təmizlə» brings the blocks back", async () => {
    await mount()
    await type("zzzqqq")
    expect(text()).toContain("«zzzqqq» üzrə heç nə tapılmadı")
    await click([...screen().querySelectorAll("button")].find((b) => text(b) === "Təmizlə"))
    expect(block("sales")).toBeTruthy()
  })

  it("keeps the organization's settings in a strip of their own, unfolded on demand", async () => {
    await mount()
    const strip = screen().querySelector<HTMLElement>('[data-testid="module-wall-settings"]')!
    expect(text(strip)).toContain("Parametrlər")
    expect(strip.querySelector('a[href="/settings/users"]')).toBeTruthy()
    const all = [...strip.querySelectorAll("button")].find((b) => /^Bütün parametrlər · \d+$/.test(text(b)))
    await click(all)
    expect(panel()!.querySelectorAll("a.mw-sec-tile").length).toBeGreaterThan(10)
    expect(text(panel()!.querySelector("h4"))).toBe("Şirkət")
    expect(strip.nextElementSibling).toBe(panel())
  })

  it("shows what was pinned and opened last as shortcuts under the search", async () => {
    prefs.favorites = ["/deals"]
    prefs.recents = ["/contracts", "/deals", "/no-such-page"]
    await mount()
    const chips = [...screen().querySelectorAll<HTMLAnchorElement>('[data-testid="module-wall-shortcuts"] a')]
    expect(chips.map((a) => a.getAttribute("href"))).toEqual(["/deals", "/contracts"])
    expect(chips[0].querySelector("img")!.getAttribute("src")).toBe("/icons/sections/deal.svg")
  })

  it("draws nothing the role may not open: a seller without settings gets no settings strip", async () => {
    await mount({ plan: "enterprise", role: "sales", modules: { core: true, sales: true } }, null)
    expect(text()).toContain("Xoş gəldiniz")
    expect(text()).not.toContain("Xoş gəldiniz,")
    expect(tile("sales")).toBeTruthy()
    expect(tile("finance")).toBeNull()
    expect(tile("field")).toBeNull()
    expect(block("money")).toBeNull()
    expect(screen().querySelector('a[href="/settings/users"]')).toBeNull()
  })

  it("plays the person's wallpaper behind the blocks, and no video without one", async () => {
    await mount()
    expect(screen().querySelector("video")).toBeNull()
    expect(screen().getAttribute("data-wallpaper")).toBe("off")
    await act(async () => { root.unmount() })
    container.remove()

    wallpaper.active = true
    await mount()
    expect(screen().getAttribute("data-wallpaper")).toBe("on")
    expect(screen().querySelector("video")!.getAttribute("src")).toBe("/wallpapers/alpine-v4.mp4")
  })
})
