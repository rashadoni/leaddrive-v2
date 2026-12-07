// @vitest-environment jsdom
/**
 * The organisation's own fields as a person meets them (owner 2026-12-05, after the Dynamics 365
 * recording): on the deal card, in the deal form and where an administrator defines a field. Real
 * components on real React with the Russian copy the owner reads; the server is `fetch`.
 *
 * What is checked is what the screen does: a required field carries a red star and reads «нужно
 * заполнить» while empty, a recommended one a blue star, a locked one a lock and — for everyone but
 * an administrator — a disabled input with the reason in words; what a save sends; and that a
 * refusal is said in the person's language, on the field it names.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const copy = ru.ownFields as Record<string, string>

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-1", role: "sales", organizationId: "org-1" } }, status: "authenticated" },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))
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

import { OwnFieldsPanel, type OwnFieldsAccess, type OwnFieldsSaveResult } from "@/components/custom-fields/own-fields-panel"
import { DealForm } from "@/components/deal-form"
import { CustomFieldForm } from "@/components/custom-field-form"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"

const def = (fieldName: string, fieldLabel: string, fieldType: string, extra: Partial<OwnFieldDef> = {}): OwnFieldDef => ({
  id: `f-${fieldName}`, fieldName, fieldLabel, fieldType, options: [],
  isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0, ...extra,
})
const FIELDS = [
  def("project_type", "Тип проекта", "select", { options: ["Внедрение", "Поддержка"], isRequired: true }),
  def("delivery_day", "Срок поставки", "date", { isRecommended: true }),
  def("erp_code", "Код в учётной системе", "text", { adminOnly: true }),
  def("units", "Количество мест", "number", { defaultValue: "1" }),
  def("has_tender", "Тендер", "boolean"),
]
const access = (extra: Partial<OwnFieldsAccess> = {}): OwnFieldsAccess => ({ fields: FIELDS, editable: true, mayChangeLocked: false, mayDefine: false, ...extra })

let container: HTMLDivElement
let root: Root
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let ownFieldsAnswer: OwnFieldsAccess
let saveAnswer: { status: number; body: Record<string, unknown> }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve() }) }
const render = async (element: ReturnType<typeof createElement>) => { await act(async () => { root.render(element) }); await flush() }
const field = (name: string) => document.querySelector<HTMLElement>(`[data-own-field="${name}"]`)!
const control = <T extends HTMLElement>(name: string) => field(name).querySelector<T>("input, select, textarea")!
const button = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === text)
async function type(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}
const click = async (element: HTMLElement | undefined) => {
  expect(element, "the control to click is on the screen").toBeTruthy()
  await act(async () => { element!.click() })
  await flush()
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  stable.session.data.user.role = "sales"
  sent = []
  ownFieldsAnswer = access()
  saveAnswer = { status: 200, body: { success: true, data: {} } }
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method || "GET"
    if (method !== "GET") {
      sent.push({ method, url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> })
      return json(saveAnswer.body, saveAnswer.status)
    }
    if (url === "/api/v1/deals/own-fields") return json({ success: true, data: ownFieldsAnswer })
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

describe("«Свои поля» on the deal card", () => {
  const panel = (props: Partial<Parameters<typeof OwnFieldsPanel>[0]> = {}) => {
    const saves: Array<Record<string, unknown>> = []
    const onSaved = vi.fn()
    let answer: OwnFieldsSaveResult = { ok: true }
    const element = createElement(OwnFieldsPanel, {
      ...access(),
      values: { units: 4, delivery_day: "2027-03-12", has_tender: true, erp_code: "ERP-0042" },
      canWrite: true,
      idPrefix: "t",
      onSaved,
      save: async (patch: Record<string, unknown>) => { saves.push(patch); return answer },
      ...props,
    })
    return { element, saves, onSaved, refuse: (next: OwnFieldsSaveResult) => { answer = next } }
  }

  it("says how each field is filled, and which are still waiting", async () => {
    const { element } = panel({ values: { units: 4, has_tender: true } })
    await render(element)

    const required = field("project_type")
    expect(required.querySelector("dt")!.textContent).toBe("Тип проекта*")
    expect(required.querySelector("dt .text-red-600")!.getAttribute("title")).toBe(copy.required)
    expect(required.querySelector("dd")!.textContent).toBe(copy.needsValue)
    expect(required.querySelector("dd")!.className).toContain("text-red-600")

    const recommended = field("delivery_day")
    expect(recommended.querySelector("dt .text-blue-600")!.getAttribute("title")).toBe(copy.recommended)
    expect(recommended.querySelector("dd")!.textContent).toBe(copy.worthFilling)
    expect(recommended.querySelector("dd")!.className).toContain("text-blue-600")

    const locked = field("erp_code")
    expect(locked.querySelector("dt svg")!.getAttribute("aria-label")).toBe(copy.legendLocked)
    expect(locked.querySelector("dd")!.textContent).toBe(copy.notSet)

    expect(field("units").querySelector("dd")!.textContent).toBe("4")
    expect(field("has_tender").querySelector("dd")!.textContent).toBe(copy.yes)
  })

  it("shows a day as that day, a number as a number", async () => {
    const { element } = panel()
    await render(element)
    expect(field("delivery_day").querySelector("dd")!.textContent).toBe("12.03.2027")
    expect(field("erp_code").querySelector("dd")!.textContent).toBe("ERP-0042")
  })

  it("edits in place; a locked field is shut with the reason in words and is not sent", async () => {
    const { element, saves, onSaved } = panel()
    await render(element)
    await click(button(copy.edit))

    expect(document.querySelector("[data-own-fields-edit]")).toBeTruthy()
    const locked = control<HTMLInputElement>("erp_code")
    expect(locked.disabled).toBe(true)
    expect(locked.value).toBe("ERP-0042")
    expect(field("erp_code").textContent).toContain(copy.lockedWhy)
    expect(control<HTMLInputElement>("units").disabled).toBe(false)
    // The legend names only the marks that are on the screen.
    const legend = document.querySelector("[data-own-fields] > p")!.textContent!
    expect(legend).toContain(copy.legendRequired)
    expect(legend).toContain(copy.legendRecommended)
    expect(legend).toContain(copy.legendLocked)

    await type(control<HTMLSelectElement>("project_type"), "Поддержка")
    await type(control<HTMLInputElement>("units"), "7")
    await type(control<HTMLInputElement>("delivery_day"), "")
    await click(button(copy.save))

    expect(saves).toEqual([{ project_type: "Поддержка", delivery_day: null, units: "7", has_tender: true }])
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(document.querySelector("[data-own-fields-view]")).toBeTruthy()
  })

  it("an administrator changes the locked field too", async () => {
    const { element, saves } = panel({ mayChangeLocked: true })
    await render(element)
    await click(button(copy.edit))
    const locked = control<HTMLInputElement>("erp_code")
    expect(locked.disabled).toBe(false)
    expect(field("erp_code").textContent).not.toContain(copy.lockedWhy)
    await type(locked, "ERP-0100")
    await type(control<HTMLSelectElement>("project_type"), "Внедрение")
    await click(button(copy.save))
    expect(saves[0]).toMatchObject({ erp_code: "ERP-0100", project_type: "Внедрение" })
  })

  it("a refusal is said in words on the field it names, and the typed values stay", async () => {
    const { element, saves, onSaved, refuse } = panel()
    refuse({ ok: false, problem: { code: "REQUIRED_FIELD", field: "project_type", label: "Тип проекта" } })
    await render(element)
    await click(button(copy.edit))
    await type(control<HTMLInputElement>("units"), "9")
    await click(button(copy.save))

    expect(saves).toHaveLength(1)
    expect(onSaved).not.toHaveBeenCalled()
    expect(document.querySelector("[role=alert]")!.textContent).toBe("Заполните поле «Тип проекта» — оно обязательное.")
    expect(control<HTMLSelectElement>("project_type").className).toContain("border-red-500")
    expect(control<HTMLInputElement>("units").value).toBe("9")

    refuse({ ok: false, problem: { code: "FIELD_LOCKED", field: "erp_code", label: "Код в учётной системе" } })
    await click(button(copy.save))
    expect(document.querySelector("[role=alert]")!.textContent).toBe("Поле «Код в учётной системе» меняет только администратор.")
  })

  it("offers «Изменить поля» only to someone who may change something", async () => {
    for (const props of [{ canWrite: false }, { editable: false }, { fields: [FIELDS[2]] }]) {
      const { element } = panel(props)
      await render(element)
      expect(button(copy.edit), JSON.stringify(Object.keys(props))).toBeUndefined()
    }
    // The only field is locked, and the reader is an administrator: theirs to change.
    const { element } = panel({ fields: [FIELDS[2]], mayChangeLocked: true })
    await render(element)
    expect(button(copy.edit)).toBeTruthy()
  })

  it("with no fields yet, the person who can add one is shown where", async () => {
    const admin = panel({ fields: [], mayDefine: true })
    await render(admin.element)
    const link = document.querySelector<HTMLAnchorElement>("[data-own-fields-empty] a")!
    expect(link.getAttribute("href")).toBe("/settings/custom-fields")
    expect(link.textContent).toBe(copy.createField)

    const other = panel({ fields: [], mayDefine: false })
    await render(other.element)
    expect(document.querySelector("[data-own-fields-empty] a")).toBeNull()
    expect(document.querySelector("[data-own-fields-empty]")!.textContent).toContain(copy.emptyOther)
  })
})

describe("own fields in the deal form", () => {
  const form = (initialData?: Record<string, unknown>) => {
    const onSaved = vi.fn()
    const onOpenChange = vi.fn()
    return { onSaved, onOpenChange, element: createElement(DealForm, { open: true, onOpenChange, onSaved, orgId: "org-1", initialData }) }
  }
  const name = () => document.querySelector<HTMLInputElement>("#name")!
  const submit = async () => {
    await act(async () => { document.querySelector<HTMLFormElement>("#deal-form")!.requestSubmit() })
    await flush()
  }
  const posts = () => sent.filter((s) => s.url.startsWith("/api/v1/deals"))

  it("a new deal starts with the defaults and is not sent while a required field is empty", async () => {
    const { element, onSaved } = form()
    await render(element)
    expect(document.querySelector("[data-deal-own-fields]")!.textContent).toContain(copy.formHeading)
    expect(control<HTMLInputElement>("units").value).toBe("1")
    expect(control<HTMLInputElement>("erp_code").disabled).toBe(true)

    await type(name(), "Склад в Сумгаите")
    await submit()
    expect(posts()).toEqual([])
    expect(document.querySelector("#deal-form")!.textContent).toContain("Заполните поле «Тип проекта» — оно обязательное.")
    expect(control<HTMLSelectElement>("project_type").className).toContain("border-red-500")

    await type(control<HTMLSelectElement>("project_type"), "Внедрение")
    await type(control<HTMLInputElement>("units"), "4")
    await submit()
    // «Срок поставки» is only worth filling: the form names it once, and «Сохранить так» saves without it.
    expect(posts()).toEqual([])
    expect(document.querySelector("[data-own-worth-warning]")!.textContent).toContain("Не заполнено «Срок поставки».")
    await click(button(copy.worthSaveAnyway))
    expect(posts()).toHaveLength(1)
    expect(posts()[0]).toMatchObject({ method: "POST", url: "/api/v1/deals" })
    // The locked field is not the salesperson's to send; an unticked checkbox on a new deal stays unset.
    expect(posts()[0].body.customFields).toEqual({ project_type: "Внедрение", delivery_day: null, units: "4" })
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it("an existing deal opens with its values; the server's refusal is said in words", async () => {
    saveAnswer = { status: 403, body: { error: "Forbidden", ownField: { code: "FIELD_LOCKED", field: "erp_code", label: "Код в учётной системе" } } }
    const { element, onSaved, onOpenChange } = form({
      id: "deal-1", name: "Склад", pipelineId: "p1", stage: "LEAD", valueAmount: 100, currency: "AZN", probability: 10,
      customFields: { project_type: "Поддержка", units: 4, has_tender: false, erp_code: "ERP-0042" },
    })
    await render(element)
    expect(control<HTMLSelectElement>("project_type").value).toBe("Поддержка")
    expect(control<HTMLInputElement>("units").value).toBe("4")
    expect(control<HTMLInputElement>("erp_code").value).toBe("ERP-0042")

    await type(control<HTMLInputElement>("units"), "6")
    await submit()
    await click(button(copy.worthSaveAnyway))
    expect(posts()).toHaveLength(1)
    expect(posts()[0]).toMatchObject({ method: "PUT", url: "/api/v1/deals/deal-1" })
    // A checkbox that had a value is sent as it stands; the locked field is left out.
    expect(posts()[0].body.customFields).toEqual({ project_type: "Поддержка", delivery_day: null, units: "6", has_tender: false })
    expect(document.querySelector("#deal-form")!.textContent).toContain("Поле «Код в учётной системе» меняет только администратор.")
    expect(onSaved).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it("an organisation without own fields gets the form it always had, and sends none", async () => {
    ownFieldsAnswer = access({ fields: [] })
    const { element } = form()
    await render(element)
    expect(document.querySelector("[data-deal-own-fields]")).toBeNull()
    await type(name(), "Просто сделка")
    await submit()
    expect(posts()).toHaveLength(1)
    expect(posts()[0].body).not.toHaveProperty("customFields")
  })

  it("a role that only reads the block sees it shut and sends none of it", async () => {
    ownFieldsAnswer = access({ editable: false })
    const { element } = form()
    await render(element)
    expect(control<HTMLSelectElement>("project_type").disabled).toBe(true)
    await type(name(), "Сделка наблюдателя")
    await submit()
    expect(posts()).toHaveLength(1)
    expect(posts()[0].body).not.toHaveProperty("customFields")
  })
})

describe("defining a field", () => {
  const forms = ru.forms as Record<string, string>
  const select = (id: string) => document.querySelector<HTMLSelectElement>(`#${id}`)!

  it("one choice of level and one of who changes the value — sent as the three flags", async () => {
    stable.session.data.user.role = "admin"
    const onSaved = vi.fn()
    await render(createElement(CustomFieldForm, {
      open: true, onOpenChange: () => {}, onSaved, orgId: "org-1",
      existingFields: [{ entityType: "contact", fieldName: "kod_v_uchetnoy_sisteme" }, { entityType: "deal", fieldName: "kod_v_uchetnoy_sisteme" }],
    }))
    expect(Array.from(select("requirement").options).map((o) => o.textContent)).toEqual([forms.fillOptional, forms.fillRecommended, forms.fillRequired])
    expect(Array.from(select("adminOnly").options).map((o) => o.textContent)).toEqual([forms.whoChangesEveryone, forms.whoChangesAdmin])

    // Nobody types the name integrations read: the form has no such field, it only shows the name the server will
    // give — spelled from the label and the next free one among this object's fields (owner 2026-12-07).
    expect(document.querySelector("#fieldName")).toBeNull()
    await type(document.querySelector<HTMLInputElement>("#fieldLabel")!, "Код в учётной системе")
    expect(document.querySelector("[data-field-api-name]")!.textContent).toContain("kod_v_uchetnoy_sisteme_2")
    await type(select("requirement"), "recommended")
    await type(select("adminOnly"), "admin")
    await act(async () => { document.querySelector<HTMLFormElement>("form")!.requestSubmit() })
    await flush()

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "POST", url: "/api/v1/custom-fields" })
    expect(sent[0].body).toMatchObject({ fieldLabel: "Код в учётной системе", isRequired: false, isRecommended: true, adminOnly: true })
    expect(sent[0].body).not.toHaveProperty("fieldName")
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it("opens an existing field at its level and its lock", async () => {
    await render(createElement(CustomFieldForm, {
      open: true, onOpenChange: () => {}, onSaved: () => {}, orgId: "org-1",
      initialData: { id: "f-1", fieldName: "project_type", fieldLabel: "Тип проекта", entityType: "deal", fieldType: "select", options: "A, B", isRequired: true, isRecommended: false, adminOnly: true },
    }))
    expect(document.querySelector("[data-field-api-name]")!.textContent).toContain("project_type")
    expect(select("requirement").value).toBe("required")
    expect(select("adminOnly").value).toBe("admin")
    await type(select("requirement"), "optional")
    await act(async () => { document.querySelector<HTMLFormElement>("form")!.requestSubmit() })
    await flush()
    expect(sent[0]).toMatchObject({ method: "PUT", url: "/api/v1/custom-fields/f-1" })
    expect(sent[0].body).toMatchObject({ fieldName: "project_type", isRequired: false, isRecommended: false, adminOnly: true })
  })
})
