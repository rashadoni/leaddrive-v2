// @vitest-environment jsdom
/**
 * The tasks ticked in a board's list go to another board together (Nazrin,
 * Zeytun, 2026-12-01: «bu 4 task dekabra aiddir… Bordioda move edirdin hansı
 * lövhəyə istəyirsənsə»). Rendered with the real Azerbaijani copy: the bar
 * names how many are ticked, the board picker moves each through its own
 * PATCH, and what could not be moved is counted, not hidden.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  return {
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }),
    useLocale: () => "az",
  }
})

import { TaskSelectionBar } from "@/components/boards/task-selection-bar"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const DIVISIONS = [
  { id: "cs", name: "Cust-Serv / 2026", isDepartment: true },
  { id: "nov", name: "11. NOYABR 26 MX", parentDivisionId: "cs" },
  { id: "dec", name: "12. DEKABR 26 MX", parentDivisionId: "cs" },
]

let container: HTMLDivElement
let root: Root
let patches: string[] = []
let refuse = new Set<string>()
beforeEach(() => {
  patches = []
  refuse = new Set()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/v1/divisions") return new Response(JSON.stringify({ success: true, data: { divisions: DIVISIONS } }))
    const id = url.match(/^\/api\/v1\/tasks\/(.+)$/)?.[1]
    if (id && init?.method === "PATCH") {
      patches.push(`${id} ${init.body}`)
      return new Response("{}", { status: refuse.has(id) ? 403 : 200 })
    }
    return new Response("{}", { status: 404 })
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })
const click = async (el: Element | null | undefined) => {
  expect(el, "element to click").toBeTruthy()
  await act(async () => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })) })
  await flush()
}

async function render(ids: string[], events: string[]) {
  await act(async () => {
    root.render(createElement(TaskSelectionBar, {
      selectedIds: new Set(ids), currentBoardId: "nov",
      onMoved: () => events.push("moved"), onClear: () => events.push("clear"),
    }))
  })
  await flush()
}
const pick = async (name: string) => {
  await click(container.querySelector('[data-testid="task-selection-move"]'))
  const board = [...document.querySelectorAll('[data-testid="task-move-boards"] button')].find((b) => b.textContent?.includes(name))
  await click(board)
}

describe("ticked tasks in a board's list", () => {
  it("shows nothing until a task is ticked", async () => {
    await render([], [])
    expect(container.querySelector('[data-testid="task-selection-bar"]')).toBeNull()
  })

  it("moves all ticked tasks to the board picked and says so", async () => {
    const events: string[] = []
    await render(["t1", "t2", "t3", "t4"], events)
    expect(container.querySelector('[data-testid="task-selection-count"]')?.textContent).toBe("4 tapşırıq seçilib")
    await pick("12. DEKABR 26 MX")
    expect(patches).toEqual(["t1", "t2", "t3", "t4"].map((id) => `${id} {"divisionId":"dec"}`))
    expect(events).toEqual(["moved"])
    expect(container.querySelector('[data-testid="task-selection-note"]')?.textContent).toBe("4 tapşırıq «12. DEKABR 26 MX» lövhəsinə köçürüldü.")
  })

  it("counts what could not be moved", async () => {
    refuse = new Set(["t2"])
    await render(["t1", "t2"], [])
    await pick("12. DEKABR 26 MX")
    expect(container.querySelector('[data-testid="task-selection-note"]')?.textContent)
      .toBe("1 tapşırıq «12. DEKABR 26 MX» lövhəsinə köçürüldü. 1 tapşırıq köçürülmədi.")
  })

  it("the board the list is on cannot be picked", async () => {
    await render(["t1"], [])
    await click(container.querySelector('[data-testid="task-selection-move"]'))
    const here = [...document.querySelectorAll('[data-testid="task-move-boards"] button')].find((b) => b.textContent?.includes("11. NOYABR 26 MX")) as HTMLButtonElement
    expect(here.disabled).toBe(true)
  })
})
