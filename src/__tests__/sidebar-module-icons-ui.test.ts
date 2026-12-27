// @vitest-environment jsdom
/**
 * The sidebar's modules (owner 2026-12-21, beside a competitor's menu: «иконки меню у них аккуратнее, у нас как-то
 * колхоз»; mock «Меню, помощник настройки…» — «Давай»): every group of the menu carries its module's line icon and
 * its name, in the order of «Все модули»; the module of the page you are on is the lit one; an entry is its name
 * alone. Folded, the sidebar is a column of icons with a short name under each, an icon opening its entries beside
 * it; the menu search names each page's module. The coloured pictures of 2026-12-20 are gone from the menu.
 * The real Sidebar on real React in jsdom; the server answers zero for every badge but the inbox.
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { orgFromSession } from "@/lib/nav-items"

const state = vi.hoisted(() => ({
  pathname: "/deals",
  narrow: false,
  inboxCount: 0,
}))
const session = {
  user: {
    id: "u-1", email: "u@example.invalid", organizationId: "org-1", role: "admin", plan: "enterprise",
    modules: { crm: true, sales: true, contracts: true, omnichannel: true } as Record<string, boolean>,
  },
}

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname, useRouter: () => ({ push: () => {} }) }))
vi.mock("next/link", () => ({
  default: ({ children, href, className, ...rest }: { children?: ReactNode; href: string; className?: string }) => createElement("a", { href, className, ...rest }, children),
}))
const shortNames = vi.hoisted(() => new Set<string>())
const t = vi.hoisted(() => Object.assign((key: string) => key, { has: (key: string) => shortNames.has(key), rich: (key: string) => key }))
vi.mock("next-intl", () => ({ useTranslations: () => t, useLocale: () => "az" }))
vi.mock("@/contexts/ticket-badge-context", () => ({
  useTicketBadge: () => ({ newTicketCount: 0, setNewTicketCount: () => {}, resetBadge: () => {}, lastCheckedAt: "", updateLastChecked: () => {} }),
}))
vi.mock("@/lib/push-client", () => ({ registerPush: async () => ({ ok: true }) }))

import { Sidebar } from "@/components/sidebar"
import { BrandProvider } from "@/components/brand-context"
import { navItems } from "@/lib/nav-items"
import { WALL_BLOCK_ORDER, WALL_MODULES, navGroupModuleId } from "@/lib/module-wall"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  state.pathname = "/deals"
  state.narrow = false
  state.inboxCount = 0
  session.user.role = "admin"
  shortNames.clear()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  Element.prototype.scrollIntoView = () => {}
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: query.includes("max-width") ? state.narrow : false, addEventListener: () => {}, removeEventListener: () => {} }),
  })
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = String(input)
    const body = url.includes("/inbox/unread-count") ? { success: true, data: { count: state.inboxCount } } : { success: true, data: { count: 0, due: 0, overdue: 0 }, count: 0 }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
async function render() {
  await act(async () => root.render(createElement(Sidebar, { org: orgFromSession(session.user), sessionLoaded: true })))
  await flush()
}
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]

describe("the expanded sidebar", () => {
  it("every group header carries its module's line icon and its name; the page's module is the lit one", async () => {
    await render()
    const headers = $$("[data-testid='sidebar-group-toggle']")
    expect(headers.length).toBeGreaterThan(3)
    for (const header of headers) {
      const group = header.getAttribute("data-group")!
      const icon = header.querySelector("svg[data-module-icon]")!
      expect(icon.getAttribute("data-module-icon")).toBe(navGroupModuleId(group) ?? "module")
      expect(header.textContent).toBe(`groups.${group}`)
    }
    // the coloured tiles, the entry counts and the arrows are gone from the menu
    expect($("aside [data-module-tile]")).toBeNull()
    expect($("aside img")).toBeNull()
    expect($("[data-testid='sidebar-group-count']")).toBeNull()
    for (const header of headers) expect(header.querySelectorAll("svg")).toHaveLength(1)

    const sales = $("[data-testid='sidebar-group-toggle'][data-group='Sales']")!
    expect(sales.getAttribute("data-active")).toBe("true")
    expect(headers.filter((header) => header.getAttribute("data-active") === "true")).toEqual([sales])
    expect(sales.getAttribute("aria-expanded")).toBe("true")
    // the open group's entries are listed by name alone, and the page's entry is lit
    const deals = $("[data-testid='sidebar-nav-item'][data-nav-href='/deals']")!
    expect(deals.getAttribute("data-nav-active")).toBe("true")
    expect(deals.querySelector("svg")).toBeNull()
    expect(deals.textContent).toBe("deals")
    // the header does not shout in capitals
    expect(sales.className).not.toContain("uppercase")
  })

  it("the groups stand in the order of «Все модули», the settings last", async () => {
    session.user.role = "superadmin"
    await render()
    const groups = $$("[data-testid='sidebar-group-toggle']").map((header) => header.getAttribute("data-group")!)
    expect(groups.at(-1)).toBe("Settings")
    const place = (group: string) => {
      const moduleId = navGroupModuleId(group)
      const def = WALL_MODULES.find((entry) => entry.id === moduleId)
      // a group no module names stands after the blocks
      return def ? WALL_BLOCK_ORDER.indexOf(def.block) * 100 + WALL_MODULES.indexOf(def) : 10_000
    }
    const placed = groups.slice(0, -1).map(place)
    expect(placed).toEqual([...placed].sort((left, right) => left - right))
    // with this many modules the menu names the wall's blocks above them
    const captions = $$("[data-testid='sidebar-block-caption']").map((caption) => caption.textContent)
    expect(captions.slice(0, 3)).toEqual(["blocks.sales", "blocks.talk", "blocks.marketing"])
  })

  it("a short menu has no block captions", async () => {
    await render()
    expect($$("[data-testid='sidebar-group-toggle']").length).toBeLessThan(10)
    expect($("[data-testid='sidebar-block-caption']")).toBeNull()
  })

  it("a closed group with an unread entry carries a dot; open, the entry's own badge says it", async () => {
    state.inboxCount = 3
    await render()
    const omni = $("[data-testid='sidebar-group-toggle'][data-group='Communication']")!
    expect(omni.getAttribute("aria-expanded")).toBe("false")
    expect(omni.querySelector("[data-testid='sidebar-group-badge']")).not.toBeNull()
    await act(async () => omni.click())
    expect(omni.querySelector("[data-testid='sidebar-group-badge']")).toBeNull()
  })

  it("the menu search names each page's module", async () => {
    await render()
    const input = $("[data-testid='sidebar-search']") as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => {
      setter.call(input, "contracts")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await flush()
    const results = $$("[data-testid='sidebar-search-result']")
    expect(results.length).toBeGreaterThan(0)
    for (const result of results) {
      const href = result.getAttribute("data-nav-href")!
      const item = navItems.find((entry) => entry.href === href)!
      const moduleMark = result.querySelector("[data-testid='sidebar-search-result-module']")!
      expect(moduleMark.textContent).toBe(`groups.${item.group}`)
      expect(result.querySelector("[data-module-tile]")).toBeNull()
    }
  })
})

describe("the folded sidebar", () => {
  it("is a column of module icons with a name under each, the page's module lit; an icon opens its entries beside it", async () => {
    state.narrow = true
    await render()
    expect($("[data-testid='sidebar-group-toggle']")).toBeNull()
    // no long column of grey entry icons: one icon per module
    expect($$("aside [data-testid='sidebar-nav-item']")).toHaveLength(0)
    const tiles = $$("[data-testid='sidebar-module-tile']")
    expect(tiles.map((tile) => tile.getAttribute("data-group"))).toContain("Sales")
    const sales = tiles.find((tile) => tile.getAttribute("data-group") === "Sales")!
    expect(sales.getAttribute("data-active")).toBe("true")
    expect(tiles.filter((tile) => tile.getAttribute("data-active") === "true")).toEqual([sales])
    expect(sales.querySelector("svg[data-module-icon]")!.getAttribute("data-module-icon")).toBe("sales")
    expect($("aside [data-module-tile]")).toBeNull()
    expect(sales.getAttribute("aria-label")).toBe("groups.Sales")
    // the name under the icon: the short one where the language has it, the full one otherwise
    expect(sales.querySelector("[data-testid='sidebar-module-name']")!.textContent).toBe("groups.Sales")
    shortNames.add("groupsShort.Sales")
    await render()
    expect($("[data-testid='sidebar-module-tile'][data-group='Sales'] [data-testid='sidebar-module-name']")!.textContent).toBe("groupsShort.Sales")
    shortNames.clear()

    await act(async () => sales.click())
    await flush()
    const flyout = $("[data-testid='sidebar-module-flyout']")!
    expect(flyout.getAttribute("data-group")).toBe("Sales")
    expect(sales.getAttribute("aria-expanded")).toBe("true")
    // the entries with their names — a tap away on a phone
    const entries = [...flyout.querySelectorAll("[data-testid='sidebar-nav-item']")]
    expect(entries.length).toBeGreaterThan(1)
    expect(entries.map((entry) => entry.getAttribute("data-nav-href"))).toContain("/deals")
    expect(flyout.textContent).toContain("leads")
    // the first entry takes the keyboard after the frame is drawn
    await act(async () => { await new Promise((r) => setTimeout(r, 40)) })
    expect(document.activeElement).toBe(entries[0])

    // Escape closes it and gives the keyboard back to the tile
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })))
    expect($("[data-testid='sidebar-module-flyout']")).toBeNull()
    expect(document.activeElement).toBe(sales)

    // another tile opens its own; a press outside closes it
    const contracts = tiles.find((tile) => tile.getAttribute("data-group") === "Contracts Control")!
    await act(async () => contracts.click())
    await flush()
    expect($("[data-testid='sidebar-module-flyout']")!.getAttribute("data-group")).toBe("Contracts Control")
    await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })))
    expect($("[data-testid='sidebar-module-flyout']")).toBeNull()
  })

  it("a module with an unread entry carries a dot on its tile", async () => {
    state.narrow = true
    state.inboxCount = 2
    await render()
    const omni = $("[data-testid='sidebar-module-tile'][data-group='Communication']")!
    expect(omni.querySelector("[data-testid='sidebar-module-badge']")).not.toBeNull()
    expect($("[data-testid='sidebar-module-tile'][data-group='Sales'] [data-testid='sidebar-module-badge']")).toBeNull()
  })

  it("going to another page closes the entries", async () => {
    state.narrow = true
    await render()
    await act(async () => $("[data-testid='sidebar-module-tile'][data-group='Sales']")!.click())
    await flush()
    expect($("[data-testid='sidebar-module-flyout']")).not.toBeNull()
    state.pathname = "/leads"
    await render()
    expect($("[data-testid='sidebar-module-flyout']")).toBeNull()
  })
})

describe("the top of the folded sidebar opens it (owner 2026-12-20: «нажимаешь на D… чтоб было понятно, что панель раскрывается»)", () => {
  it("on a computer: folded, the top is a «Menyu» button instead of the logo, and it opens the menu again", async () => {
    await render()
    expect($("aside a[aria-label='LeadDrive']")).not.toBeNull()
    await act(async () => $("[data-testid='sidebar-collapse']")!.click())
    await flush()
    expect($("[data-testid='sidebar-module-rail']")).not.toBeNull()
    expect($("aside a[aria-label='LeadDrive']")).toBeNull()
    const open = $("[data-testid='sidebar-expand']")!
    expect(open.textContent).toBe("openMenu")
    expect(open.getAttribute("aria-label")).toBe("expand")
    await act(async () => open.click())
    await flush()
    expect($("[data-testid='sidebar-module-rail']")).toBeNull()
    expect($$("[data-testid='sidebar-group-toggle']").length).toBeGreaterThan(3)
    // a computer's open menu is part of the page, not a layer over it
    expect($("aside")!.getAttribute("data-drawer")).toBeNull()
    expect($("[data-testid='sidebar-drawer-scrim']")).toBeNull()
  })

  it("on a phone: «Menyu» opens the whole menu over the page; Esc, a press beside it and the next page close it", async () => {
    state.narrow = true
    await render()
    const open = () => act(async () => $("[data-testid='sidebar-expand']")!.click())
    await open()
    await flush()
    const aside = $("aside")!
    expect(aside.getAttribute("data-drawer")).toBe("open")
    expect(aside.className).toContain("fixed")
    expect($$("[data-testid='sidebar-group-toggle']").length).toBeGreaterThan(3)
    expect($("[data-testid='sidebar-search']")).not.toBeNull()

    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })))
    expect($("aside")!.getAttribute("data-drawer")).toBeNull()
    expect($("[data-testid='sidebar-module-rail']")).not.toBeNull()

    await open()
    await act(async () => $("[data-testid='sidebar-drawer-scrim']")!.click())
    expect($("aside")!.getAttribute("data-drawer")).toBeNull()

    await open()
    // the collapse button inside the open menu folds it too
    await act(async () => $("[data-testid='sidebar-collapse']")!.click())
    expect($("aside")!.getAttribute("data-drawer")).toBeNull()

    await open()
    state.pathname = "/leads"
    await render()
    expect($("aside")!.getAttribute("data-drawer")).toBeNull()
  })
})

describe("under StaffDrive's name (src/lib/brand.ts)", () => {
  const org = () => orgFromSession({ ...session.user, modules: { crm: true, sales: true, personnel: true } })
  const draw = async (personnelOnly: boolean) => {
    state.pathname = "/mtm/attendance/leave"
    const nav = { ...org(), orgSettings: { attendanceEnabled: true } }
    await act(async () => { root.render(createElement(BrandProvider, { value: { brand: "staffdrive" as const, personnelOnly } }, createElement(Sidebar, { org: nav, sessionLoaded: true } as never))) })
    return [...container.querySelectorAll('[data-testid="sidebar-nav-item"]')].map((link) => link.getAttribute("href"))
  }
  it("draws Personnel's pages as the menu itself, with the page you are on lit", async () => {
    const hrefs = await draw(true)
    expect(hrefs[0]).toBe("/mtm/attendance")
    expect(hrefs.every((href) => href?.startsWith("/mtm/attendance"))).toBe(true)
    expect(container.querySelector('[data-nav-active="true"]')?.getAttribute("href")).toBe("/mtm/attendance/leave")
    expect(container.querySelector('a[aria-label="StaffDrive"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="sidebar-group-toggle"]')).toBeNull()
  })
  it("keeps the rest of the menu for StaffDrive's own client", async () => {
    await draw(false)
    expect([...container.querySelectorAll('[data-testid="sidebar-group-toggle"]')].map((button) => button.getAttribute("data-group"))).toContain("Sales")
  })
  it("folded, is the same pages under their icons", async () => {
    state.narrow = true
    await draw(true)
    expect(container.querySelectorAll('[data-testid="sidebar-page-tile"]').length).toBeGreaterThan(8)
    expect(container.querySelector('[data-testid="sidebar-page-tile"][aria-current="page"]')?.getAttribute("href")).toBe("/mtm/attendance/leave")
  })
})
