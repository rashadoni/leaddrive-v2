// @vitest-environment jsdom
/**
 * «Код и название сделки» as a person meets it (owner 2026-12-05, mock «Код и название сделки» —
 * «Да, делай»): the administrator's setting, the deal form while the rule is on, and the list's
 * name cell. Real components on real React with the Russian copy the owner reads; the server is
 * `fetch`.
 *
 * What is checked is what the screen does: the form shows the name it will save and follows the
 * company, the own field and the note as they change; a new deal sends that name and the note, an
 * edit sends only the note; the code line says what the deal will get. The setting saves nothing
 * until «Сохранить», sends exactly what is on the screen, and will not save a name made of nothing.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const copy = ru.dealNaming as Record<string, string>

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", role: "admin", organizationId: "org-1" } }, status: "authenticated" }) }))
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
const toasts = vi.hoisted(() => ({ success: [] as string[], error: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => toasts.success.push(text), error: (text: string) => toasts.error.push(text) } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { DealForm } from "@/components/deal-form"
import { DealNamingSettings } from "@/components/deals/deal-naming-settings"
import { InlineTitleCell } from "@/components/tasks/inline-tasks-table"

const RULE = {
  code: { enabled: true, prefix: "AZE", digits: 5 },
  name: { enabled: true, parts: ["company", "own:partner", "owner"], separator: " — " },
}
const PARTNER = {
  id: "f-partner", fieldName: "partner", fieldLabel: "Партнёр", fieldType: "select", options: ["Smart Solutions", "Customer Ltd"],
  isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0,
}

let container: HTMLDivElement
let root: Root
let sent: Array<{ method: string; url: string; body: Record<string, unknown> }>
let ruleAnswer: Record<string, unknown>

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() }) }
const render = async (element: ReturnType<typeof createElement>) => { await act(async () => { root.render(element) }); await flush() }
const button = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === text)
async function type(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
  await flush()
}
const click = async (element: HTMLElement | undefined | null) => {
  expect(element, "the control to click is on the screen").toBeTruthy()
  await act(async () => { element!.click() })
  await flush()
}
const preview = () => document.querySelector("[data-deal-name-preview]")?.textContent
const codeLine = () => document.querySelector("[data-deal-code-line]")?.textContent

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  toasts.success = []
  toasts.error = []
  ruleAnswer = { ...RULE, nextCode: "AZE-00003", canEdit: true, actorName: "Rəşad" }
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method || "GET"
    if (method !== "GET") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      sent.push({ method, url, body })
      if (url === "/api/v1/deals/naming") {
        ruleAnswer = { ...body, nextCode: "AZE-00003", canEdit: true, actorName: "Rəşad" }
        return json({ success: true, data: { ...ruleAnswer, coded: 2 } })
      }
      return json({ success: true, data: {} })
    }
    if (url === "/api/v1/deals/naming") return json({ success: true, data: ruleAnswer })
    if (url === "/api/v1/deals/own-fields") return json({ success: true, data: { fields: [PARTNER], editable: true, mayChangeLocked: true, mayDefine: true } })
    if (url === "/api/v1/pipelines") return json({ success: true, data: [{ id: "p1", name: "Продажи", isDefault: true, stages: [{ id: "s1", name: "LEAD", displayName: "Лид", probability: 10, isWon: false, isLost: false, sortOrder: 0 }] }] })
    if (url.startsWith("/api/v1/companies")) return json({ success: true, data: { companies: [{ id: "co-1", name: "Azersun Holding" }, { id: "co-2", name: "Nümunə MMC" }] } })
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

describe("the deal form while the organisation assembles names", () => {
  const form = (initialData?: Record<string, unknown>) =>
    createElement(DealForm, { open: true, onOpenChange: vi.fn(), onSaved: vi.fn(), orgId: "org-1", initialData })
  const submit = async () => {
    await act(async () => { document.querySelector<HTMLFormElement>("#deal-form")!.requestSubmit() })
    await flush()
  }
  // The company is found by typing (CompanyPicker) and chosen from the list under the field.
  const chooseCompany = async (typed: string, name: string) => {
    const field = document.querySelector<HTMLInputElement>("input#companyId")!
    await act(async () => { field.focus() })
    await type(field, typed)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)) })
    await flush()
    const option = Array.from(document.querySelectorAll('[data-testid="company-picker-option"]')).find((node) => node.textContent?.includes(name))
    expect(option, `«${name}» in the list`).toBeTruthy()
    await act(async () => { option!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })) })
    await flush()
  }

  it("a new deal: the name is shown, not typed, and follows the company, the own field and the note", async () => {
    await render(form())
    expect(document.querySelector("#name"), "no name to type").toBeNull()
    // Only the owner is known yet — the person making the deal.
    expect(preview()).toBe("Rəşad")
    expect(codeLine()).toContain(`${copy.codeOnSave}: AZE-00003`)

    await chooseCompany("Azer", "Azersun Holding")
    expect(preview()).toBe("Azersun Holding — Rəşad")
    await type(document.querySelector<HTMLSelectElement>('[data-own-field="partner"] select')!, "Smart Solutions")
    expect(preview()).toBe("Azersun Holding — Smart Solutions — Rəşad")
    await type(document.querySelector<HTMLInputElement>("#nameNote")!, "продление 2027")
    expect(preview()).toBe("Azersun Holding — Smart Solutions — Rəşad — продление 2027")

    await submit()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/deals",
      body: { name: "Azersun Holding — Smart Solutions — Rəşad — продление 2027", nameNote: "продление 2027", companyId: "co-1", customFields: { partner: "Smart Solutions" } },
    })
  })

  it("an edit sends the note and never a name; the code line shows the deal's code", async () => {
    await render(form({
      id: "d-1", name: "Старое название", code: "AZE-00001", nameNote: "", companyId: "co-2",
      company: { id: "co-2", name: "Nümunə MMC" }, assignedTo: "u-2", assignedToName: "Leyla", customFields: { partner: "Customer Ltd" },
    }))
    expect(preview()).toBe("Nümunə MMC — Customer Ltd — Leyla")
    expect(codeLine()).toContain(`${copy.code}: AZE-00001`)

    await type(document.querySelector<HTMLInputElement>("#nameNote")!, "пилот")
    await submit()
    expect(sent).toHaveLength(1)
    expect(sent[0].method).toBe("PUT")
    expect(sent[0].body).not.toHaveProperty("name")
    expect(sent[0].body.nameNote).toBe("пилот")
    expect(sent[0].body.companyId, "an untouched company stays").toBe("co-2")
  })

  it("an edit that takes the company off sends it as none, and the name loses it", async () => {
    await render(form({
      id: "d-1", name: "Старое название", code: "AZE-00001", nameNote: "", companyId: "co-2",
      company: { id: "co-2", name: "Nümunə MMC" }, assignedTo: "u-2", assignedToName: "Leyla", customFields: { partner: "Customer Ltd" },
    }))
    expect(document.querySelector('[data-testid="company-picker-selected"]')!.textContent).toContain("Nümunə MMC")
    await click(document.querySelector<HTMLButtonElement>('[data-testid="company-picker-selected"] button'))
    expect(preview()).toBe("Customer Ltd — Leyla")
    await submit()
    expect(sent[0].method).toBe("PUT")
    expect(sent[0].body).toHaveProperty("companyId", null)
  })

  it("a deal made before codes were turned on says it has none yet", async () => {
    await render(form({ id: "d-2", name: "Без кода", code: null }))
    expect(codeLine()).toContain(copy.codeAfterSettings)
  })

  it("the rule off — the name is typed as before and sent as typed", async () => {
    ruleAnswer = { code: { enabled: false, prefix: "", digits: 5 }, name: { enabled: false, parts: [], separator: " — " }, nextCode: "00001", canEdit: false, actorName: "Rəşad" }
    await render(form())
    expect(preview()).toBeUndefined()
    expect(codeLine()).toBeUndefined()
    await type(document.querySelector<HTMLInputElement>("#name")!, "Руками")
    await submit()
    expect(sent[0].body).toMatchObject({ name: "Руками" })
    expect(sent[0].body).not.toHaveProperty("nameNote")
  })
})

describe("«Код и название сделки» in Settings", () => {
  const parts = () => Array.from(document.querySelectorAll("[data-deal-name-parts] li")).map((li) => li.querySelector("span + span")?.textContent ?? li.textContent)

  it("saves nothing until «Сохранить», then sends exactly what is on the screen", async () => {
    await render(createElement(DealNamingSettings))
    const save = document.querySelector<HTMLButtonElement>("[data-deal-naming-save]")!
    expect(save.disabled, "nothing changed yet").toBe(true)
    expect(document.querySelector("[data-deal-next-code]")!.textContent).toBe("AZE-00003")
    expect(parts()).toEqual(["Компания", "Партнёрсвоё поле", "Ответственный"])

    // The prefix as typed is cleaned; the next code follows it before anything is saved.
    await type(document.querySelector<HTMLInputElement>("#deal-code-prefix")!, "gb-r")
    expect(document.querySelector("[data-deal-next-code]")!.textContent).toBe("GBR-00003")
    await click(document.querySelector<HTMLButtonElement>('[aria-label="Опустить «Компания»"]'))
    expect(parts()).toEqual(["Партнёрсвоё поле", "Компания", "Ответственный"])
    await click(Array.from(document.querySelectorAll("[data-deal-name-parts] li"))[2].querySelector<HTMLButtonElement>("button:last-child"))
    await type(document.querySelector<HTMLSelectElement>("#deal-name-add")!, "contact")
    await type(document.querySelector<HTMLSelectElement>("#deal-name-separator")!, " / ")
    expect(document.querySelector("[data-deal-name-example]")!.textContent).toBe(`Партнёр / Компания / Контакт / ${copy.noteExample}`)
    expect(sent, "nothing is sent while the setting is edited").toEqual([])

    expect(save.disabled).toBe(false)
    await click(save)
    expect(sent).toEqual([{
      method: "PUT",
      url: "/api/v1/deals/naming",
      body: { code: { enabled: true, prefix: "GBR", digits: 5 }, name: { enabled: true, parts: ["own:partner", "company", "contact"], separator: " / " } },
    }])
    expect(toasts.success[0]).toContain("2")
  })

  it("will not save a name made of nothing, and says why", async () => {
    await render(createElement(DealNamingSettings))
    for (let i = 0; i < 3; i++) await click(document.querySelector("[data-deal-name-parts] li")!.querySelector<HTMLButtonElement>("button:last-child"))
    expect(parts()).toEqual([copy.noParts])
    expect(document.body.textContent).toContain(copy.noPartsRefused)
    expect(document.querySelector<HTMLButtonElement>("[data-deal-naming-save]")!.disabled).toBe(true)

    // «Вводить руками» needs no parts: that one may be saved.
    await click(button(copy.nameManual))
    expect(document.body.textContent).not.toContain(copy.noPartsRefused)
    expect(document.querySelector<HTMLButtonElement>("[data-deal-naming-save]")!.disabled).toBe(false)
  })
})

describe("the list's name cell while names are assembled", () => {
  it("a double click does not open a rename; a click opens the deal", async () => {
    const onOpen = vi.fn()
    const onSave = vi.fn(async () => {})
    await render(createElement(InlineTitleCell, { value: "Azersun Holding — Smart Solutions", onOpen, onSave, readOnly: true }))
    const cell = container.querySelector<HTMLElement>("button, [role='button'], span, div")!
    await act(async () => { cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) })
    await flush()
    expect(container.querySelector("input"), "no rename box").toBeNull()
    await act(async () => { cell.dispatchEvent(new MouseEvent("click", { bubbles: true })) })
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })
})
