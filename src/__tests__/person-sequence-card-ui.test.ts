// @vitest-environment jsdom
/**
 * «Сценарий продаж» on a person's card and on a deal (owner 2026-12-08, mockup «Ssenari kartda,
 * sövdələşmədə və menyuda» — «Давай, делай»). The real card on real React with the Russian copy; the
 * server is `fetch`. What the manager sees and what each button sends.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { SEQUENCE_TOUCHES_CHANGED } from "@/lib/client/sequence-touch-events"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages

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
let announced: number
const onAnnounced = () => { announced += 1 }

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  posted = []
  announced = 0
  window.addEventListener(SEQUENCE_TOUCHES_CHANGED, onAnnounced)
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method && init.method !== "GET") {
      posted.push({ url, method: init.method, body: JSON.parse(String(init.body ?? "{}")) })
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
  it("every step with its day, today's letter written from the card", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence()] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))

    expect(text()).toContain("Сценарий продаж")
    expect(text()).toContain("Новая заявка с сайта")
    expect(text()).toContain("Шаг 2 из 4")
    const states = Array.from(document.querySelectorAll("[data-step-state]")).map((el) => el.getAttribute("data-step-state"))
    expect(states).toEqual(["done", "current", "next", "next"])
    expect(text()).toContain("Напишите письмо: Айнур Мамедова")
    expect(text()).toContain("Айнур, спасибо за заявку")
    expect(text()).toContain("Касания делает Рашад")

    await act(async () => { button("Написать письмо")!.click() })
    await flush()
    // The queue's composer, filled from the step: the letter goes from the organization's mail.
    expect(text()).toContain("aynur@numune.az")
    expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Здравствуйте, Айнур!")
  })

  it("a call closes with «Поговорил» or «Не ответил», and the menu's number is read again", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ currentStep: 0, steps: [step("call", "current", "2026-12-08T06:00:00.000Z"), step("email", "next", "2026-12-09T06:00:00.000Z")], stepCount: 2 })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    expect(text()).toContain("Позвоните: Айнур Мамедова")
    expect(document.querySelector('a[href^="tel:"]')?.textContent).toBe("+994 50 214 37 80")

    await act(async () => { button("Не ответил")!.click() })
    await flush()
    expect(posted).toEqual([{ url: "/api/v1/sequences/enrollments/enr-1/complete-step", method: "POST", body: { outcome: "no_answer" } }])
    expect(announced).toBe(1)
  })

  it("WhatsApp opens the manager's own app with the step's text, then «Отправил» closes the step", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ currentStep: 0, stepCount: 1, steps: [step("whatsapp", "current", "2026-12-08T06:00:00.000Z", null, "Салам, {{first_name}}!")] })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    const open = Array.from(document.querySelectorAll("a")).find((a) => a.textContent === "Открыть WhatsApp с текстом")!
    expect(open.getAttribute("href")).toBe(`https://wa.me/994502143780?text=${encodeURIComponent("Салам, Айнур!")}`)
    expect(button("Отправил")).toBeUndefined()
    await act(async () => { open.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) })
    await flush()
    await act(async () => { button("Отправил")!.click() })
    await flush()
    expect(posted.at(-1)).toMatchObject({ url: "/api/v1/sequences/enrollments/enr-1/complete-step", body: { outcome: "done" } })
  })

  it("a touch not due today says when, and can be done now; snooze and stop go to the enrollment", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ dueNow: false, nextStepAt: "2026-12-10T06:00:00.000Z", steps: [step("call", "done", null), step("whatsapp", "current", "2026-12-10T06:00:00.000Z"), step("call", "next", "2026-12-12T06:00:00.000Z")], stepCount: 3 })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    expect(text()).toContain("На сегодня касаний нет")
    expect(text()).toMatch(/Следующее: WhatsApp · 10 дек/)
    await act(async () => { button("Сделать сейчас")!.click() })
    await flush()
    expect(text()).toContain("Напишите в WhatsApp: Айнур Мамедова")

    await act(async () => { button("Перенести на завтра")!.click() })
    await flush()
    expect(posted.at(-1)).toEqual({ url: "/api/v1/sequences/seq-1/enrollments/enr-1", method: "PATCH", body: { snoozeDays: 1 } })

    await act(async () => { button("Остановить сценарий")!.click() })
    await flush()
    expect(text()).toContain("Остановить? Оставшиеся касания уйдут из списка.")
    await act(async () => { button("Остановить")!.click() })
    await flush()
    expect(posted.at(-1)).toEqual({ url: "/api/v1/sequences/seq-1/enrollments/enr-1", method: "PATCH", body: { status: "stopped" } })
  })

  it("says how a finished sequence ended, and a person in none shows nothing", async () => {
    reply = () => json({ success: true, data: { entity: person, sequences: [sequence({ status: "stopped", exitReason: "replied", steps: [step("call", "done", null), step("email", "off", null)], stepCount: 2 })] } })
    await render(createElement(PersonSequenceCard, { mode: "entity", entityType: "lead", entityId: "lead-1" }))
    expect(text()).toContain("Остановлен: клиент ответил")
    expect(button("Остановить сценарий")).toBeUndefined()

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

describe("a deal starts a sequence for its contact", () => {
  it("says who and by whom, which ones start by themselves, and starts the chosen one", async () => {
    reply = (url) => url.startsWith("/api/v1/sequences/for-deal")
      ? json({ success: true, data: {
          contact: { id: "ct-1", name: "Эльвин Гулиев", email: null, phone: null, company: null },
          owner: { id: "u-1", name: "Рашад" },
          sequences: [],
          autoStarts: [{ name: "После КП", stage: null, quote: true }, { name: "Переговоры", stage: "NEGOTIATION", stageName: "Negotiation", quote: false }, { name: "Монтаж", stage: "INSTALL", stageName: "Монтаж", quote: false }],
        } })
      : json({ success: true, data: [
          { id: "seq-a", name: "После КП", isActive: true, steps: [{ type: "call" }, { type: "email" }] },
          { id: "seq-b", name: "Пустой", isActive: true, steps: [] },
          { id: "seq-c", name: "Вернуть клиента", isActive: true, steps: [{ type: "whatsapp" }] },
        ] })
    await render(createElement(PersonSequenceCard, { mode: "deal", dealId: "deal-1", canStart: true }))
    expect(text()).toContain("В этой сделке сценарий не идёт")
    expect(text()).toContain("Сценарий пойдёт для Эльвин Гулиев, касания делает ответственный сделки — Рашад.")
    expect(text()).toContain("«После КП» начнётся сам, когда клиенту уйдёт коммерческое предложение.")
    // A default stage in the viewer's language, as the deal's track names it; the organization's own stage by its name.
    expect(text()).toContain("«Переговоры» начнётся сам, когда сделка перейдёт на этап «Переговоры».")
    expect(text()).toContain("«Монтаж» начнётся сам, когда сделка перейдёт на этап «Монтаж».")

    await act(async () => { button("Начать сценарий")!.click() })
    await flush()
    expect(text()).toContain("Какой сценарий?")
    expect(text()).not.toContain("Пустой")
    const pick = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.startsWith("Вернуть клиента"))!
    await act(async () => { pick.click() })
    await act(async () => { button("Начать")!.click() })
    await flush()
    expect(posted).toEqual([{ url: "/api/v1/sequences/seq-c/enroll", method: "POST", body: { dealId: "deal-1" } }])
  })

  it("a deal without a contact says so and offers nothing to start; a reader cannot start", async () => {
    reply = () => json({ success: true, data: { contact: null, owner: null, sequences: [], autoStarts: [] } })
    await render(createElement(PersonSequenceCard, { mode: "deal", dealId: "deal-2", canStart: true }))
    expect(text()).toContain("У сделки нет контакта")
    expect(button("Начать сценарий")).toBeUndefined()

    reply = () => json({ success: true, data: { contact: { id: "ct-1", name: "Эльвин", email: null, phone: null, company: null }, owner: null, sequences: [], autoStarts: [] } })
    await render(createElement(PersonSequenceCard, { mode: "deal", dealId: "deal-3", canStart: false }))
    expect(text()).toContain("В этой сделке сценарий не идёт")
    expect(button("Начать сценарий")).toBeUndefined()
  })
})
