// @vitest-environment jsdom
/**
 * «Mənim işlərim» (owner, 2026-11-10: «Давай, по макету»): the person's own
 * tasks from every board, grouped by due day, rendered with the real Russian
 * copy; the tick moves a task into its board's «done» column and back.
 */
import { StrictMode, act, createElement } from "react"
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
  TaskPanel: ({ taskId, onClose }: { taskId: string; onClose: () => void }) => createElement(
    "div",
    { "data-testid": "task-panel", "data-task": taskId },
    createElement("button", { "data-testid": "task-panel-close", onClick: onClose }),
  ),
}))

import MyWorkPage from "@/app/(dashboard)/boards/mine/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Baku before the fixture dates below are made: the page groups by the person's own day.
const tz = process.env.TZ
process.env.TZ = "Asia/Baku"
afterAll(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz })

const day = (offset: number) => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, 23, 59, 59).toISOString()
}
const columns = [
  { key: "c_todo", label: "Yeni", mapsToStatus: "todo", sortOrder: 1 },
  { key: "c_work", label: "İcrada", mapsToStatus: "in_progress", sortOrder: 2 },
  { key: "c_done", label: "Bitdi", mapsToStatus: "done", sortOrder: 3 },
]
const DIVISIONS = [
  { id: "dig", name: "Digital Marketing", isDepartment: true },
  { id: "trad", name: "Traditional Marketing", isDepartment: true },
  { id: "z1", name: "Zeytun", parentDivisionId: "dig", color: "#6554C0", boardColumns: columns },
  { id: "z2", name: "Zeytun", parentDivisionId: "trad", color: "#FF8B00", boardColumns: columns },
  { id: "p1", name: "Pharmastore", parentDivisionId: "dig", color: "#00B8D9", boardColumns: columns },
]
const TASKS = [
  { id: "t-late", title: "Banner noyabr", status: "in_progress", boardColumnKey: "c_work", dueDate: day(-2), divisionId: "z1" },
  { id: "t-today", title: "Story 46", status: "todo", boardColumnKey: "c_todo", dueDate: day(0), divisionId: "p1" },
  { id: "t-plakat", title: "Plakat", status: "todo", dueDate: day(0), divisionId: "z2" },
  { id: "t-none", title: "Brendbuk", status: "todo", dueDate: null, divisionId: "z1" },
  // An older status-only edit: in progress, still saved in the «Yeni» column.
  { id: "t-odd", title: "Afişa", status: "in_progress", boardColumnKey: "c_todo", dueDate: day(30), divisionId: "p1" },
]

let container: HTMLDivElement
let root: Root
let calls: { url: string; method: string; body?: unknown }[]
let patchStatus = 200
let doneToday: unknown[] | null = null
beforeEach(() => {
  calls = []
  patchStatus = 200
  doneToday = null
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.split("?")[0] === "/api/v1/divisions") return new Response(JSON.stringify({ success: true, data: { divisions: DIVISIONS, myOpenTasks: 4 } }))
    // The count for the closed line: nothing finished, unless a test says otherwise.
    if (url.includes("status=done,completed,cancelled&limit=1")) return new Response(JSON.stringify({ success: true, data: { tasks: [], total: 0 } }))
    if (url.startsWith("/api/v1/tasks?")) return new Response(JSON.stringify({ success: true, data: { tasks: url.includes("open=1") ? TASKS : url.includes("completedAfter=") && doneToday ? doneToday : [], total: 4 } }))
    if (url.startsWith("/api/v1/tasks/")) return new Response("{}", { status: patchStatus })
    return new Response("{}", { status: 404 })
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = () => act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve() })
const render = async () => {
  await act(async () => { root.render(createElement(MyWorkPage)) })
  await flush()
}
const groups = () => [...container.querySelectorAll('[data-testid="my-work-group"]')].map((g) => [
  g.getAttribute("data-group"),
  [...g.querySelectorAll('[data-testid="my-work-row"]')].map((r) => r.getAttribute("data-task-id")),
])
const tick = async (id: string) => {
  await act(async () => { (container.querySelector(`[data-task-id="${id}"] [data-testid="my-work-tick"]`) as HTMLButtonElement).click() })
  await flush()
}
const ticks = (id: string) => container.querySelector(`[data-task-id="${id}"] [data-testid="my-work-tick"]`)
const pressed = (id: string) => ticks(id)?.getAttribute("aria-pressed")
const open = (id: string) => container.querySelector(`[data-task-id="${id}"] button:not([data-testid])`) as HTMLButtonElement

describe("«Vaxtım» at its own address (owner, 2026-12-14)", () => {
  afterEach(() => { window.history.replaceState(null, "", "/"); router.push.mockClear(); router.replace.mockClear() })
  const tab = (view: string) => container.querySelector<HTMLButtonElement>(`[data-testid="my-work-view-${view}"]`)!

  it("/boards/my-time opens the hours under their own heading, and the other two views lead back to the tasks", async () => {
    window.history.replaceState(null, "", "/boards/my-time")
    await render()
    expect(container.querySelector("h1")?.textContent).toBe(tab("time").textContent)
    expect(tab("time").getAttribute("aria-pressed")).toBe("true")
    expect(calls.some((c) => c.url.startsWith("/api/v1/tasks/time/mine"))).toBe(true)
    await act(async () => { tab("list").click() })
    await act(async () => { tab("calendar").click() })
    expect(router.push.mock.calls).toEqual([["/boards/mine"], ["/boards/mine?view=calendar"]])
  })

  it("the tab leads there, and so does a link written while it was only a tab", async () => {
    window.history.replaceState(null, "", "/boards/mine")
    await render()
    await act(async () => { tab("time").click() })
    expect(router.push).toHaveBeenCalledWith("/boards/my-time")
    act(() => root.unmount())
    root = createRoot(container)
    window.history.replaceState(null, "", "/boards/mine?view=time")
    await render()
    expect(router.replace).toHaveBeenCalledWith("/boards/my-time")
  })
})

describe("Mənim işlərim", () => {
  it("reads only the person's open tasks and lays them out by due day, overdue first", async () => {
    await render()
    expect(calls.find((c) => c.url.startsWith("/api/v1/tasks?"))?.url).toMatch(/mine=1&open=1/)
    expect(groups()).toEqual([
      ["overdue", ["t-late"]],
      ["today", ["t-plakat", "t-today"]],
      ["later", ["t-odd"]],
      ["none", ["t-none"]],
    ])
    expect(container.querySelector('[data-testid="my-work-counts"]')?.textContent).toBe("Открыто: 5 · просрочено: 1")
  })

  it("names the board, with its folder when two boards share a name, and the column the task stands in", async () => {
    await render()
    const cell = (id: string, what: string) => container.querySelector(`[data-task-id="${id}"] [data-testid="my-work-${what}"]`)?.textContent
    expect(cell("t-today", "board")).toBe("Pharmastore")
    expect(cell("t-late", "board")).toBe("Digital Marketing · Zeytun")
    expect(cell("t-plakat", "board")).toBe("Traditional Marketing · Zeytun")
    expect(cell("t-late", "column")).toBe("İcrada")
  })

  it("says how late a task is in a few words, coloured but not shouted (owner, 2026-11-11: «слишком всё грубовато»)", async () => {
    await render()
    const due = container.querySelector('[data-task-id="t-late"] [data-testid="my-work-due"]')!
    expect(due.textContent).toMatch(/ · \d+ (день|дня|дней)$/u)
    expect(due.className).not.toMatch(/font-(semibold|bold)/u)
    const title = open("t-late")
    expect(title.className).toContain("font-medium")
    expect(title.className).not.toMatch(/text-\[15px\]|font-semibold/u)
  })

  it("the tick moves the task into its board's «done» column; ticking again puts it back where it stood", async () => {
    await render()
    await tick("t-late")
    expect(calls.at(-1)).toEqual({ url: "/api/v1/tasks/t-late", method: "PATCH", body: { status: "done", boardColumnKey: "c_done" } })
    expect(container.querySelector('[data-task-id="t-late"] [data-testid="my-work-tick"]')?.getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelector('[data-testid="my-work-counts"]')?.textContent).toBe("Открыто: 4")
    await tick("t-late")
    expect(calls.at(-1)).toEqual({ url: "/api/v1/tasks/t-late", method: "PATCH", body: { status: "in_progress", boardColumnKey: "c_work" } })
    expect(container.querySelector('[data-task-id="t-late"] [data-testid="my-work-tick"]')?.getAttribute("aria-pressed")).toBe("false")
  })

  it("a task whose saved column disagreed with its status gets its status back, and the board places it", async () => {
    await render()
    await tick("t-odd")
    expect(calls.at(-1)?.body).toEqual({ status: "done", boardColumnKey: "c_done" })
    await tick("t-odd")
    expect(calls.at(-1)?.body).toEqual({ status: "in_progress", boardColumnKey: null })
  })

  it("a refused tick is taken back and said in words", async () => {
    await render()
    patchStatus = 403
    await tick("t-today")
    expect(container.querySelector('[data-task-id="t-today"] [data-testid="my-work-tick"]')?.getAttribute("aria-pressed")).toBe("false")
    expect(container.textContent).toContain("Изменение не сохранилось")
  })

  // Both of these are the same rule from two sides: a read of the list
  // answers for the moment it began, so it must not undo what the person did
  // since. Without it the row quietly came back open although the server had
  // the task finished — and nothing ticks it again.
  it("the read still under way when the page opens does not take a tick back (React mounts a page twice in development)", async () => {
    const held: (() => void)[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (url.split("?")[0] === "/api/v1/divisions") return new Response(JSON.stringify({ success: true, data: { divisions: DIVISIONS } }))
      // Today's finished tasks are a read of their own, answered at once here.
      if (url.includes("completedAfter=")) return new Response(JSON.stringify({ success: true, data: { tasks: [], total: 0 } }))
      // …and so is the count for the closed line.
      if (url.includes("status=done,completed,cancelled&limit=1")) return new Response(JSON.stringify({ success: true, data: { tasks: [], total: 0 } }))
      if (url.startsWith("/api/v1/tasks?")) {
        await new Promise<void>((release) => { held.push(release) })
        return new Response(JSON.stringify({ success: true, data: { tasks: TASKS, total: 4 } }))
      }
      if (url.startsWith("/api/v1/tasks/")) return new Response("{}", { status: 200 })
      return new Response("{}", { status: 404 })
    }))
    await act(async () => { root.render(createElement(StrictMode, null, createElement(MyWorkPage))) })
    await flush()
    expect(held.length).toBe(2)
    const answer = async () => { held.shift()!(); await flush() }
    // Tick as soon as the rows are on screen — with the other read still out.
    while (!ticks("t-late") && held.length) await answer()
    await tick("t-late")
    expect(pressed("t-late")).toBe("true")
    expect(calls.at(-1)).toEqual({ url: "/api/v1/tasks/t-late", method: "PATCH", body: { status: "done", boardColumnKey: "c_done" } })
    while (held.length) await answer()
    expect(pressed("t-late")).toBe("true")
    expect(ticks("t-late")?.hasAttribute("disabled")).toBe(false)
  })

  it("the read that closing the task panel starts forgets the ticks it knew of, and only those", async () => {
    await render()
    await tick("t-today")
    let release: (() => void) | null = null
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (url.split("?")[0] === "/api/v1/divisions") return new Response(JSON.stringify({ success: true, data: { divisions: DIVISIONS } }))
      if (url.includes("completedAfter=")) return new Response(JSON.stringify({ success: true, data: { tasks: [], total: 0 } }))
      // …and so is the count for the closed line.
      if (url.includes("status=done,completed,cancelled&limit=1")) return new Response(JSON.stringify({ success: true, data: { tasks: [], total: 0 } }))
      if (url.startsWith("/api/v1/tasks?")) {
        await new Promise<void>((hold) => { release = hold })
        return new Response(JSON.stringify({ success: true, data: { tasks: TASKS, total: 4 } }))
      }
      if (url.startsWith("/api/v1/tasks/")) return new Response("{}", { status: 200 })
      return new Response("{}", { status: 404 })
    }))
    await act(async () => { open("t-odd").click() })
    await act(async () => { (container.querySelector('[data-testid="task-panel-close"]') as HTMLButtonElement).click() })
    await flush()
    expect(release).toBeTypeOf("function")
    await tick("t-late")
    await act(async () => { release!() })
    await flush()
    // The read was begun after t-today was ticked and before t-late was: it
    // may forget the first — that is how a ticked row is let go of — and not
    // the second.
    expect(pressed("t-today")).toBe("false")
    expect(pressed("t-late")).toBe("true")
  })

  it("the board filter keeps one board's tasks", async () => {
    await render()
    const select = container.querySelector('[data-testid="my-work-board-filter"]') as HTMLSelectElement
    expect([...select.options].map((o) => o.textContent)).toEqual(["Все доски", "Digital Marketing · Zeytun", "Pharmastore", "Traditional Marketing · Zeytun"])
    await act(async () => {
      select.value = "z1"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(groups()).toEqual([["overdue", ["t-late"]], ["none", ["t-none"]]])
  })

  // Owner, 2026-11-12: «завершённые задачи не только за 14 дней… все можешь подгружать» —
  // Sabina saw 25 of her 467 finished tasks.
  it("«Показать завершённые» reads every finished task, newest first, 50 at a time", async () => {
    const finished = Array.from({ length: 120 }, (_, i) => ({ ...TASKS[0], id: `f-${i}`, title: `Bitmiş ${i}`, status: "done", completedAt: new Date(Date.UTC(2026, 10, 12) - i * 86_400_000).toISOString() }))
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: undefined })
      if (url.split("?")[0] === "/api/v1/divisions") return new Response(JSON.stringify({ success: true, data: { divisions: DIVISIONS, myOpenTasks: 4 } }))
      // The count for the closed line, read with the page.
      if (url.includes("status=done,completed,cancelled&limit=1")) return new Response(JSON.stringify({ success: true, data: { tasks: finished.slice(0, 1), total: finished.length } }))
      if (url.includes("sort=completed")) {
        const offset = Number(new URL(url, "http://x").searchParams.get("offset"))
        return new Response(JSON.stringify({ success: true, data: { tasks: finished.slice(offset, offset + 50), total: finished.length } }))
      }
      if (url.startsWith("/api/v1/tasks?")) return new Response(JSON.stringify({ success: true, data: { tasks: url.includes("open=1") ? TASKS : [], total: 4 } }))
      return new Response("{}", { status: 404 })
    }))
    await render()
    // Sabina, 2026-11-13: «560 bağlanmış taskım var… sistemdə görünmür» — the line with the
    // count is on the page before anything is pressed, closed, as Bordio's «Closed tasks 560».
    expect(container.querySelector('[data-testid="my-work-done-count"]')?.textContent).toBe("120")
    expect(container.querySelector('[data-testid="my-work-show-done"]')?.getAttribute("aria-expanded")).toBe("false")
    expect(container.querySelectorAll('[data-group="done"] [data-testid="my-work-row"]')).toHaveLength(0)
    await act(async () => { (container.querySelector('[data-testid="my-work-show-done"]') as HTMLButtonElement).click() })
    await flush()
    const reads = () => calls.filter((c) => c.url.includes("sort=completed")).map((c) => c.url)
    expect(reads()).toEqual(["/api/v1/tasks?mine=1&status=done,completed,cancelled&sort=completed&limit=50&offset=0"])
    expect(reads()[0]).not.toContain("completedAfter")
    const doneRows = () => [...container.querySelectorAll('[data-group="done"] [data-testid="my-work-row"]')].map((r) => r.getAttribute("data-task-id"))
    expect(doneRows()).toHaveLength(50)
    expect(container.querySelector('[data-group="done"] h2')?.textContent).toContain("120")
    const more = () => container.querySelector('[data-testid="my-work-done-more"]') as HTMLButtonElement | null
    expect(more()?.textContent).toContain("70")
    await act(async () => { more()!.click() })
    await flush()
    await act(async () => { more()!.click() })
    await flush()
    expect(reads().map((u) => new URL(u, "http://x").searchParams.get("offset"))).toEqual(["0", "50", "100"])
    expect(doneRows()).toHaveLength(120)
    expect(doneRows()[0]).toBe("f-0")
    expect(more()).toBeNull()
  })

  it("a row opens the board's task panel", async () => {
    await render()
    await act(async () => { (container.querySelector('[data-task-id="t-today"] button:not([data-testid])') as HTMLButtonElement).click() })
    expect(container.querySelector('[data-testid="task-panel"]')?.getAttribute("data-task")).toBe("t-today")
  })

  // Zeytun, 2026-11-12: «bağlayan kimi silinir» — a task ticked today stays in sight until the day ends.
  it("keeps today's finished tasks in sight, struck through, and the check takes one back to the board's first open column", async () => {
    doneToday = [{ id: "t-closed", title: "Aksiya Email", status: "done", boardColumnKey: "c_done", dueDate: day(0), divisionId: "p1", completedAt: new Date().toISOString() }]
    await render()
    const group = container.querySelector('[data-testid="my-work-group"][data-group="doneToday"]')
    expect(group?.textContent).toContain("Aksiya Email")
    expect(calls.some((c) => c.url.includes("completedAfter="))).toBe(true)
    await act(async () => { (group!.querySelector('[data-testid="my-work-reopen"]') as HTMLButtonElement).click() })
    await flush()
    const patch = calls.find((c) => c.method === "PATCH" && c.url === "/api/v1/tasks/t-closed")
    expect(patch?.body).toEqual({ status: "todo", boardColumnKey: "c_todo" })
  })
})

