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
    if (url === "/api/v1/users/assignable?module=boards") return json([{ id: "aytan", name: "Aytan" }, { id: "kamala", name: "Kamala" }, { id: "rashida", name: "Rashida" }, { id: "turkan", name: "Turkan (HR)" }])
    if (url === "/api/v1/board-permissions?divisionId=b-other") return json({ permissions: [] })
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

  // Nazrin, 2026-12-10: «зачем я должна видеть HR-ские… других людей… в моём борде они не должны быть».
  it("of the rest, only those on the board are listed; the others wait behind one button", async () => {
    await act(async () => { root.render(createElement(BoardMembersPanel, { divisionId: "b-dig", parentDivisionId: null })) })
    await flush()
    // The team first; then, outside it, Aytan, ticked on the board — nobody else of the company.
    expect(container.querySelector("h2")?.textContent).toBe("«Digital Marketing TEAM» komandasından")
    const outside = container.querySelector('[data-testid="board-members-outside"]') as HTMLElement
    expect([...outside.querySelectorAll("label")].map((label) => label.textContent)).toEqual(["Aytan"])
    expect(container.textContent).not.toContain("Turkan")
    await act(async () => { (container.querySelector('[data-testid="board-members-add-outside"]') as HTMLElement).click() })
    await flush()
    // Asked for: everyone outside the team, never the team's own people again.
    expect([...container.querySelectorAll('[data-testid="board-members"] label span.truncate')].map((el) => el.textContent)).toEqual(["Aytan", "Turkan (HR)"])
  })

  it("a team's section with nobody outside the team says so", async () => {
    await act(async () => { root.render(createElement(BoardMembersPanel, { divisionId: "b-pharma", parentDivisionId: "b-dig", parentName: "Digital Marketing" })) })
    await flush()
    expect(container.querySelector('[data-testid="board-members-outside"]')?.textContent).toContain("Komandadan kənar heç kim yoxdur.")
    await act(async () => { (container.querySelector('[data-testid="board-members-add-outside"]') as HTMLElement).click() })
    await flush()
    expect([...container.querySelectorAll('[data-testid="board-members"] label span.truncate')].map((el) => el.textContent)).toEqual(["Aytan", "Rashida", "Turkan (HR)"])
  })

  it("a board no team owns shows no such list", async () => {
    await act(async () => { root.render(createElement(BoardMembersPanel, { divisionId: "b-other", parentDivisionId: null })) })
    await flush()
    expect(container.querySelector('[data-testid="board-members-team"]')).toBeNull()
  })
})
