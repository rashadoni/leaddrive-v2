// @vitest-environment jsdom
// The inline select of a table cell (own fields of a deal, a task's status) opens upwards when the table would clip
// it below. Recording the deals guide (2026-12-07): the deals list's next-to-last row showed two of its four choices.
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "az" }))

import { InlineSelectCell } from "@/components/tasks/inline-tasks-table"

let root: Root
let container: HTMLDivElement
const rects = new Map<Element, { top: number; bottom: number }>()
const originalRect = Element.prototype.getBoundingClientRect
const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const r = rects.get(this) ?? { top: 0, bottom: 0 }
    return { ...r, left: 0, right: 0, width: 0, height: r.bottom - r.top, x: 0, y: r.top, toJSON: () => r } as DOMRect
  }
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return this.hasAttribute("data-inline-select-menu") ? 140 : 0 } })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  rects.clear()
  Element.prototype.getBoundingClientRect = originalRect
  if (originalHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", originalHeight)
})

async function openIn(rowTop: number) {
  container = document.createElement("div")
  const table = document.createElement("div")
  table.style.overflowX = "auto"
  container.appendChild(table)
  document.body.appendChild(container)
  root = createRoot(table)
  await act(async () => {
    root.render(createElement(InlineSelectCell, { value: "", options: ["Nağd", "Kart", "Hissə-hissə"], labels: {}, badgeClasses: {}, onSave: vi.fn(async () => {}), placeholder: "Seçin..." }))
  })
  rects.set(table, { top: 0, bottom: 400 })
  rects.set(table.firstElementChild!, { top: rowTop, bottom: rowTop + 24 })
  await act(async () => { table.querySelector("button")!.click() })
  return table.querySelector("[data-inline-select-menu]")!
}

describe("an inline select near the bottom of its table", () => {
  it("opens downwards where there is room below", async () => {
    const menu = await openIn(40)
    expect(menu.getAttribute("data-inline-select-menu")).toBe("down")
    expect(menu.className).toContain("mt-1")
  })

  it("opens upwards in the table's last rows, so every choice is seen", async () => {
    const menu = await openIn(340)
    expect(menu.getAttribute("data-inline-select-menu")).toBe("up")
    expect(menu.className).toContain("bottom-full")
    expect(menu.textContent).toContain("Hissə-hissə")
  })
})
