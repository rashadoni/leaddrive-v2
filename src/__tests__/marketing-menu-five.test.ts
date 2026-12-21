// @vitest-environment jsdom
/**
 * The «Маркетинг» menu from twelve entries to five (owner, 2026-12-05, mockup
 * «Маркетинг» — «Давай»): mailings, audience, automation, surveys, events.
 *
 * What left the menu must not leave the product: each page keeps its address
 * and its module gate (`matchNavItem` is what the dashboard layout asks), the
 * menu search still finds the tabs, and the sidebar lights the entry a tab
 * belongs to — the same rule the sidebar runs (`activeNavBase` over the menu
 * entries, at `menuPathname`).
 */
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, it, vi } from "vitest"
import {
  accessibleNavItems, activeNavBase, isMenuEntry, matchNavItem, menuPathname, navItems, type OrgNavContext,
} from "@/lib/nav-items"

const org: OrgNavContext = { plan: "enterprise", role: "admin", modules: { core: true, deals: true, leads: true, tasks: true, marketing: true, campaigns: true } }
const menu = () => accessibleNavItems(org).filter(isMenuEntry)
const lit = (pathname: string) => activeNavBase(menu(), menuPathname(pathname))

describe("Marketing menu: five entries", () => {
  it("lists the five, in the mockup's order", () => {
    expect(menu().filter((item) => item.group === "Marketing").map((item) => item.href))
      .toEqual(["/campaigns", "/segments", "/journeys", "/surveys", "/events"])
  })

  it("the pages that left keep their address and their module gate", () => {
    for (const path of ["/email-templates", "/email-log", "/campaign-roi", "/attribution/models", "/settings/ad-conversions", "/accounts/engagement"]) {
      expect(matchNavItem(path)?.module, path).toBe("marketing")
    }
  })

  it("a tab lights the entry it lives in; the wizard lights «Рассылки»", () => {
    expect(lit("/email-templates")).toBe("/campaigns")
    expect(lit("/email-log")).toBe("/campaigns")
    expect(lit("/campaign-roi")).toBe("/campaigns")
    expect(lit("/attribution/models")).toBe("/campaigns")
    expect(lit("/campaigns/new")).toBe("/campaigns")
    expect(lit("/settings/ad-conversions")).toBe("/settings/integrations")
  })

  it("the lead scoring is a Sales entry, gated by the module its data is", () => {
    const scoring = navItems.find((item) => item.href === "/ai-scoring")!
    expect(scoring).toMatchObject({ group: "Sales", module: "sales" })
    expect(isMenuEntry(scoring)).toBe(true)
    // A tenant with the base modules and no Marketing has it, as it had the API.
    const base: OrgNavContext = { plan: "starter", role: "admin", modules: { core: true, deals: true, leads: true, tasks: true } }
    expect(accessibleNavItems(base).some((item) => item.href === "/ai-scoring")).toBe(true)
  })

  it("the account engagement is out of every menu and the search, still opened by address", () => {
    const engagement = navItems.find((item) => item.href === "/accounts/engagement")!
    expect(engagement.menuHidden).toBe(true)
    expect(isMenuEntry(engagement)).toBe(false)
  })
})

vi.mock("next/navigation", () => ({ usePathname: () => "/email-log" }))
const SESSION = { data: { user: { id: "u1", organizationId: "o1", role: "admin", plan: "enterprise", modules: { core: true, marketing: true, campaigns: true } } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => SESSION }))
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }))

describe("the tabs inside «Рассылки»", () => {
  it("draws the four tabs, the current one marked", async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const { CampaignSectionTabs } = await import("@/components/campaigns/campaign-section-tabs")
    const container = document.createElement("div")
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => { root.render(createElement(CampaignSectionTabs)) })
    const links = Array.from(container.querySelectorAll("a"))
    expect(links.map((link) => [link.getAttribute("href"), link.textContent])).toEqual([
      ["/campaigns", "list"], ["/email-templates", "templates"], ["/email-log", "log"], ["/campaign-roi", "results"],
    ])
    expect(links.filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.getAttribute("href"))).toEqual(["/email-log"])
    await act(async () => { root.unmount() })
    container.remove()
  })
})
