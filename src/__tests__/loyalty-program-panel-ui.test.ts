// @vitest-environment jsdom

/**
 * «Как идёт программа» as an owner reads it (owner 2026-12-06, mockup «Панель лояльности» — «Давай»). The real panel in
 * the real Russian catalogue, the server stood in at `fetch` with the summary's own shape
 * (src/lib/loyalty/program-summary.ts decides every number; the route is checked on a real Postgres in
 * loyalty-till-postgres.test.ts).
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ProgramPanel } from "@/components/loyalty/program-panel"
import ru from "../../messages/ru.json"

const EMPTY = {
  days: 30,
  members: { total: 0, joined: 0, joinedThemselves: 0 },
  came: { now: 0, returning: 0, before: 0 },
  sales: { now: [], before: [], since: null },
  rewards: { now: 0, pointsSpent: 0, before: 0, withoutCode: 0 },
  todo: { canClaim: null, away: 0, waiting: 0 },
  chart: Array.from({ length: 5 }, (_, index) => ({ from: new Date(Date.UTC(2026, 10, 1 + index * 7)).toISOString(), days: 7, firstTime: 0, returning: 0 })),
  best: [],
  busyCards: [],
  events: [],
}

const BUSY = {
  ...EMPTY,
  members: { total: 128, joined: 9, joinedThemselves: 4 },
  came: { now: 41, returning: 23, before: 35 },
  sales: { now: [{ currency: "AZN", amount: 1240.5, purchases: 62 }], before: [{ currency: "AZN", amount: 980, purchases: 50 }], since: "2026-12-06T08:00:00Z" },
  rewards: { now: 7, pointsSpent: 700, before: 5, withoutCode: 1 },
  todo: { canClaim: { count: 12, reward: { name: "Бесплатный кофе", cost: 100 } }, away: 23, waiting: 2 },
  best: [{ contactId: "ct-1", accountId: "acc-1", name: "Aynur Məmmədova", tier: "silver", visits: 14, spent: { currency: "AZN", amount: 312, purchases: 0 } }],
  busyCards: [{ contactId: "ct-9", accountId: "acc-9", name: "Kamran K.", credits: 9, by: ["Kamran"] }],
  events: [
    { at: new Date(Date.now() - 5 * 60_000).toISOString(), kind: "purchase", member: { contactId: "ct-1", accountId: "acc-1", name: "Aynur Məmmədova" }, points: 12, amount: { value: 12, currency: "AZN" }, reward: null, confirmation: null, reason: null, by: "Leyla" },
    { at: new Date(Date.now() - 40 * 60_000).toISOString(), kind: "reward", member: { contactId: "ct-2", accountId: "acc-2", name: "Tural Əliyev" }, points: -100, amount: null, reward: "Бесплатный кофе", confirmation: "code", reason: null, by: "Leyla" },
    { at: new Date(Date.now() - 90 * 60_000).toISOString(), kind: "joined", member: { contactId: "ct-3", accountId: "acc-3", name: "Səbinə Rzayeva" }, points: 0, amount: null, reward: null, confirmation: null, reason: null, by: null },
    { at: new Date(Date.now() - 6 * 60_000).toISOString(), kind: "till_points", member: { contactId: "ct-1", accountId: "acc-1", name: "Aynur Məmmədova" }, points: -300, amount: null, reward: null, confirmation: null, reason: null, by: "Leyla" },
    { at: new Date(Date.now() - 7 * 60_000).toISOString(), kind: "till_cancel", member: { contactId: "ct-5", accountId: "acc-5", name: "Orxan Bağırov" }, points: -41, amount: null, reward: null, confirmation: null, reason: null, by: "Leyla" },
    { at: new Date(Date.now() - 26 * 3_600_000).toISOString(), kind: "credit_by_hand", member: { contactId: "ct-4", accountId: "acc-4", name: "Elvin Quliyev" }, points: 200, amount: null, reward: null, confirmation: null, reason: "ошибка кассы", by: "Rəşad" },
  ],
}

describe("«Как идёт программа»", () => {
  let container: HTMLDivElement
  let root: Root
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  const settle = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })
  const text = () => container.textContent ?? ""
  const byTest = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
  /** What a person reads: the browser's thin spaces between thousands are spaces. */
  const words = (id: string) => (byTest(id)?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ")
  async function render(body: unknown) {
    fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: body }) }))
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru, children: createElement(ProgramPanel) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }

  it("says in one sentence who came and who came back, and the four numbers", async () => {
    await render(BUSY)
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/loyalty-overview/summary?days=30")
    expect(byTest("loyalty-panel-sentence")?.textContent).toBe("За 30 дней с картой пришли 41 клиент, из них 23 — повторно. Вы выдали 7 наград.")
    expect(byTest("loyalty-tile-members")?.textContent).toContain("128")
    expect(byTest("loyalty-tile-members")?.textContent).toContain("+9 новых за период · 4 сами по QR")
    expect(byTest("loyalty-tile-came")?.textContent).toContain("за прошлый период — 35")
    expect(words("loyalty-tile-sales")).toContain("1 240,50 ₼")
    expect(words("loyalty-tile-sales")).toContain("средний чек 20,01 ₼")
    expect(byTest("loyalty-tile-rewards")?.textContent).toContain("списано 700 баллов")
  })

  it("what to do now, what deserves a look, the best customers and the events — in words", async () => {
    await render(BUSY)
    const todo = byTest("loyalty-panel-todo")!.textContent!
    expect(todo).toContain("2 награды из кабинета клиентов ждут выдачи на кассе")
    expect(todo).toContain("12 клиентов накопили на «Бесплатный кофе» — предложите на кассе.")
    expect(todo).toContain("23 клиента не приходили больше 30 дней.")
    expect(byTest("loyalty-panel-todo")!.querySelector('a[href="/loyalty/pos"]')?.textContent).toBe("Открыть кассу")

    const check = byTest("loyalty-panel-check")!.textContent!
    expect(check).toContain("Карте «Kamran K.» за сутки начислили баллы 9 раз (Kamran).")
    expect(check).toContain("1 награда выдана без кода клиента")
    expect(byTest("loyalty-panel-check")!.querySelector('a[href="/loyalty/accounts/acc-9"]')).toBeTruthy()

    expect(byTest("loyalty-panel-best")!.textContent).toContain("Aynur Məmmədova")
    // The account stores the tier's key: the panel names it, as the «Points in detail» tab does (found filming, 2026-12-07).
    expect(byTest("loyalty-panel-best")!.textContent).toContain("Серебро")
    expect(byTest("loyalty-panel-best")!.textContent).not.toContain("silver")
    expect(byTest("loyalty-panel-best")!.textContent).toContain("312,00 ₼")

    const events = byTest("loyalty-panel-events")!.textContent!
    expect(events).toContain("5 минут назад")
    expect(events).toContain("Покупка на 12,00 ₼, +12 баллов")
    expect(events).toContain("«Бесплатный кофе», −100 балловкод клиента")
    expect(events).toContain("Получил карту сам по QRсам клиент")
    expect(events).toContain("Баллы начислены вручную, +200. Причина: «ошибка кассы»Rəşad")
    // The till's own movements are said as what they are — not «taken off by hand» with the server's English reason
    // in quotes (found filming the loyalty guides, 2026-12-07).
    expect(events).toContain("Оплата баллами на кассе, −300 баллов")
    expect(events).toContain("Покупка отменена, начисленные −41 баллов сняты")
    expect(events).not.toContain("вручную, −")
    expect(events).not.toContain("Paid with points")
  })

  it("an empty program: one honest sentence, nothing to check, sales start with the first purchase", async () => {
    await render(EMPTY)
    expect(byTest("loyalty-panel-sentence")?.textContent).toContain("За 30 дней с картой ещё никто не приходил.")
    expect(byTest("loyalty-tile-sales")?.textContent).toContain("Начнёт считаться с первой покупки на кассе")
    expect(byTest("loyalty-panel-todo")?.textContent).toContain("Сейчас ничего не ждёт.")
    expect(byTest("loyalty-panel-check")).toBeNull()
  })

  it("the period switch asks for that period", async () => {
    await render(EMPTY)
    const week = [...container.querySelectorAll("button")].find((node) => node.textContent === "7 дней")!
    await act(async () => { week.click() })
    await settle()
    expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/v1/loyalty-overview/summary?days=7")
  })
})
