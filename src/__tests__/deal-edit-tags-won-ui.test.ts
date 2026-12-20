// @vitest-environment jsdom
/**
 * The deal's edit window does what the deal's page does (owner 2026-12-20, by options): its tags are changed here
 * too («Да, добавить»), and moving the deal to a won stage asks first, in the page's words («Спрашивать и в окне»).
 * Real DealForm on real React with the Russian copy; the server is `fetch`.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const common = ru.common as Record<string, string>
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
    if (url === "/api/v1/deals/own-fields") return json({ success: true, data: { fields: [], editable: true, mayChangeLocked: false, mayDefine: false } })
    if (url === "/api/v1/pipelines") return json({ success: true, data: [{ id: "p1", name: "Продажи", isDefault: true, stages: [{ id: "s1", name: "LEAD", displayName: "Лид", probability: 10, isWon: false, isLost: false, sortOrder: 0 }, { id: "s2", name: "WON", displayName: "Выиграна", probability: 100, isWon: true, isLost: false, sortOrder: 1 }] }] })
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

const deals = ru.deals as Record<string, string>
const DEAL = { id: "d-1", name: "Dualist", pipelineId: "p1", stage: "LEAD", valueAmount: 1000, currency: "AZN", probability: 10 }
const tagField = () => document.querySelector<HTMLInputElement>("#deal-form-tags")
const chips = () => Array.from(document.querySelectorAll("#deal-form [data-deal-tags] > span")).map((chip) => chip.textContent?.trim())
const press = async (element: HTMLElement | null, key: string) => {
  await act(async () => { element!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })) })
  await flush()
}
const pickStage = async (value: string) => {
  const select = document.querySelector<HTMLSelectElement>("#deal-form-stage")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await flush()
}
const wonAsk = () => document.querySelector("[data-deal-won-ask]")
const puts = () => sent.filter((call) => call.method === "PUT")

describe("tags in the deal's edit window", () => {
  it("shows the deal's tags and sends the list with the one added", async () => {
    await render({ ...DEAL, tags: ["VIP"] })
    expect(chips()).toEqual(["VIP"])
    expect(tagField()?.placeholder).toBe(`+ ${deals.addTag}`)
    await type(tagField(), "Bakı")
    await press(tagField(), "Enter")
    expect(chips()).toEqual(["VIP", "Bakı"])
    expect(sent).toEqual([])
    await submit()
    expect(puts()).toHaveLength(1)
    expect(puts()[0].body.tags).toEqual(["VIP", "Bakı"])
  })

  it("× takes a tag off without saving the window; the save then sends what is left", async () => {
    await render({ ...DEAL, tags: ["VIP", "Bakı"] })
    await click(document.querySelector<HTMLButtonElement>("#deal-form [data-deal-tags] > span button"))
    expect(sent).toEqual([])
    expect(chips()).toEqual(["Bakı"])
    await submit()
    expect(puts()[0].body.tags).toEqual(["Bakı"])
  })

  it("untouched tags are not sent", async () => {
    await render({ ...DEAL, tags: ["VIP"] })
    await type(document.querySelector<HTMLInputElement>("#name"), "Dualist / Visitor Analytics")
    await submit()
    expect(puts()).toHaveLength(1)
    expect("tags" in puts()[0].body).toBe(false)
  })

  it("a row that came without its tags offers no tag field and never sends tags", async () => {
    await render({ ...DEAL })
    expect(tagField()).toBeNull()
    await type(document.querySelector<HTMLInputElement>("#name"), "Dualist / Visitor Analytics")
    await submit()
    expect("tags" in puts()[0].body).toBe(false)
  })

  it("a changed tag is named when the window is closed unsaved", async () => {
    await render({ ...DEAL, tags: [] })
    await type(tagField(), "VIP")
    await press(tagField(), "Enter")
    await click(button(common.cancel))
    expect(ask()?.textContent).toContain(common.tags)
    expect(closed).toEqual([])
  })
})

describe("a won stage chosen in the edit window asks first", () => {
  it("nothing is sent until «Перевести»; «Отмена» keeps the window as it was", async () => {
    await render({ ...DEAL, tags: [] })
    await pickStage("WON")
    await submit()
    expect(sent).toEqual([])
    expect(wonAsk()?.textContent).toContain(dealPage.wonAsk.replace("{stage}", "Выиграна"))
    expect(wonAsk()?.textContent).toContain(dealPage.wonAskHint)

    await click(button(common.cancel))
    expect(wonAsk()).toBeNull()
    expect(closed).toEqual([])
    expect(sent).toEqual([])

    await submit()
    await click(button(dealPage.wonConfirm))
    expect(puts()).toHaveLength(1)
    expect(puts()[0].body.stage).toBe("WON")
    expect(closed).toEqual([false])
  })

  it("choosing another stage takes the question away", async () => {
    await render({ ...DEAL, tags: [] })
    await pickStage("WON")
    await submit()
    expect(wonAsk()).not.toBeNull()
    await pickStage("LEAD")
    expect(wonAsk()).toBeNull()
  })

  it("a deal that is won already is saved without the question", async () => {
    await render({ ...DEAL, stage: "WON", probability: 100, tags: [] })
    await type(document.querySelector<HTMLInputElement>("#name"), "Dualist / Visitor Analytics")
    await submit()
    expect(wonAsk()).toBeNull()
    expect(puts()).toHaveLength(1)
  })

  it("a new deal created straight as won asks too", async () => {
    await render()
    await type(document.querySelector<HTMLInputElement>("#name"), "Akkord")
    await pickStage("WON")
    await submit()
    expect(sent).toEqual([])
    expect(wonAsk()).not.toBeNull()
    await click(button(dealPage.wonConfirm))
    expect(sent.filter((call) => call.method === "POST")).toHaveLength(1)
  })

})
