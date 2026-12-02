// @vitest-environment jsdom
/**
 * A team's «Üzvlər» tab, where the admin changes the team (Nazrin, Zeytun,
 * 2026-12-01: «bu komandada kim lazım deyilsə silim, kimisə adını dəyişim,
 * kimisə əlavə edim»; owner: «Да, делай»). The real page with the real
 * Azerbaijani copy against a fake API: add a person (named where they are
 * now), change a role, take someone out of THIS team (the account stays), fix
 * a person's name and the team's; whoever is not an admin only reads.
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
vi.mock("next/navigation", () => ({ useParams: () => ({ teamId: "trad" }) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never) }))
vi.mock("@/components/tasks/task-panel/task-panel", () => ({ TaskPanel: () => null }))

const { default: TeamPage } = await import("@/app/(dashboard)/boards/team/[teamId]/page")

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Member = { userId: string; name: string; avatar: null; role: "leader" | "member" }
let teams: { id: string; name: string; members: Member[] }[]
let canManage = true
let calls: string[] = []
let renameAnswer: { status: number; body: unknown } = { status: 200, body: { success: true } }
const people = [
  { id: "nazrin", name: "Nazrin Shirinova", isActive: true },
  { id: "dinara", name: "Dinara Mehdiyeva", isActive: true },
  { id: "elvira", name: "Elvira Hasanova", isActive: true },
  { id: "turkan", name: "Turkan Gurbanova", isActive: true },
  { id: "sabina", name: "Sabina Hasanova", isActive: true },
  { id: "aytan", name: "Aytan Musayeva", isActive: true },
  { id: "gone", name: "Old Employee", isActive: false },
  // The boards are hidden in her user card: not a person to add to a board team (owner, 2026-12-02).
  { id: "field", name: "Field Agent", isActive: true, role: "sales", hiddenModules: ["boards", "crm"] },
]
const nameOf = (id: string) => people.find((p) => p.id === id)!.name

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  calls = []
  canManage = true
  renameAnswer = { status: 200, body: { success: true } }
  teams = [
    { id: "trad", name: "Traditional Marketing TEAM", members: [
      { userId: "nazrin", name: nameOf("nazrin"), avatar: null, role: "leader" },
      { userId: "dinara", name: nameOf("dinara"), avatar: null, role: "member" },
      { userId: "elvira", name: nameOf("elvira"), avatar: null, role: "member" },
      { userId: "turkan", name: nameOf("turkan"), avatar: null, role: "member" },
    ] },
    { id: "dig", name: "Digital Marketing TEAM", members: [{ userId: "sabina", name: nameOf("sabina"), avatar: null, role: "leader" }] },
  ]
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    if (method !== "GET") calls.push(`${method} ${url} ${JSON.stringify(body)}`)
    const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status })
    if (url === "/api/v1/tasks/teams") return json({ teams, canManage })
    if (url === "/api/v1/users") return json(people)
    if (url === "/api/v1/tasks/teams/members" && method === "PUT") {
      for (const team of teams) team.members = team.members.filter((m) => !(m.userId === body.userId && (body.teamId !== null || !body.fromTeamId || body.fromTeamId === team.id)))
      if (body.teamId) teams.find((x) => x.id === body.teamId)!.members.push({ userId: body.userId, name: nameOf(body.userId), avatar: null, role: body.role ?? "member" })
      return json({})
    }
    if (url.startsWith("/api/v1/users/") && method === "PUT") return json({})
    if (url === "/api/v1/tasks/teams/trad" && method === "PATCH") {
      if (renameAnswer.status === 200) teams[0].name = body.name
      return new Response(JSON.stringify(renameAnswer.body), { status: renameAnswer.status })
    }
    if (url.startsWith("/api/v1/tasks?")) return json({ tasks: [], total: 0 })
    return json([])
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 16; i += 1) await Promise.resolve() })
const q = (selector: string) => container.querySelector(selector) as HTMLElement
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
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value)
    el.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const enter = (el: Element) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
const row = (userId: string) => q(`[data-testid="team-member-row"][data-user="${userId}"]`)
const names = () => [...container.querySelectorAll('[data-testid="team-member-row"]')].map((r) => r.getAttribute("data-user"))

async function openMembers() {
  await act(async () => { root.render(createElement(TeamPage)) })
  await flush()
  await click(q('[data-testid="team-tab-members"]'))
}

describe("a team's «Üzvlər» tab", () => {
  it("the admin adds a person — the list says where they are now; who left or has no boards is not offered", async () => {
    await openMembers()
    const add = q('[data-testid="team-member-add"]') as HTMLSelectElement
    expect(q('[data-testid="team-members-tab"]').textContent).toContain("Komandaya əlavə et")
    expect([...add.options].map((o) => o.textContent)).toEqual([
      "Əməkdaş seçin", "Sabina Hasanova — indi: Digital Marketing TEAM", "Aytan Musayeva",
    ])
    await choose(add, "aytan")
    expect(calls).toEqual(['PUT /api/v1/tasks/teams/members {"userId":"aytan","teamId":"trad"}'])
    expect(names()).toContain("aytan")
  })

  it("changes a role, and takes a person out of this team after asking — the account stays", async () => {
    await openMembers()
    expect((row("nazrin").querySelector('[data-testid="team-member-role"]') as HTMLSelectElement).value).toBe("leader")
    await choose(row("dinara").querySelector('[data-testid="team-member-role"]') as HTMLSelectElement, "leader")
    expect(calls).toEqual(['PUT /api/v1/tasks/teams/members {"userId":"dinara","teamId":"trad","role":"leader"}'])
    calls = []
    await click(row("turkan").querySelector('[data-testid="team-member-remove"]'))
    expect(row("turkan").textContent).toContain("Çıxarılsın? Hesabı qalır.")
    expect(calls).toEqual([])
    await click(row("turkan").querySelector('[data-testid="team-member-remove-yes"]'))
    expect(calls).toEqual(['PUT /api/v1/tasks/teams/members {"userId":"turkan","teamId":null,"fromTeamId":"trad"}'])
    expect(names().sort()).toEqual(["dinara", "elvira", "nazrin"])
  })

  it("fixes a person's name in place", async () => {
    await openMembers()
    await click(row("elvira").querySelector('[data-testid="team-member-rename"]'))
    const input = q('[data-testid="team-member-name-input"]') as HTMLInputElement
    expect(input.value).toBe("Elvira Hasanova")
    await type(input, "Elvira Həsənova")
    await enter(input)
    await flush()
    expect(calls).toEqual(['PUT /api/v1/users/elvira {"name":"Elvira Həsənova"}'])
  })

  it("renames the team; a name another team has is said in words", async () => {
    await openMembers()
    await click(q('[data-testid="team-rename"]'))
    renameAnswer = { status: 409, body: { error: "A team of that name already exists", code: "TEAM_NAME_TAKEN" } }
    await type(q('[data-testid="team-name-input"]') as HTMLInputElement, "Digital Marketing TEAM")
    await click(q('[data-testid="team-name-save"]'))
    expect(container.textContent).toContain("Bu adda komanda artıq var.")
    renameAnswer = { status: 200, body: { success: true } }
    await type(q('[data-testid="team-name-input"]') as HTMLInputElement, "Traditional TEAM")
    await click(q('[data-testid="team-name-save"]'))
    expect(calls.at(-1)).toBe('PATCH /api/v1/tasks/teams/trad {"name":"Traditional TEAM"}')
    expect(q("h1").textContent).toBe("Traditional TEAM")
  })

  it("whoever is not an admin only reads", async () => {
    canManage = false
    await openMembers()
    expect(names()).toEqual(["nazrin", "dinara", "elvira", "turkan"])
    for (const id of ["team-member-add", "team-member-role", "team-member-remove", "team-member-rename", "team-rename"]) {
      expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull()
    }
    expect(row("nazrin").textContent).toContain("Rəhbər")
  })
})
