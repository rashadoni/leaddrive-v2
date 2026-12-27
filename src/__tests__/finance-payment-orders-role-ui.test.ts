// @vitest-environment jsdom
/**
 * The payment-orders table draws only the actions the signed-in role can
 * actually take.
 *
 * The finance screens do not show a refused request: a mutation that fails
 * simply does nothing. When the server started refusing by role (2026-10-07),
 * that would have left a manager with a delete button that does not delete and
 * a viewer with an "Approve" that does not approve. The component is rendered
 * for real here, with the real Russian copy and the real role matrix; only the
 * network and the session are stubbed.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
function message(namespace: string | undefined, key: string): string | undefined {
  let node: string | Messages | undefined = ru
  for (const part of [...(namespace ? namespace.split(".") : []), ...key.split(".")]) {
    node = typeof node === "object" ? node[part] : undefined
  }
  return typeof node === "string" ? node : undefined
}
vi.mock("next-intl", () => ({
  useTranslations: (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) =>
      (message(namespace, key) ?? `${namespace}.${key}`).replace(/\{(\w+)\}/g, (_match, name) => String(values?.[name] ?? ""))
    t.has = (key: string) => message(namespace, key) !== undefined
    return t
  },
  useLocale: () => "ru",
}))

const session = {
  data: { user: { id: "u-1", organizationId: "org-1", role: "admin" } },
  status: "authenticated",
}
let searchParams = new URLSearchParams()
const toasts = vi.hoisted(() => [] as string[])
vi.mock("sonner", () => ({ toast: { error: (text: string) => { toasts.push(text) }, success: () => {} } }))
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => searchParams,
  usePathname: () => "/finance",
}))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))

import { PaymentsDashboard } from "@/components/finance/payments-dashboard"

const order = (id: string, status: string, createdBy: string | null = "u-someone-else") => ({
  id, orderNumber: id, counterpartyName: "Acme", amount: 100, currency: "AZN",
  purpose: "Rent", paymentMethod: "bank_transfer", status, createdBy, createdAt: "2026-10-01T10:00:00Z",
})
// The signed-in person is "u-1" (see `session`): PO-OWN is the order they raised.
const ORDERS = [
  order("PO-DRAFT", "draft"),
  order("PO-PENDING", "pending_approval"),
  order("PO-OWN", "pending_approval", "u-1"),
  order("PO-APPROVED", "approved"),
  order("PO-REJECTED", "rejected"),
  order("PO-EXECUTED", "executed"),
]

let root: Root
let container: HTMLDivElement

const label = (key: string) => message("finance.pod", key)!

/** order number → the labels of the buttons drawn in its row. */
function actions(): Record<string, string[]> {
  const rows = [...container.querySelectorAll("tbody tr")]
  return Object.fromEntries(rows.map((row) => {
    const number = ORDERS.find((o) => row.textContent?.includes(o.id))?.id ?? "?"
    const buttons = [...row.querySelectorAll("button")].map((button) => button.textContent?.trim() || "?")
    return [number, buttons]
  }))
}
const rowText = (orderNumber: string) =>
  [...container.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes(orderNumber))?.textContent ?? ""
const hasButton = (text: string) => [...container.querySelectorAll("button")].some((b) => b.textContent?.trim() === text)

async function render(role: string) {
  session.data.user.role = role
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client }, createElement(PaymentsDashboard)))
  })
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
}

/** What the screen sent, and what the server answers to it. */
let sent: Array<{ method: string; url: string; body: unknown }> = []
let refuse: { code: string; details?: Record<string, unknown> } | null = null
const BILLS = [{ id: "b-1", billNumber: "15", vendorName: "Azercell", title: "Rabitə", status: "pending", totalAmount: 100, paidAmount: 0, balanceDue: 60.5, currency: "USD", dueDate: null, issueDate: "2026-12-01T00:00:00.000Z" }]

beforeEach(() => {
  sent = []; refuse = null; toasts.length = 0; searchParams = new URLSearchParams()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method && init.method !== "GET") {
      sent.push({ method: init.method, url, body: init.body ? JSON.parse(String(init.body)) : null })
      return refuse ? new Response(JSON.stringify({ error: refuse.code, ...refuse }), { status: 409 }) : new Response(JSON.stringify({ data: {} }), { status: 200 })
    }
    if (url === "/api/finance/payables") return new Response(JSON.stringify({ data: BILLS }), { status: 200 })
    const body = url.startsWith("/api/finance/payment-orders") ? { data: ORDERS }
      : url.startsWith("/api/finance/registry") ? { data: [], stats: { byCurrency: [{ currency: "AZN", incoming: 0, outgoing: 0, net: 0 }], pendingOrdersCount: 0 }, total: 0, page: 1, limit: 50 }
      : { data: [] }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("payment orders — actions by role", () => {
  it("an administrator has every action", async () => {
    await render("admin")

    expect(hasButton(label("newOrder"))).toBe(true)
    expect(actions()).toEqual({
      "PO-DRAFT": [label("edit"), label("submit"), label("deleteBtn"), label("cancelOrderBtn")],
      "PO-PENDING": [label("approveBtn"), label("rejectBtn"), label("cancelOrderBtn")],
      // An administrator approves their own order too.
      "PO-OWN": [label("approveBtn"), label("rejectBtn"), label("cancelOrderBtn")],
      "PO-APPROVED": [label("executeBtn"), label("cancelOrderBtn")],
      "PO-REJECTED": [label("correctBtn"), label("cancelOrderBtn")],
      "PO-EXECUTED": [label("undoBtn")],
    })
    expect(rowText("PO-OWN")).not.toContain(label("awaitsAnotherApprover"))
  })

  it("a manager runs the orders and is not offered a delete the server would refuse", async () => {
    await render("manager")

    expect(hasButton(label("newOrder"))).toBe(true)
    expect(actions()).toEqual({
      "PO-DRAFT": [label("edit"), label("submit"), label("cancelOrderBtn")],
      "PO-PENDING": [label("approveBtn"), label("rejectBtn"), label("cancelOrderBtn")],
      // Their own order: no "Approve", and the row says why in words. They can
      // still take it back.
      "PO-OWN": [label("rejectBtn"), label("cancelOrderBtn")],
      "PO-APPROVED": [label("executeBtn"), label("cancelOrderBtn")],
      "PO-REJECTED": [label("correctBtn"), label("cancelOrderBtn")],
      // Taking money back is an administrator's.
      "PO-EXECUTED": [],
    })
    expect(rowText("PO-OWN")).toContain(label("awaitsAnotherApprover"))
    expect(rowText("PO-PENDING")).not.toContain(label("awaitsAnotherApprover"))
  })

  it("a viewer reads the orders and is offered nothing to press", async () => {
    await render("viewer")

    expect(hasButton(label("newOrder"))).toBe(false)
    expect(actions()).toEqual({ "PO-DRAFT": [], "PO-PENDING": [], "PO-OWN": [], "PO-APPROVED": [], "PO-REJECTED": [], "PO-EXECUTED": [] })
  })
})

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) }) }
const buttonIn = (scope: ParentNode, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].filter((one) => one.textContent?.trim() === text).at(-1)!
const inRow = (orderNumber: string, text: string) => buttonIn([...container.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes(orderNumber))!, text)
const press = async (button: HTMLButtonElement) => { await act(async () => { button.click() }); await settle() }
const inWindow = (text: string) => buttonIn(document.body, text)
async function choose(element: HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}

// Until 2026-12-27 an approved order could only be executed, one press executed it, and no refusal was ever shown.
describe("payment orders — what is asked and what is said", () => {
  it.each([
    ["PO-APPROVED", "executeBtn", "execute", "/api/finance/payment-orders/PO-APPROVED/execute"],
    ["PO-APPROVED", "cancelOrderBtn", "cancel", "/api/finance/payment-orders/PO-APPROVED/cancel"],
    ["PO-EXECUTED", "undoBtn", "undo", "/api/finance/payment-orders/PO-EXECUTED/undo"],
  ])("%s: %s asks first, then does it", async (orderNumber, button, step, url) => {
    await render("admin")
    await press(inRow(orderNumber, label(button)))
    expect(sent).toEqual([])
    expect(document.body.textContent).toContain(orderNumber)
    await press(inWindow(label(`step.${step}.button`)))
    expect(sent).toEqual([{ method: "POST", url, body: null }])
  })

  it("a refusal is said in words, in the window that asked", async () => {
    refuse = { code: "OVER_BALANCE", details: { left: 60.5, currency: "USD" } }
    await render("admin")
    await press(inRow("PO-APPROVED", label("executeBtn")))
    await press(inWindow(label("step.execute.button")))
    expect(document.body.textContent).toContain("Это больше, чем осталось оплатить по счёту. Осталось: 60")
    expect(document.body.textContent).not.toContain("OVER_BALANCE")
  })

  it("a new order takes the bill's currency and keeps what was typed when it is refused", async () => {
    refuse = { code: "ANOTHER_ORDER", details: { orderNumber: "ПП-004" } }
    await render("manager")
    await press(buttonIn(container, label("newOrder")))
    const [bill, currency] = [...document.body.querySelectorAll("select")].filter((one) => [...one.options].some((option) => ["b-1", "USD"].includes(option.value)))
    await choose(bill, "b-1")
    expect([currency.value, currency.disabled]).toEqual(["USD", true])
    await press(inWindow(label("create")))
    expect(sent[0].body).toMatchObject({ billId: "b-1", amount: 60.5, currency: "USD", counterpartyName: "Azercell" })
    expect(document.querySelector('[data-testid="order-refused"]')!.textContent).toContain("ПП-004")
    expect(document.body.querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe("60.5")
  })

  it("a rejected order is corrected, and a bill taken off it is sent as taken off", async () => {
    await render("manager")
    await press(inRow("PO-REJECTED", label("correctBtn")))
    await press(inWindow(label("save")))
    expect(sent).toEqual([{ method: "PUT", url: "/api/finance/payment-orders/PO-REJECTED", body: expect.objectContaining({ billId: null, bankAccountId: null, amount: 100, currency: "AZN" }) }])
  })

  it("the panel's tile opens the registry it speaks of", async () => {
    searchParams = new URLSearchParams("tab=payments&view=registry")
    await render("viewer")
    expect(container.textContent).toContain(label("registryEmpty"))
    expect(container.textContent).not.toContain("PO-DRAFT")
  })
})
