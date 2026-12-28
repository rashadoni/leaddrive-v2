// @vitest-environment jsdom
/**
 * «Счета» on the real screen with the real Azerbaijani words (owner 2026-12-27, docs/mockups/invoices — «Давай, строй»):
 * what is owed, one button a row, what is sent for it, who owes, what repeats every month, and what an empty company sees.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import type { BoardRow } from "@/lib/invoices/board"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const session = { data: { user: { id: "u-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => session }))
// The address is the state of the screen: what it writes is what it reads.
vi.mock("next/navigation", async () => {
  const { useEffect, useState } = await import("react")
  return {
    useRouter: () => ({ push: vi.fn() }), usePathname: () => "/invoices",
    useSearchParams: () => {
      const [query, setQuery] = useState(() => window.location.search)
      useEffect(() => { const read = () => setQuery(window.location.search); window.addEventListener("address", read); return () => window.removeEventListener("address", read) }, [])
      return new URLSearchParams(query)
    },
  }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/invoices/invoice-shipment", () => ({ ShipmentBadge: () => null, useShippedInvoices: () => null }))
const said = vi.hoisted(() => [] as { text: string; action?: { label: string; onClick: () => void } }[])
vi.mock("sonner", () => { const say = (text: string, options?: { action?: { label: string; onClick: () => void } }) => { said.push({ text, action: options?.action }) }; return { toast: { error: say, success: say, warning: say } } })

import { InvoiceBoard } from "@/components/invoices/board/invoice-board"

const words = az.invoiceBoard
const row = (id: string, over: Partial<BoardRow> = {}): BoardRow => ({
  id, number: `INV-${id}`, title: "Xidmət", status: "sent", group: "late", late: 12, age: 1, customer: { key: `c:${id}`, companyId: `c-${id}`, name: `Şirkət ${id}`, person: "Rəna", phone: "+994505550122", email: `${id}@example.az` }, currency: "AZN",
  total: 100, paid: 0, balance: 100, dueDate: "2026-12-15", issueDate: "2026-12-01", sentAt: "2026-12-01T09:00:00.000Z", viewedAt: null, language: "az", recurring: false, reminded: null, payment: null, said: null, ...over,
})
const LATE = row("a", { total: 2360, paid: 1000, balance: 1360 })
const WAIT = row("b", { group: "wait", late: -9, age: 0, currency: "USD", viewedAt: "2026-12-20T09:00:00.000Z" })
const DRAFT = row("d", { group: "draft", status: "draft", sentAt: null })
const boardOf = (over: Record<string, unknown> = {}) => ({
  debts: [{ currency: "AZN", total: 1360, count: 1, late: 1360, lateCount: 1, ages: [0, 1360, 0, 0] }, { currency: "USD", total: 100, count: 1, late: 0, lateCount: 0, ages: [100, 0, 0, 0] }],
  toRemind: 2, counts: { late: 1, wait: 1, draft: 1, paid: 0, off: 0 }, empty: false, truncated: false,
  groups: [{ id: "late", count: 1, sums: [{ currency: "AZN", amount: 1360 }], rows: [LATE] }, { id: "wait", count: 1, sums: [{ currency: "USD", amount: 100 }], rows: [WAIT] }, { id: "draft", count: 1, sums: [{ currency: "AZN", amount: 100 }], rows: [DRAFT] }], ...over,
})

let container: HTMLDivElement
let root: Root
let board: unknown
let asked: string[]
let sent: { method: string; path: string; body: unknown }[]
let refuse: { path: string; status: number; code: string } | null
const pushState = window.history.pushState.bind(window.history)
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  pushState(null, "", "/invoices")
  window.history.pushState = (...args) => { pushState(...args); window.dispatchEvent(new Event("address")) }
  board = boardOf(); asked = []; sent = []; refuse = null; said.length = 0; session.data.user.role = "admin"
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    if (method !== "GET") {
      sent.push({ method, path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (refuse && url.pathname.endsWith(refuse.path)) return new Response(JSON.stringify({ error: "x", code: refuse.code }), { status: refuse.status })
      const count = (JSON.parse(String(init?.body ?? "{}")) as { invoiceIds?: string[] }).invoiceIds?.length
      return new Response(JSON.stringify({ success: true, data: count ? { sent: count, failed: [] } : { id: "p-1", whatsappUrl: null } }))
    }
    asked.push(url.pathname + url.search)
    const data = url.pathname === "/api/v1/invoices/board" ? (url.searchParams.get("view") === "customers" ? { count: 1, customers: [{ key: "c:a", customer: LATE.customer, count: 1, worst: 12, debts: [{ currency: "AZN", total: 1360, ages: [0, 1360, 0, 0] }], invoices: [LATE] }] } : board)
      : url.pathname === "/api/v1/invoices/remind" ? { rows: [LATE, row("n", { customer: { ...LATE.customer, name: "Poçtsuz", email: null } })] }
      : url.pathname === "/api/v1/recurring-invoices" ? [{ id: "r-1", title: "Abunə", frequency: "monthly", intervalCount: 1, isActive: true, nextRunDate: "2027-01-05T00:00:00.000Z", currency: "AZN", includeVat: true, taxRate: 0.18, autoSend: false, company: { id: "c-a", name: "Şirkət a" }, items: [{ quantity: 1, unitPrice: 500, discount: 0 }] }] : []
    return new Response(JSON.stringify({ success: true, data }))
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); window.history.pushState = pushState })

const settle = async (ms = 5) => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
const show = async () => { await act(async () => root.render(createElement(InvoiceBoard))); await settle() }
const byId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = async (one: HTMLElement | null | undefined) => { expect(one).toBeTruthy(); await act(async () => one!.click()); await settle() }
const type = async (element: HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })) })

describe("the list", () => {
  it("says what is owed, a currency at a time, and what of it is late", async () => {
    await show()
    expect(byId("hero-total")!.textContent).toBe("1\u00a0360,00\u00a0₼")
    expect(byId("hero-other")!.textContent).toContain("100,00\u00a0$")
    expect(container.querySelector('[data-invoice="a"]')!.textContent).toContain("12 gün gecikib")
    expect(container.querySelector('[data-invoice="a"]')!.textContent).toContain("cəmi 2\u00a0360,00\u00a0₼")
    expect(container.querySelector('[data-invoice="b"]')!.textContent).toContain("9 gün qalıb")
  })

  it("gives each row the one thing to do now", async () => {
    await show()
    expect(["row-remind", "row-pay", "row-send"].map((id) => byId(id)!.textContent)).toEqual([words.act.remind, words.act.pay, words.act.send])
  })

  it.each([
    [{ kind: "paid", day: "2026-12-20", passed: false }, "Ödədiyini deyir", "Bankda yoxlayın", "pay"],
    [{ kind: "later", day: "2026-12-31", passed: false }, "Ödəyəcəyi gün: 31 dekabr", "Müştəri özü yazıb", "pay"],
    [{ kind: "later", day: "2026-12-20", passed: true }, "Söz verdiyi gün keçib: 20 dekabr", "Müştəri özü yazıb", "remind"],
    [{ kind: "question", day: null, passed: false }, "Sualı var", "Cavab gözləyir", null],
  ] as const)("what the customer said on the page comes first: %j", async (word, title, sub, act) => {
    const late = row("a", { said: word })
    board = boardOf({ groups: [{ id: "late", count: 1, sums: [{ currency: "AZN", amount: 100 }], rows: [late] }] })
    await show()
    const shown = container.querySelector('[data-invoice="a"]')!.textContent!
    expect(shown).toContain(title.replace(/ (?=dekabr)/, " "))
    expect(shown).toContain(sub)
    expect(shown).not.toContain("gün gecikib")
    // A question is answered on the invoice; who says they have paid is not reminded.
    expect(byId("row-pay") ? "pay" : byId("row-remind") ? "remind" : null).toBe(act)
    if (!act) expect(shown).toContain(words.act.open)
  })

  it("a payment the customer told of starts with their day", async () => {
    board = boardOf({ groups: [{ id: "late", count: 1, sums: [{ currency: "AZN", amount: 100 }], rows: [row("a", { said: { kind: "paid", day: "2026-12-10", passed: false } })] }] })
    await show()
    await press(byId("row-pay"))
    expect(container.querySelector<HTMLInputElement>("input[type='date']")!.value).toBe("2026-12-10")
  })

  it("a reminder goes with the words the person sees; an unchanged address is not sent back", async () => {
    await show()
    await press(byId("row-remind"))
    const text = (byId("write-text") as HTMLTextAreaElement).value
    expect(text).toContain("1 360,00 AZN")
    await press(byId("write-go"))
    expect(sent).toEqual([{ method: "POST", path: "/api/v1/invoices/a/remind", body: { channel: "email", message: text } }])
    // The list is read again and the form is closed.
    expect(byId("invoice-remind")).toBeNull()
    expect(asked.filter((one) => one.startsWith("/api/v1/invoices/board"))).toHaveLength(2)
  })

  it("a refused letter is said at the address, and the form stays", async () => {
    refuse = { path: "/remind", status: 502, code: "MAIL_FAILED" }
    await show()
    await press(byId("row-remind"))
    await press(byId("write-go"))
    expect(byId("field-problem")!.textContent).toBe(words.refused.MAIL_FAILED)
  })

  it("a payment is the rest unless another sum is written, never more than is left, and can be taken back", async () => {
    await show()
    await press(byId("row-pay"))
    const sum = byId("pay-sum") as HTMLInputElement
    expect(sum.value).toBe("100,00")
    await type(sum, "150")
    await press(byId("pay-go"))
    expect(sent).toEqual([])
    expect(byId("field-problem")!.textContent).toContain("100,00")
    await type(sum, "40,5")
    await press(byId("pay-go"))
    expect(sent[0]).toMatchObject({ method: "POST", path: "/api/v1/invoices/b/payments", body: { amount: 40.5, paymentMethod: "bank_transfer", paymentDate: new Date().toLocaleDateString("en-CA") } })
    expect(said[0].text).toContain("59,50")
    await act(async () => said[0].action!.onClick())
    await settle()
    expect(sent[1]).toMatchObject({ method: "DELETE", path: "/api/v1/invoices/b/payments/p-1" })
  })

  it("«remind the late ones»: who has no e-mail is named and left out", async () => {
    await show()
    await press(byId("remind-late"))
    const boxes = [...container.querySelectorAll<HTMLInputElement>('[data-testid="pick-one"]')]
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([[true, false], [false, true]])
    expect(byId("pick-late")!.textContent).toContain(words.bulk.noEmail)
    await press(byId("pick-go"))
    expect(sent).toEqual([{ method: "POST", path: "/api/v1/invoices/remind", body: { invoiceIds: ["a"] } }])
  })

  it("a bar of the band opens exactly the invoices it counts; the address keeps it", async () => {
    await show()
    await press(byId("age-1"))
    expect(window.location.search).toBe("?age=1&currency=AZN")
    expect(asked.at(-1)).toBe("/api/v1/invoices/board?age=1&currency=AZN&take=20")
    expect(byId("board-file")!.getAttribute("href")).toMatch(/lang=az.*age=1.*currency=AZN/)
    await press(byId("group-draft"))
    expect(window.location.search).toBe("?group=draft")
  })

  it("a seller reads the list and is offered no button the server would refuse", async () => {
    session.data.user.role = "sales"
    await show()
    for (const id of ["row-remind", "row-pay", "row-send", "remind-late"]) expect(byId(id), id).toBeNull()
    expect(container.textContent).not.toContain(words.new)
    expect(byId("board-file")).toBeNull()
  })
})

describe("the other views", () => {
  it("«Müştərilər» shows who owes, with the invoices one press away", async () => {
    await show()
    await press(byId("view-customers"))
    expect(byId("customers")!.textContent).toContain("Ən köhnəsi 12 gün gecikib")
    expect(byId("customers")!.textContent).toContain("+994 50 555 01 22")
    await press(byId("customer-open"))
    expect(byId("customers")!.textContent).toContain("INV-a")
  })

  it("«Hər ay» says the sum with VAT, the next day, and stops by its switch", async () => {
    await show()
    await press(byId("view-monthly"))
    const line = byId("monthly-row")!
    expect(line.textContent).toContain("590,00\u00a0₼")
    expect(line.textContent).toContain("5 yanvar")
    await press(line.querySelector<HTMLElement>('[role="switch"]'))
    expect(sent).toEqual([{ method: "PUT", path: "/api/v1/recurring-invoices/r-1", body: { isActive: false } }])
  })

  it("a company without one invoice sees what it is and one button, not zeros", async () => {
    board = boardOf({ debts: [], empty: true, groups: [], counts: { late: 0, wait: 0, draft: 0, paid: 0, off: 0 }, toRemind: 0 })
    await show()
    expect(byId("first-invoice")!.textContent).toContain(words.first.title)
    expect(byId("first-new")!.getAttribute("href")).toBe("/invoices/create")
    expect(byId("board-search")).toBeNull()
  })
})
