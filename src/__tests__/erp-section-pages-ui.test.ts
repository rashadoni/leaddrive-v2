// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { expect, it, vi } from "vitest"
import AccountingPage from "@/app/(dashboard)/accounting/page"
import WarehousePage from "@/app/(dashboard)/warehouse/page"

/** ERP card 007: a switched-on module opens on a page that says what it is and shows no figures. */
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
    expect(container.querySelector(`[data-testid="erp-${key}-empty"]`)?.textContent).toContain(messages.erpSections[key].emptyTitle)
    expect(container.textContent).not.toMatch(/\d/)
    await act(async () => root.unmount())
    container.remove()
  }
})
