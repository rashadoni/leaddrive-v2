// @vitest-environment jsdom
/**
 * «Шаги этапа» in Settings → Pipelines (src/components/deals/stage-steps-editor.tsx): the real
 * component on real React with the Russian copy; the network stubbed. Each change goes to the
 * server at once as the whole list, ids kept; a refusal is said in words and the list stays.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const copy = ru.stageSteps as Record<string, string>

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({ locale: "ru", messages: ru as never, namespace: (namespace || undefined) as never, onError: () => {} })
  return { useTranslations: (namespace = "") => translate(namespace), useLocale: () => "ru" }
})

import { StageStepsEditor, useStepFieldOptions } from "@/components/deals/stage-steps-editor"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let sent: Array<{ url: string; body: { steps: Array<{ id?: string; text: string; field: string | null }> } }>
let refuse: null | Record<string, unknown>
let saved: unknown[]

function Harness({ initial }: { initial: unknown }) {
  const options = useStepFieldOptions([{ fieldName: "delivery", fieldLabel: "Срок поставки" }])
  return createElement(StageStepsEditor, { stageId: "st-nego", initial, fieldOptions: options, headers: {}, onSaved: (steps) => saved.push(steps) })
}

beforeEach(() => {
  sent = []
  refuse = null
  saved = []
  let n = 0
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body))
    sent.push({ url, body })
    if (refuse) return new Response(JSON.stringify({ error: "Steps are not valid", stepsProblem: refuse }), { status: 400 })
    const steps = body.steps.map((step: { id?: string; text: string; field: string | null }) => ({ ...step, id: step.id || `newstep${++n}aa` }))
    return new Response(JSON.stringify({ success: true, data: { id: "st-nego", steps } }), { status: 200 })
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

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)) }) }
const mount = async (initial: unknown) => { await act(async () => { root.render(createElement(Harness, { initial })) }); await flush() }
const button = (label: string) => [...container.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label) as HTMLButtonElement
const press = async (target: Element | undefined) => { expect(target, "the control is on the page").toBeTruthy(); await act(async () => { (target as HTMLElement).click() }); await flush() }
const setValue = async (selector: string, value: string) => {
  const element = container.querySelector(selector) as HTMLInputElement | HTMLSelectElement
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}
const rows = () => [...container.querySelectorAll("[data-step-row]")].map((row) => row.textContent)

describe("stage steps in the pipeline settings", () => {
  it("adds a step done by a field: the whole list goes, the old step keeps its id", async () => {
    await mount([{ id: "hand111111", text: "Позвонить ЛПР", field: null }])
    expect(rows()[0]).toContain(copy.kindTick)
    const options = [...container.querySelectorAll("select option")].map((o) => o.textContent)
    expect(options).toEqual(["Менеджер отмечает сам", "Сам, когда заполнено «Контакт»", "Сам, когда заполнено «Компания»",
      "Сам, когда заполнено «Сумма сделки»", "Сам, когда заполнено «Дата закрытия»", "Сам, когда предложение ушло клиенту", "Сам, когда заполнено «Срок поставки»"])

    await setValue('input[id="stage-step-text-st-nego"]', "Указать срок поставки")
    await setValue('select[id="stage-step-field-st-nego"]', "own:delivery")
    await press(button(copy.add))
    expect(sent).toEqual([{
      url: "/api/v1/pipeline-stages/st-nego/steps",
      body: { steps: [{ id: "hand111111", text: "Позвонить ЛПР", field: null }, { text: "Указать срок поставки", field: "own:delivery" }] },
    }])
    expect(rows()).toHaveLength(2)
    expect(rows()[1]).toContain("Сам, когда заполнено «Срок поставки»")
    expect(saved).toHaveLength(1)
    expect((container.querySelector('input[id="stage-step-text-st-nego"]') as HTMLInputElement).value).toBe("")
  })

  it("moves and removes at once; a refusal is said in words and the list stays", async () => {
    await mount([{ id: "hand111111", text: "Позвонить ЛПР", field: null }, { id: "hand222222", text: "Отправить КП", field: null }])
    await press(container.querySelectorAll(`button[aria-label="${copy.moveDown}"]`)[0])
    expect(sent[0].body.steps.map((step) => step.id)).toEqual(["hand222222", "hand111111"])
    expect(rows()[0]).toContain("Отправить КП")

    refuse = { code: "UNKNOWN_FIELD", index: 0, field: "own:gone" }
    await press(button(copy.remove))
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(copy.problemField)
    expect(rows()).toHaveLength(2)
  })

  it("with eight steps there is nowhere to add a ninth", async () => {
    await mount(Array.from({ length: 8 }, (_, i) => ({ id: `stepid${i}aa`, text: `Addım ${i + 1}`, field: null })))
    expect(container.querySelector('input[id="stage-step-text-st-nego"]')).toBeNull()
    expect(container.textContent).toContain("На этапе не больше 8 шагов.")
  })
})
