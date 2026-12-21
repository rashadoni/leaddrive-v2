// @vitest-environment jsdom
/**
 * «Komandalar və istifadəçilər» (owner, 2026-11-13: Bordio's «Teams & Users»):
 * teams on the left, the organization's people on the right with their team,
 * their role in it and whether they see the boards' reports. Rendered for real
 * with the Azerbaijani copy; only the network and the session are stubbed.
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
    useTranslations: (namespace?: string) => actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }),
    useLocale: () => "az",
  }
})
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u-admin", organizationId: "org-1", role: "admin", plan: "enterprise", addons: [], hiddenModules: [], modules: { crm: true, boards: true, settings: true } } }, status: "authenticated" }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: unknown; prefetch?: boolean }) => createElement("a", { href, ...rest }, children as never),
}))

import TeamsAndUsersPage from "@/app/(dashboard)/boards/teams/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let calls: string[] = []
let canManage = true
let users: ReturnType<typeof USERS> = []
let watcherId: string | null = null
const TEAMS = () => [
  { id: "t-trad", name: "Traditional Marketing", members: [{ userId: "nazrin", name: "Nazrin Şirinova", avatar: null, role: "leader" }, { userId: "elvira", name: "Elvira Həsənova", avatar: null, role: "member" }] },
  // Nazrin leads Traditional and is also in Digital (Zeytun, 2026-12-02: a person may be in several teams).
  { id: "t-dig", name: "Digital Marketing", members: [{ userId: "xayala", name: "Xəyalə Xankişiyeva", avatar: null, role: "member" }, { userId: "nazrin", name: "Nazrin Şirinova", avatar: null, role: "member" }] },
]
const USERS = () => [
  { id: "boss", name: "Toğrul", email: "boss@z.az", role: "admin", isActive: true, boardReportsHidden: false },
  { id: "nazrin", name: "Nazrin Şirinova", email: "nazrin@z.az", role: "manager", isActive: true, boardReportsHidden: false },
  { id: "elvira", name: "Elvira Həsənova", email: "elvira@z.az", role: "sales", isActive: true, boardReportsHidden: true },
  { id: "xayala", name: "Xəyalə Xankişiyeva", email: "xayala@z.az", role: "sales", isActive: true, boardReportsHidden: false },
  { id: "gone", name: "Faxir", email: "faxir@z.az", role: "sales", isActive: false, boardReportsHidden: false },
  // The boards hidden in their user cards (owner, 2026-12-02: «не имеют отношение к модулю доски… надо их ограничить»).
  { id: "field", name: "Rauf", email: "rauf@z.az", role: "sales", isActive: true, boardReportsHidden: false, hiddenModules: ["boards", "crm"] },
  { id: "office", name: "Aynur", email: "aynur@z.az", role: "viewer", isActive: true, boardReportsHidden: false, hiddenModules: ["boards"] },
  // An admin's card can hide nothing from them: listed.
  { id: "admin2", name: "Leyla", email: "leyla@z.az", role: "admin", isActive: true, boardReportsHidden: false, hiddenModules: ["boards"] },
]

const ROLES = ["admin", "manager", "sales", "viewer"].map((id) => ({ id, name: id, color: "gray", isSystem: true, assignable: true }))

beforeEach(() => {
  calls = []
  canManage = true
  users = USERS()
  watcherId = null
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method !== "GET") calls.push(`${method} ${url} ${typeof init?.body === "string" ? init.body : ""}`.trim())
    const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status })
    if (url === "/api/v1/tasks/teams" && method === "GET") return json({ teams: TEAMS(), canManage })
    if (url === "/api/v1/users" && method === "GET") return canManage ? json(users) : new Response("{}", { status: 403 })
    if (url === "/api/v1/tasks/watcher" && method === "GET") return json({ watcher: watcherId ? { id: watcherId } : null })
    if (url === "/api/v1/users" && method === "POST") return json({ id: "new-1" }, 201)
    if (url === "/api/v1/settings/roles" && method === "GET") return json({ roles: ROLES, permissions: {} })
    const own = /^\/api\/v1\/users\/([^/]+)$/u.exec(url)
    if (own && method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      users = users.map((u) => (u.id === own[1] ? { ...u, ...body } as typeof u : u))
      return json({ id: own[1] })
    }
    return json({})
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() })
const render = async () => { await act(async () => { root.render(createElement(TeamsAndUsersPage)) }); await flush() }
const person = (id: string) => container.querySelector(`[data-testid="teams-person"][data-user="${id}"]`) as HTMLElement
const pick = async (el: HTMLSelectElement, value: string) => {
  await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })) })
  await flush()
}
const type = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value)
    el.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }); await flush() }

describe("Komandalar və istifadəçilər", () => {
  it("lists the teams with their head-counts and every active person with team, role and reports", async () => {
    await render()
    expect(container.querySelector("h1")?.textContent).toBe("Komandalar və istifadəçilər")
    // Making a new person is «yarat»; putting someone in a team is «əlavə et» (owner, 2026-12-02: «раздели создать и добавить»).
    expect(container.querySelector('[data-testid="teams-add-user"]')?.textContent?.trim()).toBe("Yeni istifadəçi yarat")
    expect([...container.querySelectorAll('[data-testid="teams-team"]')].map((el) => el.textContent)).toEqual(["Traditional Marketing2", "Digital Marketing2"])
    // The switched-off person is not listed, nor anyone the boards are not open to — they are counted under the table.
    expect([...container.querySelectorAll('[data-testid="teams-person"]')].map((el) => el.getAttribute("data-user"))).toEqual(["boss", "nazrin", "elvira", "xayala", "admin2"])
    expect(container.querySelector("#teams-people-title")?.nextElementSibling?.textContent).toBe("5")
    expect(container.querySelector('[data-testid="teams-without-access"]')?.textContent)
      .toBe("Lövhələrə girişi olmayan daha 2 əməkdaş burada göstərilmir: giriş istifadəçi kartında açılır.")
    expect([...container.querySelectorAll("#teams-task-watcher-select option")].map((el) => el.getAttribute("value")))
      .toEqual(["", "boss", "nazrin", "elvira", "xayala", "admin2"])
    // Every team a person is in, with the role there: Nazrin leads Traditional and is a member of Digital.
    expect([...person("nazrin").querySelectorAll('[data-testid="teams-person-membership"]')].map((el) => el.textContent)).toEqual(["Traditional Marketing", "Digital Marketing"])
    expect([...person("nazrin").querySelectorAll('[data-testid="teams-person-role"]')].map((el) => [el.getAttribute("data-team"), (el as HTMLSelectElement).value]))
      .toEqual([["t-trad", "leader"], ["t-dig", "member"]])
    // In every team there is: nothing left to add her to.
    expect(person("nazrin").querySelector('[data-testid="teams-person-add-team"]')).toBeNull()
    // Nobody's team: no role to pick, the list offers the teams. The admin always sees the reports: no switch.
    expect(person("boss").querySelector('[data-testid="teams-person-role"]')).toBeNull()
    expect([...(person("boss").querySelector('[data-testid="teams-person-add-team"]') as HTMLSelectElement).options].map((o) => o.textContent))
      .toEqual(["Komandasız", "Traditional Marketing", "Digital Marketing"])
    expect(person("boss").querySelector('[data-testid="teams-person-reports"]')).toBeNull()
    expect(person("elvira").querySelector('[data-testid="teams-person-reports"]')?.getAttribute("aria-pressed")).toBe("false")
    expect(person("xayala").querySelector('[data-testid="teams-person-reports"]')?.getAttribute("aria-pressed")).toBe("true")
  })

  it("whoever is on a team or follows every task stays listed after the boards were hidden from them", async () => {
    users = users.map((u) => (u.id === "nazrin" ? { ...u, hiddenModules: ["boards"] } : u))
    watcherId = "office"
    await render()
    expect([...container.querySelectorAll('[data-testid="teams-person"]')].map((el) => el.getAttribute("data-user")))
      .toEqual(["boss", "nazrin", "elvira", "xayala", "office", "admin2"])
    expect((container.querySelector("#teams-task-watcher-select") as HTMLSelectElement).value).toBe("office")
    expect(container.querySelector('[data-testid="teams-without-access"]')?.textContent)
      .toBe("Lövhələrə girişi olmayan daha 1 əməkdaş burada göstərilmir: giriş istifadəçi kartında açılır.")
    // A team picked: the line about the rest of the organization is not this team's.
    await click(container.querySelector('[data-testid="teams-team"][data-team="t-dig"] button'))
    expect(container.querySelector('[data-testid="teams-without-access"]')).toBeNull()
  })

  it("a team picked on the left narrows the people; team, role and reports are changed in the row", async () => {
    await render()
    await click(container.querySelector('[data-testid="teams-team"][data-team="t-dig"] button'))
    expect([...container.querySelectorAll('[data-testid="teams-person"]')].map((el) => el.getAttribute("data-user"))).toEqual(["nazrin", "xayala"])

    // Into another team as well — the person stays in this one.
    const add = person("xayala").querySelector('[data-testid="teams-person-add-team"]') as HTMLSelectElement
    expect(add.options[0].textContent).toBe("+ Başqa komandaya")
    await pick(add, "t-trad")
    expect(calls).toContain('PUT /api/v1/tasks/teams/members {"userId":"xayala","teamId":"t-trad"}')
    await click(container.querySelector('[data-testid="teams-list"] button'))
    // The role is the role in that one team.
    await pick(person("nazrin").querySelector('[data-testid="teams-person-role"][data-team="t-dig"]') as HTMLSelectElement, "leader")
    expect(calls).toContain('PUT /api/v1/tasks/teams/members {"userId":"nazrin","teamId":"t-dig","role":"leader"}')
    // A team picked: an existing person goes into it from the header, without making a new one (owner, 2026-12-02).
    await click(container.querySelector('[data-testid="teams-team"][data-team="t-trad"] button'))
    const intoTeam = container.querySelector('[data-testid="teams-add-existing"]') as HTMLSelectElement
    expect([...intoTeam.options].map((o) => o.textContent)).toEqual(["+ Komandaya əlavə et", "Toğrul", "Xəyalə Xankişiyeva", "Leyla"])
    await pick(intoTeam, "boss")
    expect(calls).toContain('PUT /api/v1/tasks/teams/members {"userId":"boss","teamId":"t-trad"}')
    await click(container.querySelector('[data-testid="teams-list"] button'))
    // Everyone: no team to add into.
    expect(container.querySelector('[data-testid="teams-add-existing"]')).toBeNull()
    // × takes the person out of that team only.
    await click(person("nazrin").querySelector('[data-testid="teams-person-membership"][data-team="t-dig"] [data-testid="teams-person-leave"]'))
    expect(calls).toContain('PUT /api/v1/tasks/teams/members {"userId":"nazrin","teamId":null,"fromTeamId":"t-dig"}')

    await click(person("xayala").querySelector('[data-testid="teams-person-reports"]'))
    expect(calls).toContain('PUT /api/v1/users/xayala {"boardReportsHidden":true}')
    await click(person("elvira").querySelector('[data-testid="teams-person-reports"]'))
    expect(calls).toContain('PUT /api/v1/users/elvira {"boardReportsHidden":false}')
  })

  it("makes a team, and adds a person who sees the boards only and joins the picked team", async () => {
    await render()
    await click(container.querySelector('[data-testid="teams-create"]'))
    const name = container.querySelector('[data-testid="teams-create-name"]') as HTMLInputElement
    await type(name, "Cust-Serv/MX")
    await act(async () => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    await flush()
    expect(calls).toContain('POST /api/v1/tasks/teams {"name":"Cust-Serv/MX"}')

    await click(container.querySelector('[data-testid="teams-add-user"]'))
    await type(container.querySelector('[data-testid="teams-new-user-name"]') as HTMLInputElement, "Rəşidə Məmmədova")
    await type(container.querySelector('[data-testid="teams-new-user-email"]') as HTMLInputElement, "rashida@z.az")
    await type(container.querySelector('[data-testid="teams-new-user-password"]') as HTMLInputElement, "S3cret-pass!")
    await pick(container.querySelector('[data-testid="teams-new-user-team"]') as HTMLSelectElement, "t-dig")
    await click(container.querySelector('[data-testid="teams-new-user-save"]'))
    const made = calls.find((c) => c.startsWith("POST /api/v1/users "))!
    const body = JSON.parse(made.slice("POST /api/v1/users ".length))
    expect(body).toMatchObject({ name: "Rəşidə Məmmədova", email: "rashida@z.az", role: "sales" })
    // Everything the organization has but the boards is closed for the new person.
    expect(body.hiddenModules).toContain("crm")
    expect(body.hiddenModules).not.toContain("boards")
    expect(calls).toContain('PUT /api/v1/tasks/teams/members {"userId":"new-1","teamId":"t-dig"}')
  })

  // Owner, 2026-11-14, on the add-user window: «как он будет заходить без пароля?» — the admin hands the password
  // over, so the window says what the server will refuse while it is typed, shows it, and can make one up.
  it("the password box says the server's rules while typing, shows the password, and makes up one the server takes", async () => {
    await render()
    await click(container.querySelector('[data-testid="teams-add-user"]'))
    await type(container.querySelector('[data-testid="teams-new-user-name"]') as HTMLInputElement, "Rəşidə Məmmədova")
    await type(container.querySelector('[data-testid="teams-new-user-email"]') as HTMLInputElement, "rashida@z.az")
    const box = () => container.querySelector('[data-testid="teams-new-user-password"]') as HTMLInputElement
    const save = () => container.querySelector('[data-testid="teams-new-user-save"]') as HTMLButtonElement
    expect(container.querySelector('[data-testid="password-rules"]')?.textContent).toContain("Şifrədə olmalıdır:")

    await type(box(), "Zeytun2024")
    expect(box().getAttribute("aria-invalid")).toBe("true")
    expect(container.querySelector('[data-rule="length"]')?.getAttribute("data-state")).toBe("bad")
    expect(container.querySelector('[data-rule="special"]')?.getAttribute("data-state")).toBe("bad")
    expect(save().disabled).toBe(true)

    expect(box().type).toBe("password")
    await click(container.querySelector('[data-testid="teams-new-user-password-toggle"]'))
    expect(box().type).toBe("text")
    await click(container.querySelector('[data-testid="teams-new-user-password-toggle"]'))
    expect(box().type).toBe("password")

    const make = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Şifrə yarat")!
    await click(make)
    expect(box().type).toBe("text")
    expect(box().value).toMatch(/^Aa1!.{12,}$/u)
    expect(box().getAttribute("aria-invalid")).toBeNull()
    expect(save().disabled).toBe(false)
    const madeUp = box().value
    await click(save())
    const made = calls.find((c) => c.startsWith("POST /api/v1/users "))!
    expect(JSON.parse(made.slice("POST /api/v1/users ".length)).password).toBe(madeUp)
  })

  // Owner, 2026-12-03: «тут нет функции редактировать пользователя … например я хочу сбросить пароль». Every row opens
  // the same two windows «Ayarlar → İstifadəçilər» opens, on that row's person, from buttons that say what they do.
  it("every row opens the person's own card and saves it to that person; the list shows the change", async () => {
    await render()
    const edit = person("elvira").querySelector('[data-testid="teams-person-edit"]') as HTMLButtonElement
    expect(edit.textContent?.trim()).toBe("Redaktə et")
    expect(edit.getAttribute("aria-label")).toBe("Elvira Həsənova istifadəçisini redaktə et")
    expect(document.querySelector("form")).toBeNull()

    await click(edit)
    expect(document.querySelector("[role=dialog] h2")?.textContent).toBe("İstifadəçini redaktə et")
    const name = document.querySelector("#name") as HTMLInputElement
    expect(name.value).toBe("Elvira Həsənova")
    expect((document.querySelector("#email") as HTMLInputElement).value).toBe("elvira@z.az")
    // The edit card sets no password: that is the reset window's job, as in settings.
    expect(document.querySelector("#password")).toBeNull()

    await type(name, "Elvira Həsənli")
    await act(async () => { document.querySelector("form")!.requestSubmit() })
    await flush()
    const put = calls.find((c) => c.startsWith("PUT /api/v1/users/elvira "))!
    expect(JSON.parse(put.slice("PUT /api/v1/users/elvira ".length))).toMatchObject({ name: "Elvira Həsənli", email: "elvira@z.az", role: "sales" })
    expect(calls.filter((c) => c.startsWith("PUT /api/v1/users/")).length).toBe(1)
    // Closed, and the row reads the saved name back from the server.
    expect(document.querySelector("form")).toBeNull()
    expect(person("elvira").textContent).toContain("Elvira Həsənli")
  })

  it("«Şifrəni sıfırla» opens the reset window on that person, and the new password goes to their reset route only", async () => {
    await render()
    const reset = person("xayala").querySelector('[data-testid="teams-person-password"]') as HTMLButtonElement
    expect(reset.textContent?.trim()).toBe("Şifrəni sıfırla")
    expect(reset.getAttribute("aria-label")).toBe("Xəyalə Xankişiyeva istifadəçisinin şifrəsini sıfırla")

    await click(reset)
    expect(document.querySelector("[role=dialog] h2")?.textContent).toBe("Xəyalə Xankişiyeva üçün şifrəni sıfırla")
    const submit = () => [...document.querySelectorAll("form button[type=submit]")].pop() as HTMLButtonElement
    // Not before the admin ticks that the person's sessions will be closed.
    expect(submit().disabled).toBe(true)
    await type(document.querySelector("#reset-password-xayala") as HTMLInputElement, "Zeytun-2026-Yeni!")
    await type(document.querySelector("#confirm-password-xayala") as HTMLInputElement, "Zeytun-2026-Yeni!")
    await click(document.querySelector('form input[type="checkbox"]'))
    expect(submit().disabled).toBe(false)
    await act(async () => { document.querySelector("form")!.requestSubmit() })
    await flush()

    expect(calls.filter((c) => !c.startsWith("GET "))).toEqual([
      'POST /api/v1/users/xayala/reset-password {"password":"Zeytun-2026-Yeni!","confirmPassword":"Zeytun-2026-Yeni!"}',
    ])
    expect(document.querySelector("form")).toBeNull()
  })

  it("the rest of the card is still named under the table: two-step sign-in and deleting live in settings", async () => {
    await render()
    expect(container.querySelector('[data-testid="teams-people"] p:last-child')?.textContent)
      .toMatch(/İki mərhələli giriş və istifadəçini silmək — Ayarlar → İstifadəçilər$/u)
  })

  // Owner, 2026-11-13: «создал также такое же ограничение к команде и пользователи?» — the section is the
  // admin's. Typed into the address bar by anyone else, it used to open read-only with every colleague's e-mail.
  it("someone who is not the admin does not see the section at all", async () => {
    canManage = false
    await render()
    expect(container.querySelector('[data-testid="teams-admin-only"]')?.textContent).toContain("yalnız administrator")
    expect(container.querySelector('[data-testid="teams-list"]')).toBeNull()
    expect(container.querySelector('[data-testid="teams-people"]')).toBeNull()
    expect(container.querySelectorAll('[data-testid="teams-person"]')).toHaveLength(0)
    expect(container.textContent).not.toContain("@")
    expect(container.querySelector('[data-testid="teams-add-user"]')).toBeNull()
    expect(calls).toEqual([])
  })

  // Owner, same day, on the first cut: «как будто 2008-й год». `data-crm-filter` made the workspace stylesheet
  // draw each team as a bordered chip of its own width, with the name cut short.
  it("the team list is one list of equal rows: no filter chips, the whole name on hover, the page titled by the team picked", async () => {
    await render()
    expect(container.querySelector('[data-testid="teams-list"] [data-crm-filter]')).toBeNull()
    const rows = [...container.querySelectorAll('[data-testid="teams-list"] [data-testid="teams-team"]')] as HTMLElement[]
    // Every row is the same block; only the picked one is filled.
    expect(new Set(rows.map((row) => row.className.replace(/\bbg-muted\b|text-foreground(\/75)?|hover:\S+/gu, "").replace(/\s+/gu, " ").trim())).size).toBe(1)
    expect(rows[0].querySelector("button [title]")?.getAttribute("title")).toBe("Traditional Marketing")
    expect(container.querySelector("#teams-people-title")?.textContent).toBe("Bütün istifadəçilər")
    await click(container.querySelector('[data-testid="teams-team"][data-team="t-dig"] button'))
    expect(container.querySelector("#teams-people-title")?.textContent).toBe("Digital Marketing")
    expect(container.querySelector('[data-testid="teams-team"][data-team="t-dig"] button')?.getAttribute("aria-current")).toBe("true")
    expect(container.querySelector('[data-testid="teams-team"][data-team="t-trad"] button')?.getAttribute("aria-current")).toBeNull()
    // No vertical rules between the people's columns, and no glyph standing in for an icon.
    expect(container.querySelector('[data-testid="teams-people"] td.border-l')).toBeNull()
    expect(container.querySelector('[data-testid="teams-people"]')?.textContent).not.toContain("✓")
  })
})

// A team opens its boards to its people (lib/tasks/team-boards.ts, owner 2026-12-10): Kamala was
// put in two teams and saw no board — «клиент через команды добавил… нужно так сделать». The boards
// are chosen where people are put into teams.
describe("a team's boards", () => {
  let owned: Record<string, Array<{ id: string; name: string }>>
  beforeEach(() => {
    owned = { "t-trad": [{ id: "b-trad", name: "Traditional Marketing" }] }
    const inner = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 })
      if (url === "/api/v1/tasks/teams" && method === "GET") {
        return json({ teams: TEAMS().map((team) => ({ ...team, boards: owned[team.id] ?? [] })), canManage })
      }
      if (url === "/api/v1/divisions" && method === "GET") {
        return json({ divisions: [
          { id: "b-trad", name: "Traditional Marketing", parentDivisionId: null, boardTeamId: "t-trad" },
          { id: "b-trad-z", name: "Zeytun", parentDivisionId: "b-trad", boardTeamId: null },
          { id: "b-dig", name: "Digital Marketing", parentDivisionId: null, boardTeamId: null },
          { id: "b-dig-z", name: "Zeytun", parentDivisionId: "b-dig", boardTeamId: null },
          { id: "b-dig-p", name: "Pharmastore", parentDivisionId: "b-dig", boardTeamId: null },
        ] })
      }
      const team = /^\/api\/v1\/tasks\/teams\/([^/]+)$/u.exec(url)
      if (team && method === "PATCH") {
        calls.push(`PATCH ${url} ${String(init?.body)}`)
        const ids = (JSON.parse(String(init?.body)) as { boardIds: string[] }).boardIds
        const names: Record<string, string> = { "b-trad": "Traditional Marketing", "b-dig": "Digital Marketing" }
        owned[team[1]] = ids.map((id) => ({ id, name: names[id] }))
        return json({ id: team[1], boardIds: ids })
      }
      return inner(url, init)
    }))
  })

  it("everyone shown: the teams whose people see no board are named", async () => {
    await render()
    expect(container.querySelector('[data-testid="teams-without-boards"]')?.textContent)
      .toBe("Lövhəsi seçilməyən komandalar: «Digital Marketing». Onlardakılar lövhələri görmür — komandanı seçin və lövhələrini əlavə edin.")
    // A team picked shows its own boards instead.
    await click(container.querySelector('[data-testid="teams-team"][data-team="t-trad"] button'))
    expect(container.querySelector('[data-testid="teams-without-boards"]')).toBeNull()
    expect([...container.querySelectorAll('[data-testid="team-boards-chip"]')].map((el) => el.textContent)).toEqual(["Traditional Marketing· 1 bölmə"])
    expect(container.querySelector('[data-testid="team-boards-strip"]')?.textContent).toContain("Komandadakılar bu lövhələri və onların bölmələrini görür")
  })

  it("a team without boards says its people see none; a board picked there is the team's at once", async () => {
    await render()
    await click(container.querySelector('[data-testid="teams-team"][data-team="t-dig"] button'))
    expect(container.querySelector('[data-testid="team-boards-none"]')?.textContent).toBe("Lövhə seçilməyib: bu komandadakılar hələ heç bir lövhəni görmür.")
    const add = container.querySelector('[data-testid="team-boards-add"]') as HTMLSelectElement
    // Only top-level boards; one owned by another team says whose it is now.
    expect([...add.options].map((o) => o.textContent)).toEqual(["Lövhə əlavə et…", "Traditional Marketing — indi «Traditional Marketing» komandasındadır", "Digital Marketing"])
    await pick(add, "b-dig")
    expect(calls).toContain('PATCH /api/v1/tasks/teams/t-dig {"boardIds":["b-dig"]}')
    expect([...container.querySelectorAll('[data-testid="team-boards-chip"]')].map((el) => el.getAttribute("data-board"))).toEqual(["b-dig"])
    expect(container.querySelector('[data-testid="team-boards-none"]')).toBeNull()
    // × gives it back.
    await click(container.querySelector('[data-testid="team-boards-remove"]'))
    expect(calls).toContain('PATCH /api/v1/tasks/teams/t-dig {"boardIds":[]}')
    expect(container.querySelector('[data-testid="team-boards-none"]')).not.toBeNull()
  })
})
