// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { expect, it, vi } from "vitest"
import AccountingPage from "@/app/(dashboard)/accounting/page"
import WarehousePage from "@/app/(dashboard)/warehouse/page"
import { WAREHOUSE_DIRECTORIES, WAREHOUSE_WALL } from "@/components/erp/warehouse-panel"
import { navItems } from "@/lib/nav-items"

/** ERP cards 007, 019: a switched-on module opens on a page that says what it is and shows no figures. */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>

it.each(["az", "ru", "en"])("both sections open under the name the menu gives them, in %s", async (locale) => {
  const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
  for (const [group, page, key] of [["Warehouse", WarehousePage, "warehouse"], ["Accounting", AccountingPage, "accounting"]] as const) {
    const container = document.body.appendChild(document.createElement("div"))
    const root = createRoot(container)
    const onError = vi.fn()
    await act(async () => root.render(createElement(Provider, { locale, messages, timeZone: "UTC", onError }, createElement(page))))
    expect(onError).not.toHaveBeenCalled()
    expect(container.querySelector("h1")?.textContent).toBe(messages.nav.groups[group])
    if (key === "accounting") expect(container.querySelector(`[data-testid="erp-${key}-empty"]`)?.textContent).toContain(messages.erpSections[key].emptyTitle)
    else {
      // The panel of the warehouse is the wall of tiles of the owner's mock-up: each says its job and leads to its screen.
      for (const [tile, href] of WAREHOUSE_WALL.flatMap((block) => [...block.tiles])) {
        const link = container.querySelector(`[data-testid="panel-${tile}"]`)
        expect(link?.getAttribute("href")).toBe(href)
        expect(link?.textContent).toBe(`${messages.erpSections.warehouse.tiles[tile].name}${messages.erpSections.warehouse.tiles[tile].text}`)
        expect(link?.querySelector("img")?.getAttribute("src")).toBe(`/icons/warehouse/${tile}.svg`)
      }
      expect([...container.querySelectorAll(`[data-testid="warehouse-directories"] a`)].map((one) => one.textContent)).toEqual(WAREHOUSE_DIRECTORIES.map(([name]) => messages.nav[name]))
    }
    expect(container.textContent).not.toMatch(/\d/)
    await act(async () => root.unmount())
    container.remove()
  }
})

it("every screen of the warehouse the menu knows is on its panel, once, and every tile has its drawing", () => {
  const tiles = WAREHOUSE_WALL.flatMap((block) => [...block.tiles])
  const onPanel = [...tiles.map(([, href]) => href), ...WAREHOUSE_DIRECTORIES.map(([, href]) => href)]
  expect([...onPanel].sort()).toEqual(navItems.filter((item) => item.group === "Warehouse" && item.href !== "/warehouse").map((item) => item.href).sort())
  for (const [tile] of tiles) expect(readFileSync(`public/icons/warehouse/${tile}.svg`, "utf8")).toContain("<svg")
})
