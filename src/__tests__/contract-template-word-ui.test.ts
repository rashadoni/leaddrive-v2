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
      if (url === "/api/v1/contract-templates/import-docx") return json({ success: true, data: { ...draft, fileName: "Договор поставки.docx", ...reply } })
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
