// @vitest-environment jsdom
/**
 * The small pictures of «Materiallar» on a full page. The server gives one person eight files at once and refuses the
 * rest, so thirty tiles asked together left twelve broken (measured on a build, 2026-12-23). Real components in jsdom;
 * a picture «arrives» or is refused when the test says so.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MaterialPicture, PICTURE_RETRY_MS } from "@/components/inbox/materials/material-picture"
import { PICTURES_AT_ONCE } from "@/lib/client/picture-turns"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
const address = (n: number) => `/uploads/inbox/o/${n}.jpg`
const show = (sources: Array<string | null>) => act(async () => {
  root.render(createElement("div", null, sources.map((src, i) => createElement(MaterialPicture, { key: i, kind: "image", src }))))
})
const asked = () => [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"))
const settle = (src: string, how: "load" | "error") => act(async () => {
  container.querySelector(`img[src="${src}"]`)!.dispatchEvent(new Event(how))
})

beforeEach(() => {
  vi.useFakeTimers()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the pictures of a full library", () => {
  it("are asked for a few at a time, and every one of them comes", async () => {
    await show(Array.from({ length: 30 }, (_, i) => address(i)))
    const came = new Set<string>()
    while (came.size < 30) {
      const inFlight = asked().filter((src) => !came.has(src!))
      expect(inFlight.length).toBeGreaterThan(0)
      expect(inFlight.length).toBeLessThanOrEqual(PICTURES_AT_ONCE)
      await settle(inFlight[0]!, "load")
      came.add(inFlight[0]!)
    }
    expect(asked()).toHaveLength(30)
  })

  it("ask again when the server was busy, and show the drawing — not a broken picture — when it never came", async () => {
    await show([address(1)])
    await settle(address(1), "error")
    expect(asked()).toEqual([])
    await act(async () => { vi.advanceTimersByTime(PICTURE_RETRY_MS[0]) })
    expect(asked()).toEqual([`${address(1)}?again=1`])
    await settle(`${address(1)}?again=1`, "load")
    expect(asked()).toEqual([`${address(1)}?again=1`])

    await show([address(2)])
    await settle(address(2), "error")
    for (const [index, wait] of PICTURE_RETRY_MS.entries()) {
      await act(async () => { vi.advanceTimersByTime(wait) })
      await settle(`${address(2)}?again=${index + 1}`, "error")
    }
    expect(asked()).toEqual([])
    expect(container.querySelector("svg")).not.toBeNull()
  })

  it("a page left in the middle gives its turns back, and the browser's own copy needs none", async () => {
    await show(Array.from({ length: 10 }, (_, i) => address(i)))
    await show([])
    await show(["blob:one", ...Array.from({ length: PICTURES_AT_ONCE }, (_, i) => address(100 + i))])
    expect(asked()).toHaveLength(1 + PICTURES_AT_ONCE)
  })

  it("wait until they are near the screen", async () => {
    const seen: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = []
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) { seen.push(callback) } observe() {} disconnect() {} })
    await show([address(1), address(2)])
    expect(asked()).toEqual([])
    await act(async () => { seen[1]([{ isIntersecting: true }]) })
    expect(asked()).toEqual([address(2)])
  })
})
