// @vitest-environment jsdom
/**
 * A screen with several films plays them from one card (owner 2026-12-07, «Да, снимай»: the contract card is five
 * short films, not one long one). The card names how many there are, the player lists them, and a press plays that
 * film in the same player. A film opened by its own slug (the help drawer) still shows its screen's list.
 *
 * The list is the window's second column, not grey tags under the film (owner 2026-12-08, «они не заметные»): a frame,
 * a number and the length of each film, «İndi oynayır» on the playing one and «Baxılıb ✓» on the watched; under the film
 * «Növbəti: …» names the next one, and when a film ends the next starts by itself in five seconds.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const where = vi.hoisted(() => ({ path: "/contracts/cmx7fnozm00fxkpeweuraqvia", locale: "az" }))
vi.mock("next-intl", () => ({ useLocale: () => where.locale, useTranslations: () => (key: string) => key }))
vi.mock("next/navigation", () => ({ usePathname: () => where.path }))
vi.mock("next/image", () => ({ default: (props: Record<string, unknown>) => createElement("img", { src: props.src as string, alt: "" }) }))
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: unknown }) => children,
  TooltipTrigger: ({ children }: { children: unknown }) => children,
  TooltipContent: () => null,
}))

import { HelpVideoLauncher } from "@/components/help/help-video-launcher"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
function mount() {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(createElement(HelpVideoLauncher)))
}
beforeEach(() => {
  localStorage.clear()
  where.path = "/contracts/cmx7fnozm00fxkpeweuraqvia"
  where.locale = "az"
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const q = (id: string) => container.querySelector(`[data-testid="${id}"]`)
const open = (slug: string) => act(() => { window.dispatchEvent(new CustomEvent("leaddrive:open-help-video", { detail: { slug } })) })
const video = () => container.querySelector("video")
const films = () => [...container.querySelectorAll('[data-testid^="help-video-film-"]')].filter((b) => b.tagName === "BUTTON")

describe("the films of one screen", () => {
  it("the card says how many; the player lists them in order and plays the screen's own first", () => {
    mount()
    expect(q("help-video-film-count")?.textContent).toContain("6 video")
    open("contract-detail")
    expect(films().map((b) => b.getAttribute("data-testid"))).toEqual([
      "help-video-film-contract-detail",
      "help-video-film-contract-signing",
      "help-video-film-contract-documents",
      "help-video-film-contract-changes",
      "help-video-film-contract-ending",
      "help-video-film-record-discussion",
    ])
    expect(films()[0].getAttribute("aria-current")).toBe("true")
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-detail\.az\.VOICE\.mp4\?v=/)
    expect(container.querySelector("h2")?.textContent).toBe("Müqavilə kartı")
  })

  it("a press plays that film in the same player, under its own name", () => {
    mount()
    open("contract-detail")
    act(() => (q("help-video-film-contract-signing") as HTMLButtonElement).click())
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-signing\.az\.VOICE\.mp4\?v=/)
    expect(container.querySelector("h2")?.textContent).toBe("İmza")
    expect(q("help-video-film-contract-signing")?.getAttribute("aria-current")).toBe("true")
    expect(q("help-video-film-contract-detail")?.getAttribute("aria-current")).toBeNull()
  })

  it("a film opened by its own slug plays itself and still shows its screen's list", () => {
    mount()
    open("contract-ending")
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-ending\.az\.VOICE\.mp4\?v=/)
    expect(films()).toHaveLength(6)
    expect(q("help-video-film-contract-ending")?.getAttribute("aria-current")).toBe("true")
  })

  it("the contracts list's card holds the whole path, and a press keeps the list in place", () => {
    where.path = "/contracts"
    mount()
    expect(q("help-video-film-count")?.textContent).toContain("9 video")
    open("contracts")
    expect(films().map((b) => b.getAttribute("data-testid"))).toEqual([
      "help-video-film-contracts",
      "help-video-film-contract-new",
      "help-video-film-contract-new-person",
      "help-video-film-contract-from-word",
      "help-video-film-contract-detail",
      "help-video-film-contract-signing",
      "help-video-film-contract-documents",
      "help-video-film-contract-changes",
      "help-video-film-contract-ending",
    ])
    act(() => (q("help-video-film-contract-signing") as HTMLButtonElement).click())
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-signing\.az\.VOICE\.mp4\?v=/)
    expect(films()).toHaveLength(9)
    // the help drawer opening a film of the path on this screen keeps the path too
    open("contract-new")
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-new\.az\.VOICE\.mp4\?v=/)
    expect(films()).toHaveLength(9)
  })

  it("a screen with one film has no list", () => {
    where.path = "/contracts/milestones"
    mount()
    expect(q("help-video-film-count")).toBeNull()
    open("contract-milestones")
    expect(video()).not.toBeNull()
    expect(q("help-video-playlist")).toBeNull()
  })

  it("in Russian the same six films play, each the Russian recording under its Russian name", () => {
    where.locale = "ru"
    mount()
    open("contract-detail")
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-detail\.ru\.VOICE\.mp4\?v=/)
    expect(films()).toHaveLength(6)
    expect(container.querySelector("h2")?.textContent).toBe("Карточка договора")
    act(() => (q("help-video-film-contract-ending") as HTMLButtonElement).click())
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-ending\.ru\.VOICE\.mp4\?v=/)
    expect(container.querySelector("h2")?.textContent).toBe("Продление и конец договора")
  })
})

describe("finding one's way through the list", () => {
  const press = (id: string) => act(() => (q(id) as HTMLButtonElement).click())
  const playingSrc = () => video()?.getAttribute("src") ?? ""
  const end = () => act(() => { video()?.dispatchEvent(new Event("ended")) })

  it("the card shows a frame for every film, and a frame opens the player on that film", () => {
    where.path = "/contracts"
    mount()
    const frames = [...container.querySelectorAll('[data-testid^="help-video-card-film-"]')]
    expect(frames).toHaveLength(9)
    expect(frames[3].getAttribute("aria-label")).toBe("4. Hazır müqavilə Word faylından")
    expect(container.textContent).toContain("Videoları aç · 9")
    press("help-video-card-film-contract-signing")
    expect(playingSrc()).toMatch(/^\/api\/help-videos\/contract-signing\.az\.VOICE\.mp4\?v=/)
    expect(q("help-video-film-contract-signing")?.getAttribute("aria-current")).toBe("true")
  })

  it("the list names where one is, how long each film is, and the next one under the film", () => {
    where.path = "/contracts"
    mount()
    open("contract-new")
    expect(q("help-video-step")?.textContent).toBe("Video 2 / 9")
    expect(q("help-video-film-contract-new")?.textContent).toContain("İndi oynayır")
    // the length read from the master: 1:33 for the Azerbaijani «Yeni müqavilə» wizard, 0:54 for the Word film
    expect(q("help-video-film-contract-from-word")?.textContent).toContain("0:54")
    expect(q("help-video-next")?.textContent).toContain("Növbəti: Fiziki şəxslə müqavilə")
    press("help-video-next")
    expect(playingSrc()).toMatch(/contract-new-person\.az\.VOICE\.mp4/)
    press("help-video-previous")
    expect(playingSrc()).toMatch(/contract-new\.az\.VOICE\.mp4/)
    // the first film has nothing before it; the last one leads back to the first
    press("help-video-film-contracts")
    expect(q("help-video-previous")).toBeNull()
    press("help-video-film-contract-ending")
    expect(q("help-video-next")?.textContent).toContain("Birinci videoya qayıt")
    press("help-video-next")
    expect(playingSrc()).toMatch(/\/contracts\.az\.VOICE\.mp4/)
  })

  it("a film that ends is marked watched, and the next starts by itself after five seconds unless cancelled", () => {
    vi.useFakeTimers()
    try {
      where.path = "/contracts"
      mount()
      open("contracts")
      expect(q("help-video-seen-count")?.textContent).toBe("0 / 9 baxılıb")
      end()
      expect(q("help-video-up-next")?.textContent).toContain("2. Yeni müqavilə")
      expect(q("help-video-up-next-count")?.textContent).toBe("5 saniyəyə özü açılacaq")
      act(() => { vi.advanceTimersByTime(1000) })
      expect(q("help-video-up-next-count")?.textContent).toBe("4 saniyəyə özü açılacaq")
      // a second at a time, as the page lives it: each tick renders the next count
      for (let tick = 0; tick < 4; tick += 1) act(() => { vi.advanceTimersByTime(1000) })
      expect(playingSrc()).toMatch(/contract-new\.az\.VOICE\.mp4/)
      expect(q("help-video-up-next")).toBeNull()
      expect(q("help-video-film-contracts")?.textContent).toContain("Baxılıb")
      expect(q("help-video-seen-count")?.textContent).toBe("1 / 9 baxılıb")

      // «Ləğv et» keeps this film on the screen
      end()
      act(() => [...(q("help-video-up-next")?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Ləğv et")?.click())
      expect(q("help-video-up-next")).toBeNull()
      for (let tick = 0; tick < 8; tick += 1) act(() => { vi.advanceTimersByTime(1000) })
      expect(playingSrc()).toMatch(/contract-new\.az\.VOICE\.mp4/)
    } finally {
      vi.useRealTimers()
    }
  })

  it("the last film's end says all are watched and offers the start again", () => {
    where.path = "/contracts"
    mount()
    open("contract-ending")
    end()
    expect(q("help-video-up-next")?.textContent).toContain("Hamısına baxdınız")
    act(() => [...(q("help-video-up-next")?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Əvvəldən bax")?.click())
    expect(playingSrc()).toMatch(/\/contracts\.az\.VOICE\.mp4/)
  })

  it("watched stays watched in this browser, per language", () => {
    where.path = "/contracts"
    mount()
    open("contract-signing")
    end()
    act(() => root.unmount())
    container.remove()
    mount()
    open("contracts")
    expect(q("help-video-film-contract-signing")?.textContent).toContain("Baxılıb")
    act(() => root.unmount())
    container.remove()
    where.locale = "ru"
    mount()
    open("contracts")
    expect(q("help-video-film-contract-signing")?.textContent).not.toContain("Просмотрено")
  })
})
