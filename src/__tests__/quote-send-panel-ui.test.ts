// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock("sonner", () => ({ toast: toasts }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    // Every key the screens ask for exists, except a refusal nobody wrote words for.
    t.has = (key: string) => !key.endsWith("_UNHEARD_OF")
    return t
  },
}))

import { QuoteSendPanel } from "@/components/cpq/quote-send-panel"
import { QuoteDeliveryStrip, QuoteHistory, lastOf, type QuoteHistoryRow } from "@/components/cpq/quote-delivery"

/**
 * «Отправить клиенту» on the quote card and what the card says afterwards (owner 2026-12-06, mock «КП
 * клиенту по ссылке» — «Давай»): a letter, the manager's own WhatsApp or the link alone; the strip
 * «sent / opened / answer» and the history. The real components in jsdom; the server is `fetch`, and
 * what the panel sent it is read back. The routes themselves are in `quote-client-link-postgres.test.ts`.
 */
const SEND = "/api/v1/quotes/q-1/send"
const LINK = "https://app.leaddrivecrm.org/q/0b7f6c1e-2a34-4d56-8e9f-0123456789ab"

let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let replies: Record<string, Array<{ status: number; body: unknown }>> = {}
let copied: string[] = []
let copyWorks = true
const opened: Array<{ location: { href: string }; closed: boolean; opener: unknown }> = []
const onSent = vi.fn()
const onClose = vi.fn()

const reply = (key: string, status: number, body: unknown) => {
  ;(replies[key] ??= []).push({ status, body })
}
const form = (over: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    link: LINK,
    locale: "ru",
    seller: "LeadDrive MMC",
    person: { name: "Elçin Əliyev", email: "elchin@example.com", phone: "+994 50 123 45 67" },
    subject: "Коммерческое предложение KP-2026-014 от LeadDrive MMC",
    message: "Здравствуйте, Elçin Əliyev!",
    whatsappMessage: `Здравствуйте! ${LINK}`,
    refusal: null,
    ...over,
  },
})

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  replies = {}
  copied = []
  copyWorks = true
  opened.length = 0
  onSent.mockReset()
  onClose.mockReset()
  toasts.success.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const queue = replies[`${method} ${url}`] ?? replies[`${method} ${url.split("?")[0]}`] ?? []
      const next = queue.length > 1 ? queue.shift()! : queue[0]
      if (!next) return { ok: false, status: 500, json: async () => ({}) } as Response
      return { ok: next.status < 300, status: next.status, json: async () => next.body } as Response
    }),
  )
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (value: string) => { if (!copyWorks) throw new Error("denied"); copied.push(value) } },
  })
  vi.spyOn(window, "open").mockImplementation(() => {
    const tab = { location: { href: "" }, closed: false, opener: window as unknown, close() { tab.closed = true } }
    opened.push(tab)
    return tab as unknown as Window
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null) => {
  expect(el, "the control is on the page").not.toBeNull()
  await act(async () => (el as HTMLElement).click())
  await flush()
}
const type = async (selector: string, value: string) => {
  const field = container.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement
  expect(field, selector).not.toBeNull()
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const tab = (id: string) => container.querySelector(`[data-quote-send-tab="${id}"]`)
const panel = async (data = form(), unsaved = false) => {
  reply(`GET ${SEND}`, 200, data)
  await act(async () => root.render(createElement(QuoteSendPanel, { quoteId: "q-1", unsaved, onClose, onSent })))
  await flush()
}
const posts = () => sent.filter((s) => s.method === "POST").map((s) => s.body)
const submitButton = () => q("quote-send-submit") as HTMLButtonElement

describe("the deal that follows the quote (owner 2026-12-14)", () => {
  const choice = () => container.querySelector("#quote-send-deal-choice") as HTMLSelectElement
  const pick = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(choice(), value)
    choice().dispatchEvent(new Event("change", { bubbles: true }))
  })

  it("a quote of a deal says the deal will update itself, and after sending — that it did", async () => {
    await panel(form({ deal: { id: "d-1", name: "GLOBAL / CRM" }, deals: [] }))
    expect(q("quote-send-deal")!.textContent).toContain("GLOBAL / CRM")
    expect(choice()).toBeNull()
    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: null, deal: { id: "d-1", name: "GLOBAL / CRM" } } })
    await click(tab("link"))
    await click(submitButton())
    expect(posts()[0]).not.toHaveProperty("dealId")
    expect(toasts.success.mock.calls.flat().join(" ")).toContain("GLOBAL / CRM")
  })

  it("the customer's only open deal is chosen at once; the sender may say «without a deal»", async () => {
    await panel(form({ deal: null, deals: [{ id: "d-1", name: "GLOBAL / CRM" }] }))
    expect(choice().value).toBe("d-1")
    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: null, deal: null } })
    await click(tab("link"))
    await click(submitButton())
    expect(posts()[0]).toMatchObject({ channel: "link", dealId: "d-1" })
    await pick("")
    await click(submitButton())
    expect(posts()[1]).not.toHaveProperty("dealId")
  })

  it("two open deals: nobody guesses which", async () => {
    await panel(form({ deal: null, deals: [{ id: "d-1", name: "Birinci" }, { id: "d-2", name: "İkinci" }] }))
    expect(choice().value).toBe("")
    expect([...choice().options].map((o) => o.value)).toEqual(["", "d-1", "d-2"])
  })
})

describe("«Отправить клиенту»: the letter", () => {
  it("opens with the deal's contact and the words in the customer's language, and sends what is on the screen", async () => {
    await panel()
    expect((container.querySelector("#quote-send-to") as HTMLInputElement).value).toBe("elchin@example.com")
    expect((container.querySelector("#quote-send-subject") as HTMLInputElement).value).toContain("KP-2026-014")
    // The button the letter will carry is shown as the customer will read it.
    expect(container.textContent).toContain("Открыть предложение")
    expect(tab("email")!.getAttribute("aria-selected")).toBe("true")

    await type("#quote-send-message", "Здравствуйте! Как договаривались.")
    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: null } })
    await click(submitButton())
    expect(posts()).toEqual([{
      channel: "email",
      to: "elchin@example.com",
      subject: "Коммерческое предложение KP-2026-014 от LeadDrive MMC",
      message: "Здравствуйте! Как договаривались.",
      attachPdf: true,
      locale: "ru",
    }])
    expect(onSent).toHaveBeenCalledTimes(1)
    expect(toasts.success).toHaveBeenCalledTimes(1)
  })

  it("the letter was not handed to the mailer: the panel stays, says so, and the card is not told «sent»", async () => {
    await panel()
    reply(`POST ${SEND}`, 502, { success: false, code: "EMAIL_FAILED" })
    await click(submitButton())
    expect(q("quote-send-problem")!.textContent).toBe("error_EMAIL_FAILED")
    expect(onSent).not.toHaveBeenCalled()
    expect(toasts.success).not.toHaveBeenCalled()
    expect((container.querySelector("#quote-send-to") as HTMLInputElement).value).toBe("elchin@example.com")
  })

  it("a refusal the server names is said in its own words; one nobody wrote words for is still said", async () => {
    await panel()
    reply(`POST ${SEND}`, 409, { success: false, code: "QUOTE_ANSWERED" })
    reply(`POST ${SEND}`, 409, { success: false, code: "UNHEARD_OF" })
    await click(submitButton())
    expect(q("quote-send-problem")!.textContent).toBe("error_QUOTE_ANSWERED")
    await click(submitButton())
    expect(q("quote-send-problem")!.textContent).toBe("error_generic")
  })

  it("nobody to write to: the send button waits for an address", async () => {
    await panel(form({ person: null }))
    expect(submitButton().disabled).toBe(true)
    await type("#quote-send-to", "someone@example.com")
    expect(submitButton().disabled).toBe(false)
  })

  it("the PDF is not attached when the box is cleared", async () => {
    await panel()
    await click(container.querySelector('input[type="checkbox"]'))
    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: null } })
    await click(submitButton())
    expect(posts()[0]).toMatchObject({ channel: "email", attachPdf: false })
  })
})

describe("«Отправить клиенту»: the language it goes in (owner 2026-12-11)", () => {
  it("starts in the language the sender works in, and another language rewrites the words but keeps the address typed", async () => {
    await panel()
    // The CRM is in Russian here (useLocale), so the form is asked in Russian.
    expect(sent[0].url).toBe(`${SEND}?lang=ru`)
    expect(container.querySelector('[data-quote-send-lang="ru"]')!.getAttribute("aria-checked")).toBe("true")
    await type("#quote-send-to", "arif@globalselfcare.az")

    reply(`GET ${SEND}?lang=az`, 200, form({ locale: "az", subject: "KP-2026-014 kommersiya təklifi", message: "Salam, Elçin!", whatsappMessage: `Salam! ${LINK}?lang=az` }))
    await click(container.querySelector('[data-quote-send-lang="az"]'))
    expect(sent.at(-1)!.url).toBe(`${SEND}?lang=az`)
    expect((container.querySelector("#quote-send-subject") as HTMLInputElement).value).toBe("KP-2026-014 kommersiya təklifi")
    expect((container.querySelector("#quote-send-message") as HTMLTextAreaElement).value).toBe("Salam, Elçin!")
    expect((container.querySelector("#quote-send-to") as HTMLInputElement).value).toBe("arif@globalselfcare.az")

    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: null } })
    await click(submitButton())
    expect(posts()).toEqual([expect.objectContaining({ channel: "email", to: "arif@globalselfcare.az", locale: "az" })])
  })
})

describe("«Отправить клиенту»: WhatsApp and the link", () => {
  it("a contact with a number and no address opens on WhatsApp", async () => {
    await panel(form({ person: { name: "Elçin Əliyev", email: null, phone: "+994 50 123 45 67" } }))
    expect(tab("whatsapp")!.getAttribute("aria-selected")).toBe("true")
    expect((container.querySelector("#quote-send-phone") as HTMLInputElement).value).toBe("+994 50 123 45 67")
  })

  it("WhatsApp: the tab is opened on the press, and goes where the server said", async () => {
    await panel()
    await click(tab("whatsapp"))
    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: "https://wa.me/994501234567?text=hello" } })
    await click(submitButton())
    expect(posts()).toEqual([{ channel: "whatsapp", to: "+994 50 123 45 67", message: `Здравствуйте! ${LINK}`, locale: "ru" }])
    expect(opened).toHaveLength(1)
    expect(opened[0].location.href).toBe("https://wa.me/994501234567?text=hello")
    expect(opened[0].opener).toBeNull()
    expect(opened[0].closed).toBe(false)
    expect(onSent).toHaveBeenCalledTimes(1)
  })

  it("WhatsApp: a number the server cannot open closes the empty tab and says why", async () => {
    await panel()
    await click(tab("whatsapp"))
    await type("#quote-send-phone", "050 123 45 67")
    reply(`POST ${SEND}`, 422, { success: false, code: "PHONE_INVALID" })
    await click(submitButton())
    expect(opened[0].closed).toBe(true)
    expect(q("quote-send-problem")!.textContent).toBe("error_PHONE_INVALID")
    expect(onSent).not.toHaveBeenCalled()
  })

  it("the link alone: copied, and the quote is marked as sent by link", async () => {
    await panel()
    await click(tab("link"))
    expect((q("quote-send-link") as HTMLInputElement).value).toBe(LINK)
    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: null } })
    await click(submitButton())
    expect(copied).toEqual([LINK])
    expect(posts()).toEqual([{ channel: "link", locale: "ru" }])
    expect(onSent).toHaveBeenCalledTimes(1)
  })

  it("the link could not be copied: the panel stays open over the link and says so", async () => {
    copyWorks = false
    await panel()
    await click(tab("link"))
    reply(`POST ${SEND}`, 200, { success: true, data: { link: LINK, whatsappUrl: null } })
    await click(submitButton())
    expect(q("quote-send-problem")!.textContent).toBe("copyFailed")
    expect(q("quote-send-link")).not.toBeNull()
    expect(onSent).not.toHaveBeenCalled()
    expect(toasts.success).not.toHaveBeenCalled()
  })
})

describe("«Отправить клиенту»: when it may not go", () => {
  it("unsaved changes: the customer would get the saved offer, so nothing is sent by any of the three ways", async () => {
    await panel(form(), true)
    expect(q("quote-send-blocked")!.textContent).toBe("unsaved")
    for (const id of ["email", "whatsapp", "link"]) {
      await click(tab(id))
      expect(submitButton().disabled, id).toBe(true)
    }
    expect(posts()).toEqual([])
  })

  it("a quote the server will refuse says why before anybody presses", async () => {
    await panel(form({ refusal: "QUOTE_EXPIRED" }))
    expect(q("quote-send-blocked")!.textContent).toBe("refusal_QUOTE_EXPIRED")
    expect(submitButton().disabled).toBe(true)
  })

  it("the form did not load: the panel says so and offers nothing to press", async () => {
    reply(`GET ${SEND}`, 403, { success: false })
    await act(async () => root.render(createElement(QuoteSendPanel, { quoteId: "q-1", unsaved: false, onClose, onSent })))
    await flush()
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("loadFailed")
    expect(q("quote-send-submit")).toBeNull()
  })

  it("«Не сейчас» closes the panel and sends nothing", async () => {
    await panel()
    const notNow = [...container.querySelectorAll("button")].find((b) => b.textContent === "notNow") ?? null
    await click(notNow)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(posts()).toEqual([])
  })
})

const row = (over: Partial<QuoteHistoryRow>): QuoteHistoryRow => ({
  id: Math.random().toString(36).slice(2), kind: "sent", at: "2026-12-06T09:15:00.000Z", channel: null, recipient: null,
  userName: null, personName: null, personTitle: null, body: null, ...over,
})

describe("the quote card after sending", () => {
  const history: QuoteHistoryRow[] = [
    row({ kind: "sent", channel: "link", userName: "Aynur" }),
    row({ kind: "sent", channel: "email", recipient: "elchin@example.com", userName: "Aynur", at: "2026-12-06T10:00:00.000Z" }),
    row({ kind: "opened", at: "2026-12-06T11:00:00.000Z" }),
    row({ kind: "question", personName: "Elçin", body: "Можно в рассрочку?", at: "2026-12-06T11:05:00.000Z" }),
    row({ kind: "reminder", at: "2026-12-09T10:00:00.000Z" }),
    row({ kind: "accepted", personName: "Elçin Əliyev", personTitle: "Direktor", at: "2026-12-10T08:00:00.000Z" }),
  ]

  it("the strip says how the last sending went, how many times it was opened and that the answer is awaited", async () => {
    const onSendAgain = vi.fn()
    await act(async () => root.render(createElement(QuoteDeliveryStrip, {
      quote: { status: "viewed", sentAt: "2026-12-06T10:00:00.000Z", viewCount: 3, lastViewedAt: "2026-12-07T12:00:00.000Z", silenceRemindedAt: null, trackingToken: "0b7f6c1e-2a34-4d56-8e9f-0123456789ab" },
      history,
      canSend: true,
      onSendAgain,
    })))
    expect(lastOf(history, "sent")!.channel).toBe("email")
    expect(q("quote-delivery-sent")!.textContent).toContain('how_email{"to":"elchin@example.com"}')
    expect(q("quote-delivery-opened")!.textContent).toContain('"count":3')
    // A question nobody answered is what the strip says, not «waiting».
    expect(q("quote-delivery-answer")!.textContent).toBe('questionsWaiting{"count":1}')
    expect(container.querySelector('a[href="/q/0b7f6c1e-2a34-4d56-8e9f-0123456789ab"]')!.getAttribute("target")).toBe("_blank")
    await click(q("quote-send-again"))
    expect(onSendAgain).toHaveBeenCalledTimes(1)
  })

  it("the customer's question stands on the strip; «Ответить» sends the answer, and the card reads the quote again (2026-12-11)", async () => {
    const asked = row({ id: "ev-q1", kind: "question", personName: "Elçin", body: "Niyə bahadır?", at: "2026-12-06T11:05:00.000Z" })
    const onAnswered = vi.fn()
    const strip = (rows: QuoteHistoryRow[]) => root.render(createElement(QuoteDeliveryStrip, {
      quote: { id: "q-1", status: "viewed", sentAt: "2026-12-06T10:00:00.000Z", viewCount: 1, lastViewedAt: null, silenceRemindedAt: null, trackingToken: null },
      history: rows,
      canSend: true,
      onSendAgain: () => {},
      onAnswered,
    }))
    await act(async () => strip([row({ kind: "sent", channel: "email", recipient: "elchin@example.com" }), asked]))
    expect(q("quote-question-text")!.textContent).toBe("«Niyə bahadır?»")
    await click(q("quote-question-answer"))
    // An empty answer is not sent.
    await click(q("quote-question-answer-send"))
    expect(posts()).toEqual([])
    expect(container.textContent).toContain("answerEmpty")
    await type('[data-testid="quote-question-answer-text"]', "Quraşdırma daxildir.")
    reply("POST /api/v1/quotes/q-1/answers", 200, { success: true, data: { link: "x", emailedTo: "elchin@example.com", emailFailed: false, whatsappUrl: null } })
    await click(q("quote-question-answer-send"))
    expect(posts()).toEqual([{ questionId: "ev-q1", text: "Quraşdırma daxildir.", locale: "ru" }])
    expect(toasts.success).toHaveBeenCalledWith('answeredEmail{"to":"elchin@example.com"}')
    expect(onAnswered).toHaveBeenCalledTimes(1)

    // Answered: the strip is back to waiting for the customer's decision, and offers no second answer.
    await act(async () => strip([asked, row({ kind: "answer", answerToId: "ev-q1", body: "Quraşdırma daxildir.", userName: "Aynur" })]))
    expect(q("quote-question")).toBeNull()
    expect(q("quote-delivery-answer")!.textContent).toBe("waiting")
  })

  it("a quote sent by WhatsApp: the answer is on the page, and the ready message waits for the manager's press", async () => {
    const onAnswered = vi.fn()
    await act(async () => root.render(createElement(QuoteDeliveryStrip, {
      quote: { id: "q-1", status: "viewed", sentAt: null, viewCount: 1, lastViewedAt: null, silenceRemindedAt: null, trackingToken: null },
      history: [row({ id: "ev-q2", kind: "question", body: "Endirim olar?" })],
      canSend: true,
      onSendAgain: () => {},
      onAnswered,
    })))
    await click(q("quote-question-answer"))
    await type('[data-testid="quote-question-answer-text"]', "Bəli, 5 %.")
    reply("POST /api/v1/quotes/q-1/answers", 200, { success: true, data: { link: "x", emailedTo: null, emailFailed: false, whatsappUrl: "https://wa.me/994501234567?text=x" } })
    await click(q("quote-question-answer-send"))
    const wa = container.querySelector('[data-testid="quote-question-whatsapp"]') as HTMLAnchorElement
    expect(wa.getAttribute("href")).toBe("https://wa.me/994501234567?text=x")
    expect(onAnswered).not.toHaveBeenCalled()
  })

  it("never opened, reminded, and a reader without the right to send gets no button", async () => {
    await act(async () => root.render(createElement(QuoteDeliveryStrip, {
      quote: { status: "sent", sentAt: "2026-12-06T10:00:00.000Z", viewCount: 0, lastViewedAt: null, silenceRemindedAt: "2026-12-09T10:00:00.000Z", trackingToken: null },
      history: [],
      canSend: false,
      onSendAgain: () => {},
    })))
    // Marked sent by hand before the link existed: nothing is claimed about a channel.
    expect(q("quote-delivery-sent")!.textContent).toContain("how_manual")
    expect(q("quote-delivery-opened")!.textContent).toBe("openedNever")
    expect(q("quote-delivery-strip")!.textContent).toContain("waitingReminded")
    expect(q("quote-send-again")).toBeNull()
    expect(container.querySelector("a")).toBeNull()
  })

  it("the history tells each thing that happened, in order, with who did it", async () => {
    await act(async () => root.render(createElement(QuoteHistory, { history })))
    const rows = [...container.querySelectorAll("[data-quote-history]")]
    expect(rows.map((r) => r.getAttribute("data-quote-history"))).toEqual(["sent", "sent", "opened", "question", "reminder", "accepted"])
    expect(rows[0].textContent).toContain("sent_link — Aynur")
    expect(rows[1].textContent).toContain('sent_email{"to":"elchin@example.com"} — Aynur')
    expect(rows[3].textContent).toContain('questionFrom{"name":"Elçin"} — «Можно в рассрочку?»')
    // The customer's own «yes», by name — not the manager's.
    expect(rows[5].textContent).toContain("accepted_client — Elçin Əliyev, Direktor")
  })

  it("the manager's own «клиент согласился» is told as the manager's, and an empty history is no section", async () => {
    await act(async () => root.render(createElement(QuoteHistory, { history: [row({ kind: "accepted", userName: "Aynur" }), row({ kind: "rejected", userName: "Aynur" }), row({ kind: "rejected" })] })))
    const rows = [...container.querySelectorAll("[data-quote-history]")].map((r) => r.textContent)
    expect(rows[0]).toContain("accepted_manual — Aynur")
    expect(rows[1]).toContain("rejected_manual — Aynur")
    expect(rows[2]).toContain("rejected_client")
    await act(async () => root.render(createElement(QuoteHistory, { history: [] })))
    expect(q("quote-history")).toBeNull()
  })
})
