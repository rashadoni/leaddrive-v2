// @vitest-environment jsdom
/**
 * «Сценарий продаж» on a person's card and on a deal (owner 2026-12-08, mockup «Ssenari kartda,
 * sövdələşmədə və menyuda» — «Давай, делай»; redrawn 2026-12-13 by «План касаний в сделке» — «Давай»).
 * The real card on real React with the Russian copy; the server is `fetch`. What the manager sees and what each button sends.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { SEQUENCE_TOUCHES_CHANGED } from "@/lib/client/sequence-touch-events"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages

const toasts = vi.hoisted(() => [] as Array<{ text: string; undo?: () => void }>)
const last = vi.hoisted(() => ({ options: {} as { action?: { onClick: () => void } } }))
vi.mock("sonner", () => ({ toast: (text: string, options?: { action?: { onClick: () => void } }) => { 
  // As sonner does: a message with the same id keeps every field it is not given.
  const merged = { ...last.options, ...options }
  last.options = merged
  toasts.push({ text, undo: merged.action?.onClick })
} }))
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

import { PersonSequenceCard } from "@/components/sequences/person-sequence-card"

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve() }) }
const text = () => document.body.textContent ?? ""
const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === label)

const step = (type: string, state: string, plannedAt: string | null, subject: string | null = null, body: string | null = null) => ({ type, subject, body, plannedAt, state })
function sequence(over: Record<string, unknown> = {}) {
  return {
    enrollmentId: "enr-1", sequenceId: "seq-1", sequenceName: "Новая заявка с сайта", status: "active", exitReason: null,
    currentStep: 1, stepCount: 4, nextStepAt: "2026-12-08T06:00:00.000Z", overdue: false, dueNow: true,
    ownerId: "u-1", ownerName: "Рашад", dealId: null,
    steps: [
      step("call", "done", null),
      step("email", "current", "2026-12-08T06:00:00.000Z", "{{first_name}}, спасибо за заявку", "Здравствуйте, {{first_name}}!"),
      step("whatsapp", "next", "2026-12-10T06:00:00.000Z"),
      step("call", "next", "2026-12-12T06:00:00.000Z"),
    ],
    ...over,
  }
}
const person = { type: "lead", id: "lead-1", name: "Айнур Мамедова", company: "Nümunə MMC", email: "aynur@numune.az", phone: "+994 50 214 37 80" }

let container: HTMLDivElement
let root: Root
let posted: Array<{ url: string; method: string; body: Record<string, unknown> }>
let reply: (url: string) => Response
let answer: Response | null
let announced: number
const onAnnounced = () => { announced += 1 }

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  posted = []
  answer = null
  toasts.length = 0
  last.options = { action: { onClick: () => {} } }
  window.localStorage.clear()
  announced = 0
  window.addEventListener(SEQUENCE_TOUCHES_CHANGED, onAnnounced)
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method && init.method !== "GET") {
      posted.push({ url, method: init.method, body: JSON.parse(String(init.body ?? "{}")) })
      if (answer) return answer
      return json({ success: true, data: {} }, init.method === "POST" && url.endsWith("/enroll") ? 201 : 200)
    }
    return reply(url)
  }))
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  window.removeEventListener(SEQUENCE_TOUCHES_CHANGED, onAnnounced)
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const render = async (element: ReturnType<typeof createElement>) => {
  await act(async () => { root.render(element) })
  await flush()
}

describe("a person's card shows their sequence and the touch to do now", () => {
  it("every step with its day and how it ended, today's letter written and sent on the card", async () => {
    const steps = sequence().steps.slice()
    steps[0] = { ...steps[0], result: "no_answer", doneAt: "2026-12-07T06:00:00.000Z" } as never
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ steps })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))

    expect(text()).toContain("Сценарий продаж")
    expect(text()).toContain("Новая заявка с сайта")
    const states = Array.from(document.querySelectorAll("[data-step-state]"))
    expect(states.map((el) => el.getAttribute("data-step-state"))).toEqual(["done", "current", "next", "next"])
    expect(states[0].textContent).toBe("ЗвонокНе ответил")
    expect(text()).toContain("Отправьте письмо: Айнур Мамедова")
    expect(text()).toContain("Делает: Рашад.")
    expect(text()).toContain("aynur@numune.az")
    expect((document.querySelector('input[id^="letter-subject"]') as HTMLInputElement).value).toBe("Айнур, спасибо за заявку")
    expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Здравствуйте, Айнур!")

    await act(async () => { button("Отправить письмо")!.click() })
    await flush()
    expect(posted).toEqual([{ url: "/api/v1/sequences/enrollments/enr-1/send-email", method: "POST", body: { subject: "Айнур, спасибо за заявку", body: "Здравствуйте, Айнур!" } }])
    // A letter that has gone cannot be taken back: nothing is offered.
    expect(toasts.at(-1)).toEqual({ text: "Письмо отправлено", undo: undefined })
    expect(announced).toBe(1)
  })

  it("a call shows what to talk about and closes with the answer; «Вернуть» takes a mistaken press back", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ currentStep: 0, steps: [step("call", "current", "2026-12-08T06:00:00.000Z", "Уточнить задачу", "{{first_name}} оставила заявку: узнать сроки."), step("email", "next", "2026-12-09T06:00:00.000Z")], stepCount: 2 })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    expect(text()).toContain("Позвоните: Айнур Мамедова")
    expect(text()).toContain("Айнур оставила заявку: узнать сроки.")
    expect(text()).toContain("Как прошёл звонок?")
    expect(document.querySelector('a[href^="tel:"]')?.textContent).toBe("+994 50 214 37 80")

    await act(async () => { button("Не ответил")!.click() })
    await flush()
    expect(posted).toEqual([{ url: "/api/v1/sequences/enrollments/enr-1/complete-step", method: "POST", body: { outcome: "no_answer" } }])
    expect(announced).toBe(1)
    expect(toasts.at(-1)!.text).toBe("Не ответил")
    await act(async () => { toasts.at(-1)!.undo!() })
    await flush()
    expect(posted.at(-1)).toEqual({ url: "/api/v1/sequences/enrollments/enr-1/undo", method: "POST", body: {} })

    await act(async () => { button("Договорились, план не нужен")!.click() })
    await flush()
    expect(posted.at(-1)!.body).toEqual({ outcome: "agreed" })
  })

  it("WhatsApp opens the manager's own app with the text as edited, then «Отправил» closes the step", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ currentStep: 0, stepCount: 1, steps: [step("whatsapp", "current", "2026-12-08T06:00:00.000Z", null, "Салам, {{first_name}}!")] })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    const open = () => Array.from(document.querySelectorAll("a")).find((a) => a.textContent === "Открыть WhatsApp")!
    expect(open().getAttribute("href")).toBe(`https://wa.me/994502143780?text=${encodeURIComponent("Салам, Айнур!")}`)
    const area = document.querySelector("textarea") as HTMLTextAreaElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Айнур, добрый день!")
      area.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(open().getAttribute("href")).toBe(`https://wa.me/994502143780?text=${encodeURIComponent("Айнур, добрый день!")}`)
    expect(button("Отправил")).toBeUndefined()
    await act(async () => { open().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) })
    await flush()
    await act(async () => { button("Отправил")!.click() })
    await flush()
    expect(posted.at(-1)).toMatchObject({ url: "/api/v1/sequences/enrollments/enr-1/complete-step", body: { outcome: "done" } })
  })

  it("a step not due today says when, and can be done now; tomorrow, «клиент ответил» and stop go to the enrollment", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ dueNow: false, nextStepAt: "2031-12-10T06:00:00.000Z", steps: [step("call", "done", null), step("whatsapp", "current", "2031-12-10T06:00:00.000Z"), step("call", "next", "2031-12-12T06:00:00.000Z")], stepCount: 3 })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    expect(text()).toContain("Сегодня ничего делать не нужно")
    expect(text()).toMatch(/Следующий шаг: среда, 10 декабря, whatsapp\./)
    expect(button("Перенести на завтра")).toBeUndefined()
    await act(async () => { button("Сделать сейчас")!.click() })
    await flush()
    expect(text()).toContain("Напишите в WhatsApp: Айнур Мамедова")

    await act(async () => { button("Перенести на завтра")!.click() })
    await flush()
    expect(posted.at(-1)).toEqual({ url: "/api/v1/sequences/seq-1/enrollments/enr-1", method: "PATCH", body: { snoozeDays: 1 } })
    await act(async () => { button("Клиент ответил")!.click() })
    await flush()
    expect(posted.at(-1)!.body).toEqual({ status: "stopped", reason: "replied" })

    await act(async () => { button("Остановить план")!.click() })
    await flush()
    expect(text()).toContain("Остановить? Оставшиеся шаги уйдут из списка.")
    await act(async () => { button("Остановить")!.click() })
    await flush()
    expect(posted.at(-1)).toEqual({ url: "/api/v1/sequences/seq-1/enrollments/enr-1", method: "PATCH", body: { status: "stopped" } })
  })

  it("says how a finished plan ended and what each step brought; a person in none shows nothing", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ status: "stopped", exitReason: "replied", canUndo: true, endedAt: "2026-12-09T06:00:00.000Z", steps: [{ ...step("call", "done", null, "Уточнить задачу"), result: "done", doneAt: "2026-12-08T06:00:00.000Z" }, step("email", "off", null)], stepCount: 2 })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    expect(text()).toContain("Клиент ответил — план остановлен")
    expect(document.querySelector("[data-sequence-ended] li")!.textContent).toBe("8 декабряЗвонок: Уточнить задачуПоговорили")
    expect(button("Остановить план")).toBeUndefined()
    expect(button("Выбрать новый план")).toBeUndefined()
    // After a reload the toast is gone; the press can still be taken back from here.
    await act(async () => { button("Вернуть")!.click() })
    await flush()
    expect(posted.at(-1)!.url).toBe("/api/v1/sequences/enrollments/enr-1/undo")

    reply = () => json({ success: true, data: { entity: person, sequences: [] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "contact", entityId: "ct-2" }))
    expect(document.querySelector("[data-person-sequences]")).toBeNull()
  })
})

describe("the menu's number follows the card", () => {
  it("is not told on the first read, and is told when the page reads the card again (a deal moved, a sequence added)", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence()] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1", reloadToken: 0 }))
    expect(announced).toBe(0)
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1", reloadToken: 1 }))
    expect(announced).toBe(1)
  })
})

describe("a deal: «Что сейчас с клиентом?»", () => {
  const contact = { id: "ct-1", name: "Эльвин Гулиев", email: null, phone: null, company: null }
  const plan = (over: Record<string, unknown>) => ({ key: null, sequenceId: null, name: "", workdaysOnly: true, autoStartOnQuote: false, fits: false, steps: [{ type: "call", subject: "Узнать", body: "{{first_name}} получил КП.", delayDays: 0 }, { type: "email", subject: "О КП", body: "Здравствуйте, {{first_name}}!", delayDays: 2 }], ...over })
  const plans = [
    plan({ key: "after-quote", name: "После отправки КП", fits: true }),
    plan({ key: "website-lead", name: "Новая заявка" }),
    plan({ sequenceId: "seq-c", name: "Вернуть клиента" }),
  ]
  const deal = (over: Record<string, unknown> = {}) => json({ success: true, data: { contact, owner: { id: "u-1", name: "Рашад" }, sequences: [], autoStarts: [], plans, ...over } })
  const option = (id: string) => document.querySelector<HTMLButtonElement>(`[data-plan="${id}"]`)!

  it("offers the ready plans and the company's own, the fitting one chosen, with every step, its day and its text", async () => {
    reply = () => deal({ autoStarts: [{ name: "Переговоры", stage: "NEGOTIATION", stageName: "Negotiation", quote: false }, { name: "Монтаж", stage: "INSTALL", stageName: "Монтаж", quote: false }] })
    await render(createElement(PersonSequenceCard, { mode: "deal", dealId: "deal-1", canStart: true }))
    expect(text()).toContain("Эльвин Гулиев: не потеряйте связь")
    // The texts come in the language of the screen.
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain("&locale=ru")
    expect(text()).toContain("Сама клиенту ничего не отправляет.")
    expect(option("after-quote").getAttribute("aria-checked")).toBe("true")
    expect(option("after-quote").textContent).toContain("Подходит для этого этапаОтправил КП, клиент молчит2 шага")
    expect(option("seq-c").textContent).toContain("Вернуть клиента")
    const preview = () => document.querySelector("[data-plan-preview]")!.textContent!
    expect(preview()).toContain("Эльвин получил КП.")
    expect(preview()).not.toContain("Здравствуйте, Эльвин!")
    await act(async () => { Array.from(document.querySelectorAll<HTMLButtonElement>("[data-plan-preview] button"))[1].click() })
    expect(preview()).toContain("Здравствуйте, Эльвин!")
    expect(text()).toMatch(/Первый шаг: .*, звонок\. Делает: Рашад\./)
    // A default stage in the viewer's language, as the deal's track names it; the organization's own stage by its name.
    expect(text()).toContain("«Переговоры» начнётся сам, когда сделка перейдёт на этап «Переговоры».")
    expect(text()).toContain("«Монтаж» начнётся сам, когда сделка перейдёт на этап «Монтаж».")
  })

  it("starts a ready plan in one press — it starts by itself on quotes only if asked — and the company's own by its id", async () => {
    reply = () => deal()
    await render(createElement(PersonSequenceCard, { mode: "deal", dealId: "deal-1", canStart: true }))
    await act(async () => { button("Начать план")!.click() })
    await flush()
    expect(posted).toEqual([{ url: "/api/v1/sequences/for-deal", method: "POST", body: { dealId: "deal-1", locale: "ru", planKey: "after-quote" } }])
    expect(announced).toBe(1)

    await act(async () => { document.querySelector<HTMLButtonElement>('[role="switch"]')!.click() })
    await act(async () => { button("Начать план")!.click() })
    await flush()
    expect(posted.at(-1)!.body).toEqual({ dealId: "deal-1", locale: "ru", planKey: "after-quote", autoStartOnQuote: true })

    await act(async () => { option("seq-c").click() })
    expect(document.querySelector('[role="switch"]')).toBeNull()
    answer = json({ error: "x", code: "IN_ANOTHER_SEQUENCE", name: "Холодный" }, 409)
    await act(async () => { button("Начать план")!.click() })
    await flush()
    expect(posted.at(-1)!.body).toEqual({ dealId: "deal-1", locale: "ru", sequenceId: "seq-c" })
    expect(text()).toContain("Клиент уже в другом сценарии: «Холодный».")
  })

  it("«Скрыть» folds it for the next deal too; a deal without a contact says so; a reader and a closed deal see nothing", async () => {
    reply = () => deal()
    await render(createElement(PersonSequenceCard, { mode: "deal", dealId: "deal-1", canStart: true }))
    await act(async () => { button("Скрыть")!.click() })
    expect(button("Начать план")).toBeUndefined()
    await render(createElement(PersonSequenceCard, { key: "other", mode: "deal", dealId: "deal-9", canStart: true }))
    expect(button("Начать план")).toBeUndefined()
    await act(async () => { button("Выбрать план")!.click() })
    expect(button("Начать план")).toBeDefined()

    reply = () => deal({ contact: null, owner: null, plans: [] })
    await render(createElement(PersonSequenceCard, { key: "a", mode: "deal", dealId: "deal-2", canStart: true }))
    expect(text()).toContain("У сделки нет контакта")
    expect(button("Начать план")).toBeUndefined()

    reply = () => deal()
    await render(createElement(PersonSequenceCard, { key: "b", mode: "deal", dealId: "deal-3", canStart: false }))
    expect(document.querySelector("[data-person-sequences]")).toBeNull()
    await render(createElement(PersonSequenceCard, { key: "c", mode: "deal", dealId: "deal-4", canStart: true, closed: true }))
    expect(document.querySelector("[data-person-sequences]")).toBeNull()
  })

  it("the last step of a deal's plan can close the deal; a finished plan offers a new one", async () => {
    const onCloseDeal = vi.fn()
    reply = () => deal({ sequences: [sequence({ dealId: "deal-1", currentStep: 1, stepCount: 2, steps: [step("call", "done", null), step("task", "current", "2026-12-08T06:00:00.000Z", "Решить, что дальше")] })] })
    await render(createElement(PersonSequenceCard, { mode: "deal", dealId: "deal-1", canStart: true, onCloseDeal }))
    await act(async () => { button("Закрываем сделку")!.click() })
    expect(onCloseDeal).toHaveBeenCalledOnce()

    reply = () => deal({ sequences: [sequence({ dealId: "deal-1", status: "completed", endedAt: "2026-12-09T06:00:00.000Z" })] })
    await render(createElement(PersonSequenceCard, { key: "done", mode: "deal", dealId: "deal-1", canStart: true }))
    expect(text()).toContain("План завершён, все шаги сделаны")
    await act(async () => { button("Выбрать новый план")!.click() })
    expect(button("Начать план")).toBeDefined()
    await act(async () => { button("Отмена")!.click() })
    expect(text()).toContain("План завершён, все шаги сделаны")

    // A plan of the same person that ended in another deal is only a line here.
    reply = () => deal({ sequences: [sequence({ dealId: "deal-old", status: "completed" })] })
    await render(createElement(PersonSequenceCard, { key: "old", mode: "deal", dealId: "deal-1", canStart: true }))
    expect(text()).toContain("Последний план: «Новая заявка с сайта», уже завершён.")
    expect(button("Начать план")).toBeDefined()
  })
})
