// @vitest-environment jsdom
// The «Finance» panel (owner 2026-12-21: «панель сделай как все модули… список длинный — что будет?»): three figures,
// what waits — short however much of it there is — and the sections as tiles. The server's side is
// finance-panel-postgres.test.ts.
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { AttentionGroup, AttentionRow, FinancePanel as PanelData } from "@/lib/finance/panel-types"

const state = vi.hoisted(() => ({ role: "manager" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  const made = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!made.has(namespace)) made.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
      return made.get(namespace)
    },
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }))
const toasts = vi.hoisted(() => ({ said: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => toasts.said.push(text), error: (text: string) => toasts.said.push(text), message: () => {} } }))

import { FinancePanel } from "@/components/finance/finance-panel"

const rows = (kind: AttentionGroup["kind"], shown: number): AttentionRow[] => Array.from({ length: shown }, (_, i): AttentionRow =>
  kind === "late" ? { kind, id: `i${i}`, number: `INV-${i}`, name: `Müştəri ${i}`, amount: 1840 + i, currency: "AZN", days: 21 - i }
    : kind === "pay" ? { kind, id: `b${i}`, number: `${420 + i}`, name: `Satıcı ${i}`, amount: 960, currency: "AZN", due: "2026-11-12", days: i === 0 ? -1 : i }
      : kind === "vat" ? { kind, id: `q${i}`, month: "2026-10", days: 10, question: { kind: "awaiting", id: `q${i}`, serial: "MT1", name: `Qaimə ${i}`, vat: 18000 } }
        : { kind, id: `l${i}`, name: `Bank ${i}`, purpose: "Ödəniş", amount: 730, currency: "AZN", direction: "in", sure: i > 1 })
const group = (kind: AttentionGroup["kind"], count: number, sure: string[] = []): AttentionGroup => ({ kind, count, sure, rows: rows(kind, Math.min(count, 6)) })

function panel(over: Partial<PanelData> = {}): PanelData {
  return {
    today: "2026-11-10", currency: "AZN", currencies: ["AZN"],
    cash: { amount: 48210.5, on: "2026-11-06", unknown: 0 },
    receivables: { total: 86300, overdueTotal: 12480, overdueCount: 6 },
    payables: { total: 23950, overdueTotal: 0, overdueCount: 0, dueSoon: 5 },
    attention: [group("late", 6), group("pay", 5), group("vat", 12, ["q0", "q1"]), group("bank", 214, ["l2", "l3", "l4"])],
    tiles: {
      bank: { waiting: 214, accounts: 2 }, payments: { thisMonth: 46 }, funds: { count: 3, total: 12400 }, eqaime: { count: 23, readAt: "2026-11-10T05:40:00.000Z" },
      pay: { toAgree: 2, monthly: 3 }, recurring: { count: 4 }, vat: { month: "2026-10", sum: 269397, state: "questions", questions: 12, due: "2026-11-20", setUp: true },
    },
    ...over,
  }
}

let data: PanelData
let sent: { url: string; body: unknown }[] = []
let container: HTMLDivElement
let root: Root
const opened = vi.fn()
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0)) })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  state.role = "manager"; sent = []; toasts.said = []; opened.mockClear()
  data = panel()
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return json({ data })
    sent.push({ url: String(input), body: JSON.parse(String(init!.body)) })
    return json({ data: { done: 3, skipped: [] } })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

async function show() {
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(FinancePanel, { onOpen: opened }))) })
  await settle()
}
const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\u00a0/g, " ") ?? ""
const all = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const button = (label: string) => {
  const found = [...container.querySelectorAll("button")].find((b) => b.textContent?.replace(/\u00a0/g, " ").trim() === label)
  if (!found) throw new Error(`no button «${label}» among: ${[...container.querySelectorAll("button")].map((b) => b.textContent).join(" | ")}`)
  return found
}
const press = async (element: HTMLElement) => { await act(async () => element.click()); await settle() }

describe("the «Finance» panel", () => {
  it("opens with the three figures", async () => {
    await show()
    const figures = text("panel-figures")
    for (const part of ["48 210,50 ₼", "06.11.2026", "86 300,00 ₼", "ondan 12 480,00 ₼ gecikib", "23 950,00 ₼", "üstəgəl ƏDV 2 693,97 ₼"]) expect(figures).toContain(part)
    expect(container.textContent).not.toMatch(/finance\.panel|undefined|NaN/)
  })

  it("shows three rows of 237 things waiting — one of each most urgent kind — and says how many more there are", async () => {
    await show()
    expect(text("panel-attention")).toContain("Diqqət tələb edir: 237")
    expect(all("panel-row").map((row) => row.textContent!.slice(0, 12))).toEqual(["Müştəri 0 · ", "Satıcı 0 · h", "Qaimə 0 qaim"])
    expect(button("Daha 234 iş — növlər üzrə göstər")).toBeTruthy()
  })

  it("unfolds by kind: three rows a kind, a count, and the rest sent to its section", async () => {
    await show()
    await press(button("Daha 234 iş — növlər üzrə göstər"))
    expect(all("panel-row")).toHaveLength(12)
    expect(text("panel-group-bank")).toContain("Bank sətirləri · 214")
    await press(button("Qalan 211 — bölmədə aç →"))
    expect(opened).toHaveBeenCalledWith("bank")
    await press(button("Yığ"))
    expect(all("panel-row")).toHaveLength(3)
  })

  it("a kind chosen alone shows its six most urgent, never the two hundred", async () => {
    await show()
    await press(button("Bank sətirləri 214"))
    expect(all("panel-row")).toHaveLength(6)
    expect(button("Qalan 208 — bölmədə aç →")).toBeTruthy()
  })

  it("confirms at one press the bank lines the CRM is sure of — only for one who may write", async () => {
    await show()
    await press(button("Bank sətirləri 214"))
    await press(button("CRM əmin olduğu 3 sətri təsdiqlə"))
    expect(sent).toEqual([{ url: "/api/finance/bank/lines/sure", body: { lineIds: ["l2", "l3", "l4"] } }])
    expect(toasts.said).toEqual(["3 sətir təsdiqləndi, ödənişlər yazıldı"])
    await act(async () => root.unmount()); root = createRoot(container)
    state.role = "viewer"
    await show()
    await press(button("Bank sətirləri 214"))
    expect([...container.querySelectorAll("button")].some((b) => b.textContent?.includes("təsdiqlə"))).toBe(false)
  })

  it("a row leads to where it is settled", async () => {
    await show()
    expect(all("panel-row")[0].querySelector("a")!.getAttribute("href")).toBe("/invoices/i0")
    await press(all("panel-row")[2].querySelector("button")!)
    expect(opened).toHaveBeenCalledWith("vat")
  })

  it("is calm when nothing waits", async () => {
    data = panel({ attention: [] })
    await show()
    expect(text("panel-calm")).toContain("Bu gün sizdən heç nə gözlənilmir")
    expect(container.querySelector('[data-testid="panel-attention"]')).toBeNull()
  })

  it("lays the sections out as tiles with what is in them now", async () => {
    await show()
    expect(all("panel-wall")[0].querySelectorAll("h2")).toHaveLength(5)
    expect(text("panel-tile-bank")).toContain("214 sətir gözləyir")
    expect(text("panel-tile-vat")).toContain("12 sual · 10 gün qalıb")
    expect(text("panel-tile-receivables")).toContain("6 hesab gecikib")
    expect(text("panel-tile-payables")).toContain("2 razılıq gözləyir")
    expect(text("panel-tile-monthly")).toContain("3 ödəniş")
    expect(["payables", "monthly"].map((id) => container.querySelector(`[data-testid="panel-tile-${id}"]`)!.getAttribute("href"))).toEqual(["/finance/pay", "/finance/pay?view=monthly"])
    await press(container.querySelector<HTMLElement>('[data-testid="panel-tile-overview"]')!)
    expect(opened).toHaveBeenLastCalledWith("overview")
    expect(container.querySelector('[data-testid="panel-tile-recurring"]')!.getAttribute("href")).toBe("/invoices/recurring")
  })

  it("has no «ƏDV» tile for a company the tab is not on for", async () => {
    data = panel({ tiles: { ...panel().tiles, vat: null } })
    await show()
    expect(container.querySelector('[data-testid="panel-tile-vat"]')).toBeNull()
    expect(text("panel-figures")).toContain("gecikən yoxdur")
  })
})
