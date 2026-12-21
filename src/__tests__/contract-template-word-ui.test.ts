// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastSuccess = vi.fn()
const toastError = vi.fn()
const toastShown = vi.fn()
const replace = vi.fn()
const push = vi.fn()
vi.mock("sonner", () => ({
  toast: Object.assign((m: string, options?: unknown) => toastShown(m, options), {
    success: (m: string) => toastSuccess(m),
    error: (m: string) => toastError(m),
    dismiss: () => undefined,
  }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push }) }))
vi.mock("next/link", async () => {
  const { createElement: h } = await import("react")
  return { default: ({ href, children, ...rest }: { href: string; children?: unknown }) => h("a", { href, ...rest }, children as never) }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
// which article opens is the subject here, not the article
vi.mock("@/components/help/help-drawer", async () => {
  const { createElement: h } = await import("react")
  return { HelpDrawer: ({ slug, open }: { slug: string; open: boolean }) => (open ? h("div", { "data-testid": "help-drawer", "data-slug": slug }) : null) }
})
// «Наши реквизиты» in the sheet: an admin who may save them
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin" } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)
    t.has = () => true
    return t
  },
}))

// A PDF is read in the browser by pdf.js (lib-contract-template-doc-pdf.test.ts reads a real one); here — what the page
// does with its paragraphs, or with a PDF that has none.
const pdfRead = vi.hoisted(() => ({ paragraphs: [] as string[], refuse: null as null | "NO_TEXT" | "TOO_MANY_PAGES" | "UNREADABLE", files: [] as File[] }))
vi.mock("@/lib/client/pdf-text", () => {
  class PdfTextError extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  }
  return {
    PdfTextError,
    readPdfParagraphs: async (file: File) => {
      pdfRead.files.push(file)
      if (pdfRead.refuse) throw new PdfTextError(pdfRead.refuse)
      return pdfRead.paragraphs
    },
  }
})

import { TemplatePage } from "@/components/contracts/template-page"
import { docx, para, picture, run, table } from "./fixtures/docx-builder"
import { readWordDocument } from "@/lib/clm/word-template-read"
import { wordTemplateDraft, type WordTemplateDraft } from "@/lib/clm/word-template-draft"
import { starterAsLibraryTemplate, starterByKey } from "@/lib/clm/starter-templates"

/**
 * «Загрузить из Word» on the template page (owner 2026-12-03, mock «Шаблон из Word» — «Давай»), on real React and
 * the real TipTap editor. The server's answer is the real draft of a real .docx (the route's own reader and
 * builder); `fetch` only carries it. Checked: the text lands on the sheet with its places as chips, the panel
 * «Из Word» decides what each becomes and the chips follow, «Вернуть» brings the requisites back, and what
 * «Сохранить шаблон» sends has no place markers left — the fields and questions they became.
 */
let container: HTMLDivElement
let root: Root
let draft: WordTemplateDraft
/** What the import route adds to the draft: whether «Наши реквизиты» are filled and who may fill them. */
let reply: Record<string, unknown> = {}
/** What the import route answers for a column asked (`"none"` — nothing asked) on top of `reply`: a file of two columns. */
let byColumn: Record<string, Record<string, unknown>> | null = null
/** A template of the organization the page opens by its id; null — there is none. */
let stored: Record<string, unknown> | null = null
const sent: Array<{ url: string; method: string; body: unknown }> = []

async function supplyDraft(): Promise<WordTemplateDraft> {
  const doc = await readWordDocument(
    await docx({
      body: [
        para([picture()]),
        para([run("ДОГОВОР ПОСТАВКИ № ______", { bold: true })], { align: "center" }),
        para("г. Баку\t\t\t«___» __________ 2026 г."),
        para("ООО «Ромашка», именуемое в дальнейшем «Поставщик», в лице директора ____________, с одной стороны, и ____________, именуемое в дальнейшем «Покупатель», с другой стороны, заключили договор:"),
        para([run("Предмет договора", { bold: true })], { list: { numId: 1, level: 0 } }),
        para("Поставщик поставляет [наименование товара] в течение ____ дней.", { list: { numId: 1, level: 1 } }),
        para([run("Реквизиты сторон", { bold: true })], { list: { numId: 1, level: 0 } }),
        table([["Поставщик: VÖEN ______", "Покупатель: VÖEN ______"]]),
      ],
    }),
  )
  return wordTemplateDraft(doc, { fileName: "Договор поставки.docx", ours: [] })
}

beforeEach(async () => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  draft = await supplyDraft()
  reply = {}
  byColumn = null
  stored = null
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  toastSuccess.mockReset()
  toastError.mockReset()
  toastShown.mockReset()
  replace.mockReset()
  push.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : null
      sent.push({ url, method, body })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url === "/api/v1/contract-templates/import-docx") {
        const column = body instanceof FormData ? body.get("column") : null
        return json({ success: true, data: { ...draft, fileName: "Договор поставки.docx", ...reply, ...(byColumn?.[column === null ? "none" : String(column)] ?? {}) } })
      }
      // a template of the organization: read, saved (the Word file's text keeps the one it replaces), put back
      if (stored && url === `/api/v1/contract-templates/${stored.id}`) {
        if (method === "GET") return json({ success: true, data: stored })
        const put = body as Record<string, unknown>
        const previous = put.keepPrevious
          ? { kind: "replaced", at: "2026-12-08T10:00:00.000Z", byName: "Rəşad", name: stored.name, clauses: (stored.clauses as unknown[]).length, version: stored.version }
          : (stored.previous ?? null)
        const { keepPrevious: _flag, ...fields } = put
        const before = stored
        stored = { ...stored, ...fields, version: Number(stored.version) + 1, previous, kept: put.keepPrevious ? before : stored.kept }
        return json({ success: true, data: stored })
      }
      if (stored && url === `/api/v1/contract-templates/${stored.id}/restore-previous`) {
        const kept = stored.kept as Record<string, unknown> | undefined
        if (!kept) return json({ error: "No earlier text", code: "NO_PREVIOUS" }, 409)
        const present = stored
        stored = {
          ...kept,
          version: Number(present.version) + 1,
          kept: present,
          previous: { kind: "restored", at: "2026-12-09T09:00:00.000Z", byName: "Rəşad", name: present.name, clauses: (present.clauses as unknown[]).length, version: present.version },
        }
        return json({ success: true, data: stored })
      }
      const starter = /\/contract-templates\/starters\/([\w-]+)$/.exec(url)
      if (method === "GET" && starter) {
        const found = starterByKey(starter[1])!
        return json({ success: true, data: { starter: { key: found.key, textLang: found.lang, ...starterAsLibraryTemplate(found) }, variantId: null } })
      }
      return json({ success: true, data: { id: "tpl-new" } }, 201)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const $ = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T>(selector)
const byText = (text: string, selector = "button") => [...container.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.trim() === text)
async function click(el: Element | null | undefined) {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
async function choose(select: HTMLSelectElement | null, value: string) {
  if (!select) throw new Error("no select")
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await flush()
}
async function upload(name = "Договор поставки.docx") {
  const input = $<HTMLInputElement>('[data-testid="word-file"]')!
  const file = new File([new Uint8Array([0x50, 0x4b])], name, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })
  Object.defineProperty(input, "files", { value: [file], configurable: true })
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })))
  await flush()
}
const sheetChips = () => [...container.querySelectorAll('[data-testid="template-sheet"] [data-field]')].map((el) => `${el.getAttribute("data-kind")}:${el.textContent}`)
const chipOf = (id: string) => container.querySelector(`[data-testid="template-sheet"] [data-field="${id}"]`)
const placeAt = (before: RegExp) => draft.places.find((p) => before.test(p.before))!
const steps = () => [...container.querySelectorAll('[data-testid="word-steps"] li')].map((li) => li.getAttribute("data-state"))
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })

async function mount() {
  await act(async () => root.render(createElement(TemplatePage, { templateId: null })))
  await flush()
}

describe("«Загрузить из Word» on a new template", () => {
  it("the file's text lands on the sheet: head, clauses, chips coloured by what the CRM will do", async () => {
    await mount()
    expect($('[data-testid="word-drop"]')).not.toBeNull()
    await upload()

    const call = sent.find((s) => s.url === "/api/v1/contract-templates/import-docx")!
    expect(call.method).toBe("POST")
    expect((call.body as FormData).get("file")).toBeInstanceOf(File)
    expect($('[data-testid="word-drop"]')).toBeNull()
    expect($('[data-testid="word-banner"]')?.textContent).toContain('"file":"Договор поставки.docx"')
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Договор поставки")
    expect($<HTMLSelectElement>("#tpl-type")!.value).toBe("supply")
    // the title in the middle, the head's number and date, two clauses; the requisites table is not on the sheet
    expect($('[data-testid="clause-1"] textarea')?.getAttribute("aria-label")).toBeTruthy()
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("ДОГОВОР ПОСТАВКИ")
    expect(($('[data-testid="clause-2"] textarea') as HTMLTextAreaElement).value).toBe("1. Предмет договора")
    expect($('[data-testid="clause-3"]')).toBeNull()
    expect(sheetChips()).toEqual([
      "auto:fieldContractNumber",
      "auto:fieldContractDate",
      // a company named in the document is its side's name: the template does not carry it into every contract
      "auto:stdSideOur · stdPart_name",
      "auto:stdSideOur · stdPart_director",
      "auto:stdSideCounterparty · stdPart_name",
      "asked:Наименование товара",
      "asked:В течение … дней",
    ])
    // the panel opens on «Из Word» with the role question and the groups
    expect($('[data-testid="word-panel"]')).not.toBeNull()
    expect(byText("Поставщик")?.getAttribute("aria-pressed")).toBe("true")
    expect($('[data-testid="word-group-auto"]')?.textContent).toContain("wordGroupAuto · 5")
    expect($('[data-testid="word-group-ask"]')?.textContent).toContain("wordGroupAsk · 2")
    expect($('[data-testid="word-not-carried"]')?.textContent).toContain("wordImages")
  })

  it("«Кто вы» and each place's choice redraw the chips; «Вернуть» brings the requisites back", async () => {
    await mount()
    await upload()
    const director = placeAt(/в лице директора $/u)
    await click(byText("Покупатель"))
    expect(chipOf(director.id)?.textContent).toBe("stdSideCounterparty · stdPart_director")

    const days = placeAt(/в течение $/u)
    await choose($<HTMLSelectElement>(`[data-testid="word-choice-${days.id}"]`), "keep")
    expect(chipOf(days.id)?.getAttribute("data-kind")).toBe("keep")
    expect(chipOf(days.id)?.textContent).toBe("____")

    // a chip clicked on the sheet is the row picked in the panel
    const goods = draft.places.find((p) => p.text === "[наименование товара]")!
    await click(chipOf(goods.id))
    expect($(`[data-testid="word-place-${goods.id}"]`)?.className).toContain("border-primary")

    await click($('[data-testid="word-restore"]'))
    expect(($('[data-testid="clause-3"] textarea') as HTMLTextAreaElement).value).toBe("2. Реквизиты сторон")
    expect($('[data-testid="word-restore"]')).toBeNull()
    // «Вернуть в текст» is a step like a clause removed: the header's «Вернуть» takes it back
    expect(toastShown).toHaveBeenCalledWith("undoneRestore", expect.anything())
    await click($('[data-testid="template-undo"]'))
    expect($('[data-testid="clause-3"]')).toBeNull()
    expect($('[data-testid="word-restore"]')).not.toBeNull()
    // and once more forward
    await click($('[data-testid="word-restore"]'))
    expect(($('[data-testid="clause-3"] textarea') as HTMLTextAreaElement).value).toBe("2. Реквизиты сторон")
  })

  it("«Сохранить шаблон» sends fields and questions, no place markers; the page goes on from what was saved", async () => {
    await mount()
    await upload()
    await click(byText("Покупатель"))
    const goods = draft.places.find((p) => p.text === "[наименование товара]")!
    const label = $<HTMLInputElement>(`[data-testid="word-label-${goods.id}"]`)!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(label, "Что поставляем?")
      label.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await flush()

    await click($('[data-testid="template-save"]'))
    const save = sent.find((s) => s.url === "/api/v1/contract-templates" && s.method === "POST")!
    const body = save.body as { name: string; clauses: Array<{ title: string; body: string }>; variables: Array<{ name: string; label?: string; type: string }>; defaultContractType: string }
    const text = body.clauses.map((c) => c.body).join("\n")
    expect(text).not.toMatch(/__w\d/u)
    expect(body.clauses[0].body.startsWith("№ {{contract_number}}\n\nг. Баку, {{contract_date}}\n\n")).toBe(true)
    expect(text).toContain("в лице директора {{counterparty_director}}")
    expect(text).toContain("и {{our_name}}, именуемое в дальнейшем «Покупатель»")
    expect(body.variables.find((v) => v.label === "Что поставляем?")).toMatchObject({ type: "string" })
    expect(body.variables.find((v) => v.label === "В течение … дней")).toMatchObject({ type: "number" })
    expect(body.defaultContractType).toBe("supply")
    expect(replace).toHaveBeenCalledWith("/contracts/templates/tpl-new?created=1")
    // the markers are gone from the page too: the chips are the saved fields
    expect($('[data-testid="word-banner"]')).toBeNull()
    expect(sheetChips()).toContain("auto:stdSideCounterparty · stdPart_director")
    expect(sheetChips()).toContain("asked:Что поставляем?")
  })

  it("over a text already written, the page asks before the file replaces it", async () => {
    await mount()
    const title = $<HTMLTextAreaElement>('[data-testid="clause-1"] textarea')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(title, "Мой пункт")
      title.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await flush()
    expect($('[data-testid="word-drop"]')).toBeNull()
    await upload()
    expect(sent.some((s) => s.url === "/api/v1/contract-templates/import-docx")).toBe(false)
    expect(container.textContent).toContain("wordReplaceTitle")
    await click(byText("wordReplaceConfirm"))
    expect(sent.some((s) => s.url === "/api/v1/contract-templates/import-docx")).toBe(true)
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("ДОГОВОР ПОСТАВКИ")
  })

  it("the empty page says how: three steps, «Как это работает» opens the article", async () => {
    await mount()
    expect($('[data-testid="word-drop-steps"]')?.querySelectorAll("li")).toHaveLength(3)
    expect($('[data-testid="fields-word-note"]')?.textContent).toBe("fieldsWordNote")
    await click($('[data-testid="word-how"]'))
    expect($('[data-testid="help-drawer"]')?.getAttribute("data-slug")).toBe("contract-templates")
  })

  it("the steps lead: who you are, then the check, then «Сохранить» — each lit in its turn", async () => {
    await mount()
    await upload()
    // the file names no side by our requisites: the page guesses and says so
    expect(steps()).toEqual(["now", "next", "next"])
    expect($('[data-testid="word-role-guess"]')?.textContent).toBe("wordRoleNotFound")
    expect($('[data-testid="word-fill-requisites"]')).toBeNull()

    await click($('[data-testid="word-role-b"]'))
    expect(steps()).toEqual(["done", "now", "next"])

    await click($('[data-testid="word-checked"]'))
    expect(steps()).toEqual(["done", "done", "now"])
    expect($('[data-testid="word-checked"]')).toBeNull()
    expect($('[data-testid="word-save-step"]')?.textContent).toContain('wordSaveText {"fields":5,"questions":2}')

    await click($('[data-testid="word-save"]'))
    expect(sent.some((s) => s.url === "/api/v1/contract-templates" && s.method === "POST")).toBe(true)
  })

  it("a side found by our requisites is said, not asked: the check is the step now", async () => {
    draft = { ...draft, roleBy: "ООО «Ромашка»" }
    await mount()
    await upload()
    expect($('[data-testid="word-role-found"]')?.textContent).toBe('wordRoleFound {"name":"ООО «Ромашка»"}')
    expect($('[data-testid="word-role-guess"]')).toBeNull()
    expect(steps()).toEqual(["done", "now", "next"])
  })

  it("without «Наши реквизиты» the admin fills them in a sheet, and the page stays where it was", async () => {
    reply = { requisites: { filled: false, editable: true } }
    await mount()
    await upload()
    expect($('[data-testid="word-role-guess"]')?.textContent).toContain("wordRoleNoRequisites")
    await click($('[data-testid="word-fill-requisites"]'))
    expect(document.querySelector('[data-testid="template-our-sheet"]')).not.toBeNull()
    await click(document.querySelector('[data-testid="requisites-save"]'))
    expect(sent.find((s) => s.url === "/api/v1/settings/invoice" && s.method === "PUT")).toBeTruthy()
    expect(toastSuccess).toHaveBeenCalledWith("ourSaved")
    expect(document.querySelector('[data-testid="template-our-sheet"]')).toBeNull()
    // the file read stays on the page; the next file is read against the requisites
    expect($('[data-testid="word-role-guess"]')?.textContent).toBe("wordRoleNotFound")
    expect($('[data-testid="word-fill-requisites"]')).toBeNull()
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("ДОГОВОР ПОСТАВКИ")
  })

  it("someone who may not change the requisites is sent to the administrator, not to a form", async () => {
    reply = { requisites: { filled: false, editable: false } }
    await mount()
    await upload()
    expect($('[data-testid="word-role-guess"]')?.textContent).toContain("wordRequisitesByAdmin")
    expect($('[data-testid="word-fill-requisites"]')).toBeNull()
  })

  it("a contract signed with a client asks to read its terms, naming the party we are not", async () => {
    await mount()
    await upload()
    // a form with a blank second party says nothing
    expect($('[data-testid="word-client-warning"]')).toBeNull()

    await act(async () => root.unmount())
    root = createRoot(container)
    draft = { ...draft, named: { a: "ООО «Ромашка»", b: "ООО «Лютик»" } }
    await mount()
    await upload()
    const warning = () => $('[data-testid="word-client-warning"]')?.textContent ?? ""
    expect(warning()).toContain('wordClientNamed {"name":"ООО «Лютик»"}')
    expect(warning()).toContain("wordClientCheck")
    // «Кто вы» decides which of the two is the client
    await click($('[data-testid="word-role-b"]'))
    expect(warning()).toContain('wordClientNamed {"name":"ООО «Ромашка»"}')
  })

  it("an appendix cut from the contract is named, and «Вернуть» brings it back as a clause — a step undone like any", async () => {
    draft = { ...draft, appendix: { title: "Приложение № 1 к Договору", body: "Приложение № 1 к Договору\nСпецификация\nСтол — 10 шт.", count: 1 } }
    await mount()
    await upload()
    expect($('[data-testid="word-appendix"]')?.textContent).toContain('wordAppendixTitle {"count":1}')
    expect($('[data-testid="word-appendix"]')?.textContent).toContain('wordAppendix {"title":"Приложение № 1 к Договору"}')

    await click($('[data-testid="word-restore-appendix"]'))
    expect(($('[data-testid="clause-3"] textarea') as HTMLTextAreaElement).value).toBe("Приложение № 1 к Договору")
    expect($('[data-testid="clause-3"]')?.textContent).toContain("Стол — 10 шт.")
    expect($('[data-testid="clause-3"]')?.textContent).not.toContain("Приложение № 1 к Договору\nСпецификация")
    expect($('[data-testid="word-appendix"]')).toBeNull()

    await click($('[data-testid="template-undo"]'))
    expect($('[data-testid="clause-3"]')).toBeNull()
    expect($('[data-testid="word-appendix"]')).not.toBeNull()
  })

  it("the pointer on a chip says where its value comes from", async () => {
    await mount()
    await upload()
    const number = chipOf(placeAt(/№ $/u).id)!
    await act(async () => { number.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })) })
    expect($('[data-testid="chip-hint"]')).toBeNull()
    await wait(250)
    expect($('[data-testid="chip-hint"]')?.textContent).toBe('chipHintAuto {"from":"chipFromContract"}')

    const goods = chipOf(draft.places.find((p) => p.text === "[наименование товара]")!.id)!
    await act(async () => { goods.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })) })
    await wait(250)
    expect($('[data-testid="chip-hint"]')?.textContent).toBe('chipHintAsk {"label":"Наименование товара"}')
  })

  it("a refusal is said in words and leaves the page as it was", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ success: false, code: "UNSUPPORTED_FILE" }) }) as Response),
    )
    await mount()
    await upload("Договор.doc")
    expect(toastError).toHaveBeenCalledWith("wordError_UNSUPPORTED_FILE")
    expect($('[data-testid="word-drop"]')).not.toBeNull()
    expect($('[data-testid="word-banner"]')).toBeNull()
  })
})

describe("a template that exists takes the person's own Word file (owner 2026-12-08)", () => {
  async function mountReady(from = "") {
    window.history.replaceState(null, "", `/contracts/templates/new?starter=service${from}`)
    await act(async () => root.render(createElement(TemplatePage, { templateId: null, starterKey: "service" })))
    await flush()
  }
  afterEach(() => window.history.replaceState(null, "", "/"))

  it("on a ready-made one the file takes its place: one row in the list, saved under the ready one's key", async () => {
    await mountReady()
    expect($('[data-testid="ready-word-choose"]')!.textContent).toBe("readyWordAction")
    await upload()
    // the ready-made text is on the page, so the file asks first — and says it takes the ready one's place
    expect(sent.some((s) => s.url === "/api/v1/contract-templates/import-docx")).toBe(false)
    expect(container.ownerDocument.body.textContent).toContain('wordReplaceBodyReady {"file":"Договор поставки.docx"}')
    await click(byText("wordReplaceConfirm"))
    expect(sent.some((s) => s.url === "/api/v1/contract-templates/import-docx")).toBe(true)
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("ДОГОВОР ПОСТАВКИ")
    // the ready one's name stays — it is that template, now the organization's text; its description was the CRM's
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe(starterByKey("service")!.name)
    expect($<HTMLInputElement>("#tpl-description")!.value).toBe('wordDescription {"file":"Договор поставки.docx"}')
    expect($('[data-testid="ready-word"]')).toBeNull()

    await click($('[data-testid="template-save"]'))
    const save = sent.find((s) => s.url === "/api/v1/contract-templates" && s.method === "POST")!
    const body = save.body as { starterKey?: string; clauses: Array<{ body: string }> }
    expect(body.starterKey).toBe("service")
    expect(body.clauses.map((c) => c.body).join("\n")).not.toMatch(/__w\d/u)
  })

  it("opened by the list's «Заменить своим файлом Word», the page lights its Word button", async () => {
    await mountReady("&from=word")
    expect($('[data-testid="word-upload"]')!.className).toContain("ring-primary")
    expect(document.activeElement).toBe($('[data-testid="word-upload"]'))
  })
})

describe("what the page says aloud about a file (owner 2026-12-08: «видишь риски?» → «Да, делай»)", () => {
  it("an ordinary file: no word about columns, a third party or an unnamed side", async () => {
    await mount()
    await upload()
    expect($('[data-testid="word-panel"]')).not.toBeNull()
    expect($('[data-testid="word-columns"]')).toBeNull()
    expect($('[data-testid="word-extra-parties"]')).toBeNull()
    expect($('[data-testid="word-unnamed"]')).toBeNull()
  })

  it("a contract typed in two columns: the page says first which column it took, and reads the other — or both — from the same file", async () => {
    const samples = ["XİDMƏT MÜQAVİLƏSİ № ______", "SERVICE AGREEMENT No. ______"]
    byColumn = {
      none: { name: "Xidmət müqaviləsi", columns: { samples, taken: 0 } },
      "0": { name: "Xidmət müqaviləsi", columns: { samples, taken: 0 } },
      "1": { name: "Service agreement", columns: { samples, taken: 1 } },
      whole: { name: "Xidmət müqaviləsi Service agreement", columns: { samples, taken: null } },
    }
    await mount()
    await upload("Müqavilə.docx")
    const block = () => $('[data-testid="word-columns"]')!
    const reads = () => sent.filter((s) => s.url === "/api/v1/contract-templates/import-docx")
    // nothing was asked: the server read the left column, and the page says so — it is not a warning
    expect((reads()[0].body as FormData).get("column")).toBeNull()
    expect(block().getAttribute("data-taken")).toBe("0")
    expect(block().textContent).toContain("wordColumnsTitle")
    expect(block().textContent).toContain('wordColumnsTaken {"column":"wordColumnLeft"}')
    expect(block().className).not.toContain("amber")
    // each column is offered by how it begins; the one taken is marked and not pressed again
    expect($('[data-testid="word-column-0"]')!.textContent).toContain("XİDMƏT MÜQAVİLƏSİ № ______")
    expect($('[data-testid="word-column-1"]')!.textContent).toContain("SERVICE AGREEMENT No. ______")
    expect($('[data-testid="word-column-0"]')!.getAttribute("aria-pressed")).toBe("true")
    expect($<HTMLButtonElement>('[data-testid="word-column-0"]')!.disabled).toBe(true)
    // the block stands before the steps: it is the first thing to settle
    expect(block().compareDocumentPosition($('[data-testid="word-steps"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Xidmət müqaviləsi")

    await click($('[data-testid="word-column-1"]'))
    expect(reads()).toHaveLength(2)
    const again = reads()[1].body as FormData
    expect(again.get("column")).toBe("1")
    expect((again.get("file") as File).name).toBe("Müqavilə.docx")
    expect(block().getAttribute("data-taken")).toBe("1")
    expect(block().textContent).toContain('wordColumnsTaken {"column":"wordColumnRight"}')
    expect($('[data-testid="word-column-1"]')!.getAttribute("aria-pressed")).toBe("true")
    // the name the file gave follows the file read again
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Service agreement")

    // «both together» is for a table of two columns that is one text: the page then warns what it means
    await click($('[data-testid="word-column-whole"]'))
    expect((reads()[2].body as FormData).get("column")).toBe("whole")
    expect(block().getAttribute("data-taken")).toBe("whole")
    expect(block().textContent).toContain("wordColumnsWhole")
    expect(block().className).toContain("amber")
    expect($('[data-testid="word-column-whole"]')).toBeNull()

    await click($('[data-testid="word-column-0"]'))
    expect((reads()[3].body as FormData).get("column")).toBe("0")
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Xidmət müqaviləsi")
  })

  it("a name the person wrote stays when another column is read", async () => {
    const samples = ["A", "B"]
    byColumn = { none: { columns: { samples, taken: 0 } }, "1": { name: "Service agreement", columns: { samples, taken: 1 } } }
    await mount()
    await upload()
    const name = $<HTMLInputElement>("#tpl-name")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Наш договор")
      name.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click($('[data-testid="word-column-1"]'))
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Наш договор")
  })

  it("a third party and a side without a name are named in the check, by the roles the file gives", async () => {
    reply = { extraParties: ["Zamin"], unnamed: ["b"] }
    await mount()
    await upload()
    const check = $('[data-testid="word-check"]')!
    expect(check.querySelector('[data-testid="word-extra-parties"]')!.textContent).toContain("wordExtraTitle")
    expect(check.querySelector('[data-testid="word-extra-parties"]')!.textContent).toContain('"roles":"«Zamin»"')
    // the second party of this file is «Покупатель»
    expect(check.querySelector('[data-testid="word-unnamed"]')!.textContent).toContain('wordUnnamedTitle {"roles":"«Покупатель»","count":1}')
    expect(check.querySelector('[data-testid="word-unnamed"]')!.textContent).toContain("wordUnnamedText")
  })
})

describe("a Word file over a template of the organization's own keeps the text it replaces (2026-12-08)", () => {
  const OWN = {
    id: "tpl-1",
    name: "Наш договор услуг",
    description: "Свой текст",
    starterKey: null,
    defaultContractType: "service_agreement",
    defaultDurationMonths: 12,
    version: 3,
    clauses: [{ id: "k1", title: "1. Предмет", body: "Исполнитель оказывает услуги {{counterparty_name}}." }],
    variables: [{ name: "counterparty_name", type: "string", required: false }],
    previous: null,
  }
  async function mountOwn() {
    stored = { ...OWN }
    await act(async () => root.render(createElement(TemplatePage, { templateId: "tpl-1" })))
    await flush()
  }
  const dialogButton = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button, dialog button')].filter((b) => b.textContent?.trim() === text).pop() ?? [...document.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent?.trim() === text).pop()
  const puts = () => sent.filter((s) => s.url === "/api/v1/contract-templates/tpl-1" && s.method === "PUT")

  it("the file's text is saved with «keep the previous»; the page then offers the way back, and takes it", async () => {
    await mountOwn()
    expect($('[data-testid="previous-text"]')).toBeNull()
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("1. Предмет")

    await upload()
    // the page asks first, and says the text is not lost
    expect(document.body.textContent).toContain('wordReplaceBodyKept {"file":"Договор поставки.docx"}')
    await click(byText("wordReplaceConfirm"))
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("ДОГОВОР ПОСТАВКИ")
    // the template's own name is the person's, not the file's
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Наш договор услуг")
    // nothing is kept until the template is saved
    expect($('[data-testid="previous-text"]')).toBeNull()

    await click($('[data-testid="template-save"]'))
    expect(puts()).toHaveLength(1)
    expect((puts()[0].body as { keepPrevious?: boolean }).keepPrevious).toBe(true)
    const banner = () => $('[data-testid="previous-text"]')!
    expect(banner().getAttribute("data-kind")).toBe("replaced")
    expect(banner().textContent).toContain('previousBannerReplaced {"date":"08.12.2026","who":"Rəşad","named":"yes"}')
    expect(banner().textContent).toContain('previousBannerKept {"clauses":1}')

    await click($('[data-testid="previous-restore"]'))
    expect(document.body.textContent).toContain('previousAskBody {"name":"Наш договор услуг","clauses":1}')
    // nothing is unsaved, so nothing is said to be lost
    expect(document.body.textContent).not.toContain("previousAskUnsaved")
    await click(dialogButton("previousRestore"))
    expect(sent.filter((s) => s.url === "/api/v1/contract-templates/tpl-1/restore-previous" && s.method === "POST")).toHaveLength(1)
    // the text from before the file is on the page, saved: nothing to save, nothing to undo
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("1. Предмет")
    expect($('[data-testid="word-panel"]')).toBeNull()
    expect($('[data-testid="template-unsaved"]')).toBeNull()
    expect($('[data-testid="template-undo"]')).toBeNull()
    expect(toastSuccess).toHaveBeenCalledWith("previousRestored")
    // and the Word text is the one kept now: the same button brings it back
    expect(banner().getAttribute("data-kind")).toBe("restored")
    expect(banner().textContent).toContain('previousBannerRestored {"date":"09.12.2026","who":"Rəşad","named":"yes"}')

    await click($('[data-testid="previous-restore"]'))
    await click(dialogButton("previousRestore"))
    expect(($('[data-testid="clause-1"] textarea') as HTMLTextAreaElement).value).toBe("ДОГОВОР ПОСТАВКИ")
  })

  it("an ordinary save keeps nothing, and a template no file replaced has no way back to offer", async () => {
    await mountOwn()
    const name = $<HTMLInputElement>("#tpl-name")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Договор услуг — 2027")
      name.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click($('[data-testid="template-save"]'))
    expect(puts()).toHaveLength(1)
    expect(puts()[0].body).not.toHaveProperty("keepPrevious")
    expect($('[data-testid="previous-text"]')).toBeNull()
  })

  it("with changes not saved, the question says they will be lost; a refusal stays in the dialog in words", async () => {
    stored = { ...OWN, previous: { kind: "replaced", at: "2026-12-08T10:00:00.000Z", byName: null, name: "Старый текст", clauses: 4, version: 2 } }
    await act(async () => root.render(createElement(TemplatePage, { templateId: "tpl-1" })))
    await flush()
    // nobody's name is known: the line says when, and no empty brackets
    expect($('[data-testid="previous-text"]')!.textContent).toContain('"named":"no"')
    const name = $<HTMLInputElement>("#tpl-name")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Переименован")
      name.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await flush()
    await click($('[data-testid="previous-restore"]'))
    expect(document.body.textContent).toContain("previousAskUnsaved")
    // the server has nothing kept after all (another person brought it back and saved over it)
    await click(dialogButton("previousRestore"))
    expect(document.body.textContent).toContain("previousGone")
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Переименован")
    expect(toastSuccess).not.toHaveBeenCalledWith("previousRestored")
  })
})

describe("a PDF or an old .doc instead of a .docx (owner 2026-12-20)", () => {
  async function uploadAs(name: string, type: string) {
    const input = $<HTMLInputElement>('[data-testid="word-file"]')!
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], name, { type })
    Object.defineProperty(input, "files", { value: [file], configurable: true })
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })))
    await flush()
    return file
  }

  it("the file input takes .docx, .doc and PDF", async () => {
    await mount()
    const accept = $<HTMLInputElement>('[data-testid="word-file"]')!.accept.split(",")
    expect(accept).toEqual(expect.arrayContaining([".docx", ".doc", ".pdf", "application/msword", "application/pdf"]))
  })

  it("a PDF is read here: only its paragraphs and its name go to the server, and the panel says it was only text", async () => {
    pdfRead.paragraphs = ["ДОГОВОР ПОСТАВКИ № ______", "1. Предмет договора"]
    pdfRead.refuse = null
    pdfRead.files.length = 0
    reply = { plain: "pdf" }
    await mount()
    const file = await uploadAs("Договор поставки.pdf", "application/pdf")

    expect(pdfRead.files).toEqual([file])
    const body = sent.find((s) => s.url === "/api/v1/contract-templates/import-docx")!.body as FormData
    expect(body.get("file")).toBeNull()
    expect(JSON.parse(String(body.get("pdfParagraphs")))).toEqual(["ДОГОВОР ПОСТАВКИ № ______", "1. Предмет договора"])
    expect(body.get("fileName")).toBe("Договор поставки.pdf")
    const notice = $('[data-testid="word-plain"]')!
    expect(notice.textContent).toContain("wordPlainPdfTitle")
    expect(notice.textContent).toContain("wordPlainLead")
    expect(notice.textContent).toContain("wordPlainPdfLines")
  })

  it("a scanned PDF has no text: the page says so in its words and sends nothing", async () => {
    pdfRead.refuse = "NO_TEXT"
    await mount()
    await uploadAs("Skan.pdf", "application/pdf")
    expect(toastError).toHaveBeenCalledWith("wordError_PDF_NO_TEXT")
    expect(sent.some((s) => s.url === "/api/v1/contract-templates/import-docx")).toBe(false)
    expect($('[data-testid="word-drop"]')).not.toBeNull()

    pdfRead.refuse = "TOO_MANY_PAGES"
    await uploadAs("Kitab.pdf", "application/pdf")
    expect(toastError).toHaveBeenCalledWith("wordError_PDF_TOO_MANY_PAGES")
    pdfRead.refuse = null
  })

  it("an old .doc goes as the file, and the panel says only its text was read", async () => {
    reply = { plain: "doc" }
    await mount()
    await uploadAs("Договор поставки.doc", "application/msword")
    const body = sent.find((s) => s.url === "/api/v1/contract-templates/import-docx")!.body as FormData
    expect((body.get("file") as File).name).toBe("Договор поставки.doc")
    expect(body.get("pdfParagraphs")).toBeNull()
    const notice = $('[data-testid="word-plain"]')!
    expect(notice.textContent).toContain("wordPlainDocTitle")
    expect(notice.textContent).not.toContain("wordPlainPdfLines")
  })

  it("a .docx shows no such notice", async () => {
    reply = {}
    await mount()
    await upload()
    expect($('[data-testid="word-panel"]')).not.toBeNull()
    expect($('[data-testid="word-plain"]')).toBeNull()
  })
})
