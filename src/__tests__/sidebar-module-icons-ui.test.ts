// @vitest-environment jsdom
/**
 * The sidebar with the modules' pictures (owner 2026-12-20, mock «Панель с иконками модулей» — «Давай»): every group
 * of the menu carries its module's picture from «Все модули», its name in plain letters and how many entries it holds;
 * folded, the sidebar is a column of module tiles, each opening its entries beside it; the menu search shows each
 * page's module. The real Sidebar on real React in jsdom; the server answers zero for every badge but the inbox.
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
const t = vi.hoisted(() => Object.assign((key: string) => key, { has: () => false, rich: (key: string) => key }))
vi.mock("next-intl", () => ({ useTranslations: () => t, useLocale: () => "az" }))
vi.mock("@/contexts/ticket-badge-context", () => ({
  useTicketBadge: () => ({ newTicketCount: 0, setNewTicketCount: () => {}, resetBadge: () => {}, lastCheckedAt: "", updateLastChecked: () => {} }),
}))
vi.mock("@/lib/push-client", () => ({ registerPush: async () => ({ ok: true }) }))

import { Sidebar } from "@/components/sidebar"
import { navItems } from "@/lib/nav-items"
import { navGroupModuleId, navItemModuleId } from "@/lib/module-wall"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  state.pathname = "/deals"
  state.narrow = false
  state.inboxCount = 0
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
  it("every group header carries its module's picture, its name and how many entries it holds", async () => {
    await render()
    const headers = $$("[data-testid='sidebar-group-toggle']")
    expect(headers.length).toBeGreaterThan(3)
    for (const header of headers) {
      const group = header.getAttribute("data-group")!
      const tile = header.querySelector("[data-module-tile]")!
      expect(tile.getAttribute("data-module-tile")).toBe(navGroupModuleId(group) ?? "module")
      expect(tile.querySelector("img")!.getAttribute("src")).toMatch(/^\/icons\/modules\/[A-Za-z]+\.svg$/)
      expect(header.textContent).toContain(`groups.${group}`)
      // the count is the group's own entries
      const count = Number(header.querySelector("[data-testid='sidebar-group-count']")!.textContent)
      expect(count).toBeGreaterThan(0)
    }
    const sales = $("[data-testid='sidebar-group-toggle'][data-group='Sales']")!
    expect(sales.querySelector("[data-module-tile]")!.getAttribute("data-module-tile")).toBe("sales")
    // on the dark sidebar the tiles are grey-blue; the page's module is the lighter one with a frame
    expect(sales.querySelector("[data-module-tile]")!.getAttribute("data-tone")).toBe("active")
    const tones = headers.filter((header) => header !== sales).map((header) => header.querySelector("[data-module-tile]")!.getAttribute("data-tone"))
    expect(new Set(tones)).toEqual(new Set(["muted"]))
    // the picture fills most of its tile on the sidebar (owner: «чуть крупнее»)
    for (const header of headers) {
      const tile = header.querySelector<HTMLElement>("[data-module-tile]")!
      const picture = Number(tile.querySelector("img")!.getAttribute("width"))
      expect(picture / Number.parseFloat(tile.style.width)).toBeGreaterThanOrEqual(0.8)
    }
    expect(sales.getAttribute("aria-expanded")).toBe("true")
    // the open group's entries are listed, and the page's entry is lit
    expect($("[data-testid='sidebar-nav-item'][data-nav-href='/deals']")!.getAttribute("data-nav-active")).toBe("true")
    // the header no longer shouts in capitals
    expect(sales.className).not.toContain("uppercase")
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

  it("the menu search shows each page's module picture, and names the group for a screen reader", async () => {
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
      expect(moduleMark.querySelector("[data-module-tile]")!.getAttribute("data-module-tile")).toBe(navItemModuleId(item) ?? "module")
      expect(moduleMark.textContent).toBe(`groups.${item.group}`)
      expect(moduleMark.querySelector("[data-module-tile]")!.getAttribute("data-tone")).toBe("muted")
    }
  })
})

describe("the folded sidebar", () => {
  it("is a column of module tiles, the page's module ringed; a tile opens its entries beside it", async () => {
    state.narrow = true
    await render()
    expect($("[data-testid='sidebar-group-toggle']")).toBeNull()
    // no long column of grey entry icons: one tile per module
    expect($$("aside [data-testid='sidebar-nav-item']")).toHaveLength(0)
    const tiles = $$("[data-testid='sidebar-module-tile']")
    expect(tiles.map((tile) => tile.getAttribute("data-group"))).toContain("Sales")
    const sales = tiles.find((tile) => tile.getAttribute("data-group") === "Sales")!
    expect(sales.getAttribute("data-active")).toBe("true")
    expect(sales.querySelector("[data-module-tile]")!.getAttribute("data-tone")).toBe("active")
    expect(tiles.filter((tile) => tile !== sales).every((tile) => tile.querySelector("[data-module-tile]")!.getAttribute("data-tone") === "muted")).toBe(true)
    expect(sales.getAttribute("aria-label")).toBe("groups.Sales")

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
