// @vitest-environment jsdom
/**
 * The task card's ⋮ menu (Zeytun, 2026-12-01; owner: «Да, делай»), rendered
 * with the real Azerbaijani copy against a fake API:
 *  - «Başqa lövhəyə köçür» — Bordio's «Move to» (Ulviyyə: «səhvən taski
 *    Noyabra yazdım, bütövlüklə move to December etmək istəyirəm»): the boards
 *    by folder, the task's own marked, a click moves it;
 *  - «Dublikat yarat» (Sabina: «Bordioda dublicate edib təkcə adda bir hissəni
 *    dəyişirdim»): the copy opens in the card with its name ready to change;
 *    a refusal is said in words.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  return {
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }),
    useLocale: () => "az",
  }
})

import { TaskPanel } from "@/components/tasks/task-panel/task-panel"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const task = (id: string, taskKey: string, divisionId: string) => ({
  id, divisionId, title: "20 Cəlilabad / Kassa çekləri", description: "", status: "done", priority: "medium", type: "task",
  taskKey, dueDate: null, startDate: null, assignedTo: "u", assignee: { id: "u", name: "Ulviyya Sattarova" },
  collaborators: [], reporterId: null, reporter: null, creator: { id: "u", name: "Ulviyya Sattarova" },
  tags: [], estimatedHours: null, recurrenceRule: null, customFields: {}, checklist: [], attachments: [], createdAt: "2026-12-01T06:18:41.000Z",
})
const TASKS: Record<string, ReturnType<typeof task>> = {
  t1: task("t1", "MX2611-381", "nov"),
  t2: task("t2", "MX2611-382", "nov"),
}
const DIVISIONS = [
  { id: "cs", name: "Cust-Serv / 2026", isDepartment: true },
  { id: "dig", name: "Digital Marketing", isDepartment: true },
  { id: "oct", name: "10. OKTYABR 26 MX", parentDivisionId: "cs", boardColumns: [] },
  { id: "nov", name: "11. NOYABR 26 MX", parentDivisionId: "cs", boardColumns: [] },
  { id: "dec", name: "12. DEKABR 26 MX", parentDivisionId: "cs", boardColumns: [] },
  { id: "ph", name: "Pharmastore", parentDivisionId: "dig", boardColumns: [] },
]

let container: HTMLDivElement
let root: Root
let calls: string[] = []
let duplicateStatus = 201
beforeEach(() => {
  calls = []
  duplicateStatus = 201
  TASKS.t1.divisionId = "nov"
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? init.body : ""
    calls.push(`${method} ${url} ${body}`.trim())
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 300 ? { success: true, data } : { error: "Forbidden", message: "No permission to create tasks on this board" }), { status })
    const id = url.match(/^\/api\/v1\/tasks\/(t\d)$/)?.[1]
    if (id && method === "GET") return json(TASKS[id])
    if (id === "t1" && method === "PATCH") { TASKS.t1.divisionId = JSON.parse(body).divisionId ?? TASKS.t1.divisionId; return json(TASKS.t1) }
    if (url === "/api/v1/tasks/t1/duplicate") return json({ id: "t2", taskKey: "MX2611-382" }, duplicateStatus)
    if (url.split("?")[0] === "/api/v1/divisions") return json({ divisions: DIVISIONS })
    if (url.startsWith("/api/v1/users/assignable")) return json([{ id: "u", name: "Ulviyya Sattarova" }])
    if (url.endsWith("/feed")) return json({ items: [], followers: [], following: false })
    if (url.endsWith("/time")) return json({ entries: [], totalMinutes: 0, running: null })
    return json([])
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })
const click = async (el: Element | null | undefined) => {
  expect(el, "element to click").toBeTruthy()
  await act(async () => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })) })
  await flush()
}
const menu = () => click(container.querySelector('button[aria-label="Daha çox"]'))

let opened: string[] = []
async function render(taskId = "t1", withOpen = true) {
  await act(async () => {
    root.render(createElement(TaskPanel, {
      taskId, path: "Cust-Serv / 2026 / 11. NOYABR 26 MX", canEdit: true, onClose: () => {}, onMutated: () => {},
      ...(withOpen ? { onOpenTask: (id: string) => { opened.push(id); void render(id) } } : {}),
    }))
  })
  await flush()
}

describe("the task card's ⋮ menu", () => {
  beforeEach(() => { opened = [] })

  it("«Başqa lövhəyə köçür» lists the boards by folder and moves the task to the one clicked", async () => {
    await render()
    await menu()
    await click(container.querySelector('[data-testid="task-panel-move"]'))
    const list = document.querySelector('[data-testid="task-move-boards"]') as HTMLElement
    expect(list).toBeTruthy()
    expect([...list.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Cust-Serv / 2026", "Digital Marketing"])
    const boards = [...list.querySelectorAll("button")]
    expect(boards.map((b) => b.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "10. OKTYABR 26 MX", "11. NOYABR 26 MX buradadır", "12. DEKABR 26 MX", "Pharmastore",
    ])
    expect(boards[1].disabled).toBe(true)
    await click(boards[2])
    expect(calls).toContain('PATCH /api/v1/tasks/t1 {"divisionId":"dec"}')
    expect(document.querySelector('[data-testid="task-move-boards"]')).toBeNull()
    // The card's own «Lövhə» field shows where it went.
    expect((container.querySelector('[data-testid="task-panel-board"]') as HTMLSelectElement).value).toBe("dec")
  })

  it("«Dublikat yarat» opens the copy with its name ready to change", async () => {
    await render()
    await menu()
    await click(container.querySelector('[data-testid="task-panel-duplicate"]'))
    expect(calls).toContain("POST /api/v1/tasks/t1/duplicate")
    expect(opened).toEqual(["t2"])
    await flush()
    expect(container.querySelector('[data-testid="task-panel-copied-from"]')?.textContent).toBe("MX2611-381 tapşırığının surəti — adını dəyişin")
    await act(async () => { await new Promise((r) => window.requestAnimationFrame(() => r(null))) })
    const title = container.querySelector("textarea") as HTMLTextAreaElement
    expect(document.activeElement).toBe(title)
    expect(title.value).toBe("20 Cəlilabad / Kassa çekləri")
  })

  it("a refusal is said in words and nothing opens", async () => {
    duplicateStatus = 403
    await render()
    await menu()
    await click(container.querySelector('[data-testid="task-panel-duplicate"]'))
    expect(opened).toEqual([])
    expect(container.textContent).toContain("Bu lövhədə tapşırıq yaratmaq icazəniz yoxdur.")
  })

  it("a page that cannot open another card does not offer the duplicate", async () => {
    await render("t1", false)
    await menu()
    expect(container.querySelector('[data-testid="task-panel-duplicate"]')).toBeNull()
    expect(container.querySelector('[data-testid="task-panel-move"]')).not.toBeNull()
  })
})
