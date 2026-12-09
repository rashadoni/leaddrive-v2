// @vitest-environment jsdom

import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const who = vi.hoisted(() => ({ role: "admin" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", role: who.role } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join(",")})` : key),
}))
const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
const toasts: Array<{ kind: string; text: string; action?: { label: string; onClick: () => void } }> = []
vi.mock("sonner", () => ({
  toast: {
    success: (text: string, options?: { action?: { label: string; onClick: () => void } }) => toasts.push({ kind: "success", text, action: options?.action }),
    error: (text: string) => toasts.push({ kind: "error", text }),
  },
}))
vi.mock("@/components/hint", () => ({
  Hint: ({ text, children }: { text: string; children: ReactElement }) => createElement("span", { "data-hint": text }, children),
}))

import { TemplateLibraryList } from "@/components/contracts/template-library-list"

/**
 * The contract templates as one list (owner 2026-12-05, mock «Договоры: четыре экрана», «Давай»), on real React in
 * jsdom; the server is stood in by `fetch` and keeps what the buttons change, so each press is followed by the
 * list as the server then gives it.
 *
 *  - Ready-made templates and the organization's own are one list; the organization's wording of a ready-made
 *    template stands in that template's place, and each row says which it is.
 *  - «Изменить» opens a ready-made template's text as well as a template of the organization's own.
 *  - «Скрыть из списка» and «Вернуть в список» go to the right route for the kind of row, and the strip under the
 *    list shows what a manager is offered now.
 *  - «Вернуть готовый текст» and «Удалить шаблон» ask in the row first, and are offered only to whoever may delete.
 */
type Starter = { key: string; name: string; description: string; textName: string; textDescription: string; defaultContractType: string; clauseCount: number; hidden: boolean; variantId: string | null }
type Template = { id: string; name: string; description: string | null; version: number; clauses: unknown[]; defaultContractType: string; isActive: boolean; starterKey: string | null; previous?: unknown }

let starters: Starter[] = []
let templates: Template[] = []
let startersFail = false
let refuse: string | null = null
/** Templates the server will not show again: another template bears their name. */
const nameTaken = new Set<string>()
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []

const starter = (key: string, name: string): Starter => ({ key, name, description: `${name} — когда брать`, textName: `${key} müqaviləsi`, textDescription: `${key} təsviri`, defaultContractType: key, clauseCount: 9, hidden: false, variantId: null })

let container: HTMLDivElement
let root: Root
const counts: number[] = []

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  who.role = "admin"
  sent.length = 0
  toasts.length = 0
  counts.length = 0
  push.mockReset()
  startersFail = false
  refuse = null
  nameTaken.clear()
  starters = [starter("sale", "Договор купли-продажи"), starter("lease", "Договор аренды"), starter("nda", "Соглашение о конфиденциальности")]
  templates = [
    { id: "t-site", name: "Договор сопровождения сайта", description: "Ежемесячная поддержка сайта", version: 3, clauses: [1, 2, 3, 4], defaultContractType: "service_agreement", isActive: true, starterKey: null },
    // the organization's own wording of the lease, left with the ready-made template's name
    { id: "t-lease", name: "lease müqaviləsi", description: "lease təsviri", version: 2, clauses: [1, 2, 3, 4, 5], defaultContractType: "lease", isActive: true, starterKey: "lease" },
  ]
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, method, body })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (refuse && method !== "GET" && url.includes(refuse)) return json({ error: "Forbidden" }, 403)
      const starterMatch = url.match(/^\/api\/v1\/contract-templates\/starters\/([a-z-]+)$/)
      if (starterMatch && method === "PUT") {
        starters = starters.map((s) => (s.key === starterMatch[1] ? { ...s, hidden: body!.hidden === true } : s))
        return json({ success: true, data: { key: starterMatch[1], hidden: body!.hidden } })
      }
      if (url.startsWith("/api/v1/contract-templates/starters")) {
        if (startersFail) return json({ error: "x" }, 500)
        return json({ success: true, data: { starters: starters.map((s) => ({ ...s, variantId: templates.find((t) => t.starterKey === s.key)?.id ?? null })) } })
      }
      // «Əvvəlki mətni qaytar»: the kept text takes the present one's place, and the present one is kept
      const back = url.match(/^\/api\/v1\/contract-templates\/([a-z0-9-]+)\/restore-previous$/)
      if (back && method === "POST") {
        templates = templates.map((t) => (t.id === back[1] ? { ...t, clauses: [1, 2, 3, 4, 5, 6], version: t.version + 1, previous: { kind: "restored", at: "2026-12-09T09:00:00.000Z", byName: "Rəşad", name: t.name, clauses: t.clauses.length, version: t.version } } : t))
        return json({ success: true, data: {} })
      }
      const one = url.match(/^\/api\/v1\/contract-templates\/([a-z0-9-]+)$/)
      if (one && method === "PUT") {
        if (nameTaken.has(one[1]) && body!.isActive === true) return json({ error: "taken", code: "TEMPLATE_NAME_TAKEN" }, 409)
        templates = templates.map((t) => (t.id === one[1] ? { ...t, isActive: body!.isActive !== false } : t))
        return json({ success: true, data: {} })
      }
      if (one && method === "DELETE") {
        templates = templates.filter((t) => t.id !== one[1])
        return json({ success: true })
      }
      if (url.startsWith("/api/v1/contract-templates?")) return json({ success: true, data: { templates, total: templates.length } })
      return json({ error: `unexpected ${url}` }, 500)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = <T extends HTMLElement = HTMLElement>(testId: string, scope: ParentNode = container) => scope.querySelector<T>(`[data-testid="${testId}"]`)
async function click(el: Element | null | undefined) {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
async function mount(search = "") {
  await act(async () => root.render(createElement(TemplateLibraryList, { search, onCount: (n: number) => counts.push(n) })))
  await flush()
}
const ids = (testId: string, prefix: string) => [...(q(testId)?.querySelectorAll<HTMLElement>(`[data-testid^="${prefix}"]`) ?? [])].map((el) => el.dataset.testid!.slice(prefix.length))
const shown = () => ids("template-library-shown", "template-row-")
const hidden = () => ids("template-library-hidden", "template-hidden-")
/** The tiles as they stand, «Пустой договор» last — the order «Новый договор» offers them in. */
const tiles = () => [...(q("template-library-shown")?.querySelectorAll<HTMLElement>(':scope > [data-testid]') ?? [])].map((el) => el.dataset.testid!.replace(/^template-row-/, ""))
const menuOf = async (rowId: string) => {
  await click(q(`template-more-${rowId}`))
  return [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((el) => el.dataset.testid!.replace(`-${rowId}`, "").replace("template-", ""))
}

describe("the template library as one list", () => {
  it("ready-made and the organization's own are one list; its wording of a ready-made template stands in that template's place", async () => {
    await mount()
    expect(shown()).toEqual(["starter:sale", "t-lease", "starter:nda", "t-site"])
    expect(q("template-row-starter:sale")!.dataset.kind).toBe("ready")
    expect(q("template-kind-starter:sale")!.textContent).toBe("kindReady")
    expect(q("template-kind-starter:sale")!.closest("[data-hint]")!.getAttribute("data-hint")).toBe("kindReadyHint")
    // left as the ready-made template named it, the wording reads in the person's language
    const mine = q("template-row-t-lease")!
    expect(mine.dataset.kind).toBe("mine")
    expect(mine.textContent).toContain("Договор аренды")
    expect(mine.textContent).not.toContain("lease müqaviləsi")
    expect(q("template-kind-t-lease")!.textContent).toBe("kindMine")
    expect(mine.textContent).toContain("5 clausesCount · v2")
    expect(q("template-kind-t-site")!.textContent).toBe("kindOwn")
    expect(q("template-library-hidden")).toBeNull()
    // tiles, not a list and a strip under it (owner 2026-12-09): the blank contract is the last tile, without buttons
    expect(tiles()).toEqual(["starter:sale", "t-lease", "starter:nda", "t-site", "template-blank"])
    expect(q("template-blank")!.textContent).toBe("seenBlankblankTileText")
    expect(q("template-blank")!.querySelector("button")).toBeNull()
    expect(q("template-library-seen")).toBeNull()
    // the tab's badge counts what a manager is offered
    expect(counts.at(-1)).toBe(4)
  })

  it("«Изменить» opens a ready-made template's text as well as a template of the organization's own", async () => {
    await mount()
    await click(q("template-edit-starter:nda"))
    expect(push).toHaveBeenLastCalledWith("/contracts/templates/new?starter=nda")
    await click(q("template-edit-t-lease"))
    expect(push).toHaveBeenLastCalledWith("/contracts/templates/t-lease")
    await click(q("template-edit-t-site"))
    expect(push).toHaveBeenLastCalledWith("/contracts/templates/t-site")
  })

  it("«Ещё» offers what the row and the person allow", async () => {
    await mount()
    expect(await menuOf("starter:sale")).toEqual(["replace-word", "hide"])
    expect(await menuOf("t-lease")).toEqual(["replace-word", "restore", "hide"])
    expect(await menuOf("t-site")).toEqual(["replace-word", "hide", "delete"])
    // each line says what it will do
    expect(q("template-restore-t-lease")).toBeNull()
    await click(q("template-more-t-lease"))
    expect(q("template-restore-t-lease")!.textContent).toBe("menuRestoremenuRestoreNote")
    await act(async () => root.unmount())
    root = createRoot(container)

    // a manager edits and hides; deleting — and so bringing the ready-made text back — is the administrator's
    who.role = "manager"
    await mount()
    expect(await menuOf("t-lease")).toEqual(["replace-word", "hide"])
    expect(await menuOf("t-site")).toEqual(["replace-word", "hide"])
  })

  it("«Заменить своим файлом Word» opens the template's own page with its Word button lit — a ready one's in its place", async () => {
    await mount()
    await click(q("template-more-starter:sale"))
    // a ready-made template's line says the file takes its place, its own's that the text is replaced
    expect(q("template-replace-word-starter:sale")!.textContent).toBe("menuReplaceWordmenuReplaceWordNoteReady")
    await click(q("template-replace-word-starter:sale"))
    expect(push).toHaveBeenLastCalledWith("/contracts/templates/new?starter=sale&from=word")
    await click(q("template-more-t-site"))
    expect(q("template-replace-word-t-site")!.textContent).toBe("menuReplaceWordmenuReplaceWordNote")
    await click(q("template-replace-word-t-site"))
    expect(push).toHaveBeenLastCalledWith("/contracts/templates/t-site?from=word")
    // nothing is written from the list
    expect(sent.filter((s) => s.method !== "GET")).toEqual([])
  })

  it("«Скрыть из списка»: a ready-made template by the organization's settings, its own by the template — and its tile goes below", async () => {
    await mount()
    await click(q("template-more-starter:sale"))
    await click(q("template-hide-starter:sale"))
    expect(sent.find((s) => s.method === "PUT")).toMatchObject({ url: "/api/v1/contract-templates/starters/sale", body: { hidden: true } })
    expect(shown()).toEqual(["t-lease", "starter:nda", "t-site"])
    expect(hidden()).toEqual(["starter:sale"])
    expect(q("template-library-hidden")!.textContent).toContain("hiddenTitle(1)")
    expect(tiles()).toEqual(["t-lease", "starter:nda", "t-site", "template-blank"])
    expect(counts.at(-1)).toBe(3)
    expect(toasts.at(-1)).toMatchObject({ kind: "success", text: "hiddenDone", action: { label: "unhide" } })

    sent.length = 0
    await click(q("template-more-t-site"))
    await click(q("template-hide-t-site"))
    expect(sent.find((s) => s.method === "PUT")).toMatchObject({ url: "/api/v1/contract-templates/t-site", body: { isActive: false } })
    expect(hidden()).toEqual(["starter:sale", "t-site"])

    // the toast's «Вернуть» undoes the last hide
    await act(async () => toasts.at(-1)!.action!.onClick())
    await flush()
    expect(hidden()).toEqual(["starter:sale"])

    // «Вернуть в список» from the block of hidden ones
    sent.length = 0
    await click(q("template-unhide-starter:sale"))
    expect(sent.find((s) => s.method === "PUT")).toMatchObject({ url: "/api/v1/contract-templates/starters/sale", body: { hidden: false } })
    expect(q("template-library-hidden")).toBeNull()
    expect(shown()).toEqual(["starter:sale", "t-lease", "starter:nda", "t-site"])
    expect(toasts.at(-1)).toMatchObject({ text: "unhiddenDone" })
  })

  it("«Вернуть готовый текст» asks in the row itself; «Отмена» changes nothing, «Вернуть готовый» brings the ready-made template back", async () => {
    await mount()
    await click(q("template-more-t-lease"))
    await click(q("template-restore-t-lease"))
    const ask = q("template-confirm-t-lease")!
    expect(ask.textContent).toContain("confirmRestore(Договор аренды)")
    expect(ask.textContent).toContain("confirmRestoreText")
    expect(sent.some((s) => s.method === "DELETE")).toBe(false)
    await click([...ask.querySelectorAll("button")].find((b) => b.textContent === "cancel"))
    expect(q("template-confirm-t-lease")).toBeNull()
    expect(shown()).toContain("t-lease")

    await click(q("template-more-t-lease"))
    await click(q("template-restore-t-lease"))
    await click(q("template-confirm-yes-t-lease"))
    expect(sent.find((s) => s.method === "DELETE")).toMatchObject({ url: "/api/v1/contract-templates/t-lease" })
    // the ready-made template stands where the wording stood
    expect(shown()).toEqual(["starter:sale", "starter:lease", "starter:nda", "t-site"])
    expect(q("template-row-starter:lease")!.dataset.kind).toBe("ready")
    expect(toasts.at(-1)).toMatchObject({ kind: "success", text: "restoredDone" })
  })

  it("«Вернуть прежний текст» stands only on a template a Word file replaced; it asks in the row and swaps the texts (2026-12-08)", async () => {
    templates = templates.map((t) => (t.id === "t-site" ? { ...t, previous: { kind: "replaced", at: "2026-12-08T10:00:00.000Z", byName: "Rəşad", name: t.name, clauses: 6, version: 2 } } : t))
    await mount()
    // a row no file replaced has nothing to bring back
    expect(await menuOf("t-lease")).toEqual(["replace-word", "restore", "hide"])
    expect(await menuOf("t-site")).toEqual(["replace-word", "previous", "hide", "delete"])
    await click(q("template-more-t-site"))
    await click(q("template-more-t-site"))
    // the line says from before which day the text comes
    expect(q("template-previous-t-site")!.textContent).toBe("menuPreviousmenuPreviousNote(08.12.2026)")
    await click(q("template-previous-t-site"))
    const ask = q("template-confirm-t-site")!
    expect(ask.textContent).toContain("confirmPrevious(Договор сопровождения сайта)")
    expect(ask.textContent).toContain("confirmPreviousText(6)")
    expect(sent.some((s) => s.method === "POST")).toBe(false)
    await click([...ask.querySelectorAll("button")].find((b) => b.textContent === "cancel"))
    expect(q("template-confirm-t-site")).toBeNull()

    await click(q("template-more-t-site"))
    await click(q("template-previous-t-site"))
    await click(q("template-confirm-yes-t-site"))
    expect(sent.filter((s) => s.method === "POST")).toEqual([{ url: "/api/v1/contract-templates/t-site/restore-previous", method: "POST", body: null }])
    expect(toasts.at(-1)).toMatchObject({ kind: "success", text: "previousDone" })
    // the row is the same template with the text that came back; the present one was kept, so the way back stays
    expect(q("template-row-t-site")!.textContent).toContain("6 clausesCount")
    expect(await menuOf("t-site")).toContain("previous")

    // a manager edits templates, so brings the previous text back too — nothing is deleted by it
    await act(async () => root.unmount())
    root = createRoot(container)
    who.role = "manager"
    await mount()
    expect(await menuOf("t-site")).toEqual(["replace-word", "previous", "hide"])
  })

  it("«Удалить шаблон» asks the same way and removes a template of the organization's own", async () => {
    await mount()
    await click(q("template-more-t-site"))
    await click(q("template-delete-t-site"))
    expect(q("template-confirm-t-site")!.textContent).toContain("confirmDelete(Договор сопровождения сайта)")
    await click(q("template-confirm-yes-t-site"))
    expect(shown()).toEqual(["starter:sale", "t-lease", "starter:nda"])
    expect(toasts.at(-1)).toMatchObject({ text: "templateDeleted" })
  })

  it("a refusal of the server is said, and the list stays as the server has it", async () => {
    refuse = "/starters/sale"
    await mount()
    await click(q("template-more-starter:sale"))
    await click(q("template-hide-starter:sale"))
    expect(toasts.at(-1)).toMatchObject({ kind: "error", text: "actionFailed" })
    expect(shown()).toContain("starter:sale")
    expect(q("template-library-hidden")).toBeNull()
  })

  it("the search narrows both lists; with everything hidden the page says what a manager is left with", async () => {
    await mount("аренд")
    expect(shown()).toEqual(["t-lease"])
    // the blank contract is not a template a search finds
    expect(q("template-blank")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)

    await mount("такого нет")
    expect(q("template-library-none")!.textContent).toBe("noMatch")
    expect(q("template-library-shown")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)

    starters = starters.map((s) => ({ ...s, hidden: true }))
    templates = templates.map((t) => ({ ...t, isActive: false }))
    await mount()
    expect(q("template-library-none")!.textContent).toBe("allHiddenallHiddenText")
    // the lease is hidden as the organization's wording, once — not also as the ready-made template
    expect(hidden()).toEqual(["starter:sale", "t-lease", "starter:nda", "t-site"])
    expect(tiles()).toEqual(["template-blank"])
  })

  it("someone who only reads contracts gets the list without buttons; unreadable ready-made templates leave the organization's own", async () => {
    who.role = "sales"
    startersFail = true
    await mount()
    expect(shown()).toEqual(["t-site", "t-lease"])
    // without the ready-made templates the wording of one is just a template of the organization's own
    expect(q("template-row-t-lease")!.dataset.kind).toBe("own")
    expect(container.querySelector('[data-testid^="template-edit-"]')).toBeNull()
    expect(container.querySelector('[data-testid^="template-more-"]')).toBeNull()
  })
})

/**
 * One name, one template (owner 2026-12-08: three «Xidmət müqaviləsi» in «Yeni müqavilə» — «завтра представь 50
 * дублей»). Doubles made before the rule are marked in the list, and a hidden one is not shown again over another.
 */
describe("templates that share a name", () => {
  it("are marked, the ready-made text joined with its copies under either of its names", async () => {
    templates.push(
      { id: "t-copy", name: "lease müqaviləsi", description: null, version: 1, clauses: [1], defaultContractType: "lease", isActive: true, starterKey: null },
      { id: "t-copy2", name: "Договор аренды (2)", description: null, version: 1, clauses: [1], defaultContractType: "lease", isActive: true, starterKey: null },
      // a hidden one is no double: a manager is not offered it
      { id: "t-hidden", name: "Договор сопровождения сайта", description: null, version: 1, clauses: [1], defaultContractType: "other", isActive: false, starterKey: null },
    )
    await mount()
    expect(q("template-library-doubles")!.textContent).toContain("doublesTitle")
    expect(q("template-library-doubles")!.textContent).toContain("doublesText(«Договор аренды» (3))")
    const marked = [...container.querySelectorAll<HTMLElement>('[data-testid^="template-double-"]')].map((el) => el.dataset.testid!.slice("template-double-".length))
    expect(marked).toEqual(["t-lease", "t-copy", "t-copy2"])
    expect(q("template-double-t-lease")!.closest("[data-hint]")!.getAttribute("data-hint")).toBe("doubleChipHint")
  })

  it("none — nothing said", async () => {
    await mount()
    expect(q("template-library-doubles")).toBeNull()
    expect(container.querySelector('[data-testid^="template-double-"]')).toBeNull()
  })

  it("a hidden template whose name another bears is not shown again, and the list says why", async () => {
    templates.push({ id: "t-old", name: "Договор сопровождения сайта", description: null, version: 1, clauses: [1], defaultContractType: "other", isActive: false, starterKey: null })
    nameTaken.add("t-old")
    await mount()
    await click(q("template-unhide-t-old"))
    expect(toasts.at(-1)).toMatchObject({ kind: "error", text: "unhideNameTaken" })
    expect(hidden()).toContain("t-old")
  })
})
