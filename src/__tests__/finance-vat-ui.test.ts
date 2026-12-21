// @vitest-environment jsdom
// Finance → «ƏDV» (owner 2026-12-21, mockup docs/mockups/vat): what the month costs, the questions and what a press sends,
// paying an invoice's VAT, the lines of the form. What the server does with it is finance-vat-postgres.test.ts.
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { VatMonthView, VatView } from "@/lib/finance/vat/types"
import { vatView } from "./fixtures/vat-view"

const state = vi.hoisted(() => ({ role: "manager", locale: "az" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = { az: (await import("../../messages/az.json")).default, ru: (await import("../../messages/ru.json")).default }
  const made = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => state.locale,
    useTranslations: (namespace: string) => {
      const key = `${state.locale}:${namespace}`
      if (!made.has(key)) made.set(key, actual.createTranslator({ locale: state.locale, messages: messages[state.locale as "az" | "ru"] as never, namespace: namespace as never }))
      return made.get(key)
    },
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
const toasts = vi.hoisted(() => ({ said: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => toasts.said.push(text), error: (text: string) => toasts.said.push(text), message: () => {} } }))

import { VatDashboard } from "@/components/finance/vat-dashboard"

let view: VatView
let sent: { method: string; url: string; body: unknown }[] = []
let refuse: string | null = null
let container: HTMLDivElement
let root: Root
const opened = vi.fn()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0)) })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(state, { role: "manager", locale: "az" })
  sent = []; refuse = null; toasts.said = []; opened.mockClear()
  view = vatView()
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "GET") return json({ data: view })
    sent.push({ method, url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null })
    return refuse ? json({ error: refuse, code: refuse }, 409) : json({ data: { ok: true } })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

async function show(over: Partial<VatMonthView> = {}) {
  if (view.month) view = { ...view, month: { ...view.month, ...over } }
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(VatDashboard, { onOpenTab: opened }))) })
  await settle()
}
const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\u00a0/g, " ") ?? ""
const button = (label: string, inside: ParentNode = document) => {
  const found = [...inside.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label)
  if (!found.length) throw new Error(`no button «${label}» among: ${[...inside.querySelectorAll("button")].map((b) => b.textContent).join(" | ")}`)
  return found[0]
}
const press = async (element: HTMLElement) => { await act(async () => element.click()); await settle() }
const type = async (element: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value)
  element.dispatchEvent(new Event("input", { bubbles: true }))
})

describe("«ƏDV»", () => {
  it("opens with what the month costs and why", async () => {
    await show()
    expect(text("vat-sum")).toBe("2 693,97 ₼")
    expect(text("vat-answer")).toContain("Oktyabr üçün büdcəyə ödəyəcəksiniz")
    expect(text("vat-answer")).toContain("7 205,85 ₼")
    expect(text("vat-answer")).toContain("Əvvəl əvəzləşən 96,30 ₼ bu ay büdcəyə qayıdır")
    expect(container.textContent).not.toMatch(/finance\.vat|undefined|NaN/)
  })

  it("asks one thing at a time, says how many are left, and sends exactly the answer pressed", async () => {
    await show()
    expect(container.querySelectorAll('[data-testid^="vat-question-"]')).toHaveLength(1)
    expect(text("vat-progress")).toBe("Sual 1 / 4")
    expect(text("vat-steps")).toContain("Suallara cavab verin: 4")
    await press(button("Bu qaiməyə bağla"))
    expect(sent[0]).toEqual({ method: "POST", url: "/api/finance/vat/payments", body: { ownVoen: "1400000001", invoiceId: "p-link", bankLineId: "b-1" } })
  })

  it("moves on when a question is answered or put off, and comes back to what was put off", async () => {
    await show()
    const asked = () => container.querySelector('[data-testid^="vat-question-"]')!.getAttribute("data-testid")
    await press(button("Bilmirəm, sonra cavab verəcəm"))
    expect(asked()).toBe("vat-question-awaiting")
    // The server has taken the answer: three are left of the four there were.
    view = { ...view, month: { ...view.month!, questions: view.month!.questions.filter((q) => q.kind !== "awaiting") } }
    await press(button("Təsdiqləmişəm"))
    expect(sent[0].body).toEqual({ ownVoen: "1400000001", on: "invoice", id: "p-approve", answer: "accepted" })
    expect([asked(), text("vat-progress")]).toEqual(["vat-question-receipt", "Sual 2 / 4"])
    await press(button("Bilmirəm, sonra cavab verəcəm"))
    await press(button("Bilmirəm, sonra cavab verəcəm"))
    expect(asked()).toBe("vat-question-payment")
  })

  it("keeps the whole list folded, and any question can be taken from it", async () => {
    await show()
    expect(text("vat-list")).toContain("Bütün suallar: 4 qalıb")
    expect(container.querySelectorAll('[data-testid="vat-list"] li')).toHaveLength(0)
    await press(button("Siyahı ilə göstər"))
    expect(container.querySelectorAll('[data-testid="vat-list"] li')).toHaveLength(4)
    await press([...container.querySelectorAll<HTMLButtonElement>('[data-testid="vat-list"] li button')].at(-1)!)
    expect(container.querySelector('[data-testid^="vat-question-"]')!.getAttribute("data-testid")).toBe("vat-question-special")
    await press(button("Heç biri olmayıb"))
    expect(sent[0].body).toEqual({ ownVoen: "1400000001", on: "special", month: "2026-10", answer: [] })
  })

  it("ties the payments that name their own invoice at one press, and leaves a single such payment an ordinary question", async () => {
    const pay = (n: number) => ({ kind: "payment" as const, id: `bank:s${n}`, day: "2026-10-2" + n, vat: 9000 + n, name: `Satıcı ${n}`, label: "ƏDV", likely: { id: `inv-${n}`, serial: `MT26101000030${n}`, name: `Satıcı ${n}`, sure: true } })
    await show({ questions: [pay(1), ...view.month!.questions] })
    expect(container.querySelector('[data-testid="vat-sure"]')).toBeNull()
    await act(async () => root.unmount()); root = createRoot(container)
    await show({ questions: [pay(1), pay(2), pay(3), ...vatView().month!.questions.slice(1)] })
    expect(text("vat-sure")).toContain("CRM 3 ödənişin qaiməsini özü tapıb")
    expect(text("vat-progress")).toBe("Sual 1 / 6")
    expect(container.querySelector('[data-testid^="vat-question-"]')!.getAttribute("data-testid")).toBe("vat-question-awaiting")
    await press(button("Siyahıya bax"))
    expect(text("vat-sure")).toContain("MT261010000302")
    await press(button("3 ödənişi bağla"))
    expect(sent.map((one) => one.body)).toEqual([1, 2, 3].map((n) => ({ ownVoen: "1400000001", invoiceId: `inv-${n}`, bankLineId: `s${n}` })))
    expect(toasts.said).toEqual(["3 ödəniş öz qaiməsinə bağlandı"])
  })

  it("says why the server refused, in words", async () => {
    refuse = "LINE_TAKEN"
    await show()
    await press(button("Bu qaiməyə bağla"))
    expect(toasts.said).toEqual(["Bu bank ödənişi artıq qaiməyə bağlanıb."])
  })

  it("records VAT paid on an invoice: the rest and the month's last day offered, more than the rest refused at the field", async () => {
    await show()
    const row = [...container.querySelectorAll('[data-testid="vat-purchase"]')].find((tr) => tr.textContent?.includes("Texno"))!
    await press(button("ƏDV ödənilib", row))
    // Paid in full and only waiting for approval: nothing more to record.
    expect(button("Ödənişlər", [...container.querySelectorAll('[data-testid="vat-purchase"]')].find((tr) => tr.textContent?.includes("Təmiz Ofis"))!)).toBeTruthy()
    const input = container.querySelector<HTMLInputElement>("#sum-p8")!
    expect([input.value, container.querySelector<HTMLInputElement>("#day-p8")!.value]).toEqual(["1530,00", "2026-10-31"])
    await type(input, "1531")
    expect(container.querySelector('[data-testid="field-problem"]')?.textContent?.replace(/\u00a0/g, " ")).toContain("1 530,00 ₼")
    expect(button("Yadda saxla").disabled).toBe(true)
    await type(input, "765,5")
    await press(button("Yadda saxla"))
    expect(sent[0].body).toEqual({ ownVoen: "1400000001", invoiceId: "p8", day: "2026-10-31", vat: 76550 })
  })

  it("shows the lines of the form and warns while they are not final", async () => {
    await show()
    await press(button("Bəyannamə sətirləri"))
    const lines = text("vat-lines")
    for (const line of ["301.1.2.6", "301.1.2.7", "307.1", "308", "324", "326"]) expect(lines).toContain(line)
    expect(lines).toContain("Rəqəmlər hələ hazır deyil")
    expect(lines).not.toContain("301.1.1.7")
  })

  it("lets a ready month be marked as sent, and says that nothing goes to the portal", async () => {
    await show({ questions: [], state: "ready", ready: true })
    await press(button("Göndərdim"))
    expect(document.body.textContent).toContain("LeadDrive e-Taxes-ə heç nə göndərmir")
    await type(document.querySelector<HTMLInputElement>("#vat-reg")!, " 2611 ")
    await press(button("Bəli, göndərmişəm"))
    expect(sent[0]).toEqual({ method: "POST", url: "/api/finance/vat/sent", body: { ownVoen: "1400000001", month: "2026-10", registrationNo: "2611" } })
  })

  it("sends to the earlier month first when it is still open", async () => {
    await show({ questions: [], state: "ready", ready: true, earlierOpen: "2026-09" })
    expect(container.querySelector('[data-testid="vat-ready"]')).toBeNull()
    expect(button("Sentyabr ayını aç")).toBeTruthy()
  })

  it("draws no button the server would refuse to a reader", async () => {
    state.role = "viewer"
    await show()
    const labels = [...container.querySelectorAll("button")].map((b) => b.textContent)
    for (const label of ["Bu qaiməyə bağla", "ƏDV ödənilib", "Bilmirəm, sonra cavab verəcəm"]) expect(labels).not.toContain(label)
  })

  it("starts with the first month and the old debt; an empty debt is asked for, not taken as 0", async () => {
    view = { ...view, profile: null, month: null, months: [] }
    await show()
    await press(button("Hesablamağa başla"))
    expect(sent).toEqual([])
    expect(container.querySelector('[data-testid="field-problem"]')).not.toBeNull()
    await type(container.querySelector<HTMLInputElement>("#vat-debt")!, "18 450,00")
    await press(button("Hesablamağa başla"))
    expect(sent[0].body).toEqual({ ownVoen: "1400000001", startMonth: "2026-10", openingDebt: 1845000 })
  })

  it("without e-invoices leads to them", async () => {
    view = { ...view, companies: [], profile: null, month: null, months: [] }
    await show()
    await press(button("E-qaimələri yüklə"))
    expect(opened).toHaveBeenCalledWith("e-qaime")
  })
})
