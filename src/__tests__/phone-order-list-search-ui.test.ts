// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => values?.query ? `${key}:${values.query}` : key,
}))
import { PhoneOrderList } from "@/components/pharmacy-orders/phone-order-list"
import { formatOrderDate } from "@/components/pharmacy-orders/phone-order-format"

/**
 * Owner 2026-12-03, on the order list: «даты не понятные», «добавить поиски … если надо будет что то найти,
 * также сортировки». On real React in jsdom: what the screen asks the server and what it shows.
 */
let container: HTMLDivElement
let root: Root
let requests: string[] = []
let more = false

const ROW = { id: "o-1", label: "TS-1008", status: "pending_review", createdAt: "2026-12-01T05:44:00Z", callStartedAt: "2026-12-01T05:44:00Z",
  pharmacyName: "Mərkəzi aptek", pharmacyIdentification: "phone_unique", total: "217.31", currency: "AZN", lineCount: 3, notFoundCount: 0, source: "phone" }

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  requests = []
  more = false
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!url.startsWith("/api/v1/pharmacy-orders?") && url !== "/api/v1/pharmacy-orders") return new Response("{}", { status: 404 })
    requests.push(url)
    const q = new URL(url, "http://localhost").searchParams.get("q")
    return new Response(JSON.stringify({ data: q === "yoxdur" ? [] : [ROW], more }), { status: 200 })
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const type = (value: string) => act(async () => {
  const input = container.querySelector<HTMLInputElement>('[data-testid="orders-search"]')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
})
const params = () => new URL(requests.at(-1)!, "http://localhost").searchParams

describe("order list: search, sorting and dates a person reads", () => {
  it("asks the server once the typing stops, not on every letter, and says when nothing is found", async () => {
    await act(async () => root.render(createElement(PhoneOrderList)))
    await flush()
    const before = requests.length
    await type("TS")
    await type("TS-10")
    await type("TS-1008")
    expect(requests.length).toBe(before)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)) })
    await flush()
    expect(requests.length).toBe(before + 1)
    expect(params().get("q")).toBe("TS-1008")
    expect(params().get("status")).toBe("pending_review")
    await type("yoxdur")
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)) })
    await flush()
    expect(container.textContent).toContain("searchNothing:yoxdur")
  })

  it("sorts by a column on click, flips it on the second, and says so on the header", async () => {
    await act(async () => root.render(createElement(PhoneOrderList)))
    await flush()
    expect(params().get("sort")).toBeNull()
    const header = (column: string) => container.querySelector<HTMLButtonElement>(`[data-testid="orders-sort-${column}"]`)!
    await act(async () => header("pharmacy").click())
    await flush()
    expect([params().get("sort"), params().get("dir")]).toEqual(["pharmacy", "asc"])
    expect(header("pharmacy").closest("th")!.getAttribute("aria-sort")).toBe("ascending")
    await act(async () => header("pharmacy").click())
    await flush()
    expect([params().get("sort"), params().get("dir")]).toEqual(["pharmacy", "desc"])
    await act(async () => header("total").click())
    await flush()
    expect([params().get("sort"), params().get("dir")]).toEqual(["total", "desc"])
    expect(header("pharmacy").closest("th")!.getAttribute("aria-sort")).toBe("none")
  })

  it("tells that the list stopped at its limit", async () => {
    more = true
    await act(async () => root.render(createElement(PhoneOrderList)))
    await flush()
    expect(container.querySelector('[data-testid="orders-more"]')!.textContent).toBe("listMore")
  })

  it("writes the month out instead of leaning on the browser, which printed «2026 M12 1»", () => {
    const now = new Date(2026, 11, 3, 11, 0)
    const at = (y: number, m: number, d: number, h = 9, min = 44) => new Date(y, m, d, h, min).toISOString()
    expect(formatOrderDate(at(2026, 11, 3), "az", true, now)).toBe("Bu gün, 09:44")
    expect(formatOrderDate(at(2026, 11, 2, 18, 5), "az", true, now)).toBe("Dünən, 18:05")
    expect(formatOrderDate(at(2026, 11, 1), "az", true, now)).toBe("1 dekabr, 09:44")
    expect(formatOrderDate(at(2025, 10, 28, 12, 47), "az", true, now)).toBe("28 noyabr 2025, 12:47")
    expect(formatOrderDate(at(2026, 11, 1), "ru", true, now)).toBe("1 декабря, 09:44")
    expect(formatOrderDate(at(2026, 0, 1, 0, 0), "en", true, new Date(2027, 0, 5))).toBe("January 1, 2026, 00:00")
    expect(formatOrderDate(at(2026, 11, 1), "az", false, now)).toBe("01.12.2026")
    expect(formatOrderDate(at(2026, 11, 1, 7, 5), "az", "time", now)).toBe("07:05")
    // Yesterday across a month and a year.
    expect(formatOrderDate(at(2026, 11, 31), "az", true, new Date(2027, 0, 1, 8))).toBe("Dünən, 09:44")
    expect(formatOrderDate("not a date", "az")).toBe("")
  })
})
