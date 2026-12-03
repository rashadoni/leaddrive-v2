// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastSuccess = vi.fn()
const toastError = vi.fn()
const toastShown = vi.fn()
const toastDismiss = vi.fn()
const replace = vi.fn()
const push = vi.fn()
vi.mock("sonner", () => ({
  toast: Object.assign((m: string, options?: unknown) => toastShown(m, options), {
    success: (m: string) => toastSuccess(m),
    error: (m: string) => toastError(m),
    dismiss: (id?: string) => toastDismiss(id),
  }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push }) }))
// a plain link: what the page does with a click on it is the subject here, not the router's prefetching
vi.mock("next/link", async () => {
  const { createElement: h } = await import("react")
  return { default: ({ href, children, ...rest }: { href: string; children?: unknown }) => h("a", { href, ...rest }, children as never) }
})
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
import { starterAsLibraryTemplate, starterByKey } from "@/lib/clm/starter-templates"

/**
 * The template page (owner 2026-12-02, mock «Шаблон договора»), on real React and the real TipTap
 * editor in jsdom, the server stood in by `fetch`: an old template opens with its fields as chips,
 * «+ Field» and «New question» put chips into the text, the side panel says what is wrong, the
 * preview shows the contract, and what is saved is the same `{{name}}` text with its variables.
 *
 * The text as a sheet (owner 2026-12-03, mock «Шаблон договора, вид 2»): the ready-made opening is its
 * head and one block with a switch, a clause's tools show only under the clause clicked, the side panel
 * says where a field stands as the contract reads it, and an opening saved earlier is written with one
 * field per side.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []

const OWN = {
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

let TEMPLATE: { id: string; [key: string]: unknown } = OWN

beforeEach(() => {
  TEMPLATE = OWN
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  toastSuccess.mockReset()
  toastError.mockReset()
  toastShown.mockReset()
  toastDismiss.mockReset()
  replace.mockReset()
  push.mockReset()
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
async function type(input: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
  if (!input) throw new Error("no input")
  const setter = Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!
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
const select = (clause: number) => click($(`[data-testid="clause-${clause}"]`))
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
    // a clause's tools show only under the clause clicked
    expect($('[data-testid="clause-tools"]')).toBeNull()
    await select(2)
    expect(container.querySelectorAll('[data-testid="clause-tools"]')).toHaveLength(1)
    expect($<HTMLSelectElement>('[data-testid="show-2"]')!.value).toBe("yes:catdirilma")
    // a text that numbers nothing has no head: its first clause is a clause
    expect($('[data-testid="clause-1"] textarea')!.className).not.toContain("text-center")
    // the side panel: what the CRM fills, what the wizard asks, what is wrong
    const panel = $('[data-testid="fields-panel"]')!.textContent!
    expect($('[data-testid="auto-rows"]')!.textContent).toContain("autoParties")
    expect(panel).toContain("stdSideCounterparty · stdPart_name")
    expect($('[data-testid="question-mal_adi"]')!.textContent).toContain('placeTitled {"title":"Predmet"}')
    expect($('[data-testid="question-catdirilma"]')!.textContent).toContain("decides")
    expect($('[data-testid="question-catdirilma"]')!.textContent).toContain("Çatdırılma")
    const checks = $('[data-testid="checks"]')!.textContent!
    expect(checks).toContain("Vahidin qiyməti")
    expect(checks).toContain("unusedNote")
    expect(checks).toContain("{{srok}}")
    expect(checks).toContain("missingNote")
  })

  it("«+ Field» puts a chip into the clause, and a new question is made, named and put there too", async () => {
    await mount()
    await select(1)
    await click($('[data-testid="add-field-1"]'))
    const menu = $('[data-testid="field-menu"]')!
    expect(menu.textContent).toContain("groupContract")
    await click(byText("fieldContractAmount"))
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

  it("the preview starts from each question's own answer: the ready-made role, the city", async () => {
    TEMPLATE = { id: "tpl-1", ...starterAsLibraryTemplate(starterByKey("service")!) }
    await mount()
    await click(byText("previewTab"))
    const doc = $('[data-testid="preview-document"]')!.textContent!
    expect(doc).toContain("Bakı şəhəri")
    expect(doc).toContain("(bundan sonra — «İcraçı»), bir tərəfdən")
    expect(doc.indexOf("stdSideOur")).toBeLessThan(doc.indexOf("stdSideCounterparty"))
    expect(doc).toContain("10 bank günü")
    // the wording the answer did not pick is not reported as a missing clause
    expect(doc).not.toContain("hiddenClause")
    expect(container.querySelector<HTMLInputElement>('[data-testid="preview-panel"] input[type="checkbox"]')!.checked).toBe(true)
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
    await select(2)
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
    const title = container.querySelector<HTMLTextAreaElement>('[data-testid="clause-1"] textarea')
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
  it("lays a ready-made text out as a sheet: the head, one block per place, a switch between the wordings", async () => {
    TEMPLATE = { id: "tpl-1", ...starterAsLibraryTemplate(starterByKey("service")!) }
    await mount()
    expect($('[data-testid="template-sheet"]')).not.toBeNull()
    expect($('[data-testid="upgraded-note"]')).toBeNull()
    // the head: the name in the middle, the number, place and date, then the opening with one chip per side
    expect($('[data-testid="clause-1"] textarea')!.className).toContain("text-center")
    expect(chips(1)).toEqual([
      "contract_number:auto:fieldContractNumber",
      "city:asked:Şəhər",
      "contract_date:auto:fieldContractDate",
      "our_intro:auto:stdSideOur",
      "counterparty_intro:auto:stdSideCounterparty",
    ])
    // the opening «they provide» is not a second card: the switch shows it in the same place
    expect($('[data-testid="clause-2"]')).toBeNull()
    expect($<HTMLButtonElement>('[data-testid="variant-1"]')!.getAttribute("aria-pressed")).toBe("true")
    await click($('[data-testid="variant-2"]'))
    expect($('[data-testid="clause-1"]')).toBeNull()
    expect(chips(2).slice(3)).toEqual(["counterparty_intro:auto:stdSideCounterparty", "our_intro:auto:stdSideOur"])
    // ten places of the contract on the sheet, two of them with two wordings; the term shows «does not renew»
    expect(container.querySelectorAll('[data-testid="template-sheet"] > [data-testid^="clause-"]')).toHaveLength(10)
    expect(container.querySelectorAll('[data-testid^="variant-"]')).toHaveLength(4)
    const term = [...container.querySelectorAll<HTMLElement>('[data-testid^="clause-"]')].find((el) => el.querySelector("textarea")?.value.startsWith("8."))!
    expect(term.querySelector('[aria-pressed="true"]')!.textContent).toBe("no")
    // one clause at a time has its tools
    await select(3)
    expect(container.querySelectorAll('[data-testid="clause-tools"]')).toHaveLength(1)
    expect($('[data-testid="clause-3"] [data-testid="clause-tools"]')).not.toBeNull()
    // the side panel says where each question stands as the contract reads it
    expect($('[data-testid="question-city"]')!.textContent).toContain("placeHead")
    expect($('[data-testid="question-city"]')!.textContent).toContain('usually {"value":"Bakı"}')
    expect($('[data-testid="question-service_subject"]')!.textContent).toContain('placeClause {"n":"1"}')
    expect($('[data-testid="question-payment_days"]')!.textContent).toContain('placeClause {"n":"2"}')
    expect($('[data-testid="question-we_provide"]')!.textContent).toContain("chooses")
    expect($('[data-testid="question-we_provide"]')!.textContent).toContain("placeOpening")
    const auto = $('[data-testid="auto-rows"]')!.textContent!
    for (const row of ["autoParties", "autoPartiesIntro", "autoTerms", "autoRenewRow"]) expect(auto).toContain(row)
  })

  it("renaming the role question keeps its answer: the opening does not turn around", async () => {
    TEMPLATE = { id: "tpl-1", ...starterAsLibraryTemplate(starterByKey("service")!) }
    await mount()
    await click(byText("edit", '[data-testid="question-we_provide"] button'))
    await type($<HTMLInputElement>("#q-label"), "Xidməti biz göstəririk")
    await click(inForm("save"))
    expect($<HTMLButtonElement>('[data-testid="variant-1"]')!.getAttribute("aria-pressed")).toBe("true")
    await click($('[data-testid="template-save"]'))
    const put = sent.find((s) => s.method === "PUT")!.body as { variables: Array<{ name: string; label?: string; default?: unknown }> }
    expect(put.variables.find((v) => v.name === "we_provide")).toMatchObject({ label: "Xidməti biz göstəririk", default: true })
  })

  it("an opening saved earlier is written with one field per side, and saved so with who signs still asked", async () => {
    const service = starterAsLibraryTemplate(starterByKey("service")!)
    const twoParts = (body: string) => body.replace(/\{\{(our|counterparty)_intro\}\}( \(bundan sonra — «[^»]+»\))/g, "{{$1_named}}$2{{$1_represented}}")
    TEMPLATE = {
      id: "tpl-1",
      ...service,
      clauses: service.clauses.map((c) => ({ ...c, body: twoParts(c.body) })),
      variables: service.variables.map((v) => (v.name.endsWith("_intro") ? { ...v, name: v.name.replace("_intro", "_named") } : v)),
    }
    await mount()
    expect($('[data-testid="upgraded-note"]')!.textContent).toBe("upgradedNote")
    expect(chips(1).map((c) => c.split(":")[0])).toEqual(["contract_number", "city", "contract_date", "our_intro", "counterparty_intro"])
    await click($('[data-testid="template-save"]'))
    expect(toastError.mock.calls).toEqual([])
    const put = sent.find((s) => s.method === "PUT")!.body as { clauses: Array<{ body: string }>; variables: Array<{ name: string }> }
    expect(put.clauses.map((c) => c.body)).toEqual(service.clauses.map((c) => c.body))
    const names = put.variables.map((v) => v.name)
    expect(names).toEqual(expect.arrayContaining(["our_intro", "counterparty_intro", "our_represented", "counterparty_represented"]))
    expect(names).not.toContain("our_named")
    expect($('[data-testid="upgraded-note"]')).toBeNull()
  })
})

/**
 * Taking an action back (owner 2026-12-03: «как отменить? тут только удалить»): a removed clause comes back from
 * the line under the page, from the header's «Вернуть» and from Cmd+Z, with its text; leaving with unsaved changes
 * asks first, and a page with nothing unsaved lets the link go.
 */
describe("taking back and leaving", () => {
  const removeSecond = async () => {
    await select(2)
    await click($('[data-testid="clause-2"] [aria-label="removeClause"]'))
  }
  const secondText = () => $('[data-testid="clause-2"] [contenteditable="true"]')?.textContent
  const leaveDialog = () => [...document.body.querySelectorAll("h2, [role='dialog'] *")].some((el) => el.textContent?.includes("leaveTitle"))
  // a click the page lets go reaches the window untouched; a click it holds back never gets there
  const passed: boolean[] = []
  const recordLink = (e: Event) => {
    if (!(e.target as Element | null)?.closest?.("a[href]")) return
    passed.push(!e.defaultPrevented)
    e.preventDefault() // jsdom does not navigate anyway; this keeps it from saying so
  }
  beforeEach(() => {
    passed.length = 0
    window.addEventListener("click", recordLink)
  })
  afterEach(() => window.removeEventListener("click", recordLink))
  const cancelLink = () => $<HTMLAnchorElement>('a[href="/contracts/templates"]')

  it("a removed clause comes back with its text from the line that says it was removed", async () => {
    await mount()
    expect($('[data-testid="template-undo"]')).toBeNull()
    await removeSecond()
    expect($('[data-testid="clause-2"]')).toBeNull()
    expect(toastShown).toHaveBeenCalledTimes(1)
    const [message, options] = toastShown.mock.calls[0] as [string, { id: string; action: { label: string; onClick: () => void } }]
    expect(message).toBe('undoneRemove {"title":"Çatdırılma"}')
    expect(options.action.label).toBe("undo")
    await act(async () => options.action.onClick())
    await flush()
    expect(secondText()).toBe("Çatdırılma bizdəndir.")
    expect($<HTMLSelectElement>('[data-testid="show-2"]')!.value).toBe("yes:catdirilma")
    expect(toastDismiss).toHaveBeenCalledWith("template-undo")
    // nothing left to take back
    expect($('[data-testid="template-undo"]')).toBeNull()
  })

  it("the header's «Вернуть» and Cmd+Z take back the latest step; Cmd+Z in a field is the field's own", async () => {
    await mount()
    await removeSecond()
    await click($('[data-testid="template-undo"]'))
    expect(secondText()).toBe("Çatdırılma bizdəndir.")

    await removeSecond()
    const name = $<HTMLInputElement>("#tpl-name")!
    await act(async () => name.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true })))
    await flush()
    expect($('[data-testid="clause-2"]')).toBeNull()
    await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })))
    await flush()
    expect(secondText()).toBe("Çatdırılma bizdəndir.")
  })

  it("a clause moved down goes back up", async () => {
    await mount()
    await select(1)
    await click($('[data-testid="clause-1"] [aria-label="moveDown"]'))
    expect(container.querySelector('[data-testid="clause-1"] [contenteditable="true"]')!.textContent).toBe("Çatdırılma bizdəndir.")
    expect(toastShown.mock.calls[0][0]).toBe("undoneMove")
    await click($('[data-testid="template-undo"]'))
    expect(chips(1).map((c) => c.split(":")[0])).toEqual(["counterparty_name", "mal_adi", "srok"])
  })

  it("leaving with unsaved changes asks first; nothing unsaved, or saved, lets the link go", async () => {
    await mount()
    await click(cancelLink())
    expect(passed).toEqual([true])
    expect(leaveDialog()).toBe(false)

    await type($<HTMLInputElement>("#tpl-name"), "Mebel tədarükü 2027")
    await click(cancelLink())
    expect(passed).toEqual([true])
    expect(leaveDialog()).toBe(true)
    expect(push).not.toHaveBeenCalled()
    // «Остаться»: the dialog closes, the page stays as it was
    await click(byText("cancel", "[role='dialog'] button, button"))
    expect(leaveDialog()).toBe(false)
    expect($<HTMLInputElement>("#tpl-name")!.value).toBe("Mebel tədarükü 2027")

    await click(cancelLink())
    await click(byText("leaveConfirm"))
    expect(push).toHaveBeenCalledWith("/contracts/templates")
  })

  it("after «Сохранить» the link goes without asking", async () => {
    await mount()
    await click(byText("makeQuestion"))
    await type($<HTMLInputElement>("#q-label"), "Müddət, gün")
    await click(inForm("save"))
    await removeSecond()
    await click($('[data-testid="template-save"]'))
    expect(toastError.mock.calls).toEqual([])
    expect(toastSuccess).toHaveBeenCalledWith("templateUpdated")
    await click(cancelLink())
    expect(passed).toEqual([true])
    expect(leaveDialog()).toBe(false)
  })
})
