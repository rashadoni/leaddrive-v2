// @vitest-environment jsdom
/**
 * Nazrin's board list, Zeytun, 2026-12-03 (owner: «Зачем backlog там нужен?… они мануал не
 * должны менять каждый раз»; «В New task»). The board's columns are «New task / In progress /
 * Completed», yet every new task read «Backlog» in the list and its picker offered «Backlog»,
 * «To Do». Now the list names each stage as the board names its column, the picker offers the
 * board's columns (and «Отменено»), and «Добавить задачу…» names no stage — the server puts the
 * task in the board's first column (create-task.ts). On the real board page.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  return {
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "ru", messages: ru as never, namespace: namespace as never }),
    useLocale: () => "ru",
  }
})
vi.mock("next/navigation", () => ({
  useParams: () => ({ divisionId: "b1" }),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/boards/b1",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "admin" } }, status: "authenticated" }) }))
vi.mock("@/components/tasks/use-task-types", () => ({
  useTaskTypes: () => ({ types: [], typeMap: new Map() }),
  useEventTypes: () => ({ types: [], typeMap: new Map() }),
}))
vi.mock("@/components/boards/board-project-tabs", () => ({ BoardProjectTabs: () => null }))
vi.mock("@/components/boards/board-reports", () => ({ BoardReports: () => null }))
vi.mock("@/components/tasks/task-panel/task-panel", () => ({ TaskPanel: () => null }))
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: unknown; prefetch?: boolean }) =>
    createElement("a", { href, ...rest }, children as never),
}))

const { default: BoardPage } = await import("@/app/(dashboard)/boards/[divisionId]/page")
const { TooltipProvider } = await import("@/components/ui/tooltip")

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const tasksRu = ru.tasks as Messages
// Zeytun's board as on prod: random column keys, the board's own names.
const board = {
  id: "b1", key: "DM", name: "Digital Marketing", color: null, parentDivisionId: null,
  boardColumns: [
    { key: "col_new", label: "New task", sortOrder: 0, mapsToStatus: "todo", color: null },
    { key: "col_wip", label: "In progress", sortOrder: 1, mapsToStatus: "in_progress", color: null },
    { key: "col_done", label: "Completed", sortOrder: 2, mapsToStatus: "done", color: null },
  ],
}
const division = { id: "b1", key: "DM", name: "Digital Marketing", color: null }
const row = (id: string, title: string, status: string, boardColumnKey: string | null) => ({
  id, taskKey: `DM-${id}`, title, status, boardColumnKey, boardPosition: 0, priority: "medium",
  type: null, eventType: null, category: null, dueDate: null, completedAt: null, assignee: null, collaborators: [], division,
})
// One made «Backlog» before the fix, one with the legacy «pending», one at work.
const tasks = [
  row("t1", "Banner dekabr", "backlog", null),
  row("t2", "Story endirim", "pending", null),
  row("t3", "Reels Pharmastore", "in_progress", "col_wip"),
]

let container: HTMLDivElement
let root: Root
let posted: Record<string, unknown>[]
beforeEach(() => {
  posted = []
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://crm.test")
    if (url.pathname === "/api/v1/tasks" && init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ data: { id: "new" } }), { status: 201 })
    }
    if (url.pathname === "/api/v1/divisions") return new Response(JSON.stringify({ data: { divisions: [board] } }))
    if (url.pathname === "/api/v1/tasks") return new Response(JSON.stringify({ data: { tasks, total: tasks.length } }))
    return new Response(JSON.stringify({ data: [] }))
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0)) })

const open = async () => {
  await act(async () => { root.render(createElement(TooltipProvider, null, createElement(BoardPage))) })
  await flush()
}
const frame = () => container.querySelector('[data-testid="tasks-table-frame"]') as HTMLElement
/** The status button of the row that carries this title. */
function statusButton(title: string): HTMLButtonElement {
  const tr = [...frame().querySelectorAll("tr")].find((r) => r.textContent?.includes(title))!
  return [...tr.querySelectorAll("button")].find((b) => b.title === tasksRu.inlineSelectTooltip) as HTMLButtonElement
}

describe("a board list names the stages as the board does", () => {
  it("a «backlog» or «pending» task reads «New task»; no «Бэклог» or «К выполнению» anywhere", async () => {
    await open()
    expect(statusButton("Banner dekabr").textContent).toBe("New task")
    expect(statusButton("Story endirim").textContent).toBe("New task")
    expect(statusButton("Reels Pharmastore").textContent).toBe("In progress")
    expect(frame().textContent).not.toContain(tasksRu.statusBacklog as string)
    expect(frame().textContent).not.toContain(tasksRu.statusTodo as string)
  })

  it("the status picker offers the board's columns and «Отменено»", async () => {
    await open()
    const button = statusButton("Banner dekabr")
    await act(async () => { button.click() })
    const offered = [...button.parentElement!.querySelectorAll("button")].filter((b) => b !== button).map((b) => b.textContent?.trim())
    expect(offered).toEqual(["New task", "In progress", "Completed", tasksRu.statusCancelled])
  })

  it("«Добавить задачу…» sends no stage — the server starts the task in «New task»", async () => {
    await open()
    const addRow = [...frame().querySelectorAll("tr")].find((tr) => tr.textContent?.includes(tasksRu.inlineAddTask as string))!
    await act(async () => { addRow.dispatchEvent(new MouseEvent("click", { bubbles: true })) })
    const input = frame().querySelector("tbody input:not([type=checkbox])") as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => { setter.call(input, "Afişa yanvar"); input.dispatchEvent(new Event("input", { bubbles: true })) })
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    await flush()
    expect(posted).toHaveLength(1)
    expect(posted[0]).toEqual({ title: "Afişa yanvar", priority: "medium", divisionId: "b1" })
  })
})
