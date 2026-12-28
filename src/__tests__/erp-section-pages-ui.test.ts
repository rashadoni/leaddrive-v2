// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import AccountingPage from "@/app/(dashboard)/accounting/page"
import WarehousePage from "@/app/(dashboard)/warehouse/page"
import { WAREHOUSE_DIRECTORIES, WAREHOUSE_MAKING, WAREHOUSE_MORE, WAREHOUSE_WALL } from "@/components/erp/warehouse-panel"
import { navItems } from "@/lib/nav-items"

/** ERP cards 007, 019: a switched-on module opens on a page that says what it is. What the panel counts — erp-steps-ui.test.ts. */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "loading" }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/warehouse", useSearchParams: () => new URLSearchParams() }))
// The figures are still on their way: the jobs do not wait for them.
beforeEach(() => { for (const id of ["panel", "books"]) window.localStorage.setItem(`ld-erp-guide:${id}`, "read"); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))) })
afterEach(() => { vi.unstubAllGlobals() })

it.each(["az", "ru", "en"])("both sections open under the name the menu gives them, in %s", async (locale) => {
  const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
  for (const [group, page, key] of [["Warehouse", WarehousePage, "warehouse"], ["Accounting", AccountingPage, "accounting"]] as const) {
    const container = document.body.appendChild(document.createElement("div"))
    const root = createRoot(container)
    const onError = vi.fn()
    await act(async () => root.render(createElement(Provider, { locale, messages, timeZone: "UTC", onError }, createElement(page))))
    expect(onError).not.toHaveBeenCalled()
    expect(container.querySelector("h1")?.textContent).toBe(messages.nav.groups[group])
    if (key === "accounting") expect(container.querySelector(`a[href="/accounting/settings"]`)?.textContent).toBe(messages.erpWork.accounting.settings)
    else {
      // The panel of the warehouse is the wall of tiles of the owner's mock-up: each says its job and leads to its screen.
      for (const [tile, href] of [...WAREHOUSE_WALL, ...WAREHOUSE_MORE]) {
        const link = container.querySelector(`[data-testid="panel-${tile}"]`)
        expect(link?.getAttribute("href")).toBe(href)
        expect(link?.textContent).toBe(`${messages.erpWork.panel.tiles[tile].name}${messages.erpWork.panel.tiles[tile].text}`)
        expect(link?.querySelector("img")?.getAttribute("src")).toBe(`/icons/warehouse/${tile}.svg`)
      }
      expect([...container.querySelectorAll(`[data-testid="warehouse-directories"] a`)].map((one) => one.textContent)).toEqual(WAREHOUSE_DIRECTORIES.map(([name]) => `${messages.nav[name]}${messages.erpWork.panel.directories[name]}`))
    }
    expect(container.textContent).not.toMatch(/\d/)
    await act(async () => root.unmount())
    container.remove()
  }
})

it("every screen of the warehouse the menu knows is on its panel, once, and every tile has its drawing", () => {
  // «Из цеха на склад» stands there for a company that produces (card 047a), as in its menu.
  const tiles = [...WAREHOUSE_WALL, ...WAREHOUSE_MORE, WAREHOUSE_MAKING]
  const onPanel = [...tiles.map(([, href]) => href), ...WAREHOUSE_DIRECTORIES.map(([, href]) => href)]
  expect([...onPanel].sort()).toEqual(navItems.filter((item) => item.group === "Warehouse" && item.href !== "/warehouse").map((item) => item.href).sort())
  for (const [tile] of tiles) expect(readFileSync(`public/icons/warehouse/${tile}.svg`, "utf8")).toContain("<svg")
  for (const name of ["documents", "draft", "eqaime", "organization", "cost", "vat", "chart"]) expect(readFileSync(`public/icons/warehouse/${name}.svg`, "utf8")).toContain("<svg")
})
