// @vitest-environment jsdom
/**
 * A board's «Hesabatlar» names the company's own task types (found while re-filming the Boards
 * video guides, 2026-12-03): with a team's «E-poçt kampaniyası», «Reels»… the work-mix legend
 * printed `boardReports.type_e_poct_kampaniyasi`, and the type filter offered only the five
 * built-in types. The real report against a real payload from the demo stand.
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
      actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never, onError: () => {} }),
    useLocale: () => "az",
  }
})

const { BoardReports } = await import("@/components/boards/board-reports")

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const report = JSON.parse(readFileSync("src/__tests__/fixtures/board-analytics-team-types.json", "utf8"))
const catalogue = [
  ["task", "Task", "#EA580C"],
  ["bug", "Bug", "#DE350B"],
  ["instagram_post", "Instagram post", "#DB2777"],
  ["reels", "Reels", "#E11D48"],
  ["banner", "Banner", "#F59E0B"],
  ["e_poct_kampaniyasi", "E-poçt kampaniyası", "#0EA5E9"],
].map(([name, displayName, color], i) => ({ id: `tt-${name}`, name, displayName, color, sortOrder: i, isActive: true }))

let container: HTMLDivElement
let root: Root
let asked: string[]
beforeEach(() => {
  asked = []
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url)
    const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 })
    if (url.startsWith("/api/v1/task-types")) return json(catalogue)
    if (url.startsWith("/api/v1/divisions/mrk/analytics")) return json(report)
    return new Response("{}", { status: 404 })
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function settle() {
  for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

describe("board reports: the company's own task types", () => {
  it("names each type in the work mix — the team's by its name, the built-in one translated", async () => {
    await act(async () => { root.render(createElement(BoardReports, { divisionId: "mrk", assignees: [] })) })
    await settle()
    const text = container.textContent ?? ""
    expect(text).not.toContain("boardReports.")
    expect(text).not.toContain("type_")
    for (const name of ["E-poçt kampaniyası", "Instagram post", "Reels", "Banner"]) expect(text).toContain(name)
    expect(text).toContain("Tapşırıq") // «task» keeps its translation
  })

  it("filters by any of the company's types and asks the report for it", async () => {
    await act(async () => { root.render(createElement(BoardReports, { divisionId: "mrk", assignees: [] })) })
    await settle()
    const filter = [...container.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "reels"))
    expect(filter, "a type filter offering the team's types").toBeTruthy()
    expect([...filter!.options].map((o) => o.textContent)).toEqual(expect.arrayContaining(["Reels", "E-poçt kampaniyası", "Tapşırıq", "Baq"]))
    await act(async () => {
      filter!.value = "e_poct_kampaniyasi"
      filter!.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await settle()
    expect(asked.some((url) => url.includes("/analytics?") && url.includes("type=e_poct_kampaniyasi"))).toBe(true)
  })
})
