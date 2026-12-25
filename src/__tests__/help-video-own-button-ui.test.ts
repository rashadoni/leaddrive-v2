// @vitest-environment jsdom
/**
 * A screen with `ownButton` (the lead's card, 2026-12-25) says its films in its own top row: no strip above the page, and
 * the same player opens from the button. A screen that carries the flag and forgets the button would have no films at all.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const at = vi.hoisted(() => ({ path: "/leads/l1" }))
vi.mock("next/navigation", () => ({ usePathname: () => at.path }))
vi.mock("next-intl", () => ({ useLocale: () => "az", useTranslations: () => (key: string) => key }))
vi.mock("next/image", () => ({ default: ({ src }: { src: string }) => createElement("img", { src }) }))
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: unknown }) => children,
  TooltipTrigger: ({ children }: { children: unknown }) => children,
  TooltipContent: () => null,
}))

import { HelpVideoButton } from "@/components/help/help-video-button"
import { HelpVideoLauncher } from "@/components/help/help-video-launcher"
import { getHelpVideoForPath } from "@/content/help/video-assets"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe("the films of a screen with its own button", () => {
  let root: Root
  let host: HTMLDivElement
  const open = async (withButton: boolean) => {
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root.render(createElement("div", null, createElement(HelpVideoLauncher), withButton ? createElement(HelpVideoButton) : null)) })
  }
  beforeEach(() => { window.localStorage.clear(); vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined); vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue(undefined) })
  afterEach(async () => { await act(async () => { root.unmount() }); document.body.innerHTML = ""; vi.restoreAllMocks() })

  it("draws no strip on the lead's card, and the button opens the player with both films", async () => {
    at.path = "/leads/l1"
    await open(true)
    expect(host.querySelector("aside")).toBeNull()
    const button = host.querySelector<HTMLElement>('[data-testid="help-video-button"]')!
    expect(button.textContent).toBe("Video dərslik · 2")
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => { button.click() })
    expect(host.querySelector('[role="dialog"] video')).not.toBeNull()
    expect(host.querySelector("aside")).toBeNull()
  })

  it("leaves the strip where it was on every other screen", async () => {
    at.path = "/leads"
    await open(false)
    expect(host.querySelector("aside")).not.toBeNull()
  })

  it("the page that carries the flag draws the button", () => {
    expect(getHelpVideoForPath("/leads/l1", "az")?.ownButton).toBe(true)
    expect(readFileSync("src/app/(dashboard)/leads/[id]/page.tsx", "utf8")).toContain("<HelpVideoButton />")
  })
})
