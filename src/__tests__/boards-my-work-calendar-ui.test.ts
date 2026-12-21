// @vitest-environment jsdom
/**
 * «Təqvim» of Mənim işlərim (owner, 2026-11-10: «Да, под Bordio» → «Давай, по
 * макету»): days as columns, the waiting list beside them, cards with the
 * real Russian copy. Dragging itself is covered by the boards browser run.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
// The page reads who is looking (the new task is theirs by default).
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => window.location.pathname }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-me" } }, status: "authenticated" }) }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  return {
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "ru", messages: ru as never, namespace: namespace as never }),
    useLocale: () => "ru",
  }
})
vi.mock("@/components/tasks/task-panel/task-panel", () => ({
  TaskPanel: ({ taskId }: { taskId: string }) => createElement("div", { "data-testid": "task-panel", "data-task": taskId }),
}))

const tz = process.env.TZ
process.env.TZ = "Asia/Baku"
afterAll(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz })

const { default: MyWorkPage } = await import("@/app/(dashboard)/boards/mine/page")
const { localDayKey, planForDay, shiftDayKey } = await import("@/lib/tasks/my-work-calendar")

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const today = localDayKey(new Date())
const dueIn = (n: number) => new Date(`${shiftDayKey(today, n)}T23:59:59`).toISOString()
const DIVISIONS = [
  { id: "z1", name: "Zeytun", color: "#6554C0", boardColumns: [] },
  { id: "mx", name: "Cust-Serv / 2026", color: "#00B8D9", boardColumns: [] },
]
const OPEN = [
  { id: "w-late", title: "53 Sabunçu", status: "todo", priority: "high", dueDate: dueIn(-8), plans: [], divisionId: "mx", _count: { comments: 1, attachments: 0 } },
  { id: "w-soon", title: "74 Nizami", status: "todo", priority: "critical", dueDate: dueIn(1), plans: [], divisionId: "mx", _count: { comments: 4, attachments: 4 } },
  { id: "d-today", title: "Banner", status: "in_progress", priority: "critical", dueDate: dueIn(0), plans: [planForDay(today)], divisionId: "z1" },
]
// Finished, never given a day: Bordio keeps it in the waiting list (53 Sabunçu in Nazrin's).
const FINISHED_WAITING = [
  { id: "w-done", title: "53 Sabunçu Posterminal", status: "done", priority: "high", dueDate: dueIn(-3), plans: [], divisionId: "mx" },
]
const FINISHED = [
  { id: "d-done", title: "Aksiya Email", status: "done", priority: "medium", dueDate: null, plans: [planForDay(shiftDayKey(today, -1))], divisionId: "mx" },
]

let container: HTMLDivElement
let root: Root
let urls: string[]
beforeEach(() => {
  urls = []
  window.history.replaceState(null, "", "/boards/mine?view=calendar")
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1200 })
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url)
    if (url === "/api/v1/divisions") return new Response(JSON.stringify({ success: true, data: { divisions: DIVISIONS } }))
    if (url.includes("open=1")) return new Response(JSON.stringify({ success: true, data: { tasks: OPEN, total: OPEN.length } }))
    if (url.includes("unplanned=1")) return new Response(JSON.stringify({ success: true, data: { tasks: FINISHED_WAITING, total: 1 } }))
    if (url.includes("planFrom=")) return new Response(JSON.stringify({ success: true, data: { tasks: FINISHED, total: 1 } }))
    return new Response(JSON.stringify({ success: true, data: { tasks: [], total: 0 } }))
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
})
const flush = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() })
const render = async () => {
  await act(async () => { root.render(createElement(MyWorkPage)) })
  await flush()
}
const ids = (sel: string) => [...container.querySelectorAll(`${sel} [data-testid="my-work-card"]`)].map((c) => c.getAttribute("data-task-id"))

describe("Mənim işlərim → Təqvim", () => {
  it("opens from ?view=calendar with four days from yesterday on a laptop width", async () => {
    await render()
    expect(container.querySelector('[data-testid="my-work-view-calendar"]')?.getAttribute("aria-pressed")).toBe("true")
    const days = [...container.querySelectorAll('[data-testid="my-work-day"]')].map((d) => d.getAttribute("data-day"))
    expect(days).toEqual([shiftDayKey(today, -1), today, shiftDayKey(today, 1), shiftDayKey(today, 2)])
  })

  it("puts planned tasks on their day — finished ones too, read for the days in view by my own plan — and the rest in the waiting list", async () => {
    await render()
    expect(ids(`[data-day="${today}"]`)).toEqual(["d-today"])
    expect(ids(`[data-day="${shiftDayKey(today, -1)}"]`)).toEqual(["d-done"])
    // Bordio's order — the latest deadline first — and the finished one among them.
    expect(ids('[data-testid="my-work-waiting"]')).toEqual(["w-soon", "w-done", "w-late"])
    expect(urls.some((u) => u.includes("mine=1&status=done,completed,cancelled&unplanned=1"))).toBe(true)
    const finishedRead = urls.filter((u) => u.includes("planFrom=")).at(-1)!
    expect(finishedRead).toContain(`mine=1&status=done,completed,cancelled&planFrom=${shiftDayKey(today, -1)}&planTo=${shiftDayKey(today, 2)}`)
    expect(container.querySelector('[data-testid="my-work-waiting"] h2')?.textContent).toBe("Лист ожидания 3")
    expect(container.querySelector(`[data-day="${today}"] [data-testid="my-work-day-count"]`)?.textContent).toBe("1 задача")
  })

  it("says how pressing the deadline is, in days", async () => {
    await render()
    const due = (id: string) => container.querySelector(`[data-task-id="${id}"] [data-testid="my-work-card-due"]`)?.textContent
    expect(due("w-late")).toBe("просрочено на 8 дней")
    expect(due("w-soon")).toBe("срок завтра")
    expect(due("d-today")).toBe("срок сегодня")
    expect(container.querySelector('[data-task-id="d-done"] [data-testid="my-work-card-due"]')).toBeNull()
    // In the waiting list a finished task looks like the rest: deadline shown, not struck through.
    expect(due("w-done")).toBe("просрочено на 3 дня")
    expect(container.querySelector('[data-task-id="w-done"] .line-through')).toBeNull()
    // On its day a finished card is greyed, as in Bordio — nothing struck through, priority still there.
    expect(container.querySelector('[data-task-id="d-done"] .line-through')).toBeNull()
    expect(container.querySelector('[data-task-id="d-done"]')?.className).toContain("bg-gray-50")
    expect(container.querySelector('[data-task-id="d-done"]')?.textContent).toContain("Средний")
  })

  it("steps one day at a time, and «Сегодня» comes back", async () => {
    await render()
    await act(async () => { (container.querySelector('[data-testid="my-work-calendar-next"]') as HTMLButtonElement).click() })
    await flush()
    expect(container.querySelector('[data-testid="my-work-day"]')?.getAttribute("data-day")).toBe(today)
    await act(async () => { (container.querySelector('[data-testid="my-work-calendar-today"]') as HTMLButtonElement).click() })
    await flush()
    expect(container.querySelector('[data-testid="my-work-day"]')?.getAttribute("data-day")).toBe(shiftDayKey(today, -1))
  })

  it("a card opens the task panel; «Список» goes back to the list", async () => {
    await render()
    await act(async () => { (container.querySelector('[data-task-id="w-soon"]') as HTMLElement).click() })
    expect(container.querySelector('[data-testid="task-panel"]')?.getAttribute("data-task")).toBe("w-soon")
    await act(async () => { (container.querySelector('[data-testid="my-work-view-list"]') as HTMLButtonElement).click() })
    expect(container.querySelector('[data-testid="my-work-calendar"]')).toBeNull()
    // The list is the default and is not written; the address names the open card (task-in-address.ts).
    expect(window.location.search).toBe("?task=w-soon")
  })
})

describe("Mənim işlərim → Təqvim, laid out as Bordio's (owner, 2026-11-11: «Как в Bordio»)", () => {
  it("runs the lanes down to the window's edge and keeps a long waiting list scrolling in its own column", async () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ id: `w${i}`, title: `Gözləyən ${i}`, status: "todo", priority: "medium", dueDate: dueIn(-i), plans: [], divisionId: "mx" }))
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/v1/divisions") return new Response(JSON.stringify({ success: true, data: { divisions: DIVISIONS } }))
      if (url.includes("open=1")) return new Response(JSON.stringify({ success: true, data: { tasks: many, total: many.length } }))
      return new Response(JSON.stringify({ success: true, data: { tasks: [], total: 0 } }))
    }))
    // The calendar sits 300 px from the top of a 900 px window, in a <main> padded 32 px at the bottom.
    const main = document.createElement("main")
    main.style.paddingBottom = "32px"
    container.replaceWith(main)
    main.appendChild(container)
    const innerHeight = window.innerHeight
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 })
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 300, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 300, toJSON: () => ({}) })
    try {
      await render()
      const lanes = container.querySelector('[data-testid="my-work-lanes"]') as HTMLElement
      expect(lanes.style.height).toBe("568px")
      // A short window (Togrul's: 699 px, the video-lesson card above): the lanes end at the
      // window's edge — 699 − 312 − 32 = 355 — and do not push the page past it.
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 699 })
      rect.mockReturnValue({ top: 312, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 312, toJSON: () => ({}) })
      await act(async () => { window.dispatchEvent(new Event("resize")) })
      expect(lanes.style.height).toBe("355px")
      // All 150 are in the column (no «show more» stretching the page), and the column scrolls itself.
      expect(container.querySelectorAll('[data-testid="my-work-waiting"] [data-testid="my-work-card"]')).toHaveLength(150)
      expect(container.querySelector('[data-testid="my-work-waiting-scroll"]')?.className).toContain("overflow-y-auto")
      // Days are lanes split by a hairline, not boxes; today is marked by its header only.
      const todayLane = container.querySelector(`[data-day="${today}"]`) as HTMLElement
      expect(todayLane.className).not.toContain("rounded")
      expect(todayLane.firstElementChild?.className).toContain("border-b-[#EA580C]")
    } finally {
      rect.mockRestore()
      Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight })
      main.replaceWith(container)
    }
  })
})
