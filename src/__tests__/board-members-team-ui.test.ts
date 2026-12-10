// @vitest-environment jsdom
/**
 * A board's «Üzvlər» names the people its team brings (lib/tasks/team-boards.ts, owner
 * 2026-12-10: «клиент через команды добавил… нужно так сделать»). They see the board without a
 * tick of their own, so the tab says where they come from — and leaves out one the board says
 * «no» to. Rendered for real with the Azerbaijani copy; only the network is stubbed.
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
    useTranslations: (namespace?: string) => actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }),
    useLocale: () => "az",
  }
})

import { BoardMembersPanel } from "@/components/boards/board-members-panel"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 })
    if (url === "/api/v1/users/assignable") return json([{ id: "aytan", name: "Aytan" }, { id: "kamala", name: "Kamala" }, { id: "rashida", name: "Rashida" }])
    // Pharmastore itself says «no» to Rashida; Aytan is ticked on the folder.
    if (url === "/api/v1/board-permissions?divisionId=b-pharma") return json({ permissions: [{ userId: "rashida", canView: false }] })
    if (url === "/api/v1/board-permissions?divisionId=b-dig") return json({ permissions: [{ userId: "aytan", canView: true, user: { id: "aytan", name: "Aytan" } }] })
    if (url === "/api/v1/tasks/teams") {
      return json({ teams: [
        { id: "t-dig", name: "Digital Marketing TEAM", boards: [{ id: "b-dig", name: "Digital Marketing" }], members: [{ userId: "kamala", name: "Kamala" }, { userId: "rashida", name: "Rashida" }] },
        { id: "t-trad", name: "Traditional Marketing TEAM", boards: [{ id: "b-trad", name: "Traditional Marketing" }], members: [{ userId: "elvira", name: "Elvira" }] },
      ] })
    }
    return json({})
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() })

describe("the people a team brings to its board", () => {
  it("a section of the team's folder lists them apart — without the one it says «no» to", async () => {
    await act(async () => { root.render(createElement(BoardMembersPanel, { divisionId: "b-pharma", parentDivisionId: "b-dig", parentName: "Digital Marketing" })) })
    await flush()
    const team = container.querySelector('[data-testid="board-members-team"]')
    expect(team?.querySelector("h2")?.textContent).toBe("«Digital Marketing TEAM» komandasından")
    expect([...(team?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Kamala"])
  })

  it("a board no team owns shows no such list", async () => {
    await act(async () => { root.render(createElement(BoardMembersPanel, { divisionId: "b-other", parentDivisionId: null })) })
    await flush()
    expect(container.querySelector('[data-testid="board-members-team"]')).toBeNull()
  })
})
