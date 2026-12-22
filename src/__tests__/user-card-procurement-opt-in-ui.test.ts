// @vitest-environment jsdom
/**
 * Təchizat is given to a person, not to everyone (owner, 2026-12-07: «Təchizat
 * должен быть скрыт для всех; если кому-то я не добавляю — ему не должно
 * показываться через редактирование пользователей»).
 *
 * The real user card in «Settings → Users»: a new person's card starts with
 * Təchizat unticked and the card it saves keeps it hidden; a tick gives it; an
 * existing card shows what that person has, untouched. The existing cards that
 * Təchizat had reached by itself are the migration
 * 20270127090000_user_hidden_procurement.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  return {
    useTranslations: (namespace?: string) => actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }),
    useLocale: () => "az",
  }
})
const admin = vi.hoisted(() => ({
  user: {
    id: "admin-1", role: "admin", organizationId: "org-1", plan: "enterprise",
    modules: { crm: true, boards: true, sales: true, procurement: true } as Record<string, boolean>,
    hiddenModules: [] as string[],
  },
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: admin, status: "authenticated" }), signOut: async () => {} }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never) }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { UserFormDialog } from "@/components/settings/user-card-dialogs"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PROCUREMENT = az.nav.groups.Procurement as string
const ROLES = [
  { id: "sales", name: "Sales", color: "blue", isSystem: true, assignable: true },
  { id: "admin", name: "Admin", color: "red", isSystem: true, assignable: true },
]

let container: HTMLDivElement
let root: Root
let posted: Array<{ url: string; method: string; body: Record<string, unknown> }>

beforeEach(() => {
  posted = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST" || init?.method === "PUT") posted.push({ url, method: init.method, body: JSON.parse(String(init.body)) })
    return new Response(JSON.stringify({ success: true, data: { id: "new-user", users: [], agents: [], options: [] } }), { status: 200, headers: { "content-type": "application/json" } })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

function moduleBox(label: string): HTMLInputElement {
  const row = [...document.querySelectorAll("label")].find((node) => node.textContent?.trim() === label)
  const box = row?.querySelector("input[type=checkbox]") as HTMLInputElement | null
  if (!box) throw new Error(`no module tick «${label}»`)
  return box
}

function type(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

async function submit() {
  await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
  await settle()
}

describe("Təchizat on the user card", () => {
  it("a new person's card starts without it, and the saved card keeps it hidden", async () => {
    await act(async () => { root.render(createElement(UserFormDialog, { open: true, onOpenChange: () => {}, onSaved: () => {}, availableRoles: ROLES })) })
    await settle()
    expect(moduleBox(PROCUREMENT).checked).toBe(false)
    expect(moduleBox(az.nav.groups.CRM as string).checked).toBe(true)

    await act(async () => { type("name", "Yeni İşçi"); type("email", "yeni@example.invalid"); type("password", "Str0ng!Passw0rd#2026") })
    await submit()
    const created = posted.find((request) => request.url === "/api/v1/users")
    expect(created?.method).toBe("POST")
    // «İstehsal», «Anbar» and «Mühasibat uçotu» are given the same way, also where the company has not bought them yet.
    expect(created?.body.hiddenModules).toEqual(["procurement", "manufacturing", "warehouse", "accounting", "pos"])
  })

  it("a tick gives it", async () => {
    await act(async () => { root.render(createElement(UserFormDialog, { open: true, onOpenChange: () => {}, onSaved: () => {}, availableRoles: ROLES })) })
    await settle()
    await act(async () => { moduleBox(PROCUREMENT).click() })
    expect(moduleBox(PROCUREMENT).checked).toBe(true)

    await act(async () => { type("name", "Alıcı"); type("email", "alici@example.invalid"); type("password", "Str0ng!Passw0rd#2026") })
    await submit()
    expect(posted.find((request) => request.url === "/api/v1/users")?.body.hiddenModules).toEqual(["manufacturing", "warehouse", "accounting", "pos"])
  })

  it("an existing card shows what the person has", async () => {
    const editUser = {
      id: "buyer-1", name: "Alıcı", email: "alici@example.invalid", role: "sales", phone: null, department: null,
      isActive: true, maxTickets: 20, preferredLanguage: null, hiddenModules: ["crm"], hiddenChannelConfigIds: [], settingsSections: [],
      createdAt: "2026-12-01T00:00:00.000Z", lastLogin: null,
    }
    await act(async () => { root.render(createElement(UserFormDialog, { open: true, onOpenChange: () => {}, onSaved: () => {}, availableRoles: ROLES, editUser: editUser as never })) })
    await settle()
    expect(moduleBox(PROCUREMENT).checked).toBe(true)
    expect(moduleBox(az.nav.groups.CRM as string).checked).toBe(false)
  })
})
