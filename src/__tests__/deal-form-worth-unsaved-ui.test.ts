// @vitest-environment jsdom
/**
 * Two of the four small things from the Dynamics 365 review, as a person meets them in the deal form
 * (owner, 2026-12-06; mock «Сделка: четыре мелочи» — «Давай»). Real components on real React with
 * the Russian copy the owner reads; the server is `fetch`.
 *
 *  - «Зачем это поле»: the administrator's sentence is under ⓘ beside the field; a «worth filling»
 *    field left empty is named on save with that sentence, nothing is sent until «Сохранить так»,
 *    and «Заполнить» takes the person to the field.
 *  - A change is not lost in silence: ×, Esc and «Отмена» with changes ask first and name what was
 *    changed; «Вернуться» keeps the form, «Не сохранять» closes; nothing changed — it closes at once;
 *    a field changed and changed back is not a change.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { readHint } from "./helpers/hint"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const own = ru.ownFields as Record<string, string>
const common = ru.common as Record<string, string>
// The close date is named as the deal's page names it (2026-12-15).
const dealPage = ru.dealPage as Record<string, string>

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", role: "sales", organizationId: "org-1" } }, status: "authenticated" }) }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({ locale: "ru", messages: ru as never, namespace: (namespace || undefined) as never, onError: () => {} })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "ru",
  }
})
vi.mock("@/lib/status-labels", () => ({ useStageLabel: () => (_name: string, display?: string) => display || _name }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { DealForm } from "@/components/deal-form"

const WHY = "Без маржи сделка не попадёт в отчёт по прибыли."
const MARGIN = {
  id: "f-margin", fieldName: "margin", fieldLabel: "Маржа, %", fieldType: "number", options: [],
  isRequired: false, isRecommended: true, adminOnly: false, defaultValue: null, sortOrder: 0, description: WHY,
}
const REGION = {
  id: "f-region", fieldName: "region", fieldLabel: "Регион", fieldType: "text", options: [],
  isRequired: false, isRecommended: true, adminOnly: false, defaultValue: null, sortOrder: 1, description: null,
}

let container: HTMLDivElement
let root: Root
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let closed: boolean[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() }) }
const button = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === text)
async function type(element: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
  expect(element, "the field is on the screen").toBeTruthy()
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => {
    setter.call(element, value)
    element!.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush()
}
const click = async (element: HTMLElement | undefined | null) => {
  expect(element, "the control to click is on the screen").toBeTruthy()
  await act(async () => { element!.click() })
  await flush()
}
const submit = async () => {
  await act(async () => { document.querySelector<HTMLFormElement>("#deal-form")!.requestSubmit() })
  await flush()
}
const ask = () => document.querySelector("[data-unsaved-ask]")
const warning = () => document.querySelector("[data-own-worth-warning]")

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  closed = []
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method || "GET"
    if (method !== "GET") {
      sent.push({ method, url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> })
      return json({ success: true, data: { id: "d-new" } })
    }
    if (url === "/api/v1/deals/naming") return json({ success: true, data: { code: { enabled: false, prefix: "", digits: 5 }, name: { enabled: false, parts: [], separator: " — " }, nextCode: "00001", canEdit: false, actorName: "Leyla" } })
    if (url === "/api/v1/deals/own-fields") return json({ success: true, data: { fields: [MARGIN, REGION], editable: true, mayChangeLocked: false, mayDefine: false } })
    if (url === "/api/v1/pipelines") return json({ success: true, data: [{ id: "p1", name: "Продажи", isDefault: true, stages: [{ id: "s1", name: "LEAD", displayName: "Лид", probability: 10, isWon: false, isLost: false, sortOrder: 0 }] }] })
    if (url.startsWith("/api/v1/companies")) return json({ success: true, data: { companies: [] } })
    if (url.startsWith("/api/v1/campaigns")) return json({ success: true, data: { campaigns: [] } })
    if (url.startsWith("/api/v1/contacts")) return json({ success: true, data: { contacts: [] } })
    if (url === "/api/v1/organization/default-currency") return json({ success: true, data: { defaultCurrency: "AZN" } })
    return json({ success: true, data: [] })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const render = async (initialData?: Record<string, unknown>) => {
  await act(async () => {
    root.render(createElement(DealForm, { open: true, onOpenChange: (open: boolean) => closed.push(open), onSaved: vi.fn(), orgId: "org-1", initialData }))
  })
  await flush()
}

describe("«Зачем это поле» in the deal form", () => {
  it("the sentence is under ⓘ beside the field; a field without one has no ⓘ", async () => {
    await render()
    const marks = document.querySelectorAll('[data-own-field="margin"] [data-own-field-why]')
    expect(marks).toHaveLength(1)
    expect(await readHint(marks[0])).toBe(WHY)
    expect(document.querySelector('[data-own-field="region"] [data-own-field-why]')).toBeNull()
  })

  it("a «worth filling» field left empty is named on save with the sentence; nothing goes until «Сохранить так»", async () => {
    await render()
    await type(document.querySelector<HTMLInputElement>("#name"), "Akkord")
    await submit()
    expect(sent).toEqual([])
    expect(warning()?.textContent).toContain("Не заполнено «Маржа, %».")
    expect(warning()?.textContent).toContain(WHY)
    // Without a sentence of its own the field is named with the plain words.
    expect(warning()?.textContent).toContain(`Не заполнено «Регион». ${own.worthEmptyWhy}`)

    await click(button(own.worthSaveAnyway))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/deals", body: { name: "Akkord", customFields: { margin: null, region: null } } })
    expect(closed).toEqual([false])
  })

  it("the warning comes into view: «Создать» is at the bottom of a long form, the warning at its top", async () => {
    // Recording the deals guide (2026-12-07): the button changed to «Заполнить» / «Сохранить так» and the sentence
    // naming the field stayed scrolled away above.
    const shown: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) { shown.push(this) }
    try {
      await render()
      await type(document.querySelector<HTMLInputElement>("#name"), "Akkord")
      expect(shown).toEqual([])
      await submit()
      expect(shown.some((el) => el.contains(warning()))).toBe(true)
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it("«Заполнить» takes the person to the field; a filled field leaves the warning", async () => {
    await render()
    await type(document.querySelector<HTMLInputElement>("#name"), "Akkord")
    await submit()
    await click(button(own.worthFill))
    expect(warning()).toBeNull()
    expect(document.activeElement?.id).toBe("deal-form-own-margin")

    await submit()
    await type(document.querySelector<HTMLInputElement>("#deal-form-own-margin"), "18")
    expect(warning()?.textContent).not.toContain("Маржа")
    await type(document.querySelector<HTMLInputElement>("#deal-form-own-region"), "Bakı")
    expect(warning()).toBeNull()
    await submit()
    expect(sent).toHaveLength(1)
    expect(sent[0].body.customFields).toEqual({ margin: "18", region: "Bakı" })
  })
})

describe("closing the deal form with changes", () => {
  it("nothing changed — ×, Esc and «Отмена» close at once", async () => {
    await render({ id: "d-1", name: "Akkord", valueAmount: 18400, currency: "AZN" })
    await click(button(common.cancel))
    expect(ask()).toBeNull()
    expect(closed).toEqual([false])
  })

  it("with changes they ask first, name the changes, and «Вернуться» keeps what was typed", async () => {
    await render({ id: "d-1", name: "Akkord", valueAmount: 18400, currency: "AZN" })
    await type(document.querySelector<HTMLInputElement>("#valueAmount"), "20000")
    await type(document.querySelector<HTMLInputElement>("#expectedClose"), "2026-12-20")

    await click(document.querySelector<HTMLButtonElement>('button[aria-label="Закрыть"]'))
    expect(closed).toEqual([])
    expect(ask()?.textContent).toContain(own.unsavedTitle)
    expect(ask()?.textContent).toContain(`Вы поменяли: ${common.amount}, ${dealPage.expectedClose}.`)

    await click(button(own.unsavedBack))
    expect(ask()).toBeNull()
    expect(document.querySelector<HTMLInputElement>("#valueAmount")!.value).toBe("20000")

    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    await flush()
    expect(ask()).not.toBeNull()
    expect(closed).toEqual([])

    await click(button(own.unsavedDrop))
    expect(closed).toEqual([false])
    expect(sent).toEqual([])
  })

  it("«Сохранить» in the question saves what is on the screen", async () => {
    await render({ id: "d-1", name: "Akkord", valueAmount: 18400, currency: "AZN", customFields: { margin: 12, region: "Bakı" } })
    await type(document.querySelector<HTMLInputElement>("#valueAmount"), "20000")
    await click(button(common.cancel))
    await click(button(common.save))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "PUT", url: "/api/v1/deals/d-1", body: { valueAmount: 20000 } })
    expect(closed).toEqual([false])
  })

  it("a field changed and changed back is not a change; the tab warns only while there are changes", async () => {
    await render({ id: "d-1", name: "Akkord", valueAmount: 18400, currency: "AZN" })
    const leave = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
    expect(leave()).toBe(false)
    await type(document.querySelector<HTMLInputElement>("#valueAmount"), "20000")
    expect(leave()).toBe(true)
    await type(document.querySelector<HTMLInputElement>("#valueAmount"), "18400")
    expect(leave()).toBe(false)
    await click(button(common.cancel))
    expect(ask()).toBeNull()
    expect(closed).toEqual([false])
  })
})
