// @vitest-environment jsdom
/**
 * The tour's frame stays on its target when the page moves under it (owner 2026-12-20: «Да, почини» — on a company
 * card the tour framed «Brend monitorinqi» while telling about the figures: the monitoring block loaded after the
 * tour had measured, and pushed the figures down). Nothing scrolls and the window keeps its size, so the frame must
 * notice the shift by itself. Real TourStep on real React; only the target's place on screen is stood in, as jsdom
 * has no layout.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TourStep, TARGET_SETTLE_MS } from "@/components/tour/tour-step"

let root: Root
let host: HTMLDivElement
let target: HTMLDivElement
let place = { top: 200, left: 40, width: 600, height: 120 }
let now = 0

const rectOf = () => ({ ...place, x: place.left, y: place.top, right: place.left + place.width, bottom: place.top + place.height, toJSON: () => ({}) }) as DOMRect
const frames: FrameRequestCallback[] = []
const runFrame = () => act(() => { const pending = frames.splice(0); pending.forEach((cb) => cb(now)) })
const ring = () => [...document.querySelectorAll<HTMLElement>("div.ring-2")].pop()!

beforeEach(() => {
  place = { top: 200, left: 40, width: 600, height: 120 }
  now = 1_000_000
  vi.spyOn(Date, "now").mockImplementation(() => now)
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length })
  vi.stubGlobal("cancelAnimationFrame", () => { frames.length = 0 })
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 714 })
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1470 })
  target = document.createElement("div")
  target.setAttribute("data-tour-id", "company-kpi")
  target.getBoundingClientRect = rectOf
  target.scrollIntoView = vi.fn()
  document.body.appendChild(target)
  host = document.createElement("div")
  document.body.appendChild(host)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  root = createRoot(host)
  act(() => {
    root.render(createElement(TourStep, {
      targetId: "company-kpi", title: "Hesab sağlamlığı", description: "", step: 0, totalSteps: 2,
      onNext: () => {}, onPrev: () => {}, onSkip: () => {}, isFirst: true, isLast: false,
    }))
  })
})

afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  frames.length = 0
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("the tour frame follows its target", () => {
  it("moves with the target when a block above it loads late", () => {
    expect(ring().style.top).toBe("192px")
    place = { ...place, top: 300 }
    runFrame()
    expect(ring().style.top).toBe("292px")
    expect(target.scrollIntoView).not.toHaveBeenCalled()
  })

  it("brings a target pushed out of view back while the page settles, and only then", () => {
    place = { ...place, top: 690 }
    runFrame()
    expect(ring().style.top).toBe("682px")
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1)

    now += TARGET_SETTLE_MS + 1
    place = { ...place, top: 900 }
    runFrame()
    expect(ring().style.top).toBe("892px")
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it("stops following when the step closes", () => {
    act(() => root.unmount())
    root = createRoot(host)
    expect(frames.length).toBe(0)
  })
})
