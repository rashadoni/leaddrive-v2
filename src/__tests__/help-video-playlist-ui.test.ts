// @vitest-environment jsdom
/**
 * A screen with several films plays them from one card (owner 2026-12-07, «Да, снимай»: the contract card is five
 * short films, not one long one). The card names how many there are, the player lists them, and a press plays that
 * film in the same player. A film opened by its own slug (the help drawer) still shows its screen's list.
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
    expect(q("help-video-film-count")?.textContent).toContain("5 video")
    open("contract-detail")
    expect(films().map((b) => b.getAttribute("data-testid"))).toEqual([
      "help-video-film-contract-detail",
      "help-video-film-contract-signing",
      "help-video-film-contract-documents",
      "help-video-film-contract-changes",
      "help-video-film-contract-ending",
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
    expect(films()).toHaveLength(5)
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

  it("in Russian the same five films play, each the Russian recording under its Russian name", () => {
    where.locale = "ru"
    mount()
    open("contract-detail")
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-detail\.ru\.VOICE\.mp4\?v=/)
    expect(films()).toHaveLength(5)
    expect(container.querySelector("h2")?.textContent).toBe("Карточка договора")
    act(() => (q("help-video-film-contract-ending") as HTMLButtonElement).click())
    expect(video()?.getAttribute("src")).toMatch(/^\/api\/help-videos\/contract-ending\.ru\.VOICE\.mp4\?v=/)
    expect(container.querySelector("h2")?.textContent).toBe("Продление и конец договора")
  })
})
