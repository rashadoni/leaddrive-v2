// @vitest-environment jsdom
// The recurring invoice form (owner 2026-12-15) has «Отправлять клиенту сразу», off by default, and never lets it be
// ticked without the customer's e-mail. The funds have a screen of their own: finance-envelopes-ui.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"

const state = vi.hoisted(() => ({
  role: "admin",
  posted: [] as Array<Record<string, unknown>>,
  postAnswer: { status: 201, body: { success: true, data: { id: "rec-1" } } as Record<string, unknown> },
}))

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/ru.json")
  const translators = new Map<string, unknown>()
  const translator = (namespace: string) => {
    if (!translators.has(namespace)) {
      translators.set(namespace, actual.createTranslator({ locale: "ru", messages: messages as never, namespace: namespace as never }))
    }
    return translators.get(namespace)
  }
  return { ...actual, useLocale: () => "ru", useTranslations: translator }
})

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/invoices/recurring", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import RecurringInvoicesPage from "@/app/(dashboard)/invoices/recurring/page"

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  state.posted = []
  state.role = "admin"
  state.postAnswer = { status: 201, body: { success: true, data: { id: "rec-1" } } }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const address = String(url)
    if (address.includes("/api/v1/organization/default-currency")) return new Response(JSON.stringify({ success: true, data: { defaultCurrency: "AZN" } }), { status: 200 })
    if (address === "/api/v1/recurring-invoices" && init?.method === "POST") {
      state.posted.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(state.postAnswer.body), { status: state.postAnswer.status })
    }
    if (address === "/api/v1/recurring-invoices") {
      return new Response(JSON.stringify({ success: true, data: [
        { id: "r-1", title: "IT xidmətləri", frequency: "monthly", intervalCount: 1, currency: "AZN", total: 300, isActive: true, autoSend: true, nextRunDate: "2027-01-31", totalGenerated: 2, recipientEmail: "client@example.test", items: [] },
        { id: "r-2", title: "Abunə", frequency: "monthly", intervalCount: 1, currency: "AZN", total: 50, isActive: true, autoSend: false, nextRunDate: "2027-01-15", totalGenerated: 0, items: [] },
      ] }), { status: 200 })
    }
    if (address.startsWith("/api/v1/companies?")) return new Response(JSON.stringify({ success: true, data: { companies: [{ id: "c-1", name: "Bakı Logistika MMC" }] } }), { status: 200 })
    if (address === "/api/v1/companies/c-1") return new Response(JSON.stringify({ success: true, data: { id: "c-1", name: "Bakı Logistika MMC", email: "muhasibat@baki-logistika.az" } }), { status: 200 })
    return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 })
  }))
  vi.stubGlobal("confirm", () => true)
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }) }
const byText = (text: string, selector = "button") =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.trim().includes(text))
const press = async (el: HTMLElement | undefined | null) => {
  expect(el, "the element to press").toBeTruthy()
  await act(async () => { el!.click() })
  await flush()
}
const type = async (input: HTMLInputElement | null, value: string) => {
  expect(input, "the field").toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input!.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("the recurring invoice's «Отправлять клиенту сразу»", () => {
  const open = async () => {
    await act(async () => { root.render(createElement(RecurringInvoicesPage)) })
    await flush()
  }

  it("tells on each schedule whether its invoice sends itself or waits as a draft", async () => {
    await open()
    const kinds = [...document.querySelectorAll<HTMLElement>('[data-testid="recurring-next-kind"]')].map((chip) => chip.textContent)
    const { default: ru } = await import("../../messages/ru.json")
    expect(kinds).toEqual([ru.invoices.sendsItself, ru.invoices.staysDraft])
    expect(document.querySelector('[data-testid="recurring-auto-info"]')?.textContent).toBe(ru.invoices.autoInfo)
  })

  it("is off by default, and ticked without an e-mail it says so at the field and saves nothing", async () => {
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    await press(byText(ru.invoices.newRecurring))
    const box = document.querySelector<HTMLInputElement>('[data-testid="recurring-auto-send"] input[type="checkbox"]')
    expect(box?.checked).toBe(false)
    await type(document.querySelector<HTMLInputElement>(`input[placeholder="${ru.invoices.recurringTitlePlaceholder}"]`), "IT xidmətləri")
    await press(box)
    expect(box?.checked).toBe(true)
    await press(byText(ru.invoices.create))
    expect(document.querySelector('[data-testid="recurring-email-problem"]')?.textContent).toBe(ru.invoices.autoSendNeedsEmail)
    expect(state.posted).toEqual([])

    await type(document.querySelector<HTMLInputElement>('input[type="email"]'), "client@example.test")
    await press(byText(ru.invoices.create))
    expect(state.posted).toEqual([expect.objectContaining({ title: "IT xidmətləri", autoSend: true, recipientEmail: "client@example.test" })])
  })

  const chooseCompany = async () => {
    const company = document.querySelector<HTMLInputElement>("#recurring-company")
    await act(async () => { company!.focus() })
    await type(company, "Bakı")
    await act(async () => { await new Promise((done) => setTimeout(done, 400)) })
    await flush()
    const option = document.querySelector<HTMLElement>('[data-testid="company-picker-option"]')
    expect(option?.textContent).toContain("Bakı Logistika MMC")
    await act(async () => { option!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })) })
    await flush()
  }

  it("takes the chosen company's address for the invoice", async () => {
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    await press(byText(ru.invoices.newRecurring))
    await chooseCompany()
    expect(document.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe("muhasibat@baki-logistika.az")
  })

  it("keeps an address already written when a company is chosen", async () => {
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    await press(byText(ru.invoices.newRecurring))
    await type(document.querySelector<HTMLInputElement>('input[type="email"]'), "kassa@example.test")
    await chooseCompany()
    expect(document.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe("kassa@example.test")
  })

  it("to a role that only reads invoices it draws no control, and says who changes schedules", async () => {
    state.role = "sales"
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    expect(document.querySelector('[data-testid="recurring-read-only"]')?.textContent).toBe(ru.invoices.recurringReadOnly)
    for (const word of [ru.invoices.newRecurring, ru.invoices.makeNowBtn]) expect(byText(word)).toBeUndefined()
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    expect(document.querySelector(`[title="${ru.invoices.deleteTooltip}"]`)).toBeNull()
    expect(document.querySelector(`[title="${ru.invoices.stopTooltip}"]`)).toBeNull()
    // The schedules themselves are still there to read.
    expect(document.querySelectorAll('[data-testid="recurring-next-kind"]')).toHaveLength(2)
  })

  it("to a manager it draws the changes but not the deleting", async () => {
    state.role = "manager"
    await open()
    const { default: ru } = await import("../../messages/ru.json")
    expect(byText(ru.invoices.newRecurring)).toBeTruthy()
    expect(document.querySelector(`[title="${ru.invoices.stopTooltip}"]`)).not.toBeNull()
    expect(document.querySelector(`[title="${ru.invoices.deleteTooltip}"]`)).toBeNull()
  })
})
