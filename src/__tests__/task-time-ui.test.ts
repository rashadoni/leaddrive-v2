// @vitest-environment jsdom
/**
 * Hours on tasks on the screen (owner, 2026-12-13), in Azerbaijani against a
 * fake API: the amount typed is spelled out before it is saved, a cell of
 * «Vaxtım» writes, corrects and removes one entry, a timer forgotten for a
 * night asks how long it really was, and the report opens its rows, changes
 * its axis and says when it is closed.
 */
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const cache = new Map<string, unknown>()
  return {
    useTranslations: (namespace?: string) => {
      const key = namespace ?? ""
      if (!cache.has(key)) cache.set(key, actual.createTranslator({ locale: "az", messages: az, namespace: namespace as never, onError: (error) => { throw error } }))
      return cache.get(key)
    },
    useLocale: () => "az",
  }
})
vi.mock("@/components/tasks/task-panel/task-panel", () => ({ TaskPanel: ({ taskId }: { taskId: string }) => createElement("div", { "data-testid": "task-panel" }, taskId) }))

import { MyTimeWeek } from "@/components/tasks/time/my-time-week"
import { RunningTimer } from "@/components/tasks/time/running-timer"
import { TaskTimeEntries } from "@/components/tasks/time/task-time-entries"
import TimeReportPage from "@/app/(dashboard)/boards/time/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const WEEK = {
  today: "2026-12-16", from: "2026-12-14", to: "2026-12-20", previousMinutes: 630, running: null,
  entries: [
    { id: "e1", taskId: "site", day: "2026-12-14", minutes: 90, note: "ikinci variant", source: "manual" },
    { id: "e2", taskId: "site", day: "2026-12-15", minutes: 60, note: null, source: "manual" },
    { id: "e3", taskId: "site", day: "2026-12-15", minutes: 30, note: null, source: "timer" },
  ],
  tasks: [{ id: "site", title: "Sayt dizaynı", board: { name: "Vebsayt", color: "#123456" }, overMinutes: 45 }],
}
const row = (key: string | null, label: string | null, minutes: number, tasks: number, overCount = 0) =>
  ({ key, label, color: null, minutes, taskCount: tasks, overCount, tasks: Array.from({ length: tasks }, (_, i) => ({ id: `t${i}`, minutes: 10 })) })
const REPORT = {
  period: { from: "2026-12-01", to: "2026-12-16" }, today: "2026-12-16", groupBy: "person", board: null, mayGroupByClient: true,
  totals: { minutes: 1530, tasks: 8, over: { tasks: 1, minutes: 45 }, people: { wrote: 2, all: 3, silent: ["Nicat Əliyev"] } },
  rows: [row("a", "Aysel Məmmədova", 900, 8, 1), row(null, null, 630, 2)],
  side: { by: "board", rows: [row("b", "Vebsayt", 1530, 8)] },
  days: ["10", "11", "12", "13", "14", "15", "16"].map((day, i) => ({ day: `2026-12-${day}`, minutes: i * 30 })),
  tasks: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`t${i}`, { title: `Tapşırıq ${i}`, taskKey: null, board: "Vebsayt", estimateMinutes: i === 0 ? 120 : null, overMinutes: i === 0 ? 45 : 0 }])),
}

let container: HTMLDivElement
let root: Root
let calls: string[]
let answer: (url: string, method: string) => { status?: number; body: unknown }
beforeEach(() => {
  calls = []
  window.history.replaceState(null, "", "/boards/time")
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    calls.push(`${method} ${url} ${typeof init?.body === "string" ? init.body : ""}`.trim())
    const { status = 200, body } = answer(url, method)
    return new Response(JSON.stringify(body), { status })
  }))
})
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers() })

const flush = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })
const show = async (element: ReactElement) => { await act(async () => { root.render(element) }); await flush() }
const at = <T extends HTMLElement = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click() }); await flush() }
const type = async (el: HTMLInputElement | null, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value)
    el!.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const enter = async (el: HTMLInputElement | null) => { await act(async () => { el!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) }); await flush() }
const writes = () => calls.filter((call) => !call.startsWith("GET"))

describe("«Vaxtım»", () => {
  const opened: string[] = []
  const open = async () => {
    opened.length = 0
    answer = () => ({ body: { success: true, data: WEEK } })
    await show(createElement(MyTimeWeek, { openTasks: [{ id: "ads", label: "Reklam mətni — Vebsayt" }], onOpenTask: (id: string) => { opened.push(id) } }))
  }
  const cell = (day: string) => container.querySelector<HTMLElement>(`[data-testid="time-week-cell"][data-day="${day}"]`)

  it("writes an empty cell, corrects a written one, and 0 removes it; a day ahead has no cell", async () => {
    await open()
    expect(at("time-week-total")!.textContent).toBe("3:00")
    expect(cell("2026-12-17")).toBeNull()
    await click(cell("2026-12-16"))
    await type(at<HTMLInputElement>("time-week-input"), "1,5")
    await enter(at<HTMLInputElement>("time-week-input"))
    await click(cell("2026-12-14"))
    expect(at<HTMLInputElement>("time-week-input")!.value).toBe("1:30")
    await type(at<HTMLInputElement>("time-week-input"), "2:15")
    await enter(at<HTMLInputElement>("time-week-input"))
    await click(cell("2026-12-14"))
    await type(at<HTMLInputElement>("time-week-input"), "0")
    await enter(at<HTMLInputElement>("time-week-input"))
    expect(writes()).toEqual([
      'POST /api/v1/tasks/site/time {"action":"log","minutes":90,"day":"2026-12-16"}',
      'PATCH /api/v1/tasks/site/time {"entryId":"e1","minutes":135}',
      "DELETE /api/v1/tasks/site/time?entryId=e1",
    ])
  })

  it("a cell left as it was writes nothing, nonsense says so, and a day of two entries opens the task", async () => {
    await open()
    await click(cell("2026-12-14"))
    await enter(at<HTMLInputElement>("time-week-input"))
    await click(cell("2026-12-16"))
    await type(at<HTMLInputElement>("time-week-input"), "abc")
    await enter(at<HTMLInputElement>("time-week-input"))
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("1:30")
    await click(cell("2026-12-15"))
    expect(opened).toEqual(["site"])
    expect(writes()).toEqual([])
  })

  it("time is written for a task that is not in the week yet, and the amount is spelled out first", async () => {
    await open()
    await click(at("time-week-add"))
    const form = at("time-week-grid")!.parentElement!
    const find = <T extends HTMLElement>(id: string) => form.querySelector<T>(`[data-testid="${id}"]`)!
    await type(find<HTMLInputElement>("log-time-amount"), "90")
    expect(find("log-time-hint").textContent).toBe("= 1 s 30 dəq")
    await click(find("log-time-save"))
    expect(writes()).toEqual([])
    expect(form.textContent).toContain("Tapşırığı seçin")
    const select = find<HTMLSelectElement>("log-time-task")
    await act(async () => { select.value = "ads"; select.dispatchEvent(new Event("change", { bubbles: true })) })
    await click(find("log-time-save"))
    expect(writes()).toEqual(['POST /api/v1/tasks/ads/time {"action":"log","minutes":90,"day":"2026-12-16","note":""}'])
  })
})

describe("the strip with the running timer", () => {
  const start = async (hours: number) => {
    const startedAt = new Date(Date.now() - hours * 3_600_000).toISOString()
    answer = (_url, method) => ({ body: { success: true, data: { running: method === "GET" ? { id: "r1", startedAt, task: { id: "site", title: "Sayt dizaynı" } } : null } } })
    await show(createElement(RunningTimer, {}))
  }
  it("stops an ordinary timer in one press and leaves", async () => {
    await start(1.5)
    expect(at("running-timer-clock")!.textContent).toMatch(/^01:30:0\d$/)
    expect(at("running-timer-forgotten")).toBeNull()
    await click(at("running-timer-stop"))
    expect(writes()).toEqual(['POST /api/v1/tasks/time/running {"action":"stop","entryId":"r1"}'])
  })
  it("a timer left on overnight is not written down until the person says how long it was", async () => {
    await start(14)
    expect((at("running-timer-stop") as HTMLButtonElement).disabled).toBe(true)
    await type(at("running-timer-forgotten")!.querySelector("input"), "2:30")
    await click(at("running-timer-stop"))
    expect(writes()).toEqual(['POST /api/v1/tasks/time/running {"action":"stop","entryId":"r1","minutes":150}'])
  })
})

it("the card offers «Düzəlt» and «Sil» only on entries one may change, and asks before removing", async () => {
  const removed: string[] = []
  const entry = (id: string, mayEdit: boolean) => ({ id, source: "manual", startedAt: "2026-12-14T08:00:00Z", endedAt: "2026-12-14T09:30:00Z", minutes: 90, note: null, day: "2026-12-14", mayEdit, user: { id, name: `İşçi ${id}` } })
  await show(createElement(TaskTimeEntries, { entries: [entry("1", true), entry("2", false)], totalMinutes: 180, today: "2026-12-16", onEdit: async () => null, onRemove: async (id: string) => { removed.push(id) } }))
  expect(container.querySelectorAll('[data-testid="task-time-entry"]')).toHaveLength(2)
  expect(container.querySelectorAll('[data-testid="time-entry-edit"]')).toHaveLength(1)
  expect(container.textContent).toContain("14 dekabr, bazar ertəsi")
  await click(at("time-entry-remove"))
  expect(removed).toEqual([])
  await click(at("time-entry-remove-yes"))
  expect(removed).toEqual(["1"])
})

describe("«Vaxt hesabatı»", () => {
  it("opens a row into its tasks, changes the axis in the address, and the file follows the screen", async () => {
    answer = () => ({ body: { success: true, data: REPORT } })
    await show(createElement(TimeReportPage))
    expect(at("time-total")!.textContent).toBe("25 s 30 dəq")
    expect(container.textContent).toContain("Nicat Əliyev")
    expect(container.textContent).toContain("Silinmiş istifadəçi")
    await click(container.querySelector('[data-testid="time-row"][data-key="a"] button'))
    expect(at("time-row-tasks")!.querySelectorAll("li")).toHaveLength(6)
    await click(at("time-row-more"))
    expect(at("time-row-tasks")!.textContent).toContain("Tapşırıq 7")
    expect(at("time-row-tasks")!.textContent).toContain("+45 dəq")
    await click(at("time-group-board"))
    expect(calls.at(-1)).toBe("GET /api/v1/tasks/time/report?period=month&groupBy=board")
    expect(window.location.search).toContain("groupBy=board")
    expect(at("time-export")!.getAttribute("href")).toBe("/api/v1/tasks/time/report/export?period=month&groupBy=board&lang=az")
  })
  it("says in words that the report is closed", async () => {
    answer = () => ({ status: 403, body: { error: "Not available", code: "REPORTS_CLOSED" } })
    await show(createElement(TimeReportPage))
    expect(at("time-problem")!.textContent).toContain("Bu hesabat sizə açıq deyil.")
    expect(at("time-export")).toBeNull()
  })
})
