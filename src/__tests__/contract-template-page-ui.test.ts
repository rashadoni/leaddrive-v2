// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastSuccess = vi.fn()
const toastError = vi.fn()
const replace = vi.fn()
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn() }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)
    t.has = () => true
    return t
  },
}))

import { TemplatePage } from "@/components/contracts/template-page"

/**
 * The template page (owner 2026-12-02, mock «Шаблон договора»), on real React and the real TipTap
 * editor in jsdom, the server stood in by `fetch`: an old template opens with its fields as chips,
 * «+ Field» and «New question» put chips into the text, the side panel says what is wrong, the
 * preview shows the contract, and what is saved is the same `{{name}}` text with its variables.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []

const TEMPLATE = {
  id: "tpl-1",
  name: "Mebel tədarükü",
  description: "",
  defaultContractType: "supply",
  defaultDurationMonths: 12,
  clauses: [
    { id: "c1", title: "Predmet", body: "{{counterparty_name}} üçün {{mal_adi}} göndərilir, {{srok}} gün ərzində." },
    { id: "c2", title: "Çatdırılma", body: "Çatdırılma bizdəndir.", conditional: { var: "catdirilma", equals: "true" } },
  ],
  variables: [
    { name: "mal_adi", type: "string", required: true, label: "Nə göndəririk?" },
    { name: "catdirilma", type: "boolean", required: false, label: "Çatdırılma bizdəndir" },
    { name: "qiymet", type: "number", required: false, label: "Vahidin qiyməti" },
  ],
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  toastSuccess.mockReset()
  toastError.mockReset()
  replace.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (method === "GET") return json({ success: true, data: TEMPLATE })
      return json({ success: true, data: { id: "tpl-new" } }, method === "POST" ? 201 : 200)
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
const inForm = (text: string) => byText(text, '[data-testid="question-form"] button')
async function click(el: Element | null | undefined) {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
async function type(input: HTMLInputElement | null, value: string) {
  if (!input) throw new Error("no input")
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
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
const chips = (clause: number) =>
  [...container.querySelectorAll(`[data-testid="clause-${clause}"] [data-field]`)].map((el) => `${el.getAttribute("data-field")}:${el.getAttribute("data-kind")}:${el.textContent}`)

async function mount(templateId: string | null = "tpl-1") {
  await act(async () => root.render(createElement(TemplatePage, { templateId })))
  await flush()
}

describe("the template page", () => {
  it("opens an old template: its fields are chips with words, its old «true» condition reads «yes»", async () => {
    await mount()
    expect(sent[0]).toMatchObject({ url: "/api/v1/contract-templates/tpl-1", method: "GET" })
    expect(chips(1)).toEqual([
      "counterparty_name:auto:stdSideCounterparty · stdPart_name",
      "mal_adi:asked:Nə göndəririk?",
      "srok:missing:{{srok}}",
    ])
    expect($<HTMLSelectElement>('[data-testid="show-2"]')!.value).toBe("yes:catdirilma")
    // the side panel: what the CRM fills, what the wizard asks, what is wrong
    const panel = $('[data-testid="fields-panel"]')!.textContent!
    expect(panel).toContain("stdSideCounterparty · stdPart_name")
    expect($('[data-testid="question-mal_adi"]')!.textContent).toContain('inClauses {"list":"1"}')
    expect($('[data-testid="question-catdirilma"]')!.textContent).toContain('decides {"list":"2"}')
    const checks = $('[data-testid="checks"]')!.textContent!
    expect(checks).toContain("Vahidin qiyməti")
    expect(checks).toContain("unusedNote")
    expect(checks).toContain("{{srok}}")
    expect(checks).toContain("missingNote")
  })

  it("«+ Field» puts a chip into the clause, and a new question is made, named and put there too", async () => {
    await mount()
    await click($('[data-testid="add-field-1"]'))
    const menu = $('[data-testid="field-menu"]')!
    expect(menu.textContent).toContain("groupContract")
    await click(byText("stdSideContract · stdPart_amount"))
    expect(chips(1).map((c) => c.split(":")[0])).toContain("contract_amount")

    await click($('[data-testid="add-field-1"]'))
    await click(byText("newQuestion"))
    await type($<HTMLInputElement>("#q-label"), "Ödəniş müddəti, gün")
    await click(byText("varTypeNumber"))
    expect($('[data-testid="question-form"]')!.textContent).toContain('qNameNote {"name":"odenish_muddeti_gun"}')
    await click(inForm("qInsert"))
    expect(chips(1)).toContain("odenish_muddeti_gun:asked:Ödəniş müddəti, gün")
    expect($('[data-testid="question-odenish_muddeti_gun"]')!.textContent).toContain("typeNumber · requiredMark")
  })

  it("a field nobody asks becomes a question, and an unused question is removed", async () => {
    await mount()
    await click(byText("makeQuestion"))
    await type($<HTMLInputElement>("#q-label"), "Müddət, gün")
    await click(inForm("save"))
    expect(chips(1)).toContain("srok:asked:Müddət, gün")
    await click(byText("removeQuestion"))
    expect($('[data-testid="checks"]')).toBeNull()
  })

  it("the preview is the contract from sample answers; the yes/no answer decides the clause", async () => {
    await mount()
    await click(byText("previewTab"))
    await type($<HTMLInputElement>("#a-mal_adi"), "ofis kresloları")
    const doc = () => $('[data-testid="preview-document"]')!.textContent!
    expect(doc()).toContain("ofis kresloları göndərilir, ________ gün ərzində.")
    expect(doc()).toContain('hiddenClause {"title":"Çatdırılma","label":"Çatdırılma bizdəndir","answer":"no"}')
    const yes = [...container.querySelectorAll<HTMLInputElement>('[data-testid="preview-panel"] input[type="checkbox"]')][0]
    await click(yes)
    expect(doc()).toContain("Çatdırılma bizdəndir.")
  })

  it("saves the same `{{name}}` text, a real boolean condition, and declares the standard fields it uses", async () => {
    await mount()
    await click(byText("makeQuestion"))
    await type($<HTMLInputElement>("#q-label"), "Müddət, gün")
    await click(inForm("save"))
    await choose($<HTMLSelectElement>('[data-testid="show-2"]'), "no:catdirilma")
    await click($('[data-testid="template-save"]'))
    expect(toastError.mock.calls).toEqual([])
    const put = sent.find((s) => s.method === "PUT")!
    expect(put.url).toBe("/api/v1/contract-templates/tpl-1")
    const body = put.body as { clauses: Array<{ body: string; conditional?: unknown }>; variables: Array<{ name: string }> }
    expect(body.clauses[0].body).toBe("{{counterparty_name}} üçün {{mal_adi}} göndərilir, {{srok}} gün ərzində.")
    expect(body.clauses[1].conditional).toEqual({ var: "catdirilma", equals: false })
    expect(body.variables.map((v) => v.name)).toEqual(["mal_adi", "catdirilma", "qiymet", "srok", "counterparty_name"])
    expect(toastSuccess).toHaveBeenCalledWith("templateUpdated")
  })

  it("a new template with a gap in local letters is not sent, and says why", async () => {
    await mount(null)
    expect(sent).toHaveLength(0)
    await type($<HTMLInputElement>("#tpl-name"), "Yeni")
    const title = container.querySelector<HTMLInputElement>('[data-testid="clause-1"] input')
    await type(title, "Predmet")
    const editor = container.querySelector<HTMLElement>('[data-testid="clause-1"] [contenteditable="true"]')!
    // the text as typed: the editor turns a typed `{{name}}` into a chip on blur, a local-letter one stays text
    await act(async () => {
      editor.innerHTML = "<p>Mal: {{məbləğ}}</p>"
    })
    await flush()
    await click($('[data-testid="template-save"]'))
    expect(sent.filter((s) => s.method !== "GET")).toHaveLength(0)
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("checkBadReference"))
  })
})
