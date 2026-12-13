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
  return mount(createElement(TenantModulesCard, { tenantId: "tenant-a", initial: readTenantModules(fields) }), locale)
}
// By value, not by selector: jsdom's engine trips over the «&» in a group's name.
const tile = (group: string) => Array.from(container.querySelectorAll<HTMLElement>("[data-module-group]")).find((item) => item.dataset.moduleGroup === group)!
const toggle = (group: string) => tile(group).querySelector<HTMLButtonElement>('[role="switch"]')!
const extra = (id: string) => container.querySelector<HTMLButtonElement>(`[data-module-extra="${id}"] [role="switch"]`)
const checked = (element: Element | null) => element?.getAttribute("aria-checked")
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

describe("the module card of a tenant", () => {
  it.each(["ru", "az", "en"])("shows every module, the switched-off ones too, in %s", async (locale) => {
    await card({ plan: "starter", features: ["crm"], modules: {} }, locale)
    for (const section of TENANT_MODULE_SECTIONS) {
      expect(tile(section.group), section.group).toBeTruthy()
      expect(tile(section.group).textContent).toContain(messages(locale).nav.groups[section.group])
    }
    expect(checked(toggle("Booking"))).toBe("false")
    expect(tile("Booking").textContent).toContain(messages(locale).admin.modulesCard.off)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Zeytun's own row on 2026-12-13: «Аналитика», «Поддержка», «Соцмониторинг» in the list, `false` in the map.
  it("says off about a module the client does not get, whatever the list says", async () => {
    await card(ZEYTUN)
    for (const group of ["Support", "Analytics", "Social Monitoring", "Booking"]) expect(checked(toggle(group)), group).toBe("false")
    for (const group of ["CRM", "Sales", "Route & Field", "Personnel", "VoIP"]) expect(checked(toggle(group)), group).toBe("true")
  })

  it("saves on the press, with no Save to look for, and says so on the tile", async () => {
    await card(ZEYTUN)
    await click(toggle("Booking"))
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/v1/admin/tenants/tenant-a/modules", expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ ids: ["booking"], enabled: true }),
    }))
    expect(checked(toggle("Booking"))).toBe("true")
    expect(tile("Booking").querySelector('[role="status"]')?.textContent).toBe(messages("ru").admin.modulesCard.savedOn)
    expect((row.modules as Record<string, boolean>).booking).toBe(true)
  })

  it("keeps the switch where it was when the save fails", async () => {
    await card(ZEYTUN)
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 502 }))
    await click(toggle("Booking"))
    expect(checked(toggle("Booking"))).toBe("false")
    expect(tile("Booking").textContent).toContain(messages("ru").admin.modulesCard.failed)
  })

  it("holds the base module while Support needs it, and says why", async () => {
    await card({ plan: "starter", features: ["crm", "support"], modules: {} })
    expect(toggle("CRM").disabled).toBe(true)
    expect(tile("CRM").textContent).toContain("Поддержка")
    await click(toggle("Support"))
    expect(toggle("CRM").disabled).toBe(false)
  })

  it("puts a page with its own switch under its module", async () => {
    await card({ plan: "starter", features: ["crm", "sales"], modules: {} })
    expect(checked(extra("pharmacy_phone_orders"))).toBe("false")
    expect(extra("complaints_register")).toBeNull()
    await click(extra("pharmacy_phone_orders"))
    expect(checked(extra("pharmacy_phone_orders"))).toBe("true")
    await click(extra("pharmacy_phone_orders"))
    expect(checked(extra("pharmacy_phone_orders"))).toBe("false")
  })

  it("finds a module by its name or by a page in it", async () => {
    await card(ZEYTUN, "az")
    await type("gorus")
    expect(tile("Booking")).toBeTruthy()
    expect(tile("Finance")).toBeUndefined()
    await type("zzz")
    expect(container.querySelector("[data-module-group]")).toBeNull()
    expect(container.textContent).toContain("zzz")
  })

  it("asks before turning everything on", async () => {
    await card(ZEYTUN)
    const words = messages("ru").admin.modulesCard
    await click(button(words.enableAll))
    expect(fetchMock).not.toHaveBeenCalled()
    await click(container.querySelector<HTMLButtonElement>("[data-confirm-all] button"))
    for (const section of TENANT_MODULE_SECTIONS) expect(checked(toggle(section.group)), section.group).toBe("true")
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
