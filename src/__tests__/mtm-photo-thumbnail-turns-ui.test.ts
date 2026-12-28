// @vitest-environment jsdom
/**
 * Audit 2026-12-28: «Fotolar» marked 7 of 28 tiles «Fayl tapılmadı» while every
 * file was on the disk — the page asked for all 28 at once, the upload proxy
 * refuses a person more than eight at a time, and one retry was not enough.
 * The real tile in jsdom: it loads in turns and retries before giving up.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MTM_PHOTO_RETRIES, PhotoThumbnailImg } from "@/components/mtm/photo-thumbnail-img"
import { PICTURES_AT_ONCE } from "@/lib/client/picture-turns"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root, container: HTMLDivElement

beforeEach(() => {
  vi.useFakeTimers()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const images = () => [...container.querySelectorAll("img")]

describe("a field photo tile", () => {
  it("asks for a few pictures at a time and lets the next one in when one has loaded", async () => {
    await act(async () => {
      root.render(createElement("div", null, Array.from({ length: 28 }, (_, i) =>
        createElement(PhotoThumbnailImg, { key: i, src: `/uploads/mtm-photos/p${i}.jpg?w=480`, className: "tile" }))))
    })
    expect(images()).toHaveLength(PICTURES_AT_ONCE)
    await act(async () => { images()[0].dispatchEvent(new Event("load")) })
    expect(images()).toHaveLength(PICTURES_AT_ONCE + 1)
  })

  it("retries a refused picture with a pause before it says the file is missing", async () => {
    const missing = vi.fn()
    await act(async () => { root.render(createElement(PhotoThumbnailImg, { src: "/uploads/mtm-photos/p.jpg?w=480", onFinalError: missing })) })
    const sources: string[] = []
    for (let attempt = 0; attempt <= MTM_PHOTO_RETRIES; attempt += 1) {
      const img = images()[0]
      sources.push(img.getAttribute("src")!)
      await act(async () => { img.dispatchEvent(new Event("error")) })
      await act(async () => { vi.advanceTimersByTime(10_000) })
    }
    expect(sources).toEqual([
      "/uploads/mtm-photos/p.jpg?w=480",
      "/uploads/mtm-photos/p.jpg?w=480&retry=1",
      "/uploads/mtm-photos/p.jpg?w=480&retry=2",
      "/uploads/mtm-photos/p.jpg?w=480&retry=3",
    ])
    expect(missing).toHaveBeenCalledTimes(1)
  })

  it("does not call a picture missing when a retry loads it", async () => {
    const missing = vi.fn()
    await act(async () => { root.render(createElement(PhotoThumbnailImg, { src: "/uploads/mtm-photos/q.jpg?w=480", onFinalError: missing })) })
    await act(async () => { images()[0].dispatchEvent(new Event("error")) })
    await act(async () => { vi.advanceTimersByTime(10_000) })
    await act(async () => { images()[0].dispatchEvent(new Event("load")) })
    expect(missing).not.toHaveBeenCalled()
  })
})
