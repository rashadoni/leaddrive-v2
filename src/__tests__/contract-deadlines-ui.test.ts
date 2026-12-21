// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m), info: vi.fn() } }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))

import { ContractDeadlines } from "@/components/contracts/contract-deadlines"

/**
 * «Сроки и обязательства» on the contract card (owner 2026-12-02, mock «Договор после подписи»), on
 * real React in jsdom with the server stood in by `fetch`: each kind of deadline reads in words, the
 * buttons are «Готово» or «Наступило» as the deadline needs, what the AI found fills the form, and a
 * refusal of the server is said in words.
 */
const DAY = 86_400_000
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString()
let rows: Array<Record<string, unknown>> = []
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let postAnswer: { status: number; body: unknown } = { status: 201, body: { success: true, data: {} } }
// the list cannot be read (a 500) / «Готово» gets no answer at all (the network)
let listDown = false
let progressDown = false

const base = { completedAt: null, ownerUserId: null, party: "ours", repeat: null, eventText: null, eventAt: null, afterEventDays: null, afterEventWorkingDays: false, remindDaysBefore: null, clauseRef: null, status: "pending" }

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  toastSuccess.mockReset()
  toastError.mockReset()
  postAnswer = { status: 201, body: { success: true, data: {} } }
  listDown = false
  progressDown = false
  rows = [
    { ...base, id: "late", label: "Müştəri aktı imzalayır", dueAt: iso(-4), party: "counterparty", ownerUserId: "u-leyla", clauseRef: "4.2" },
    { ...base, id: "monthly", label: "Ay üzrə akt və e-qaimə", dueAt: iso(3), repeat: "monthly", ownerUserId: "u-orxan", remindDaysBefore: 2 },
    { ...base, id: "event", label: "30 % hesab", dueAt: null, eventText: "İnteqrasiya bitdi", afterEventDays: 0 },
    { ...base, id: "done", label: "Məlumatları vermək", dueAt: iso(-50), status: "completed", completedAt: iso(-52) },
  ]
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url.endsWith("/milestones") && method === "GET") return listDown ? json({ success: false, error: "boom" }, 500) : json({ success: true, data: rows })
      if (url === "/api/v1/contracts/people") return json({ success: true, data: [{ id: "u-leyla", name: "Leyla Məmmədova", email: "l@x.az", opens: true }, { id: "u-orxan", name: "Orxan Əliyev", email: "o@x.az", opens: true }, { id: "u-kamal", name: "Kamal Hüseynov", email: "k@x.az", opens: false }] })
      if (url.endsWith("/extract") && method === "GET") {
        return json({ success: true, data: { status: "completed", extractedObligations: [
          { label: "Pretenziyaya cavab vermək", party: "Təchizatçı", dueDateText: "10 (on) iş günü ərzində", condition: "bildiriş daxil olduqda (5.2.6)" },
          { label: "Ay üzrə akt və e-qaimə", party: "Təchizatçı", dueDateText: "hər ay", condition: "" },
        ] } })
      }
      if (url.endsWith("/progress") && progressDown) throw new TypeError("Failed to fetch")
      if (url.endsWith("/progress")) return json({ success: true, data: { ...rows[1], dueAt: iso(34) } })
      return json(postAnswer.body, postAnswer.status)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const byText = (text: string, scope: ParentNode = container) => [...scope.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text)
async function click(el: Element | null | undefined) {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
async function type(input: HTMLInputElement | null, value: string) {
  if (!input) throw new Error("no input")
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
  await flush()
}
async function mount(onSummary = vi.fn()) {
  await act(async () => root.render(createElement(ContractDeadlines, { contractId: "c-1", canWrite: true, canDelete: true, onSummary })))
  await flush()
  return onSummary
}
const rowOf = (id: string) => container.querySelector<HTMLElement>(`[data-testid="deadline-${id}"]`)!

describe("«Сроки и обязательства» on the card", () => {
  it("each kind reads in words: overdue, monthly, waiting for its event; the other side's says who watches it", async () => {
    const onSummary = await mount()
    expect(rowOf("late").dataset.state).toBe("overdue")
    expect(rowOf("late").textContent).toContain('overdueBy {"days":4}')
    expect(rowOf("late").textContent).toContain("partyTheirs")
    expect(rowOf("late").textContent).toContain('watches {"name":"Leyla Məmmədova"}')
    expect(rowOf("late").textContent).toContain('clause {"ref":"4.2"}')
    expect(rowOf("monthly").textContent).toContain("monthly")
    expect(rowOf("monthly").textContent).toContain('remind {"days":2}')
    expect(rowOf("event").textContent).toContain('eventArrow {"event":"İnteqrasiya bitdi","label":"30 % hesab"}')
    expect(byText("happened", rowOf("event"))).toBeTruthy()
    expect(byText("done", rowOf("event"))).toBeUndefined()
    // the done one hides until asked
    expect(container.querySelector('[data-testid="deadline-done"]')).toBeNull()
    expect(onSummary).toHaveBeenLastCalledWith(expect.objectContaining({ open: 3, overdue: 1 }))
  })

  it("«Готово» on a monthly deadline asks the server to move it and says when the next time is", async () => {
    await mount()
    await click(byText("done", rowOf("monthly")))
    expect(sent.find((s) => s.url.endsWith("/progress"))).toMatchObject({ url: "/api/v1/contracts/c-1/milestones/monthly/progress", method: "POST", body: { step: "done" } })
    expect(toastSuccess.mock.calls[0][0]).toMatch(/^doneMonthly/)
  })

  it("what the AI found fills the form — the clause and «10 working days after the event»; one already added is not offered", async () => {
    await mount()
    const offers = container.querySelector('[data-testid="deadline-ai-offers"]')!
    expect(offers.textContent).toContain("Pretenziyaya cavab vermək")
    expect(offers.textContent).not.toContain("Ay üzrə akt") // already a deadline
    await click(byText("aiAdd", offers))
    const form = container.querySelector('[data-testid="deadline-form"]')!
    expect((form.querySelector("#deadline-label") as HTMLInputElement).value).toBe("Pretenziyaya cavab vermək")
    expect((form.querySelector("#deadline-event") as HTMLInputElement).value).toBe("bildiriş daxil olduqda (5.2.6)")
    expect((form.querySelector("#deadline-days") as HTMLInputElement).value).toBe("10")
    expect((form.querySelector("#deadline-clause") as HTMLInputElement).value).toBe("5.2.6")
    await click(container.querySelector('[data-testid="deadline-save"]'))
    const post = sent.find((s) => s.method === "POST" && s.url === "/api/v1/contracts/c-1/milestones")!
    expect(post.body).toMatchObject({ label: "Pretenziyaya cavab vermək", party: "ours", dueAt: null, eventText: "bildiriş daxil olduqda (5.2.6)", afterEventDays: 10, afterEventWorkingDays: true, clauseRef: "5.2.6", repeat: null })
  })

  it("who watches is picked from the contracts module's people — not the boards' list — and only those who open it", async () => {
    await mount()
    // an organization with Contracts and no boards has its people too (audit 2026-12-03)
    expect(sent.some((s) => s.url === "/api/v1/contracts/people")).toBe(true)
    expect(sent.some((s) => s.url.startsWith("/api/v1/users/"))).toBe(false)
    await click(container.querySelector('[data-testid="deadline-add"]'))
    const options = [...container.querySelectorAll<HTMLOptionElement>("#deadline-owner option")].map((o) => o.textContent)
    expect(options).toContain("Leyla Məmmədova")
    expect(options).not.toContain("Kamal Hüseynov")
  })

  it("a deadline without a day is not sent; the server's refusal is said in words", async () => {
    await mount()
    await click(container.querySelector('[data-testid="deadline-add"]'))
    await type(container.querySelector("#deadline-label"), "Avans")
    await click(container.querySelector('[data-testid="deadline-save"]'))
    expect(sent.filter((s) => s.method === "POST")).toHaveLength(0)
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("errDate")
    await type(container.querySelector("#deadline-date"), "2026-12-20")
    postAnswer = { status: 400, body: { error: "OWNER_NOT_FOUND", code: "OWNER_NOT_FOUND" } }
    await click(container.querySelector('[data-testid="deadline-save"]'))
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("errOwner")
  })

  it("a list that could not be read says so instead of «no deadlines», and reads again on «Повторить» (audit 2026-12-05)", async () => {
    listDown = true
    await mount()
    const failed = container.querySelector('[data-testid="deadlines-load-failed"]')!
    expect(failed.textContent).toContain("loadFailed")
    expect(container.textContent).not.toContain("empty")
    listDown = false
    await click(container.querySelector('[data-testid="deadlines-retry"]'))
    expect(container.querySelector('[data-testid="deadlines-load-failed"]')).toBeNull()
    expect(rowOf("late")).not.toBeNull()
  })

  it("«Готово» that got no answer says so and frees the row; the rows already read stay", async () => {
    await mount()
    progressDown = true
    await click(byText("done", rowOf("monthly")))
    expect(toastError).toHaveBeenCalledWith("errSave")
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(rowOf("monthly")).not.toBeNull()
    expect(byText("done", rowOf("monthly"))!.hasAttribute("disabled")).toBe(false)
  })
})
