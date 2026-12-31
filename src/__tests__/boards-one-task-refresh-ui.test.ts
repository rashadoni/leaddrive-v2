// @vitest-environment jsdom
/**
 * Closing a task's card read the whole board again — 860 KB, a usual board of Zeytun's — and drew
 * all of it (measured on prod, 2026-12-31). Now the board, the folder and the team's page read the
 * one task. On the real pages: what they ask the server for, and what they show.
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
  useParams: () => ({ divisionId: "b1", teamId: "t1" }),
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
// The card itself is not under test: what it tells the list is.
interface PanelProps { taskId: string; onClose: () => void; onMutated: () => void; onOpenTask: (id: string) => void }
let panel: PanelProps | null = null
vi.mock("@/components/tasks/task-panel/task-panel", () => ({ TaskPanel: (props: PanelProps) => { panel = props; return null } }))
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: unknown; prefetch?: boolean }) =>
    createElement("a", { href, ...rest }, children as never),
}))

const { default: BoardPage } = await import("@/app/(dashboard)/boards/[divisionId]/page")
const { DepartmentBoardView } = await import("@/components/boards/department-board-view")
const { default: TeamPage } = await import("@/app/(dashboard)/boards/team/[teamId]/page")
const { TooltipProvider } = await import("@/components/ui/tooltip")

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const board = {
  id: "b1", key: "AI", name: "Reklam", color: null, parentDivisionId: null,
  boardColumns: [
    { key: "todo", label: "Новая", sortOrder: 0, mapsToStatus: "todo", color: null },
    { key: "done", label: "Выполнено", sortOrder: 1, mapsToStatus: "done", color: null },
  ],
}
const folder = { id: "f1", key: "CS", name: "Cust-Serv", color: null }
type Row = Record<string, unknown> & { id: string; title: string; status: string; boardPosition: number }
const row = (id: string, title: string, boardPosition: number, more: Record<string, unknown> = {}): Row => ({
  id, taskKey: `AI-${id}`, title, status: "todo", boardColumnKey: "todo", boardPosition, priority: "medium",
  type: null, eventType: null, category: null, dueDate: null, completedAt: null, createdAt: "2026-12-01T00:00:00.000Z",
  recurrenceRule: null, assignee: null, collaborators: [], division: { id: "b1", key: "AI", name: "Reklam", color: null }, ...more,
})

/** What the server holds; `asked` — every reading of tasks, whole list or one. */
let db: Row[]
let asked: string[]
const wholeReads = () => asked.filter((id) => id === "all").length
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  db = [row("1", "Banner", 0), row("2", "Afişa", 1), row("3", "Vitrin", 2)]
  asked = []
  panel = null
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://crm.test")
    if (url.pathname === "/api/v1/divisions") return new Response(JSON.stringify({ data: { divisions: [board, folder, { ...board, id: "s1", parentDivisionId: "f1" }] } }))
    if (url.pathname === "/api/v1/tasks/teams") return new Response(JSON.stringify({ data: { teams: [{ id: "t1", name: "Marketinq", members: [{ userId: "u1", name: "Nigar", role: "member" }], taskTypes: [], boards: [] }] } }))
    if (url.pathname === "/api/v1/tasks") {
      const id = url.searchParams.get("taskId")
      asked.push(id ?? "all")
      const list = db.filter((x) => (!id || x.id === id) && !(url.searchParams.get("open") === "1" && x.status === "done"))
      return new Response(JSON.stringify({ data: { tasks: list, total: list.length } }))
    }
    return new Response(JSON.stringify({ data: [] }))
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0)) })
const shown = () => container.textContent ?? ""
const change = (id: string, more: Record<string, unknown>) => { db = db.map((x) => (x.id === id ? { ...x, ...more } : x)) }
async function openCard(title: string) {
  // The row's own «Открыть»: a press on the title waits to see whether it is a double one.
  let at: HTMLElement | null = [...container.querySelectorAll<HTMLElement>("*")].filter((el) => el.textContent?.trim() === title).at(-1) ?? null
  let open: HTMLButtonElement | null = null
  while (at && !open) { open = at.querySelector('button[title="Открыть"], button[title="Редактировать"]'); at = at.parentElement }
  await act(async () => { open!.click() })
  await flush()
  expect(panel, `the card of «${title}» is open`).not.toBeNull()
}
async function tell(what: (card: PanelProps) => void) {
  await act(async () => { what(panel!) })
  await flush()
}

describe.each([
  ["the board", () => createElement(TooltipProvider, null, createElement(BoardPage))],
  ["the folder", () => createElement(DepartmentBoardView, { division: folder })],
  ["the team's page", () => createElement(TooltipProvider, null, createElement(TeamPage))],
])("%s", (name, page) => {
  beforeEach(async () => {
    await act(async () => { root.render(page()) })
    await flush()
    expect(shown()).toContain("Banner")
    asked = []
  })

  it("reads one task when its card changes and when it closes, and shows it as it is now", async () => {
    await openCard("Banner")
    change("1", { title: "Banner yanvar" })
    await tell((card) => card.onMutated())
    expect(shown()).toContain("Banner yanvar")
    await tell((card) => card.onClose())
    expect(asked).toEqual(["1", "1"])
    expect(shown()).toContain("Afişa")
    expect(shown()).toContain("Vitrin")
  })

  it("a task deleted in its card leaves the list", async () => {
    await openCard("Afişa")
    db = db.filter((x) => x.id !== "2")
    await tell((card) => { card.onMutated(); card.onClose() })
    expect(shown()).not.toContain("Afişa")
    expect(shown()).toContain("Vitrin")
    expect(wholeReads()).toBe(0)
  })

  it("the copy made in the card appears", async () => {
    await openCard("Banner")
    db = [...db, row("4", "Banner surəti", 0.5)]
    await tell((card) => card.onOpenTask("4"))
    expect(shown()).toContain("Banner surəti")
    expect(wholeReads()).toBe(0)
  })

  it("a repeating task finished in its card brings the next one the server made", async () => {
    change("3", { recurrenceRule: "weekly" })
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await act(async () => { root.render(page()) })
    await flush()
    asked = []
    await openCard("Vitrin")
    change("3", { status: "done", boardColumnKey: "done", completedAt: "2026-12-31T10:00:00.000Z" })
    db = [...db, row("5", "Vitrin növbəti", 3, { recurrenceRule: "weekly" })]
    await tell((card) => card.onMutated())
    expect(shown(), name).toContain("Vitrin növbəti")
    expect(wholeReads()).toBe(1)
    await tell((card) => card.onClose())
    expect(wholeReads()).toBe(1)
  })
})
