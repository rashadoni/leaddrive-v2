// @vitest-environment jsdom
/**
 * Own fields are set up where their module lives (owner 2026-12-08: «всё что связано с продажами должно быть в
 * модуле продаж»): deals and leads on Sales → «Свои поля», contacts, companies and tasks on Settings → «Пользовательские
 * поля». One store, one field — one screen. The real pages on real React with the Russian copy; the server is `fetch`.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-1", role: "admin", organizationId: "org-1" } }, status: "authenticated" },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({ locale: "ru", messages: ru as never, namespace: (namespace || undefined) as never, onError: () => {} })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "ru",
  }
})
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import SalesFieldsPage from "@/app/(dashboard)/settings/sales-fields/page"
import CustomFieldsPage from "@/app/(dashboard)/settings/custom-fields/page"
import { navItems } from "@/lib/nav-items"

const field = (id: string, entityType: string, fieldLabel: string) => ({
  id, organizationId: "org-1", entityType, fieldName: id, fieldLabel, fieldType: "text", options: [],
  isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0, isActive: true, createdAt: "2026-12-08",
})
const ALL = [
  field("delivery_date", "deal", "Дата доставки"),
  field("source_note", "lead", "Откуда узнал"),
  field("vip_level", "contact", "Уровень VIP"),
  field("branch_count", "company", "Число филиалов"),
  field("shelf", "task", "Полка"),
]

let container: HTMLDivElement
let root: Root
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve() }) }
const render = async (element: ReturnType<typeof createElement>) => { await act(async () => { root.render(element) }); await flush() }
const text = () => document.body.textContent ?? ""

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async () => json({ success: true, data: ALL })))
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

describe("own fields, each in its module", () => {
  it("Sales holds the page, in its own group", () => {
    const item = navItems.find((entry) => entry.href === "/settings/sales-fields")
    expect(item?.group).toBe("Sales")
    expect(item?.module).toBe("sales")
  })

  it("Sales → «Свои поля» shows the deal and lead fields only, and points to the rest", async () => {
    await render(createElement(SalesFieldsPage))
    expect(text()).toContain("Дата доставки")
    expect(text()).toContain("Откуда узнал")
    for (const other of ["Уровень VIP", "Число филиалов", "Полка"]) expect(text()).not.toContain(other)
    const elsewhere = document.querySelector("[data-fields-elsewhere] a")
    expect(elsewhere?.getAttribute("href")).toBe("/settings/custom-fields")

    const filter = Array.from(document.querySelectorAll("select")).find((s) => s.textContent?.includes("Все сущности"))!
    expect(Array.from(filter.options).map((o) => o.value)).toEqual(["", "deal", "lead"])
  })

  it("a new field there is a deal or a lead field, nothing else", async () => {
    await render(createElement(SalesFieldsPage))
    const add = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.includes("Добавить поле"))!
    await act(async () => { add.click() })
    await flush()
    const entity = Array.from(document.querySelectorAll<HTMLSelectElement>("select")).find((s) => Array.from(s.options).some((o) => o.value === "deal") && !s.textContent?.includes("Все сущности"))!
    expect(Array.from(entity.options).map((o) => o.value)).toEqual(["deal", "lead"])
    expect(entity.value).toBe("deal")
  })

  it("Settings keeps contacts, companies and tasks, and points to Sales for deals and leads", async () => {
    await render(createElement(CustomFieldsPage))
    for (const own of ["Уровень VIP", "Число филиалов", "Полка"]) expect(text()).toContain(own)
    for (const sales of ["Дата доставки", "Откуда узнал"]) expect(text()).not.toContain(sales)
    expect(document.querySelector("[data-fields-elsewhere] a")?.getAttribute("href")).toBe("/settings/sales-fields")
  })
})
