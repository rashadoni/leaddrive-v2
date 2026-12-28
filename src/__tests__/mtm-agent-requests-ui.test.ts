// @vitest-environment jsdom
/**
 * «Sorğular» and «Agentlər» on a doctor's card (owner 2026-12-28, mock
 * `docs/mockups/mtm-requests`), the real components in jsdom, in Azerbaijani.
 * The server is a fetch mock that answers like the routes.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastError = vi.fn()
const toastSuccess = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (...args: unknown[]) => toastError(...args), success: (...args: unknown[]) => toastSuccess(...args) } }))
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }))

import { MtmAgentRequestsPage } from "@/components/mtm/agent-requests-page"
import { ContactAgentsBlock } from "@/components/mtm/contact-agents-block"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const fetchMock = vi.fn()
let root: Root, container: HTMLDivElement

const answer = (status: number, body: unknown) => ({ status, ok: status < 400, json: async () => body })
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) }) }
const show = async (element: ReturnType<typeof createElement>) => {
  await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" }, element)) })
  await settle()
}
const byText = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes(text))!

const workplaceRow = {
  id: "ch-1", kind: "workplace", source: "contact-change", subkind: "WORKPLACE_UPSERT", subject: "Rəna Misalova", specialty: "Nevroloq",
  place: null, from: "Köhnə Klinika", to: "Yeni Klinika", fields: [], routeDate: null, note: "Klinikanı dəyişib", contactId: "k-1",
  customerId: null, routeId: null, agent: { id: "a-2", name: "Güllü Nümunəli" }, submittedAt: "2026-12-19T09:00:00.000Z",
  status: "SUBMITTED", reviewedAt: null, decisionComment: null,
}
const page = (rows: unknown[]) => ({
  success: true,
  data: {
    rows,
    counts: { all: rows.length, doctor: 0, workplace: rows.length, data: 0, place: 0, location: 0, hours: 0, route: 0 },
    agents: [{ id: "a-2", name: "Güllü Nümunəli" }],
  },
})

beforeEach(() => {
  fetchMock.mockReset(); toastError.mockReset(); toastSuccess.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("«Sorğular»", () => {
  it("shows the waiting request with the tiles' numbers and opens it beside the list", async () => {
    fetchMock.mockResolvedValue(answer(200, page([workplaceRow])))
    await show(createElement(MtmAgentRequestsPage))
    expect(container.querySelector('[data-testid="mtm-requests-kind-workplace"]')?.textContent).toContain("1")
    const row = container.querySelector('[data-testid="mtm-request-row-ch-1"]')!
    expect(row.textContent).toContain("İş yeri: Rəna Misalova")
    expect(row.textContent).toContain("Köhnə Klinika → Yeni Klinika")
    const detail = container.querySelector('[data-testid="mtm-request-detail"]')!
    expect(detail.textContent).toContain("Güllü Nümunəli")
    expect(detail.textContent).toContain("Klinikanı dəyişib")
    expect(detail.querySelector('a[href="/mtm/contacts/k-1"]')).not.toBeNull()
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/v1/mtm/requests?status=open")
  })

  it("decides a workplace change with the same route the managers' app uses, then reads the list again", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, page([workplaceRow])))
    await show(createElement(MtmAgentRequestsPage))
    fetchMock.mockResolvedValueOnce(answer(200, { success: true }))
    fetchMock.mockResolvedValueOnce(answer(200, page([])))
    await act(async () => { byText("Təsdiq et").click() })
    await settle()
    const decision = fetchMock.mock.calls.find((call) => String(call[0]).includes("/contact-change-requests/ch-1/decision"))!
    expect(JSON.parse(String((decision[1] as RequestInit).body))).toEqual({ decision: "APPROVED", comment: "Təsdiq edildi" })
    expect(container.textContent).toContain("Gözləyən sorğu yoxdur")
  })

  it("does not reject without a reason, and says the server's refusal in words", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, page([workplaceRow])))
    await show(createElement(MtmAgentRequestsPage))
    await act(async () => { byText("Rədd et").click() })
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/decision"))).toBe(false)
    expect(container.querySelector("textarea")?.getAttribute("placeholder")).toContain("Niyə rədd edirsiniz")
    const area = container.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Belə klinika yoxdur")
      area.dispatchEvent(new Event("input", { bubbles: true }))
    })
    fetchMock.mockResolvedValueOnce(answer(409, { code: "MTM_CONTACT_REQUEST_DECIDED" }))
    fetchMock.mockResolvedValue(answer(200, page([workplaceRow])))
    await act(async () => { byText("Rədd et").click() })
    await settle()
    expect(toastError).toHaveBeenCalledWith("Bu sorğuya artıq qərar verilib.")
  })

  it("says plainly when the reader decides nothing", async () => {
    fetchMock.mockResolvedValue(answer(403, { code: "MTM_ROUTE_SCOPE_DENIED" }))
    await show(createElement(MtmAgentRequestsPage))
    expect(container.textContent).toContain("Sorğulara rəhbər və administrator baxır.")
  })
})

describe("«Agentlər» on a doctor's card", () => {
  const assignments = [
    { id: "as-1", role: "PRIMARY", agent: { id: "a-1", name: "Elnur Misalov" } },
    { id: "as-2", role: "SECONDARY", agent: { id: "a-2", name: "Güllü Nümunəli" } },
  ]
  const agents = { success: true, data: { agents: [
    { id: "a-1", name: "Elnur Misalov", role: "AGENT", status: "ACTIVE" },
    { id: "a-2", name: "Güllü Nümunəli", role: "AGENT", status: "ACTIVE" },
    { id: "a-3", name: "Nigar Nümunə", role: "AGENT", status: "ACTIVE" },
    { id: "e-1", name: "Ofis Nümunə", role: "EMPLOYEE", status: "ACTIVE" },
  ] } }

  it("names the agents, the main one first, and offers only the others to add", async () => {
    fetchMock.mockResolvedValue(answer(200, agents))
    await show(createElement(ContactAgentsBlock, { contactId: "k-1", assignments, asOf: "2026-12-28", canManage: true, onChanged: () => {} }))
    const rows = [...container.querySelectorAll('[data-testid^="mtm-contact-agent-a-"]')].map((row) => row.textContent)
    expect(rows[0]).toContain("Elnur Misalov"); expect(rows[0]).toContain("Əsas agent")
    expect(rows[1]).toContain("Əlavə agent"); expect(rows[1]).toContain("Əsas et")
    const options = [...container.querySelectorAll<HTMLOptionElement>('[data-testid="mtm-contact-agent-pick"] option')].map((option) => option.textContent)
    expect(options).toEqual(["Agent seçin", "Nigar Nümunə"])
  })

  it("adds an agent beside the others, and «Geri al» detaches him today", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, agents))
    const onChanged = vi.fn()
    await show(createElement(ContactAgentsBlock, { contactId: "k-1", assignments, asOf: "2026-12-28", canManage: true, onChanged }))
    const select = container.querySelector<HTMLSelectElement>('[data-testid="mtm-contact-agent-pick"]')!
    await act(async () => { select.value = "a-3"; select.dispatchEvent(new Event("change", { bubbles: true })) })
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { id: "as-3" } }))
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="mtm-contact-agent-add"]')!.click() })
    await settle()
    const put = fetchMock.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "PUT")!
    expect(JSON.parse(String((put[1] as RequestInit).body))).toMatchObject({ subjectType: "CONTACT", subjectId: "k-1", agentId: "a-3", keepOthers: true })
    expect(onChanged).toHaveBeenCalled()
    const [message, options] = toastSuccess.mock.calls[0] as [string, { action: { onClick: () => void } }]
    expect(message).toBe("Nigar Nümunə əlavə edildi")
    fetchMock.mockResolvedValueOnce(answer(200, { success: true }))
    await act(async () => { options.action.onClick() })
    await settle()
    const patch = fetchMock.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "PATCH")!
    expect(String(patch[0])).toBe("/api/v1/mtm/field-assignments/as-3")
    expect(JSON.parse(String((patch[1] as RequestInit).body))).toMatchObject({ effectiveTo: "2026-12-28" })
  })

  it("makes another agent the main one and keeps the former main agent beside him", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, agents))
    await show(createElement(ContactAgentsBlock, { contactId: "k-1", assignments, asOf: "2026-12-28", canManage: true, onChanged: () => {} }))
    fetchMock.mockResolvedValue(answer(200, { success: true, data: { id: "x" } }))
    await act(async () => { byText("Əsas et").click() })
    await settle()
    const puts = fetchMock.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PUT").map((call) => JSON.parse(String((call[1] as RequestInit).body)))
    expect(puts).toEqual([
      expect.objectContaining({ agentId: "a-2", role: "PRIMARY" }),
      expect.objectContaining({ agentId: "a-1", keepOthers: true }),
    ])
  })

  it("shows a reader who manages nothing the names only", async () => {
    await show(createElement(ContactAgentsBlock, { contactId: "k-1", assignments, asOf: "2026-12-28", canManage: false, onChanged: () => {} }))
    expect(container.textContent).toContain("Elnur Misalov")
    expect(container.querySelector('[data-testid="mtm-contact-agent-add"]')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
