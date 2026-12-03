// @vitest-environment jsdom
/**
 * «Создать копию» and «Архив досок» (owner, 2026-12-03 — for every tenant) on
 * the real components with the Azerbaijani copy against a fake API:
 *
 *  - the copy window opens on Zeytun's «Cust-Serv / 2026» already moved to 2027
 *    (names and keys), the archive tick off; a taken key is named and the
 *    button waits; what it sends is the rows on screen; a board added meanwhile
 *    reads the window again;
 *  - «Arxivə göndər» asks first, then archives; an archived board offers only the copy;
 *  - the strip over a section of an archived folder brings back the folder;
 *  - the archive page lists a folder once with its sections, a section that left
 *    on its own with its folder's name, and an old one without a date; only a
 *    board admin is offered «Arxivdən qaytar».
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
const pushed = vi.hoisted(() => [] as string[])
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (url: string) => pushed.push(url), replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }))

const { BoardCopyDialog } = await import("@/components/boards/board-copy-dialog")
const { ArchivedBoardBanner, BoardManageActions, archiveEntryOf } = await import("@/components/boards/board-archive-controls")
const { default: ArchivePage } = await import("@/app/(dashboard)/boards/archive/page")

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const MONTHS = ["YANVAR", "FEVRAL", "MART", "APREL", "MAY", "IYUN", "IYUL", "AVQUST", "SENTYABR", "OKTYABR", "NOYABR", "DEKABR"]
const pad = (n: number) => String(n).padStart(2, "0")
const PREVIEW = {
  source: { id: "cs26", name: "Cust-Serv / 2026", key: "CUSTSERV26", isDepartment: true, isActive: true, folder: null },
  boards: [
    { id: "cs26", name: "Cust-Serv / 2026", key: "CUSTSERV26", isDepartment: true, columns: [], tasks: 0 },
    ...MONTHS.map((month, i) => ({ id: `m${i + 1}`, name: `${i + 1}. ${month} 26 MX`, key: `MX26${pad(i + 1)}`, isDepartment: false, columns: ["Yeni", "Həll olundu"], tasks: 40 })),
  ],
  people: 14,
  denials: 2,
  takenKeys: ["CUSTSERV26", ...MONTHS.map((_, i) => `MX26${pad(i + 1)}`), "MARKETING"],
}

type Call = { method: string; url: string; body?: Record<string, unknown> }
let calls: Call[] = []
let answer: (call: Call) => Response | undefined
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : data), { status })

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  calls = []
  pushed.length = 0
  answer = () => undefined
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call: Call = { method: init?.method ?? "GET", url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined }
    calls.push(call)
    return answer(call) ?? json({}, 404)
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }
const text = () => document.body.textContent ?? ""
const button = (label: string) => [...document.querySelectorAll("button, a")].find((el) => el.textContent?.trim() === label) as HTMLElement | undefined
const byTestId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const click = async (el: HTMLElement | null | undefined) => {
  expect(el).toBeTruthy()
  await act(async () => { el!.click() })
  await settle()
}

describe("«Surətini yarat»", () => {
  it("opens on next year's names and keys, with the archive tick off, and sends the rows on screen", async () => {
    answer = (call) => {
      if (call.method === "GET" && call.url === "/api/v1/divisions/cs26/copy") return json(PREVIEW)
      if (call.method === "POST" && call.url === "/api/v1/divisions/cs26/copy") return json({ id: "cs27", boards: 13, archived: [] }, 201)
    }
    act(() => root.render(createElement(BoardCopyDialog, { boardId: "cs26", open: true, onClose: () => {} })))
    await settle()

    expect(text()).toContain("«Cust-Serv / 2026» surəti")
    const pairs = [...document.querySelectorAll('[data-testid="board-copy-pair"]')].map((pair) =>
      [...pair.querySelectorAll("input")].map((input) => (input as HTMLInputElement).value))
    expect(pairs).toEqual([["2026", "2027"], ["26", "27"]])
    const inputs = [...document.querySelectorAll('[data-testid="board-copy-row"] input')] as HTMLInputElement[]
    expect(inputs.slice(0, 4).map((input) => input.value)).toEqual(["Cust-Serv / 2027", "CUSTSERV27", "1. YANVAR 27 MX", "MX2701"])
    expect(inputs.at(-1)!.value).toBe("MX2712")
    expect((byTestId("board-copy-archive-source") as HTMLInputElement).checked).toBe(false)
    expect((byTestId("board-copy-access") as HTMLInputElement).checked).toBe(true)
    expect(text()).toContain("14 nəfər, 2 qadağa")
    expect(text()).toContain("Tapşırıqlar (indi 480) və qeydlər köçürülmür.")
    const submit = byTestId("board-copy-submit") as HTMLButtonElement
    expect(submit.textContent).toContain("13 lövhə yarat")

    // A key another board holds is named, and the button waits.
    type(inputs[1], "custserv26")
    expect(inputs[1].value).toBe("CUSTSERV26")
    expect(text()).toContain("Bu açar artıq başqa lövhədədir.")
    expect(submit.disabled).toBe(true)
    type(inputs[1], "CS2027")
    expect(submit.disabled).toBe(false)

    await click(byTestId("board-copy-access"))
    await click(submit)
    const sent = calls.find((call) => call.method === "POST")!
    expect(sent.body).toMatchObject({ copyAccess: false, copySettings: true, archiveSource: false })
    const boards = sent.body!.boards as Array<{ sourceId: string; name: string; key: string }>
    expect(boards).toHaveLength(13)
    expect(boards[0]).toEqual({ sourceId: "cs26", name: "Cust-Serv / 2027", key: "CS2027" })
    expect(boards[12]).toEqual({ sourceId: "m12", name: "12. DEKABR 27 MX", key: "MX2712" })
    expect(pushed).toEqual(["/boards/cs27"])
  })

  it("a board added while the window was open: it says so and reads the boards again", async () => {
    answer = (call) => {
      if (call.method === "GET") return json(PREVIEW)
      if (call.method === "POST") return json({ error: "changed", code: "TREE_CHANGED" }, 409)
    }
    act(() => root.render(createElement(BoardCopyDialog, { boardId: "cs26", open: true, onClose: () => {} })))
    await settle()
    await click(byTestId("board-copy-submit"))
    expect(calls.filter((call) => call.method === "GET")).toHaveLength(2)
    expect(text()).toContain("Pəncərə açıq olarkən lövhələr dəyişdi.")
    expect(pushed).toEqual([])
  })
})

describe("the board's own buttons", () => {
  it("«Arxivə göndər» asks first, then archives", async () => {
    const changed = vi.fn()
    answer = (call) => (call.method === "DELETE" ? json({ archived: ["cs26", "m1"] }) : undefined)
    act(() => root.render(createElement(BoardManageActions, { board: { id: "cs26", name: "Cust-Serv / 2026", isDepartment: true, isActive: true }, onChanged: changed })))
    await click(byTestId("board-archive-open"))
    expect(calls).toEqual([])
    expect(text()).toContain("«Cust-Serv / 2026» qovluğu arxivə göndərilsin?")
    await click([...document.querySelectorAll('[role="dialog"] button')].find((el) => el.textContent?.trim() === "Arxivə göndər") as HTMLElement)
    expect(calls).toEqual([{ method: "DELETE", url: "/api/v1/divisions/cs26", body: undefined }])
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it("an archived board offers only the copy", () => {
    act(() => root.render(createElement(BoardManageActions, { board: { id: "cs26", name: "Cust-Serv / 2026", isActive: false }, onChanged: () => {} })))
    expect(byTestId("board-copy-open")).toBeTruthy()
    expect(byTestId("board-archive-open")).toBeNull()
  })

  it("the strip over a section of an archived folder brings back the folder", async () => {
    const all = [
      { id: "cs26", name: "Cust-Serv / 2026", isDepartment: true, isActive: false, archivedAt: "2027-01-05T09:00:00.000Z", archivedBy: { id: "n", name: "Nazrin" } },
      { id: "m1", name: "1. YANVAR 26 MX", isActive: false, parentDivisionId: "cs26", archivedAt: "2027-01-05T09:00:00.000Z" },
    ]
    const entry = archiveEntryOf(all[1], all)!
    expect(entry.id).toBe("cs26")
    expect(archiveEntryOf({ id: "x", name: "X", isActive: true }, [])).toBeNull()
    const changed = vi.fn()
    answer = (call) => (call.method === "POST" ? json({ restored: ["cs26", "m1"] }) : undefined)
    act(() => root.render(createElement(ArchivedBoardBanner, { entry, current: all[1], canManage: true, onChanged: changed })))
    expect(text()).toContain("Onun «Cust-Serv / 2026» qovluğu arxivdədir")
    expect(text()).toContain("Nazrin")
    await click(byTestId("board-restore"))
    expect(calls).toEqual([{ method: "POST", url: "/api/v1/divisions/cs26/restore", body: undefined }])
    expect(changed).toHaveBeenCalledTimes(1)
  })
})

describe("«Lövhələr arxivi»", () => {
  const DIVISIONS = [
    { id: "sales", key: "SALES", name: "Satış", color: null, isDepartment: true, isActive: true },
    { id: "q1", key: "Q1", name: "Satış Q1", color: null, isActive: false, parentDivisionId: "sales", archivedAt: "2026-12-01T10:00:00.000Z", archivedBy: null, _count: { tasks: 3 } },
    { id: "cs26", key: "CUSTSERV26", name: "Cust-Serv / 2026", color: null, isDepartment: true, isActive: false, archivedAt: "2027-01-05T09:00:00.000Z", archivedBy: { id: "n", name: "Nazrin" }, _count: { tasks: 0 } },
    { id: "m1", key: "MX2601", name: "1. YANVAR 26 MX", color: null, isActive: false, parentDivisionId: "cs26", archivedAt: "2027-01-05T09:00:00.000Z", _count: { tasks: 40 } },
    { id: "m2", key: "MX2602", name: "2. FEVRAL 26 MX", color: null, isActive: false, parentDivisionId: "cs26", archivedAt: "2027-01-05T09:00:00.000Z", _count: { tasks: 35 } },
    { id: "old", key: "OLD", name: "Köhnə lövhə", color: null, isActive: false, archivedAt: null, _count: { tasks: 0 } },
  ]

  it("one entry per folder, newest first, each opening and coming back", async () => {
    let list = DIVISIONS
    answer = (call) => {
      if (call.url === "/api/v1/divisions?archived=include") return json({ divisions: list, canManageBoards: true })
      if (call.method === "POST") { list = list.map((d) => (d.id === "cs26" || d.parentDivisionId === "cs26" ? { ...d, isActive: true } : d)); return json({ restored: ["cs26", "m1", "m2"] }) }
    }
    act(() => root.render(createElement(ArchivePage)))
    await settle()
    const entries = [...document.querySelectorAll('[data-testid="boards-archive-entry"]')]
    expect(entries.map((entry) => entry.querySelector(".font-semibold")?.textContent)).toEqual(["Cust-Serv / 2026", "Satış Q1", "Köhnə lövhə"])
    expect(entries[0].textContent).toContain("Nazrin")
    expect(entries[0].textContent).toContain("75")
    expect(entries[0].textContent).toContain("1. YANVAR 26 MX")
    expect(entries[1].textContent).toContain("«Satış» qovluğunda")
    expect(entries[2].textContent).toContain("çoxdan, tarix yazılmayıb")
    expect((entries[0].querySelector('[data-testid="boards-archive-open"]') as HTMLAnchorElement).getAttribute("href")).toBe("/boards/cs26")

    await click(entries[0].querySelector('[data-testid="boards-archive-restore"]') as HTMLElement)
    expect(calls.filter((call) => call.method === "POST")).toEqual([{ method: "POST", url: "/api/v1/divisions/cs26/restore", body: undefined }])
    expect([...document.querySelectorAll('[data-testid="boards-archive-entry"]')]).toHaveLength(2)
  })

  it("whoever does not manage boards opens them, without «Arxivdən qaytar»; an empty archive says how boards get there", async () => {
    answer = () => json({ divisions: DIVISIONS, canManageBoards: false })
    act(() => root.render(createElement(ArchivePage)))
    await settle()
    expect(document.querySelectorAll('[data-testid="boards-archive-open"]')).toHaveLength(3)
    expect(byTestId("boards-archive-restore")).toBeNull()

    act(() => root.unmount())
    root = createRoot(container)
    answer = () => json({ divisions: [DIVISIONS[0]], canManageBoards: true })
    act(() => root.render(createElement(ArchivePage)))
    await settle()
    expect(byTestId("boards-archive-empty")?.textContent).toContain("Arxiv boşdur.")
    expect(button("Arxivdən qaytar")).toBeUndefined()
  })
})
