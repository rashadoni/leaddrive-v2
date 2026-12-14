// @vitest-environment jsdom

import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

const who = vi.hoisted(() => ({ session: { data: { user: { id: "u-master", role: "manager", organizationId: "org-1" } }, status: "authenticated" } }))
const nav = vi.hoisted(() => ({ params: { id: "o-1" }, search: new URLSearchParams(), push: vi.fn(), replace: vi.fn() }))
vi.mock("next-auth/react", () => ({ useSession: () => who.session }))
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: nav.replace }
  return { useRouter: () => router, useParams: () => nav.params, useSearchParams: () => nav.search }
})
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const made = new Map<string, unknown>()
  return {
    useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!made.has(namespace)) made.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
      return made.get(namespace)
    },
  }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/hint", () => ({ Hint: ({ children }: { children: ReactElement }) => children }))

import BoardPage from "@/app/(dashboard)/manufacturing/orders/page"
import OrderPage from "@/app/(dashboard)/manufacturing/orders/[id]/page"
import MyWorkPage from "@/app/(dashboard)/manufacturing/my-work/page"
import SpecsPage from "@/app/(dashboard)/manufacturing/specs/page"
import ReportsPage from "@/app/(dashboard)/manufacturing/reports/page"
import { DealProductionTab } from "@/components/deals/deal-production-tab"

/**
 * The workshop's screens (docs/module-plans/manufacturing.md) on real React in jsdom with the real Azerbaijani
 * words; the server is stood in by `fetch` — its own rules are proved by manufacturing-postgres.test.ts.
 */
const TODAY = "2026-12-13"
const PEOPLE = [{ id: "u-master", name: "Elçin Məmmədov", mayManage: true }, { id: "u-worker", name: "Samir Əliyev", mayManage: false }]
const ROLE_OF = { manager: "u-master", viewer: "u-worker", sales: "u-seller" } as Record<string, string>
const as = (role: string) => { who.session = { data: { user: { id: ROLE_OF[role], role, organizationId: "org-1" } }, status: "authenticated" } }

const stage = (id: string, name: string, status: string, patch: Record<string, unknown> = {}) => ({
  id, name, plannedMinutes: 120, actualMinutes: status === "done" ? 150 : null, status, startedAt: null, finishedAt: null,
  assigneeId: "u-worker", assigneeName: "Samir Əliyev", canStart: false, canReopen: false, ...patch,
})
const material = (id: string, name: string, state: string, patch: Record<string, unknown> = {}) => ({
  id, name, productId: null, quantity: 4, needed: 4.4, unit: "m²", wastePct: 10, unitCost: 25, state, request: null, ...patch,
})
const order = (patch: Record<string, unknown> = {}) => ({
  id: "o-1", number: "İS-0007", name: "Palıd masa", quantity: 2, unit: null, status: "in_work", dueDate: "2026-12-20", daysLate: 0,
  customerName: "Dəniz Mebel MMC", deal: { id: "d-1", name: "Ofis mebeli" }, masterId: "u-master", masterName: "Elçin Məmmədov",
  specId: "s-1", specVersion: 2, note: "180 × 90 sm, küncləri yumru", drawing: null, problem: null, cancelReason: null, readyAt: null, deliveredAt: null,
  stages: [stage("st-1", "Kəsmə", "done", { canReopen: true }), stage("st-2", "Yığma", "waiting", { canStart: true }), stage("st-3", "Lak", "waiting")],
  materials: [material("m-1", "Palıd lövhə", "have"), material("m-2", "Lak", "buy", { wastePct: 0, quantity: 1.5, needed: 1.5, unit: "l" })],
  currentStageId: "st-2", next: { kind: "buy", count: 1 }, plannedMinutes: 360, actualMinutes: 150,
  cost: { currency: "AZN", hourlyRate: 12, plan: { materials: 220, unpriced: 0, minutes: 360, work: 72, total: 292 }, actualWork: 30, revenue: 900, profit: { amount: 608, pct: 68 } },
  ...patch,
})
const MAY = { manage: true, deliver: true, askPurchasing: true, openDeal: true, openRequest: true }

type Answer = { status?: number; body: unknown }
let answers: Record<string, (body: Record<string, unknown> | null) => Answer>
let sent: { method: string; path: string; body: Record<string, unknown> | null }[]
const good = (data: unknown): Answer => ({ body: { success: true, data } })
const refused = (code: string, status = 409): Answer => ({ status, body: { success: false, error: code, code } })

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  answers = { "GET /people": () => good({ people: PEOPLE }) }
  nav.search = new URLSearchParams()
  for (const mock of [nav.push, nav.replace, toast.success, toast.error]) mock.mockReset()
  as("manager")
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const path = url.replace("/api/v1/manufacturing", "")
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null
    if (method !== "GET") sent.push({ method, path, body })
    const answer = answers[`${method} ${path}`]?.(body) ?? { body: { success: true, data: [] } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const settle = async () => { for (let turn = 0; turn < 8; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const show = async (element: ReactElement) => { await act(async () => root.render(element)); await settle() }
const text = () => document.body.textContent ?? ""
const buttons = (scope: ParentNode = document.body) => [...scope.querySelectorAll("button")]
const button = (name: string, scope: ParentNode = document.body) => {
  const found = buttons(scope).find((node) => node.textContent?.trim() === name || node.getAttribute("aria-label") === name)
  if (!found) throw new Error(`no button «${name}» among: ${buttons(scope).map((node) => node.textContent).join(" | ")}`)
  return found
}
const press = async (name: string, scope?: ParentNode) => { await act(async () => button(name, scope).click()); await settle() }
/** Radix opens a tab on the pointer going down, not on the click. */
const openTab = async (name: string) => {
  const tab = [...container.querySelectorAll("[role=tab]")].find((node) => node.textContent?.trim() === name)!
  await act(async () => { tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })) })
  await settle()
}
const type = async (input: Element | null, value: string) => {
  if (!input) throw new Error("no field")
  const prototype = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}
const field = (id: string) => document.getElementById(id)

describe("the board", () => {
  const SPECS = [{ id: "s-1", name: "Palıd masa", productId: null, unit: null, version: 2, drawing: null, archived: false }]
  beforeEach(() => {
    answers["GET /specs"] = () => good({ specs: SPECS })
    answers["GET /orders"] = () => good({ today: TODAY, orders: [
      order({ id: "o-2", number: "İS-0008", name: "Şkaf", status: "planned", daysLate: 3, dueDate: "2026-12-10" }),
      order(),
      order({ id: "o-3", number: "İS-0005", name: "Rəf", status: "ready", currentStageId: null, next: { kind: "deliver" }, stages: [stage("x", "Kəsmə", "done")] }),
    ] })
  })

  it("puts every order in the column its stages say, with who works and what is missing", async () => {
    await show(createElement(BoardPage))
    const column = (status: string) => container.querySelector(`[data-testid=column-${status}]`)!.textContent!
    expect(column("planned")).toContain("Şkaf, 2 ədəd")
    expect(column("planned")).toContain("3 gün gecikir")
    expect(column("in_work")).toContain("Yığma · Samir Əliyev")
    expect(column("in_work")).toContain("1 material almaq lazımdır")
    expect(column("ready")).toContain("Təhvil verilməyi gözləyir")
    await press("Yalnız gecikənlər · 1")
    expect(column("planned")).toContain("Şkaf")
    expect(column("in_work")).not.toContain("Palıd masa")
  })

  it("a new order says at the field what is missing and opens the order it made", async () => {
    answers["POST /orders"] = () => ({ status: 201, body: { success: true, data: { id: "o-9", number: "İS-0009" } } })
    await show(createElement(BoardPage))
    await press("Yeni sifariş")
    // The only foreman is already chosen.
    expect((field("mfg-master") as HTMLSelectElement).value).toBe("u-master")
    await type(field("mfg-quantity"), "iki")
    await press("Sifariş yarat")
    expect(field("mfg-specId-problem")?.textContent).toBe("Məhsulu seçin")
    expect(field("mfg-quantity-problem")?.textContent).toBe("Miqdarı rəqəmlə yazın")
    expect(document.activeElement).toBe(field("mfg-specId"))
    expect(sent).toEqual([])
    await type(field("mfg-specId"), "s-1")
    await type(field("mfg-quantity"), "2,5")
    await type(field("mfg-dueDate"), "2026-12-30")
    await type(field("mfg-customer"), "Dəniz Mebel MMC")
    await press("Sifariş yarat")
    expect(sent).toEqual([{ method: "POST", path: "/orders", body: { specId: "s-1", quantity: 2.5, dueDate: "2026-12-30", masterId: "u-master", note: null, customerName: "Dəniz Mebel MMC" } }])
    expect(nav.push).toHaveBeenCalledWith("/manufacturing/orders/o-9")
  })

  it("a workshop with nothing written starts from its first product; who only reads is offered nothing", async () => {
    answers["GET /orders"] = () => good({ today: TODAY, orders: [] })
    answers["GET /specs"] = () => good({ specs: [] })
    await show(createElement(BoardPage))
    expect(text()).toContain("Əvvəlcə məhsulun nədən hazırlandığını yazın")
    await press("Məhsulun tərkibini yaz")
    expect(nav.push).toHaveBeenCalledWith("/manufacturing/specs?new=1")
    as("viewer")
    await show(createElement(BoardPage, { key: "viewer" }))
    expect(buttons().some((node) => /Yeni sifariş|tərkibini yaz/.test(node.textContent ?? ""))).toBe(false)
  })
})

describe("the order", () => {
  it("asks purchasing for what is missing, in one press from the top", async () => {
    answers["GET /orders/o-1"] = () => good({ order: order(), events: [], may: MAY, me: "u-master" })
    answers["POST /orders/o-1/actions"] = () => good({ request: { id: "r-1", number: "PR-0012" } })
    await show(createElement(OrderPage))
    const next = container.querySelector("[data-testid=next-step]")!
    expect(next.textContent).toContain("1 material çatmır")
    expect(next.textContent).toContain("Lak")
    await press("Təchizata sorğu göndər")
    expect(sent).toEqual([{ method: "POST", path: "/orders/o-1/actions", body: { action: "ask_materials" } }])
    expect(toast.success).toHaveBeenCalledWith("Sorğu PR-0012 təchizata göndərildi")
  })

  it("a stage that has a night in it asks how long the work took", async () => {
    const running = order({ materials: [], next: { kind: "running", stageId: "st-2" }, stages: [stage("st-1", "Kəsmə", "done"), stage("st-2", "Yığma", "running")] })
    answers["GET /orders/o-1"] = () => good({ order: running, events: [], may: MAY, me: "u-master" })
    answers["PATCH /orders/o-1/stages/st-2"] = (body) => (body?.minutes ? good({ status: "ready" }) : refused("MINUTES_REQUIRED"))
    await show(createElement(OrderPage))
    await press("Hazırdır", container.querySelector("[data-testid=next-step]")!)
    expect(text()).toContain("Bu iş nə qədər çəkdi?")
    expect(toast.error).not.toHaveBeenCalled()
    const ask = document.querySelector("[data-dialog-root]") ?? document.body
    await press("Hazırdır", ask.querySelector("form")!)
    expect(text()).toContain("İş vaxtını yazın")
    await type(field("mfg-hours"), "3")
    await type(field("mfg-minutes"), "30")
    await press("Hazırdır", document.querySelector("form")!)
    expect(sent.at(-1)).toEqual({ method: "PATCH", path: "/orders/o-1/stages/st-2", body: { action: "finish", minutes: 210 } })
  })

  it("shows the money only to whom the route sent it, and says what the profit is made of", async () => {
    answers["GET /orders/o-1"] = () => good({ order: order(), events: [], may: MAY, me: "u-master" })
    await show(createElement(OrderPage))
    await openTab("Maya dəyəri")
    expect(text()).toContain("608,00 AZN")
    expect(text()).toContain("292,00 AZN")
    answers["GET /orders/o-1"] = () => good({ order: order({ cost: null }), events: [], may: { ...MAY, manage: false }, me: "u-seller" })
    as("sales")
    await show(createElement(OrderPage, { key: "sales" }))
    expect([...container.querySelectorAll("[role=tab]")].map((tab) => tab.textContent)).not.toContain("Maya dəyəri")
    expect(text()).not.toContain("AZN")
  })

  it("is not cancelled without a reason", async () => {
    answers["GET /orders/o-1"] = () => good({ order: order(), events: [], may: MAY, me: "u-master" })
    await show(createElement(OrderPage))
    await press("Sifarişi ləğv et")
    await press("Sifarişi ləğv et", document.querySelector("form")!)
    expect(text()).toContain("Səbəbi yazın")
    expect(sent).toEqual([])
    await type(field("cancel-reason"), "Müştəri imtina etdi")
    await press("Sifarişi ləğv et", document.querySelector("form")!)
    expect(sent).toEqual([{ method: "POST", path: "/orders/o-1/actions", body: { action: "cancel", reason: "Müştəri imtina etdi" } }])
  })

  it("a worker presses only on their own stage", async () => {
    const work = order({ cost: null, materials: [], next: { kind: "start", stageId: "st-2", onTheWay: 0 }, stages: [stage("st-1", "Kəsmə", "done", { canReopen: true }), stage("st-2", "Yığma", "waiting", { canStart: true })] })
    const may = { manage: false, deliver: false, askPurchasing: false, openDeal: false, openRequest: false }
    as("viewer")
    answers["GET /orders/o-1"] = () => good({ order: work, events: [], may, me: "u-worker" })
    await show(createElement(OrderPage))
    expect(button("Başla")).toBeTruthy()
    expect(container.querySelector("[data-testid=stage-row] select")).toBeNull()
    expect(buttons().some((node) => /Ləğv|ləğv|Dəyiş|Geri al/.test(node.textContent ?? ""))).toBe(false)
    answers["GET /orders/o-1"] = () => good({ order: work, events: [], may, me: "someone-else" })
    await show(createElement(OrderPage, { key: "other" }))
    expect(buttons().some((node) => /Başla|başla/.test(node.textContent ?? ""))).toBe(false)
  })

  it("tells the history in words, a date moved included", async () => {
    answers["GET /orders/o-1"] = () => good({ order: order(), may: MAY, me: "u-master", events: [
      { id: "e-4", type: "something_new", at: "2026-12-13T10:00:00Z", by: null, data: null },
      { id: "e-3", type: "edited", at: "2026-12-12T10:00:00Z", by: "Elçin Məmmədov", data: { dueFrom: "2026-12-18", dueTo: "2026-12-20" } },
      { id: "e-2", type: "problem", at: "2026-12-11T10:00:00Z", by: "Samir Əliyev", data: { stage: "Yığma", problem: "unclear_size", note: "hündürlük?" } },
      { id: "e-1", type: "created", at: "2026-12-10T10:00:00Z", by: "Elçin Məmmədov", data: { version: 2 } },
    ] })
    await show(createElement(OrderPage))
    await openTab("Tarixçə")
    const rows = [...container.querySelectorAll("ol li")].map((row) => row.textContent)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain("18.12.2026")
    expect(rows[0]).toContain("20.12.2026")
    expect(rows[1]).toContain("Ölçü aydın deyil")
    expect(rows[1]).toContain("hündürlük?")
    expect(text()).not.toContain("history.")
  })
})

describe("the worker's phone", () => {
  const job = (patch: Record<string, unknown> = {}) => ({
    stageId: "st-2", stage: "Yığma", plannedMinutes: 120, running: false, canStart: true, waitsFor: null, problem: null,
    orderId: "o-1", number: "İS-0007", name: "Palıd masa", quantity: 2, unit: null, dueDate: "2026-12-20", daysLate: 0, note: "180 × 90 sm", drawing: null, ...patch,
  })

  it("starts, then finishes; a day-old start asks for the working time", async () => {
    as("viewer")
    let running = false
    answers["GET /my-work"] = () => good({ today: TODAY, jobs: [job({ running, canStart: !running }), job({ stageId: "st-9", stage: "Lak", canStart: false, waitsFor: "Yığma" })] })
    answers["PATCH /orders/o-1/stages/st-2"] = (body) => {
      if (body?.action === "start") { running = true; return good({ status: "in_work" }) }
      return body?.minutes ? good({ status: "in_work" }) : refused("MINUTES_REQUIRED")
    }
    await show(createElement(MyWorkPage))
    expect(text()).toContain("180 × 90 sm")
    expect(text()).toContain("Gözləyir: Yığma")
    await press("Başladım")
    expect(sent.at(-1)?.body).toEqual({ action: "start" })
    await press("Hazırdır")
    await type(field("mfg-hours"), "2")
    await press("Hazırdır", document.querySelector("form")!)
    expect(sent.at(-1)?.body).toEqual({ action: "finish", minutes: 120 })
  })

  it("says what stops the work, with a word if the worker wants", async () => {
    as("viewer")
    answers["GET /my-work"] = () => good({ today: TODAY, jobs: [job({ running: true, canStart: false })] })
    answers["PATCH /orders/o-1/stages/st-2"] = () => good({ status: "in_work" })
    await show(createElement(MyWorkPage))
    await press("Problem var")
    await type(field("note-st-2"), "lövhə əyilib")
    await press("Material çatmır")
    expect(sent).toEqual([{ method: "PATCH", path: "/orders/o-1/stages/st-2", body: { action: "problem", problem: "no_material", note: "lövhə əyilib" } }])
    expect(toast.success).toHaveBeenCalledWith("Usta xəbərdardır")
  })
})

describe("what a product is made of", () => {
  const SPEC = {
    id: "s-1", name: "Palıd masa", productId: null, unit: null, currency: "AZN", version: 2, archived: false, drawing: null,
    recipe: { materials: [{ name: "Palıd lövhə", productId: null, quantity: 2, unit: "m²", wastePct: 10, unitCost: 25 }], stages: [{ name: "Kəsmə", minutes: 60, assigneeId: "u-worker" }, { name: "Lak", minutes: 30, assigneeId: null }] },
    assignees: { "u-worker": "Samir Əliyev" },
    versions: [{ version: 2, reason: "Qalın üz", createdAt: "2026-12-01T09:00:00Z", by: "Elçin Məmmədov" }, { version: 1, reason: null, createdAt: "2026-11-01T09:00:00Z", by: null }],
  }
  beforeEach(() => {
    answers["GET /specs"] = () => good({ specs: [{ id: "s-1", name: "Palıd masa", productId: null, unit: null, version: 2, drawing: null, archived: false }] })
    answers["GET /specs/s-1"] = () => good({ spec: SPEC, hourlyRate: 12 })
    answers["GET /settings"] = () => good({ hourlyRate: 12, currency: "AZN", mayEdit: true })
    answers["GET /materials"] = () => good({ materials: [{ name: "Lak", unit: "l", unitCost: 14.5, currency: "AZN", productId: null }] })
  })

  it("counts one piece, and a new version wants its reason and readable numbers", async () => {
    answers["POST /specs/s-1/versions"] = () => good({ version: 3 })
    await show(createElement(SpecsPage))
    // 2 m² and 10 % of waste at 25 — 55; an hour and a half at 12 — 18.
    expect(text()).toContain("Bir ədədin maya dəyəri 73,00 AZN")
    await press("Yeni versiya")
    await press("Material əlavə et")
    const rows = () => [...container.querySelectorAll("[data-testid=material-edit]")]
    const added = rows()[1].querySelectorAll("input")
    await type(added[0], "Lak")
    expect(added[2].value).toBe("l")
    expect(added[4].value).toBe("14,5")
    await type(added[1], "çox")
    await press("Qüvvəyə mindir")
    expect(rows()[1].textContent).toContain("Rəqəm yazın")
    expect(field("spec-reason-problem")?.textContent).toContain("Səbəbi yazın")
    expect(sent).toEqual([])
    await type(added[1], "0,5")
    await type(field("spec-reason"), "Lak əlavə olundu")
    await press("Qüvvəyə mindir")
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toEqual({ basedOn: 2, reason: "Lak əlavə olundu", recipe: {
      materials: [{ name: "Palıd lövhə", productId: null, quantity: 2, unit: "m²", wastePct: 10, unitCost: 25 }, { name: "Lak", productId: null, quantity: 0.5, unit: "l", wastePct: 0, unitCost: 14.5 }],
      stages: [{ name: "Kəsmə", minutes: 60, assigneeId: "u-worker" }, { name: "Lak", minutes: 30, assigneeId: null }],
    } })
  })

  it("counts the piece again as soon as the hour has a price", async () => {
    let rate: number | null = null
    answers["GET /settings"] = () => good({ hourlyRate: rate, currency: "AZN", mayEdit: true })
    answers["GET /specs/s-1"] = () => good({ spec: SPEC, hourlyRate: rate })
    answers["PUT /settings"] = (body) => { rate = body?.hourlyRate as number; return good({ hourlyRate: rate, currency: "AZN", mayEdit: true }) }
    await show(createElement(SpecsPage))
    expect(text()).not.toContain("Bir ədədin maya dəyəri")
    await press("Bir saat iş: yazılmayıb")
    await type(container.ownerDocument.querySelector<HTMLInputElement>("[role=dialog] input"), "12")
    await press("Yadda saxla")
    expect(text()).toContain("Bir ədədin maya dəyəri 73,00 AZN")
  })

  it("the very first product is written without an empty «not found» beside it", async () => {
    answers["GET /specs"] = () => good({ specs: [] })
    nav.search = new URLSearchParams("new=1")
    await show(createElement(SpecsPage))
    expect(container.querySelector("[data-testid=spec-editor]")).not.toBeNull()
    expect([...container.querySelectorAll("div.hidden")].some((node) => node.textContent?.includes("Belə məhsul tapılmadı"))).toBe(true)
  })

  it("asks before throwing away what is typed", async () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal("confirm", confirm)
    await show(createElement(SpecsPage))
    await press("Yeni versiya")
    await type(field("spec-reason"), "yarımçıq")
    await press("Ləğv et")
    expect(confirm).toHaveBeenCalled()
    expect(container.querySelector("[data-testid=spec-editor]")).not.toBeNull()
  })

  it("a worker sees the recipe without a single price and without a button to change it", async () => {
    as("viewer")
    answers["GET /specs/s-1"] = () => good({ spec: { ...SPEC, recipe: { ...SPEC.recipe, materials: [{ ...SPEC.recipe.materials[0], unitCost: null }] } }, hourlyRate: null })
    await show(createElement(SpecsPage))
    expect(text()).toContain("Palıd lövhə")
    expect(text()).not.toContain("AZN")
    expect(buttons().some((node) => /Yeni|Arxivə|əlavə/.test(node.textContent ?? ""))).toBe(false)
  })
})

describe("the deal", () => {
  it("sends its line to production in place, for what is not in work yet", async () => {
    answers["GET /deals/d-1"] = () => good({
      today: TODAY, mayCreate: true, specs: [{ id: "s-1", name: "Palıd masa" }],
      lines: [{ id: "l-1", name: "Palıd masa", quantity: 5, unit: null, specId: "s-1" }, { id: "l-2", name: "Çatdırılma", quantity: 1, unit: null, specId: null }],
      orders: [
        { id: "o-1", number: "İS-0007", name: "Palıd masa", quantity: 2, unit: null, status: "in_work", dueDate: "2026-12-10", daysLate: 3, dealLineItemId: "l-1", stopped: false, stage: "Yığma", done: 1, stages: 3 },
        { id: "o-0", number: "İS-0002", name: "Rəf", quantity: 1, unit: null, status: "delivered", dueDate: "2026-11-10", daysLate: 0, dealLineItemId: "gone", stopped: false, stage: null, done: 1, stages: 1 },
      ],
    })
    answers["POST /orders"] = () => good({ id: "o-9", number: "İS-0009" })
    await show(createElement(DealProductionTab, { dealId: "d-1" }))
    expect(text()).toContain("İndi: Yığma · 1 / 3")
    expect(text()).toContain("Bu sövdələşmənin digər sifarişləri")
    await press("Daha bir sifariş")
    expect((field("mfg-specId") as HTMLSelectElement).value).toBe("s-1")
    expect((field("mfg-quantity") as HTMLInputElement).value).toBe("3")
    await type(field("mfg-dueDate"), "2026-12-30")
    await press("Sifariş yarat")
    expect(sent[0].body).toMatchObject({ specId: "s-1", quantity: 3, dealId: "d-1", dealLineItemId: "l-1" })
  })
})

describe("the report", () => {
  it("reads on time, the stages and the profit, and offers the file", async () => {
    answers["GET /reports"] = () => good({
      period: { from: "2026-12-01", to: "2026-12-31" }, capped: false,
      totals: { orders: 2, judged: 2, onTime: 1, lateNow: 1 }, money: [{ currency: "AZN", profit: 608, orders: 1 }],
      stages: [{ name: "Kəsmə", count: 2, planned: 240, actual: 300 }],
      orders: [{ id: "o-1", number: "İS-0007", name: "Palıd masa", quantity: 2, unit: null, status: "in_work", dueDate: "2026-12-10", late: 3, customerName: "Dəniz Mebel MMC", readyDay: null, plannedMinutes: 360, actualMinutes: 150, currency: "AZN", revenue: 900, cost: 292, profit: 608 }],
    })
    await show(createElement(ReportsPage))
    expect(text()).toContain("50 %")
    expect(text()).toContain("2 sifarişdən 1")
    expect(text()).toContain("5 saat")
    const file = [...container.querySelectorAll("a")].find((link) => link.textContent?.includes("Excel-ə çıxar"))
    expect(file?.getAttribute("href")).toBe("/api/v1/manufacturing/reports/export?from=2026-12-01&to=2026-12-31&lang=az")
  })
})
