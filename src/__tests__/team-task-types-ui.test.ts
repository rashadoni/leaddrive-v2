// @vitest-environment jsdom
/**
 * A board team's own task types (Zeytun, 2026-12-02: Nazrin looked for where to add a «Type» — in
 * Bordio a team kept its own list; owner: «Да, по командам», mock — «Давай»).
 *
 * The real team page with the Azerbaijani copy against a fake API: the admin links the team's
 * board, ticks types (and the ones its tasks already carry), adds a new type, and saves it all with
 * one button — whoever is not an admin has no such tab. Then the real task card on that board offers
 * the team's types and keeps the task's own.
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
vi.mock("next/navigation", () => ({ useParams: () => ({ teamId: "cs" }) }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "nazrin", organizationId: "org-1", role: "admin", plan: "enterprise", addons: [], hiddenModules: [], modules: { crm: true, boards: true } } }, status: "authenticated" }),
}))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never) }))

const { default: TeamPage } = await import("@/app/(dashboard)/boards/team/[teamId]/page")
const { TaskPanel } = await import("@/components/tasks/task-panel/task-panel")

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type TypeRow = { id: string; name: string; displayName: string; color: string; sortOrder: number; isActive: boolean }
const typeRow = (name: string, displayName: string, sortOrder: number): TypeRow => ({ id: `tt-${name}`, name, displayName, color: "#6B7280", sortOrder, isActive: true })
let catalogue: TypeRow[]
let teams: { id: string; name: string; members: unknown[]; taskTypes: string[]; boards: { id: string; name: string }[] }[]
let canManage = true
let calls: string[] = []

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  calls = []
  canManage = true
  catalogue = [
    typeRow("task", "Task", 0),
    typeRow("digital_marketing", "DIGITAL MARKETING", 1),
    typeRow("customer_service", "CUSTOMER SERVICE", 2),
    typeRow("marketing_sobesi", "Marketing Şöbəsi", 3),
    typeRow("hesabatliliq", "Maliyyə və Hesabatlılıq Departamenti", 4),
  ]
  teams = [
    { id: "cs", name: "Cust-Serv/MX TEAM", members: [], taskTypes: [], boards: [] },
    { id: "dig", name: "Digital Marketing TEAM", members: [], taskTypes: [], boards: [{ id: "dm", name: "Digital Marketing" }] },
  ]
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    if (method !== "GET" || url.includes("used-types")) calls.push(`${method} ${url} ${body ? JSON.stringify(body) : ""}`.trim())
    const json = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: true, data, ...extra }), { status })
    if (url === "/api/v1/tasks/teams") return json({ teams, canManage })
    if (url === "/api/v1/divisions") return json({ divisions: [
      { id: "cs26", name: "Cust-Serv / 2026", parentDivisionId: null, boardTeamId: null },
      { id: "cs-dec", name: "12. DEKABR 26 MX", parentDivisionId: "cs26", boardTeamId: null },
      { id: "cs-nov", name: "11. NOYABR 26 MX", parentDivisionId: "cs26", boardTeamId: null },
      { id: "dm", name: "Digital Marketing", parentDivisionId: null, boardTeamId: "dig" },
    ] })
    if (url.startsWith("/api/v1/tasks/teams/cs/used-types")) return json({ types: ["customer_service", "hesabatliliq", "gone_type"] })
    if (url === "/api/v1/task-types" && method === "POST") {
      if (catalogue.some((x) => x.displayName === body.displayName)) return new Response(JSON.stringify({ error: "A task type with this name already exists" }), { status: 400 })
      const row = typeRow("techizat", body.displayName, catalogue.length)
      catalogue.push(row)
      return json(row, 201)
    }
    if (url === "/api/v1/tasks/teams/cs" && method === "PATCH") {
      Object.assign(teams[0], { taskTypes: body.taskTypes, boards: body.boardIds.map((id: string) => ({ id, name: id })) })
      return json({ id: "cs" })
    }
    if (url.startsWith("/api/v1/task-types")) {
      const board = new URL(url, "http://x").searchParams.get("divisionId")
      const team = board === "cs-dec" ? { id: "cs", name: "Cust-Serv/MX TEAM", taskTypes: ["customer_service", "hesabatliliq"] } : null
      return json(catalogue, 200, { team })
    }
    if (url === "/api/v1/tasks/t1" && method === "GET") return json(TASK)
    if (url === "/api/v1/tasks/t1/feed") return json({ items: [], followers: [], following: false })
    if (url === "/api/v1/tasks/t1/time") return json({ entries: [], totalMinutes: 0, running: null })
    if (url.startsWith("/api/v1/tasks?")) return json({ tasks: [], total: 0 })
    return json([])
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const TASK = {
  id: "t1", divisionId: "cs-dec", title: "22 Abşeron / 1C", description: "", status: "todo", priority: "medium", type: "task",
  taskKey: "MX-22", dueDate: null, startDate: null, assignedTo: null, assignee: null, collaborators: [], reporterId: null, reporter: null,
  creator: null, tags: [], estimatedHours: null, recurrenceRule: null, customFields: {}, checklist: [], attachments: [], createdAt: "2026-12-02T08:00:00.000Z",
}

const flush = () => act(async () => { for (let i = 0; i < 16; i += 1) await Promise.resolve() })
const q = (selector: string) => container.querySelector(selector) as HTMLElement | null
const click = async (el: Element | null) => {
  expect(el, "element to click").toBeTruthy()
  await act(async () => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })) })
  await flush()
}
const choose = async (el: HTMLSelectElement, value: string) => {
  await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })) })
  await flush()
}
const type = async (el: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
}
const openTypesTab = async () => {
  await act(async () => { root.render(createElement(TeamPage)) })
  await flush()
  await click(q('[data-testid="team-tab-types"]'))
}

describe("a team's task types", () => {
  it("the admin links the team's board, ticks types — also those its tasks carry — adds one, and saves it all with one button", async () => {
    await openTypesTab()
    const tab = q('[data-testid="team-task-types"]')!
    expect(q('[data-testid="team-tab-types"]')!.textContent).toBe("Tapşırıq növləri")
    expect(tab.textContent).toContain("Lövhə seçilməyib: komandanın növləri hələ heç yerdə təklif olunmur.")
    expect(q('[data-testid="team-types-none"]')!.textContent).toBe("Heç nə seçilməyib — komandanın tapşırıqlarında bütün növlər görünür.")
    expect(q('[data-testid="team-types-count"]')!.textContent).toBe("5 növdən 0 seçilib")
    // Without a board there is nothing to read the tasks of.
    expect((q('[data-testid="team-types-tick-used"]') as HTMLButtonElement).disabled).toBe(true)
    expect((q('[data-testid="team-types-save"]') as HTMLButtonElement).disabled).toBe(true)

    // Top-level boards only; one of another team says whose it is now.
    const add = q('[data-testid="team-board-add"]') as HTMLSelectElement
    expect([...add.options].map((o) => o.text)).toEqual(["Lövhə əlavə et…", "Cust-Serv / 2026", "Digital Marketing — indi «Digital Marketing TEAM» komandasındadır"])
    await choose(add, "cs26")
    expect([...container.querySelectorAll('[data-testid="team-board-chip"]')].map((x) => x.textContent)).toEqual(["Cust-Serv / 2026· 2 bölmə"])
    expect(tab.textContent).toContain("Yadda saxlanmamış dəyişikliklər var.")

    // «Komandanın tapşırıqlarında artıq olan növləri seç»: the chosen board's tasks; a name the catalogue lost is not ticked.
    await click(q('[data-testid="team-types-tick-used"]'))
    expect(calls).toContain("GET /api/v1/tasks/teams/cs/used-types?boards=cs26")
    expect(q('[data-testid="team-types-status"]')!.textContent).toBe("Tapşırıqlardan daha 2 növ seçildi. «Yadda saxla» düyməsini basın.")
    expect(q('[data-testid="team-types-count"]')!.textContent).toBe("5 növdən 2 seçilib")
    expect(q('[data-testid="team-types-none"]')).toBeNull()

    await click(q('[data-testid="team-type-marketing_sobesi"]'))
    await click(q('[data-testid="team-type-hesabatliliq"]'))

    // A new type joins the company's list and is ticked here; one that exists is just ticked.
    await type(q('[data-testid="team-type-new"]') as HTMLInputElement, "Təchizat Departamenti")
    await click(q('[data-testid="team-type-add"]'))
    expect(calls).toContain('POST /api/v1/task-types {"displayName":"Təchizat Departamenti"}')
    expect((q('[data-testid="team-type-techizat"]') as HTMLInputElement).checked).toBe(true)
    await type(q('[data-testid="team-type-new"]') as HTMLInputElement, "Task")
    await click(q('[data-testid="team-type-add"]'))
    expect(q('[data-testid="team-types-status"]')!.textContent).toBe("Belə növ artıq var — seçildi. «Yadda saxla» düyməsini basın.")
    expect(q('[data-testid="team-types-count"]')!.textContent).toBe("6 növdən 4 seçilib")

    // Nothing was saved yet; one button saves the board and the ticks, in the catalogue's order.
    expect(calls.filter((c) => c.startsWith("PATCH"))).toEqual([])
    await click(q('[data-testid="team-types-save"]'))
    expect(calls.filter((c) => c.startsWith("PATCH"))).toEqual([
      'PATCH /api/v1/tasks/teams/cs {"taskTypes":["task","customer_service","marketing_sobesi","techizat"],"boardIds":["cs26"]}',
    ])
    expect(q('[data-testid="team-types-status"]')!.textContent).toBe("Yadda saxlanıldı.")
    expect((q('[data-testid="team-types-save"]') as HTMLButtonElement).disabled).toBe(true)
  })

  it("is the admin's: anyone else sees the tasks and the members only", async () => {
    canManage = false
    await act(async () => { root.render(createElement(TeamPage)) })
    await flush()
    expect(q('[data-testid="team-tab-tasks"]')).not.toBeNull()
    expect(q('[data-testid="team-tab-types"]')).toBeNull()
  })

  it("a task on the team's board offers the team's types, and keeps its own", async () => {
    await act(async () => {
      root.render(createElement(TaskPanel, { taskId: "t1", canEdit: true, onClose: () => {}, onMutated: () => {} }))
    })
    await flush()
    const select = q('[data-testid="task-panel-type"]') as HTMLSelectElement
    expect(select.value).toBe("task")
    expect([...select.options].map((o) => o.text)).toEqual(["Task", "CUSTOMER SERVICE", "Maliyyə və Hesabatlılıq Departamenti"])
  })
})
