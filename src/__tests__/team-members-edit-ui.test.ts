// @vitest-environment jsdom
/**
 * A team's «Üzvlər» tab, where the admin changes the team (Nazrin, Zeytun,
 * 2026-12-01: «bu komandada kim lazım deyilsə silim, kimisə adını dəyişim,
 * kimisə əlavə edim»; owner: «Да, делай»). The real page with the real
 * Azerbaijani copy against a fake API: add a person (named where they are
 * now), change a role, take someone out of THIS team (the account stays), fix
 * a person's name and the team's; whoever is not an admin only reads.
 *
 * 2026-12-02: wanting a new employee, Nazrin typed the newcomer's e-mail into a
 * colleague's name with the pencil, and the colleague's account got renamed.
 * «Yeni istifadəçi yarat» makes the new person right here; an e-mail is no name.
 * Making a new person is «yarat», putting one in a team is «əlavə et» (owner,
 * 2026-12-02: «тебе надо разделить создать и добавить, это путает»).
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
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "nazrin", organizationId: "org-1", role: "admin", plan: "enterprise", addons: [], hiddenModules: [], modules: { crm: true, boards: true, settings: true } } }, status: "authenticated" }),
}))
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
    if (url === "/api/v1/divisions") return json({ divisions: [{ id: "b-trad", name: "Traditional Marketing", parentDivisionId: null, boardTeamId: null }] })
    if (url === "/api/v1/users" && method === "GET") return json(people)
    if (url === "/api/v1/tasks/teams/members" && method === "PUT") {
      if (body.teamId === null) {
        for (const team of teams) if (!body.fromTeamId || body.fromTeamId === team.id) team.members = team.members.filter((m) => m.userId !== body.userId)
      } else {
        // Into this team, keeping the others (a person may be in several).
        const team = teams.find((x) => x.id === body.teamId)!
        const here = team.members.find((m) => m.userId === body.userId)
        if (here) { if (body.role) here.role = body.role }
        else team.members.push({ userId: body.userId, name: nameOf(body.userId), avatar: null, role: body.role ?? "member" })
      }
      return json({})
    }
    if (url.startsWith("/api/v1/users/") && method === "PUT") return json({})
    if (url === "/api/v1/users" && method === "POST") {
      people.push({ id: "new-1", name: body.name, isActive: true })
      return json({ id: "new-1" }, 201)
    }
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
  it("the admin adds a person — also one in another team, who stays there; who left or has no boards is not offered", async () => {
    await openMembers()
    const add = q('[data-testid="team-member-add"]') as HTMLSelectElement
    expect(q('[data-testid="team-members-tab"]').textContent).toContain("Komandaya əlavə et")
    expect([...add.options].map((o) => o.textContent)).toEqual([
      "Əməkdaş seçin", "Sabina Hasanova", "Aytan Musayeva",
    ])
    await choose(add, "aytan")
    expect(calls).toEqual(['PUT /api/v1/tasks/teams/members {"userId":"aytan","teamId":"trad"}'])
    expect(names()).toContain("aytan")
    // Sabina leads Digital: added here too, she stays there (Zeytun, 2026-12-02).
    await choose(q('[data-testid="team-member-add"]') as HTMLSelectElement, "sabina")
    expect(names()).toContain("sabina")
    expect(teams[1].members.map((m) => m.userId)).toEqual(["sabina"])
  })

  // Nazrin (Zeytun, 2026-12-10): people put in a team should be on its boards without ticking each one.
  it("the team's boards stand above its people: none yet says its people see none, and one picked is saved", async () => {
    await openMembers()
    expect(q('[data-testid="team-boards-none"]').textContent).toBe("Lövhə seçilməyib: bu komandadakılar hələ heç bir lövhəni görmür.")
    await choose(q('[data-testid="team-boards-add"]') as HTMLSelectElement, "b-trad")
    expect(calls).toContain('PATCH /api/v1/tasks/teams/trad {"boardIds":["b-trad"]}')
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

  it("«Yeni istifadəçi yarat» makes a new person with a login of their own, straight into this team", async () => {
    await openMembers()
    // Two words for two things: make a new person — «yarat»; put one in the team — «əlavə et».
    expect(q('[data-testid="team-member-new"]').textContent).toBe(" Yeni istifadəçi yarat")
    expect(q('label[for="team-member-add"]').textContent).toBe("Komandaya əlavə et")
    await click(q('[data-testid="team-member-new"]'))
    expect(q('[data-testid="teams-new-user-team"]')).toBeTruthy()
    expect((q('[data-testid="teams-new-user-team"]') as HTMLSelectElement).value).toBe("trad")
    await type(q('[data-testid="teams-new-user-name"]') as HTMLInputElement, "Sabina F. Hasanova")
    await type(q('[data-testid="teams-new-user-email"]') as HTMLInputElement, "sabina.f.hasanova@zeytunpharma.az")
    await type(q('[data-testid="teams-new-user-password"]') as HTMLInputElement, "S3cret-pass!")
    expect(q('[data-testid="teams-new-user-save"]').textContent?.trim()).toBe("Yarat")
    await click(q('[data-testid="teams-new-user-save"]'))
    // Made, then put in the team, then the team read again — three answers in a row.
    for (let i = 0; i < 4; i += 1) await flush()
    const made = calls.find((c) => c.startsWith("POST /api/v1/users "))!
    expect(JSON.parse(made.slice("POST /api/v1/users ".length))).toMatchObject({ name: "Sabina F. Hasanova", email: "sabina.f.hasanova@zeytunpharma.az", role: "sales" })
    expect(calls).toContain('PUT /api/v1/tasks/teams/members {"userId":"new-1","teamId":"trad"}')
    expect(names()).toContain("new-1")
    expect(q('[data-testid="teams-new-user-name"]')).toBeNull()
  })

  it("an e-mail is no name: not in the new person's name, not with the pencil", async () => {
    await openMembers()
    await click(q('[data-testid="team-member-new"]'))
    await type(q('[data-testid="teams-new-user-name"]') as HTMLInputElement, "sabina.f.hasanova@zeytunpharma.az")
    await type(q('[data-testid="teams-new-user-email"]') as HTMLInputElement, "sabina.f.hasanova@zeytunpharma.az")
    await type(q('[data-testid="teams-new-user-password"]') as HTMLInputElement, "S3cret-pass!")
    expect((q('[data-testid="teams-new-user-save"]') as HTMLButtonElement).disabled).toBe(true)
    expect(container.textContent).toContain("Bura adı yazın, e-poçtu aşağıdakı sahəyə.")
    await click(container.querySelector('[aria-label="Bağla"]'))

    // The pencil, as on 2 December: the colleague keeps her name, nothing is sent.
    await click(row("elvira").querySelector('[data-testid="team-member-rename"]'))
    await type(q('[data-testid="team-member-name-input"]') as HTMLInputElement, "sabina.f.hasanova@zeytunpharma.az")
    await click(q('[data-testid="team-member-name-save"]'))
    expect(calls).toEqual([])
    expect(container.textContent).toContain("Ada e-poçt yazmaq olmaz. Yeni işçini «Yeni istifadəçi yarat» ilə yaradın")
  })

  it("whoever is not an admin only reads", async () => {
    canManage = false
    await openMembers()
    expect(names()).toEqual(["nazrin", "dinara", "elvira", "turkan"])
    for (const id of ["team-member-add", "team-member-new", "team-member-role", "team-member-remove", "team-member-rename", "team-rename", "team-boards-strip"]) {
      expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull()
    }
    expect(row("nazrin").textContent).toContain("Rəhbər")
  })
})
