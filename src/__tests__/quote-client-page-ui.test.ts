// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QuoteClientView } from "@/components/cpq/quote-client-view"
import { buildClientQuoteView, type ClientQuoteState, type ClientQuoteView } from "@/lib/cpq/client-quote"

/**
 * The page a customer opens by the link to a quote (owner 2026-12-06, mock «КП клиенту по ссылке» —
 * «Давай»): the offer in blocks with its totals, «Согласен» that asks who agrees, a question to the
 * manager, a refusal, and what the page says when the link is no longer an open offer. The real
 * component in jsdom; the server is `fetch`, and what the page sent it is read back. The view is built
 * by the same `buildClientQuoteView` the route answers with.
 */
const TOKEN = "0b7f6c1e-2a34-4d56-8e9f-0123456789ab"
const URL = `/api/v1/public/quotes/${TOKEN}`

let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let replies: Record<string, Array<{ status: number; body: unknown }>> = {}

const reply = (key: string, status: number, body: unknown) => {
  ;(replies[key] ??= []).push({ status, body })
}

const view = (state: ClientQuoteState = "open", over: Partial<ClientQuoteView> = {}): ClientQuoteView => ({
  ...buildClientQuoteView({
    state,
    locale: "ru",
    today: "2026-12-06",
    quote: {
      quoteNumber: "KP-2026-014",
      version: 1,
      currency: "AZN",
      customerName: "Nümunə MMC",
      validUntil: new Date("2026-12-20T00:00:00Z"),
      sentAt: new Date("2026-12-06T09:15:00Z"),
      notes: "Монтаж в январе.",
      discountAmount: 0,
      discountPct: 10,
      vatPct: 18,
      termMonths: 12,
      trialDays: 14,
      lineItems: [
        { productName: "Visitor Analytics", description: "за камеру в месяц", quantity: 10, unitPrice: 20, lineTotal: 200, unit: "камера", billingPeriod: "month", priceTiers: [{ from: 1, price: 25 }, { from: 10, price: 20 }] },
        { productName: "Установка", description: null, quantity: 1, unitPrice: 1500, lineTotal: 1500, billingPeriod: "once" },
        { productName: "Интеграция с 1С", description: null, quantity: 1, unitPrice: 0, lineTotal: 0, billingPeriod: "once", priceOnRequest: true },
      ],
    },
    organization: { name: "LeadDrive MMC", settings: {} },
    manager: { name: "Aynur Məmmədova", email: "aynur@example.com", phone: "+994 50 123 45 67" },
    answer: null,
  }),
  ...over,
})

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  replies = {}
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const queue = replies[`${method} ${url}`] ?? []
      const next = queue.length > 1 ? queue.shift()! : queue[0]
      if (!next) return { ok: false, status: 500, json: async () => ({}) } as Response
      return { ok: next.status < 300, status: next.status, json: async () => next.body } as Response
    }),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null) => {
  expect(el, "the control is on the page").not.toBeNull()
  await act(async () => (el as HTMLElement).click())
  await flush()
}
const type = async (id: string, value: string) => {
  const field = q(id) as HTMLInputElement | HTMLTextAreaElement
  expect(field, id).not.toBeNull()
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const submit = async (id: string) => {
  const form = q(id)!.closest("form")!
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
  await flush()
}
const open = async (data: ClientQuoteView) => {
  reply(`GET ${URL}`, 200, { success: true, data })
  await act(async () => root.render(createElement(QuoteClientView, { token: TOKEN })))
  await flush()
}
const posts = () => sent.filter((s) => s.method === "POST")
const text = () => container.textContent ?? ""

describe("the quote as the customer reads it", () => {
  it("shows what is offered, from whom, until when and for how much — and nothing is asked before a press", async () => {
    await open(view())
    expect(q("quote-client-page")!.getAttribute("data-quote-state")).toBe("open")
    expect(q("quote-client-heading")!.textContent).toContain("Visitor Analytics")
    expect(q("quote-client-heading")!.textContent).toContain("Nümunə MMC")
    expect(text()).toContain("LeadDrive MMC")
    expect(text()).toContain("KP-2026-014")
    expect(text()).toContain("Монтаж в январе.")
    expect(q("quote-client-valid")!.textContent).toContain("20")
    // Each way of paying as paid: 236 a month and 1 350 + 18 % once — never their sum over the 12 months
    // (owner 2026-12-11: «в КП нигде не указывай годовую сумму, это пугает»).
    const flat = text().replace(/\s/g, "")
    expect(q("quote-client-total")!.textContent!.replace(/\s/g, "")).toContain("236,00")
    expect(container.querySelector('[data-quote-client-block-total="once"]')!.textContent!.replace(/\s/g, "")).toContain("1593,00")
    expect(flat).not.toContain("4425")
    expect(flat).not.toMatch(/Всегоза12/)
    expect(q("quote-client-term-total")).toBeNull()
    // The VAT of each way of paying, in money: 36 on the 200 a month, 243 on the 1 350 once.
    expect(container.querySelector('[data-quote-client-vat="month"]')!.textContent!.replace(/\s/g, "")).toContain("36,00")
    expect(container.querySelector('[data-quote-client-vat="once"]')!.textContent!.replace(/\s/g, "")).toContain("243,00")
    // The line «by agreement» is on the page and in no total.
    expect(text()).toContain("Интеграция с 1С")
    expect(q("quote-client-terms")!.textContent).toContain("12")
    expect(q("quote-client-terms")!.textContent).toContain("14")
    expect(q("quote-client-manager")!.textContent).toContain("Aynur Məmmədova")
    const links = [...q("quote-client-manager")!.querySelectorAll("a")].map((a) => a.getAttribute("href"))
    expect(links).toEqual(["tel:+994501234567", "https://wa.me/994501234567", "mailto:aynur@example.com"])
    expect(q("quote-client-accept")).not.toBeNull()
    expect(q("quote-client-ask")).not.toBeNull()
    expect(q("quote-client-decline")).not.toBeNull()
    expect(container.querySelector(`a[href="${URL}/pdf?lang=ru"]`)).not.toBeNull()
    expect(posts()).toEqual([])
  })

  it("an option under the block's discount shows its price before and after it; the total does not move (2026-12-07)", async () => {
    const withOptions = (pct: number | null) =>
      buildClientQuoteView({
        state: "open",
        locale: "ru",
        today: "2026-12-06",
        quote: {
          quoteNumber: "KP-2026-001",
          version: 1,
          currency: "AZN",
          customerName: "Nümunə MMC",
          validUntil: null,
          sentAt: null,
          notes: null,
          discountAmount: 0,
          discountPct: null,
          optionalDiscountPct: pct,
          lineItems: [
            { productName: "Visitor Analytics", description: null, quantity: 30, unitPrice: 180, lineTotal: 5400, billingPeriod: "month" },
            { productName: "1C inteqrasiyası", description: null, quantity: 1, unitPrice: 250, lineTotal: 250, billingPeriod: "once", optional: true },
            { productName: "Интеграция с 1С", description: null, quantity: 1, unitPrice: 0, lineTotal: 0, billingPeriod: "once", priceOnRequest: true },
          ],
        },
        organization: { name: "LeadDrive MMC", settings: {} },
        manager: null,
        answer: null,
      })
    await open(withOptions(10))
    const options = container.querySelector('[data-quote-block="optional"]')!
    const digits = (el: Element | null) => (el?.textContent ?? "").replace(/\s/g, "")
    expect([...options.querySelectorAll("s[data-quote-line-full]")].map(digits)).toEqual(["250,00₼"])
    expect(digits(options)).toContain("225,00₼")
    expect(digits(options.querySelector("[data-quote-optional-discount]"))).toBe("Скидка10%учтенавценах")
    const total = digits(q("quote-client-total"))
    await act(async () => root.unmount())
    root = createRoot(container)
    replies = {}
    await open(withOptions(null))
    expect(container.querySelector("[data-quote-optional-discount]")).toBeNull()
    expect(container.querySelector("s[data-quote-line-full]")).toBeNull()
    expect(digits(q("quote-client-total"))).toBe(total)
  })

  it("a private person pays no VAT: the total is the price itself, and the page says why (owner 2026-12-13)", async () => {
    const offer = (vatPct: number | null) =>
      buildClientQuoteView({
        state: "open",
        locale: "ru",
        today: "2026-12-13",
        quote: {
          quoteNumber: "KP-2026-003",
          version: 1,
          currency: "AZN",
          customerName: "Leyla Kərimova",
          validUntil: null,
          sentAt: null,
          notes: null,
          discountAmount: 0,
          discountPct: null,
          vatPct,
          lineItems: [{ productName: "Saytın hazırlanması", description: null, quantity: 1, unitPrice: 2000, lineTotal: 2000, billingPeriod: "once" }],
        },
        organization: { name: "LeadDrive MMC", settings: {} },
        manager: null,
        answer: null,
      })
    const total = () => q("quote-client-total")!.textContent!.replace(/\s/g, "")
    await open(offer(null))
    expect(total()).toContain("2000,00")
    expect(total()).not.toContain("сНДС")
    expect(q("quote-client-no-vat")!.textContent).toBe("НДС не начисляется")
    await act(async () => root.unmount())
    root = createRoot(container)
    replies = {}
    await open(offer(18))
    expect(total()).toContain("2360,00")
    expect(q("quote-client-no-vat")).toBeNull()
  })

  it("reads in the customer's own language when they switch, and the PDF follows", async () => {
    await open(view())
    expect(container.firstElementChild!.getAttribute("lang")).toBe("ru")
    const az = [...container.querySelectorAll('[role="group"] button')].find((b) => b.textContent === "AZ") ?? null
    await click(az)
    expect(container.firstElementChild!.getAttribute("lang")).toBe("az")
    expect(text()).toContain("ƏDV")
    expect(container.querySelector(`a[href="${URL}/pdf?lang=az"]`)).not.toBeNull()
  })

  it("the customer's questions stand on the page, each with the manager's answer or «waiting» (2026-12-11)", async () => {
    await open({
      ...view(),
      questions: [
        { id: "q1", at: "2026-12-11T08:55:00.000Z", name: null, text: "Niyə bahadır?", answer: { text: "Quraşdırma daxildir.", at: "2026-12-11T10:00:00.000Z", by: "Aynur Məmmədova" } },
        { id: "q2", at: "2026-12-11T11:00:00.000Z", name: null, text: "Endirim olar?", answer: null },
      ],
    })
    const list = q("quote-client-questions")!
    expect(list.querySelectorAll("[data-quote-client-question]")).toHaveLength(2)
    expect(list.querySelector('[data-quote-client-question="q1"] [data-quote-client-answer]')!.textContent).toContain("Quraşdırma daxildir.")
    expect(list.querySelector('[data-quote-client-question="q1"]')!.textContent).toContain("Aynur Məmmədova")
    expect(list.querySelector('[data-quote-client-question="q2"] [data-quote-client-answer]')).toBeNull()
    expect(list.querySelector('[data-quote-client-question="q2"]')!.textContent).toContain("Ждём ответа")
  })

  it("no question asked — no list", async () => {
    await open(view())
    expect(q("quote-client-questions")).toBeNull()
  })

  it("the sum over the term, only when the seller ticked it on the quote (2026-12-11)", async () => {
    await open({ ...view(), showTotal: true })
    expect(q("quote-client-term-total")!.textContent!.replace(/\s/g, "")).toContain("4425,00")
  })

  it("opened from the letter's link, it speaks the letter's language, not the organization's (owner 2026-12-11)", async () => {
    reply(`GET ${URL}`, 200, { success: true, data: view() })
    await act(async () => root.render(createElement(QuoteClientView, { token: TOKEN, initialLang: "az" })))
    await flush()
    expect(container.firstElementChild!.getAttribute("lang")).toBe("az")
    expect(container.querySelector(`a[href="${URL}/pdf?lang=az"]`)).not.toBeNull()
  })
})

describe("«Согласен»", () => {
  it("asks who agrees, sends the name and the position, and thanks on the same screen", async () => {
    await open(view())
    await click(q("quote-client-accept"))
    expect(q("quote-client-name")).not.toBeNull()
    expect(posts()).toEqual([])

    // Without a name nothing is sent.
    await submit("quote-client-confirm")
    expect(q("quote-client-problem")).not.toBeNull()
    expect(posts()).toEqual([])

    reply(`POST ${URL}`, 200, { success: true })
    await type("quote-client-name", "Elçin Əliyev")
    await type("quote-client-title", "Direktor")
    await submit("quote-client-confirm")
    expect(posts().map((p) => p.body)).toEqual([{ action: "accept", name: "Elçin Əliyev", title: "Direktor" }])
    expect(q("quote-client-accepted")).not.toBeNull()
    expect(q("quote-client-page")!.getAttribute("data-quote-state")).toBe("accepted")
    expect(q("quote-client-accept")).toBeNull()
    expect(q("quote-client-ask")).toBeNull()
    expect(q("quote-client-problem")).toBeNull()
  })

  it("somebody answered meanwhile: the page shows the quote as it stands now and says so, not a second «yes»", async () => {
    await open(view())
    await click(q("quote-client-accept"))
    await type("quote-client-name", "Elçin Əliyev")
    reply(`POST ${URL}`, 409, { success: false, code: "NOT_OPEN" })
    replies[`GET ${URL}`] = [{ status: 200, body: { success: true, data: view("accepted", { answer: { name: "Nigar", title: null, at: "2026-12-06T10:00:00.000Z" } }) } }]
    await submit("quote-client-confirm")
    expect(q("quote-client-accepted")!.textContent).toContain("Nigar")
    expect(q("quote-client-problem")).not.toBeNull()
    expect(q("quote-client-name")).toBeNull()
  })

  it("a refusal of the server leaves the form with what was typed", async () => {
    await open(view())
    await click(q("quote-client-accept"))
    await type("quote-client-name", "Elçin Əliyev")
    reply(`POST ${URL}`, 500, {})
    await submit("quote-client-confirm")
    expect(q("quote-client-problem")).not.toBeNull()
    expect((q("quote-client-name") as HTMLInputElement).value).toBe("Elçin Əliyev")
    expect(q("quote-client-accepted")).toBeNull()
  })
})

describe("a question and a refusal", () => {
  it("a question goes to the manager and the offer stays open", async () => {
    await open(view())
    await click(q("quote-client-ask"))
    await submit("quote-client-send-question")
    expect(posts()).toEqual([])
    expect(q("quote-client-problem")).not.toBeNull()

    reply(`POST ${URL}`, 200, { success: true })
    await type("quote-client-question", "Можно ли оплатить в рассрочку?")
    await submit("quote-client-send-question")
    expect(posts().map((p) => p.body)).toEqual([{ action: "question", text: "Можно ли оплатить в рассрочку?" }])
    expect(q("quote-client-asked")).not.toBeNull()
    expect(q("quote-client-page")!.getAttribute("data-quote-state")).toBe("open")
  })

  it("too many questions in a day is said in words", async () => {
    await open(view())
    await click(q("quote-client-ask"))
    await type("quote-client-question", "И ещё вопрос")
    reply(`POST ${URL}`, 429, { success: false, code: "TOO_MANY" })
    await submit("quote-client-send-question")
    expect(q("quote-client-problem")).not.toBeNull()
    expect(q("quote-client-asked")).toBeNull()
    expect((q("quote-client-question") as HTMLTextAreaElement).value).toBe("И ещё вопрос")
  })

  it("«не подходит» needs no reason, and takes one when it is given", async () => {
    await open(view())
    await click(q("quote-client-decline"))
    // One press on the quiet link refuses nothing yet.
    expect(posts()).toEqual([])
    reply(`POST ${URL}`, 200, { success: true })
    await type("quote-client-reason", "Дорого")
    await submit("quote-client-decline-confirm")
    expect(posts().map((p) => p.body)).toEqual([{ action: "reject", text: "Дорого" }])
    expect(q("quote-client-rejected")).not.toBeNull()
    expect(q("quote-client-accept")).toBeNull()
  })
})

describe("a link that is no longer an open offer", () => {
  it.each(["expired", "superseded"] as const)("%s: the offer is shown, the buttons are not", async (state) => {
    await open(view(state))
    expect(q(`quote-client-${state}`)).not.toBeNull()
    expect(q("quote-client-total")).not.toBeNull()
    for (const id of ["quote-client-accept", "quote-client-ask", "quote-client-decline"]) expect(q(id), id).toBeNull()
  })

  it("an answered quote says who agreed and when", async () => {
    await open(view("accepted", { answer: { name: "Elçin Əliyev", title: "Direktor", at: "2026-12-07T08:00:00.000Z" } }))
    expect(q("quote-client-accepted")!.textContent).toContain("Elçin Əliyev, Direktor")
    expect(q("quote-client-accept")).toBeNull()
  })

  it("a forged or withdrawn link is a plain «not found» with nothing of anybody's quote", async () => {
    reply(`GET ${URL}`, 404, { success: false, state: "invalid" })
    await act(async () => root.render(createElement(QuoteClientView, { token: TOKEN })))
    await flush()
    expect(q("quote-client-invalid")).not.toBeNull()
    expect(q("quote-client-page")).toBeNull()
    expect(container.querySelector("button[data-testid]")).toBeNull()
  })

  it("the server did not answer: the page offers to try again, and a second try shows the quote", async () => {
    reply(`GET ${URL}`, 502, {})
    reply(`GET ${URL}`, 200, { success: true, data: view() })
    await act(async () => root.render(createElement(QuoteClientView, { token: TOKEN })))
    await flush()
    expect(q("quote-client-error")).not.toBeNull()
    await click(q("quote-client-error")!.querySelector("button"))
    expect(q("quote-client-page")).not.toBeNull()
  })
})
