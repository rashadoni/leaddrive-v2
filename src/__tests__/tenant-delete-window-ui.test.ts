// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TenantActions } from "@/app/admin/tenants/[id]/tenant-actions"

/**
 * «Удалить навсегда» on the tenant's page. The owner met an English refusal there with no way on
 * (2026-12-14): the window now names the worked time that goes, and takes a tick of its own for it.
 */
const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }))
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const IntlProvider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>

const URL = "/api/v1/admin/tenants/tenant-a"
const NONE = { workdays: 0, marks: 0, requests: 0, corrections: 0, locations: 0, any: false }
const HISTORY = { workdays: 12, marks: 185, requests: 18, corrections: 2, locations: 0, any: true }
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let container: HTMLDivElement
let root: Root
let counts: Array<() => Response>
let deletion: () => Response
let deleted: string[]

beforeEach(() => {
  push.mockReset()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  counts = []
  deletion = () => answer({ success: true })
  deleted = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${URL}/deletion`) return (counts.length > 1 ? counts.shift()! : counts[0])()
    if (init?.method === "DELETE") { deleted.push(url); return deletion() }
    throw new Error(`unexpected ${url}`)
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const text = () => document.body.textContent ?? ""
const button = (name: string) => [...document.querySelectorAll("button")].filter((item) => item.textContent?.trim() === name).at(-1)!
const tick = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')
async function press(element: HTMLElement) { await act(async () => element.click()) }
async function type(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="tenant-a"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function open(locale = "ru", erase = "Удалить навсегда") {
  const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
  await act(async () => root.render(createElement(IntlProvider, { locale, messages, timeZone: "Asia/Baku" },
    createElement(TenantActions, {
      tenantId: "tenant-a", tenantName: "Nümunə", tenantSlug: "tenant-a", isActive: false, deletionScheduledAt: "2026-12-27T00:00:00.000Z",
    }))))
  await press(button(erase))
}

describe("the window that deletes a client for good", () => {
  it("names the worked time that goes, and waits for its own tick besides the typed name", async () => {
    counts = [() => answer({ data: { workHistory: HISTORY } })]
    await open()
    expect(text()).toContain("12 рабочих дней")
    expect(text()).toContain("18 заявок сотрудников")
    expect(text()).not.toContain("точек на карте")
    await type("tenant-a")
    expect(button("Удалить навсегда").disabled).toBe(true)
    await press(tick()!)
    await press(button("Удалить навсегда"))
    expect(deleted).toEqual([`${URL}?force=true&confirm=tenant-a&eraseWorkHistory=true`])
    expect(push).toHaveBeenCalledWith("/admin/tenants")
  })

  it("asks for no tick where there is no such history, and does not send one", async () => {
    counts = [() => answer({ data: { workHistory: NONE } })]
    await open()
    expect(tick()).toBeNull()
    await type("tenant-a")
    await press(button("Удалить навсегда"))
    expect(deleted).toEqual([`${URL}?force=true&confirm=tenant-a`])
  })

  it("deletes nothing while it does not know, and can ask again", async () => {
    counts = [() => answer({}, 500), () => answer({ data: { workHistory: NONE } })]
    await open()
    await type("tenant-a")
    expect(button("Удалить навсегда").disabled).toBe(true)
    await press(button("Проверить ещё раз"))
    expect(button("Удалить навсегда").disabled).toBe(false)
  })

  it("history written while the window stood open comes back as a tick, not as an English sentence", async () => {
    counts = [() => answer({ data: { workHistory: NONE } }), () => answer({ data: { workHistory: HISTORY } })]
    deletion = () => answer({ error: "Tenant has Workforce history", code: "WORKFORCE_RETENTION_BLOCKED" }, 409)
    await open()
    await type("tenant-a")
    await press(button("Удалить навсегда"))
    expect(tick()).not.toBeNull()
    expect(text()).toContain("Ничего не удалено")
    expect(text()).not.toContain("Workforce")
    expect(push).not.toHaveBeenCalled()
  })

  it("says so when the copy could not be downloaded", async () => {
    counts = [() => answer({ data: { workHistory: NONE } })]
    await open()
    await press(button("Скачать данные"))
    expect(text()).toContain("Скачать данные не получилось")
  })

  it("promises no automatic deletion and no automatic copy: neither exists", async () => {
    counts = [() => answer({ data: { workHistory: NONE } })]
    await open("az", "Həmişəlik sil")
    expect(text()).toContain("Özü silinməyəcək")
    expect(text()).toContain("Surət özü saxlanmır")
    expect(text()).not.toMatch(/admin\.tenantActions/)
  })
})
