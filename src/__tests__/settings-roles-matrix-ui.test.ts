// @vitest-environment jsdom
/**
 * «Rollar və giriş» as an administrator uses it: the real page, the real rights and the real Azerbaijani and Russian
 * words; only the network and the session are stubbed.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextIntlClientProvider } from "next-intl"
import { readFileSync } from "node:fs"

const words = { az: JSON.parse(readFileSync("messages/az.json", "utf8")), ru: JSON.parse(readFileSync("messages/ru.json", "utf8")) }
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/settings/roles" }))
const session = {
  data: { user: { id: "u-admin", organizationId: "org-1", role: "admin", plan: "enterprise", addons: [], hiddenModules: [],
    modules: { crm: true, sales: true, finance: true, personnel: true, accounting: true, warehouse: true, pos: true, settings: true } } },
  status: "authenticated", update: vi.fn(async () => null),
}
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined, useTour: () => ({}) }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import RolesPage from "@/app/(dashboard)/settings/roles/page"
import { rolesOfOrganization } from "@/lib/org-roles"
import { readRoleAccess } from "@/lib/role-access"

const settings = { ownRoles: [{ id: "sales~aaaa1111", name: "Baş satıcı", icon: "star" }], roleAccess: { support: { deals: "none" } } }
const board = () => ({
  roles: rolesOfOrganization(settings), roleAccess: readRoleAccess(settings), roleReach: { sales: "team" }, hidden: { support: ["phone"] }, sharingRules: 0,
  people: [
    { id: "u1", name: "Nigar", email: "n@x.az", role: "sales", isActive: true }, { id: "u2", name: "Orxan", email: "o@x.az", role: "viewer", isActive: true },
    { id: "u-admin", name: "Rəhim", email: "r@x.az", role: "admin", isActive: true },
  ],
})

let root: Root
let container: HTMLDivElement
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let refuse: { status: number; code: string } | null

async function open(locale: "az" | "ru" = "az") {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root.render(createElement(NextIntlClientProvider, { locale, messages: words[locale], timeZone: "Asia/Baku" } as never, createElement(RolesPage))) })
  await act(async () => { await new Promise((done) => setTimeout(done, 20)) })
}
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T | null
const press = async (selector: string) => {
  const target = find(selector)
  expect(target, selector).not.toBeNull()
  await act(async () => { target!.click(); await new Promise((done) => setTimeout(done, 5)) })
}
const type = async (selector: string, value: string) => act(async () => {
  const input = find<HTMLInputElement>(selector)!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
})
const level = (scope: string) => find(`[data-scope="${scope}"] [aria-pressed="true"]`)?.dataset.level

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  refuse = null
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const answer = (status: number, body: unknown) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body })
    if (init?.method) {
      sent.push({ method: init.method, url, body: init.body ? JSON.parse(String(init.body)) : {} })
      if (refuse) return answer(refuse.status, { code: refuse.code })
      if (init.method === "POST") return answer(201, { data: { id: "sales~aaaa1111" } })
    }
    return answer(200, { success: true, data: board() })
  }))
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

describe("one role", () => {
  it("shows every role with its people, and the level the server really applies", async () => {
    await open()
    expect([...document.querySelectorAll("button[data-role]")].map((tile) => (tile as HTMLElement).dataset.role)).toEqual(rolesOfOrganization(settings).map((role) => role.id))
    expect(find('button[data-role="sales"]')!.textContent).toContain("1 nəfər")
    expect(find('button[data-role="sales~aaaa1111"]')!.textContent).toContain("Baş satıcı")
    expect(level("deals")).toBe("full")
    await press('button[data-role="support"]')
    expect(level("deals")).toBe("none")
  })

  it("a press changes the sentence and the menu at once; nothing is sent until «Yadda saxla», then only what changed", async () => {
    await open()
    expect(find('[data-testid="roles-bar"]')).toBeNull()
    expect(find('[data-menu="finance"]')!.dataset.open).toBe("true")
    await press('[data-scope="invoices"] [data-level="none"]')
    expect(find('[data-menu="finance"]')!.dataset.open).toBe("false")
    await press('[data-scope="contacts"] [data-level="full"]')
    await press('[data-reach="all"]')
    await press('[data-hide="email"]')
    expect(find('[data-testid="roles-bar"]')!.textContent).toContain("Dəyişiklik: 4")
    expect(sent).toEqual([])
    await press('[data-testid="roles-save"]')
    expect(sent).toEqual([{ method: "PUT", url: "/api/v1/settings/roles", body: {
      access: { sales: { invoices: "none", contacts: "full" } }, reach: { sales: "all" }, hidden: { sales: { email: true } }, own: {},
    } }])
    expect(find('[data-testid="roles-bar"]')).toBeNull()
  })

  it("pressing back what was there is not a change, and «Əvvəlki kimi qaytar» takes everything back", async () => {
    await open()
    await press('[data-scope="deals"] [data-level="view"]')
    await press('[data-scope="deals"] [data-level="full"]')
    expect(find('[data-testid="roles-bar"]')).toBeNull()
    await press('[data-group="crm"] [data-all="none"]')
    expect(level("companies")).toBe("none")
    await press('[data-testid="roles-undo"]')
    expect(level("companies")).toBe("edit")
  })

  it("the administrator's role cannot be changed, and nobody's settings can", async () => {
    await open()
    await press('button[data-role="admin"]')
    expect(document.querySelectorAll("[data-level]")).toHaveLength(0)
    expect(find('[data-testid="role-reach"]')).toBeNull()
    await press('button[data-role="sales"]')
    expect(find('[data-group="settings"] [data-level]')).toBeNull()
  })

  it("does not offer a switch where the accountant's profile decides, and shows Personnel to HR alone", async () => {
    await open()
    await press('button[data-role="accountant"]')
    expect(find('[data-scope="accounting"] [data-level]')).toBeNull()
    expect(find('[data-scope="accounting"]')!.textContent).toContain("Kim nə edir")
    expect(find('[data-menu="personnel"]')).toBeNull()
    await press('button[data-role="hr"]')
    expect(find('[data-menu="personnel"]')!.dataset.open).toBe("true")
  })

  it("a refused save keeps what was pressed and says why", async () => {
    await open("ru")
    await press('[data-scope="deals"] [data-level="view"]')
    refuse = { status: 409, code: "ROLE_NOT_FOUND" }
    await press('[data-testid="roles-save"]')
    expect(find('[data-testid="roles-bar"]')!.textContent).toContain("Этой роли уже нет")
    expect(level("deals")).toBe("view")
  })
})

describe("a role of the company's own", () => {
  it("is made from a template: the cashier gets the till and nothing of the seller's", async () => {
    await open()
    await press('[data-testid="role-new"]')
    expect(find<HTMLInputElement>("#role-name")!.value).toBe("Kassir")
    await press('[data-template="blank"]')
    await press('[data-testid="role-make"]')
    expect(sent).toEqual([])
    expect(document.querySelector('[role="alert"]')!.textContent).toBe("Rolun adını yazın.")
    await press('[data-template="cashier"]')
    await type("#role-name", "Axşam kassiri")
    await press('[data-testid="role-make"]')
    const body = sent[0]!.body as { name: string; like: string; levels: Record<string, string> }
    expect(body).toMatchObject({ name: "Axşam kassiri", like: "sales", levels: { pos: "edit", deals: "none", leads: "none" } })
    expect(find('[data-testid="role-detail"]')!.dataset.role).toBe("sales~aaaa1111")
  })

  it("can be renamed and deleted; a ready role cannot", async () => {
    await open()
    expect(find('[data-testid="role-rename"]')).toBeNull()
    await press('button[data-role="sales~aaaa1111"]')
    expect(find('[data-testid="role-delete"]')).not.toBeNull()
    await press('[data-testid="role-rename"]')
    await type("#role-new-name", "Böyük satıcı")
    await act(async () => { find("#role-new-name")!.closest("form")!.requestSubmit() })
    expect(find('button[data-role="sales~aaaa1111"]')!.textContent).toContain("Böyük satıcı")
    await press('[data-testid="roles-save"]')
    expect(sent[0]!.body.own).toEqual({ "sales~aaaa1111": { name: "Böyük satıcı", icon: "star" } })
  })
})

describe("giving and comparing", () => {
  it("gives the role on the second press, after saying the person signs in again", async () => {
    await open()
    await press('[data-testid="role-give"]')
    expect(find('[data-person="u1"]')!.textContent).toContain("Bu rol ondadır")
    await press('[data-person="u2"] [data-testid="who-give"]')
    expect(sent).toEqual([])
    expect(find('[data-person="u2"]')!.textContent).toContain("yenidən daxil olmalıdır")
    await press('[data-person="u2"] [data-testid="who-sure"]')
    expect(sent).toEqual([{ method: "PUT", url: "/api/v1/users/u2", body: { role: "sales" } }])
    expect(find('[data-person="u2"]')!.textContent).toContain("Bu rol ondadır")
  })

  it("compares up to seven roles, and a press moves a cell to the next level", async () => {
    await open()
    await press('[data-view="all"]')
    const cell = () => find<HTMLButtonElement>('[data-cell="sales:contacts"]')!
    expect(document.querySelectorAll("[data-compare][aria-pressed=true]")).toHaveLength(7)
    expect(cell().textContent).toBe("Dəyişir")
    await press('[data-cell="sales:contacts"]')
    expect(cell().textContent).toBe("Hamısı")
    expect(find('[data-testid="roles-bar"]')).not.toBeNull()
  })
})
