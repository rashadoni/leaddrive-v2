// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, type ReactNode, type ComponentProps, type FunctionComponent } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TenantModulesCard } from "@/app/admin/tenants/[id]/tenant-modules-card"
import TenantEditPage from "@/app/admin/tenants/[id]/edit/page"
import { TENANT_MODULE_SECTIONS } from "@/lib/admin-sidebar-catalog"
import { changeTenantModules, readTenantModules, type TenantModuleFields } from "@/lib/tenant-module-access"

/**
 * The module card on the tenant's page. `fetch` answers with the real server rule
 * (`changeTenantModules`) over a stored row, so a press is followed to what is saved.
 */
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "tenant-a" }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next/link", () => ({ default: ({ children, href }: { children?: ReactNode; href: string }) => createElement("a", { href }, children) }))
vi.mock("@/components/admin/voice-numbers-panel", () => ({ VoiceNumbersPanel: () => null }))
vi.mock("@/components/admin/voice-callers-panel", () => ({ VoiceCallersPanel: () => null }))
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const IntlProvider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const messages = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

let container: HTMLDivElement
let root: Root
let row: TenantModuleFields
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
    const { ids, enabled } = JSON.parse(String(init?.body))
    const change = changeTenantModules(row, ids, enabled)
    if (!change.ok) return new Response(JSON.stringify(change), { status: 409 })
    row = { ...row, features: change.features, modules: change.modules }
    return new Response(JSON.stringify({ data: readTenantModules(row) }), { status: 200 })
  })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function mount(element: ReactNode, locale = "ru") {
  const errors = vi.fn()
  await act(async () => root.render(createElement(IntlProvider, { locale, messages: messages(locale), timeZone: "UTC", onError: errors }, element)))
  expect(errors).not.toHaveBeenCalled()
}
const card = (fields: TenantModuleFields, locale = "ru") => {
  row = fields
  return mount(createElement(TenantModulesCard, { tenantId: "tenant-a", tenantName: "Zeytun", initial: readTenantModules(fields) }), locale)
}
// By value, not by selector: jsdom's engine trips over the «&» in a group's name.
const byData = (key: "menuModule" | "shelfModule" | "modulePart") => Array.from(container.querySelectorAll<HTMLElement>("*")).filter((item) => item.dataset[key])
const menu = () => byData("menuModule").map((item) => item.dataset.menuModule)
const shelf = () => byData("shelfModule").map((item) => item.dataset.shelfModule)
const openInMenu = (group: string) => click(byData("menuModule").find((item) => item.dataset.menuModule === group)!.querySelector("button"))
const addButton = (group: string) => byData("shelfModule").find((item) => item.dataset.shelfModule === group)!.querySelector("button")
const part = (id: string) => byData("modulePart").find((item) => item.dataset.modulePart === id)?.querySelector<HTMLButtonElement>('[role="switch"]') ?? null
const checked = (element: Element | null) => element?.getAttribute("aria-checked")
const notice = () => container.querySelector("[data-notice]")?.textContent ?? ""
const words = messages("ru").admin.modulesCard
const button = (label: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === label)!
async function click(element: HTMLElement | null) {
  expect(element).toBeTruthy()
  await act(async () => element!.click())
}
async function type(value: string) {
  const input = container.querySelector("input")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

const ZEYTUN: TenantModuleFields = {
  plan: "enterprise",
  addons: ["ai", "channels", "finance", "mtm", "voip"],
  features: ["ai", "analytics", "boards", "contracts", "crm", "finance", "loyalty", "marketing", "mtm", "omnichannel", "personnel",
    "pharmacy_phone_orders", "complaints_register", "procurement", "route-field", "sales", "settings", "social", "support", "voip"],
  modules: { ai: true, crm: true, mtm: true, voip: true, sales: true, boards: true, social: false, booking: false, finance: true,
    loyalty: true, support: false, settings: false, analytics: false, contracts: true, marketing: true, personnel: true,
    omnichannel: true, procurement: true, "route-field": true, complaints_register: true, pharmacy_phone_orders: true },
}

const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)) })

describe("the module card of a tenant", () => {
  it.each(["ru", "az", "en"])("puts every module in one of two places: the client's menu or what can be added, in %s", async (locale) => {
    await card({ plan: "starter", features: ["crm"], modules: {} }, locale)
    expect(menu()).toEqual(["CRM", "Boards"])
    await click(Array.from(container.querySelectorAll("button")).filter((item) => item.getAttribute("aria-expanded") === "false").at(-1)!)
    expect([...menu(), ...shelf()].sort()).toEqual(TENANT_MODULE_SECTIONS.map((section) => section.group).sort())
    for (const group of shelf()) expect(container.textContent).toContain(messages(locale).nav.groups[group!])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Zeytun's own row on 2026-12-13: «Аналитика», «Поддержка», «Соцмониторинг» in the list, `false` in the map.
  it("shows the menu the client has, whatever the list says", async () => {
    await card(ZEYTUN)
    expect(shelf()).toEqual(expect.arrayContaining(["Support", "Analytics", "Social Monitoring", "Booking"]))
    expect(menu()).toEqual(expect.arrayContaining(["CRM", "Sales", "Route & Field", "Personnel", "VoIP"]))
    expect(menu()).not.toContain("Support")
  })

  it("adds a module to the menu on the press, says so, and takes it back with «Undo»", async () => {
    await card(ZEYTUN)
    await click(addButton("Booking"))
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/v1/admin/tenants/tenant-a/modules", expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ ids: ["booking"], enabled: true }),
    }))
    expect(menu()).toContain("Booking")
    expect(byData("menuModule").find((item) => item.dataset.menuModule === "Booking")?.textContent).toContain(words.new)
    expect(notice()).toContain("«Встречи» теперь в меню клиента")
    expect((row.modules as Record<string, boolean>).booking).toBe(true)
    await click(button(words.undo))
    expect(menu()).not.toContain("Booking")
    expect((row.modules as Record<string, boolean>).booking).toBe(false)
  })

  it("opens a module from the menu, removes it, and «Undo» brings back exactly what was on", async () => {
    await card({ ...ZEYTUN, features: ["crm", "sales"], modules: { crm: true, sales: true, boards: false } })
    await openInMenu("Sales")
    const details = container.querySelector("[data-module-details]")!
    expect(details.textContent).toContain("Сделки")
    expect(checked(part("pharmacy_phone_orders"))).toBe("false")
    await click(button(words.remove))
    expect(menu()).not.toContain("Sales")
    await click(button(words.undo))
    await settled()
    expect(menu()).toContain("Sales")
    // Adding Sales brings its flagged page along; it was off before, so it stays off.
    expect((row.modules as Record<string, boolean>).pharmacy_phone_orders).toBe(false)
  })

  it("switches a page that has a switch of its own", async () => {
    await card(ZEYTUN)
    await openInMenu("Sales")
    await click(part("pharmacy_phone_orders"))
    expect(checked(part("pharmacy_phone_orders"))).toBe("false")
    expect(notice()).toContain("скрыт от клиента")
    expect(menu()).toContain("Sales")
  })

  it("leaves the menu as it was when the save fails", async () => {
    await card(ZEYTUN)
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 502 }))
    await click(addButton("Booking"))
    expect(menu()).not.toContain("Booking")
    expect(notice()).toContain(words.failed)
  })

  it("does not offer to remove the base module while Support needs it, and says why", async () => {
    await card({ plan: "starter", features: ["crm", "support"], modules: {} })
    await openInMenu("CRM")
    expect(button(words.remove)).toBeUndefined()
    expect(container.querySelector("[data-module-details]")?.textContent).toContain("Поддержка")
  })

  it("finds a module by its name or by a page in it, wherever it is", async () => {
    await card(ZEYTUN, "az")
    await type("gorus")
    await settled()
    expect(shelf()).toContain("Booking")
    expect(shelf()).not.toContain("Support")
    expect(menu()).not.toContain("Finance")
    await type("zzz")
    await settled()
    expect([...menu(), ...shelf()]).toEqual([])
    expect(container.textContent).toContain("zzz")
  })

  it("asks before adding everything", async () => {
    await card(ZEYTUN)
    await click(button(words.addAll))
    expect(fetchMock).not.toHaveBeenCalled()
    await click(container.querySelector<HTMLButtonElement>("[data-confirm-all] button"))
    expect(menu()).toEqual(TENANT_MODULE_SECTIONS.map((section) => section.group))
  })
})

describe("the tenant editor next to it", () => {
  it("sends the flags that changed and nothing about modules", async () => {
    const data = { id: "tenant-a", name: "Tenant", slug: "tenant", maxUsers: 10, maxContacts: 100, branding: {}, settings: {}, ...ZEYTUN }
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data })))
    await mount(createElement(TenantEditPage))
    expect(container.querySelector("[data-tenant-module-picker]")).toBeNull()
    expect(Array.from(container.querySelectorAll("a")).map((link) => link.getAttribute("href"))).toContain("/admin/tenants/tenant-a#modules")
    await click(Array.from(container.querySelectorAll("button")).find((item) =>
      item.parentElement?.textContent?.includes("Brand-protection only"))!)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data })))
    await click(button(messages("ru").admin.tenants.save))
    const body = JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))
    expect(body.flagChanges).toEqual({ social_brand_protection_only: true })
    expect(body).not.toHaveProperty("features")
    expect(body).not.toHaveProperty("capabilityChanges")
  })
})
