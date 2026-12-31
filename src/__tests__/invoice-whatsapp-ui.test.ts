// @vitest-environment jsdom
/**
 * «WhatsApp xatırlatmaları» on the real screens with the real Azerbaijani words (owner 2026-12-28,
 * docs/mockups/whatsapp-reminders — «Давай, строй»): switching on, the wait for Meta, who answered and what goes today, one
 * press for all the late ones with how it arrives, and the customer's answer on the invoice.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const session = { data: { user: { id: "u-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/invoices/whatsapp", useParams: () => ({ id: "inv-1" }), useSearchParams: () => new URLSearchParams("") }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const said = vi.hoisted(() => [] as string[])
vi.mock("sonner", () => { const say = (text: string) => { said.push(text) }; return { toast: { error: say, success: say, warning: say } } })

import { PickLate } from "@/components/invoices/board/pick-late"
import { InvoiceForm } from "@/components/invoices/board/actions"
import { CardHero } from "@/components/invoices/card/card-hero"
import { ChatWidget, PlanWidget } from "@/components/invoices/card/card-widgets"
import { cardAnswer, cardState, type CardInvoice } from "@/components/invoices/card/model"
import { WhatsappReminders } from "@/components/invoices/whatsapp/whatsapp-reminders"
import { rememberOrgCurrency } from "@/lib/currency"

const words = az.invoiceWhatsapp
const PAGE = {
  state: "off", numbers: [{ id: "wa-1", name: "Satış", phone: "+994125550110" }, { id: "wa-2", name: "Mühasibat", phone: "+994505550111" }], channelConfigId: null, days: [-3, 3, 14], company: "«Nümunə Servis» MMC",
  languages: [{ locale: "az", state: "pending" }, { locale: "ru", state: "pending" }, { locale: "en", state: "pending" }], sampleLocale: "az", priceUsd: 0.0212, testPhone: null,
  samples: { before: { number: "INV-137", balance: 9440, currency: "AZN", dueDate: "2026-12-31", late: false }, late: { number: "INV-131", balance: 2360, currency: "AZN", dueDate: "2026-12-16", late: true } },
  month: { sent: 0, arrived: 0, read: 0, paid: 0, costUsd: 0 }, toRemind: 0, answered: [], today: [], todayCount: 0, next: [], nextCount: 0, letters: [],
}
const line = (id: string, over: Record<string, unknown> = {}) => ({ id, number: `INV-${id}`, customer: `Şirkət ${id}`, person: "Rəna", phone: "+994505550122", balance: 2360, currency: "AZN", late: 12, ...over })
const WORKING = {
  ...PAGE, state: "working", channelConfigId: "wa-1", languages: [{ locale: "az", state: "approved" }, { locale: "ru", state: "pending" }, { locale: "en", state: "approved" }], month: { sent: 34, arrived: 33, read: 29, paid: 18, costUsd: 0.7 }, toRemind: 4,
  answered: [line("a", { reply: { at: "2026-12-28T06:24:00.000Z", text: "Ayın 30-da köçürəcəyik", conversationId: "conv-1" } })], today: [line("b", { late: -3, day: -3, on: "2026-12-28", way: "whatsapp", why: null })], todayCount: 1,
  next: [line("c", { late: -5, day: 3, on: "2027-01-05", way: "email", why: "no_phone" })], nextCount: 1, letters: [line("d", { late: 4, way: "email", why: "no_whatsapp" })],
}

let container: HTMLDivElement
let root: Root
let page: Record<string, unknown>
let sent: { method: string; path: string; body: Record<string, unknown> }[]
let replies: Record<string, unknown>
let refuse: { path: string; status: number; code: string } | null
/** A day of another year is written with its year: the page is read on the day its answers are of. */
const NOW = new Date("2026-12-28T08:00:00.000Z")
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  page = PAGE; sent = []; replies = {}; refuse = null; said.length = 0; session.data.user.role = "admin"
  rememberOrgCurrency("AZN")
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    if (method !== "GET") {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      sent.push({ method, path: url.pathname, body })
      if (refuse && url.pathname.endsWith(refuse.path)) return new Response(JSON.stringify({ error: "x", code: refuse.code }), { status: refuse.status })
      if (url.pathname === "/api/v1/invoices/whatsapp") page = body.on === false ? PAGE : { ...(page.state === "off" ? { ...PAGE, state: "waiting" } : page), channelConfigId: body.channelConfigId ?? page.channelConfigId, days: body.days ?? page.days }
    }
    const data = replies[`${method} ${url.pathname}${url.search}`] ?? replies[`${method} ${url.pathname}`] ?? (url.pathname === "/api/v1/invoices/whatsapp" ? page : {})
    return new Response(JSON.stringify({ success: true, data }))
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers() })

const settle = async (ms = 5) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
const show = async (element: React.ReactElement) => { await act(async () => root.render(element)); await settle() }
const all = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const byId = (id: string) => all(id)[0]
const press = async (one: HTMLElement | null | undefined) => { expect(one).toBeTruthy(); await act(async () => one!.click()); await settle() }

describe("the page", () => {
  it("off: shows the message the customer will get and switches on with the picked number and days", async () => {
    await show(createElement(WhatsappReminders))
    expect(byId("whatsapp-headline").textContent).toBe(words.off.title)
    expect(byId("phone-text").textContent).toContain("INV-137 nömrəli hesab üzrə 9 440,00 AZN ödənişin son günü 31 dekabr")
    await press(container.querySelector<HTMLElement>('[data-choice="late"]'))
    expect(byId("phone-text").textContent).toContain("INV-131")
    await press(container.querySelector<HTMLElement>('[data-choice="ru"]'))
    expect(byId("phone-text").textContent).toContain("осталось оплатить")
    await press(all("whatsapp-number")[1])
    await press(byId("when-3").querySelector<HTMLElement>('[data-testid="when-later"]'))
    // Nothing is saved before it is switched on: the choice goes with the switch.
    expect(sent).toEqual([])
    await press(byId("whatsapp-on"))
    expect(sent).toEqual([{ method: "PUT", path: "/api/v1/invoices/whatsapp", body: { on: true, channelConfigId: "wa-2", days: [-3, 4, 14] } }])
    expect(byId("whatsapp-headline").textContent).toBe(words.waiting.title)
  })

  it("a day moved over its neighbour passes it; the last one cannot be taken away", async () => {
    page = { ...PAGE, days: [3, 4] }
    await show(createElement(WhatsappReminders))
    await press(byId("when-3").querySelector<HTMLElement>('[data-testid="when-later"]'))
    expect(all("when-line")[0].querySelectorAll("li[data-testid^='when-']")).toHaveLength(3)
    expect(byId("when-5")).toBeTruthy()
    await press(byId("when-5").querySelector<HTMLElement>('[data-testid="when-remove"]'))
    expect(all("when-remove")).toHaveLength(0)
    await press(byId("when-add"))
    expect(byId("when-11")).toBeTruthy()
  })

  it("without a number it leads to «Kanallar»; a manager is told who switches it on", async () => {
    page = { ...PAGE, numbers: [] }
    await show(createElement(WhatsappReminders))
    expect(byId("whatsapp-connect").getAttribute("href")).toBe("/settings/channels")
    expect(byId("whatsapp-on")).toBeUndefined()
    await act(async () => root.unmount()); root = createRoot(container)
    session.data.user.role = "manager"; page = PAGE
    await show(createElement(WhatsappReminders))
    expect(container.textContent).toContain(words.off.admin)
    expect(all("whatsapp-on").length + all("when-later").length).toBe(0)
  })

  it("working: what came of it, who answered, what goes today; a day is held back and let go again", async () => {
    page = WORKING
    await show(createElement(WhatsappReminders))
    expect(byId("month-title").textContent).toBe("Xatırlatmadan sonra 18 hesaba ödəniş gəlib")
    expect(["sent", "arrived", "read", "paid"].map((id) => byId(`month-${id}`).textContent)).toEqual(["34", "33", "29", "18"])
    expect(byId("whatsapp-month").textContent).toContain("1,19\u00a0₼")
    expect(byId("month-remind").getAttribute("href")).toBe("/invoices?remind=1")
    expect(byId("whatsapp-answered").textContent).toContain("«Ayın 30-da köçürəcəyik»")
    expect(byId("row-answer").getAttribute("href")).toBe("/inbox?conversation=conv-1")
    expect(byId("whatsapp-next").textContent).toContain(words.why.no_phone)
    expect(byId("whatsapp-letters").textContent).toContain(words.why.no_whatsapp)
    const today = byId("whatsapp-today")
    await press(today.querySelector<HTMLElement>('[data-testid="row-skip"]'))
    expect(today.textContent).toContain(words.skipped)
    await press(today.querySelector<HTMLElement>('[data-testid="row-skip"]'))
    expect(sent.map((one) => [one.path, one.body])).toEqual([["/api/v1/invoices/b/reminder-plan", { act: "skip", day: -3 }], ["/api/v1/invoices/b/reminder-plan", { act: "unskip", day: -3 }]])
  })

  it("working: the settings save themselves, a trial says where it went, and it is switched off by one press", async () => {
    page = WORKING
    replies["POST /api/v1/invoices/whatsapp/test"] = { phone: "+994 50 ••• •• 22" }
    await show(createElement(WhatsappReminders))
    await press(byId("whatsapp-tab-settings"))
    expect(byId("language-ru").textContent).toContain("Rusca")
    await press(byId("whatsapp-test"))
    expect(said.at(-1)).toContain("+994 50 ••• •• 22")
    // A few presses in a row are one saving.
    await press(byId("when-3").querySelector<HTMLElement>('[data-testid="when-later"]'))
    await press(byId("when-4").querySelector<HTMLElement>('[data-testid="when-later"]'))
    await settle(260)
    expect(sent.filter((one) => one.method === "PUT")).toEqual([{ method: "PUT", path: "/api/v1/invoices/whatsapp", body: { days: [-3, 5, 14] } }])
    refuse = { path: "/test", status: 422, code: "NO_PHONE" }
    await press(byId("whatsapp-test"))
    expect(said.at(-1)).toBe(words.error.NO_PHONE_SELF)
    await press(byId("whatsapp-off"))
    expect(byId("whatsapp-headline").textContent).toBe(words.off.title)
  })
})

const late = (id: string, over: Record<string, unknown> = {}) => ({ id, number: id, late: 12, balance: 100, currency: "AZN", customer: { name: `Şirkət ${id}`, email: `${id}@example.az` }, way: "whatsapp", why: null, answered: false, putOff: null, ...over })

describe("«remind the late ones»", () => {
  it("each goes its own way, who answered is not ticked, and the statuses come in", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: NOW })
    replies["GET /api/v1/invoices/remind"] = { working: true, priceUsd: 0.0212, sentence: "x", rows: [late("a"), late("b"), late("c", { way: "email", why: "no_whatsapp" }), late("d", { answered: true }), late("e", { putOff: "2026-12-31" }), late("f", { putOff: "never" })] }
    replies["POST /api/v1/invoices/remind"] = { sent: 3, failed: [], reminders: [{ invoiceId: "a", reminderId: "r-a", way: "whatsapp" }, { invoiceId: "b", reminderId: "r-b", way: "whatsapp" }, { invoiceId: "c", reminderId: "r-c", way: "email" }] }
    replies["GET /api/v1/invoices/remind?ids=r-a,r-b"] = { statuses: [{ id: "r-a", status: "read", channel: "whatsapp" }, { id: "r-b", status: "sent", channel: "email" }] }
    const done = vi.fn()
    await show(createElement(PickLate, { onClose: vi.fn(), onDone: done }))
    expect((all("pick-one") as HTMLInputElement[]).map((box) => box.checked)).toEqual([true, true, true, false, false, false])
    expect(byId("pick-late").textContent).toContain("31 dekabr xatırladılacaq")
    expect(byId("pick-late").textContent).toContain("yazmamağa qərar verilib")
    expect(byId("pick-cost").textContent).toBe("2 WhatsApp, təxminən 7\u00a0qəpik, 1 məktub")
    await press(byId("pick-go"))
    expect(sent[0].body).toEqual({ invoiceIds: ["a", "b", "c"] })
    expect(all("sent-row").map((row) => row.dataset.status)).toEqual(["sent", "sent", "letter"])
    await act(async () => { vi.advanceTimersByTime(4_000) }); await settle()
    // What Meta refused went by letter, and the row says so.
    expect(all("sent-row").map((row) => row.dataset.status)).toEqual(["read", "letter", "letter"])
    await press(byId("pick-close"))
    expect(done).toHaveBeenCalled()
  })
})

const INVOICE = {
  id: "inv-1", invoiceNumber: "INV-131", title: null, status: "sent", currency: "AZN", documentLanguage: "az", issueDate: "2026-12-02", dueDate: "2026-12-16", sentAt: "2026-12-02T09:00:00.000Z", viewedAt: null, paidAt: null, createdAt: "2026-12-02T09:00:00.000Z",
  subtotal: 2000, discountAmount: 0, taxRate: 0.18, taxAmount: 360, includeVat: true, totalAmount: 2360, paidAmount: 0, balanceDue: 2360, paymentTerms: null, notes: null, recipientEmail: "rena@sahil.example", recipientName: null, voen: null,
  company: { id: "c-1", name: "«Sahil Kafe» MMC" }, contact: { id: "p-1", fullName: "Rəna Quliyeva", email: null, phone: "+994505550122" }, deal: null, items: [], payments: [], today: "2026-12-28", whatsapp: true,
  reminderPlan: { on: true, days: [-3, 3, 14] },
  reminders: [
    { id: "r-2", at: "2026-12-19T06:05:00.000Z", channel: "whatsapp", status: "read", byItself: true, recipient: "+994505550122", planDay: 3, dueOn: "2026-12-16", readAt: "2026-12-19T06:41:00.000Z", repliedAt: "2026-12-28T06:24:00.000Z", why: null },
    { id: "r-1", at: "2026-12-13T08:05:00.000Z", channel: "email", status: "sent", byItself: true, recipient: "rena@sahil.example", planDay: -3, dueOn: "2026-12-16", readAt: null, repliedAt: null, why: "text_waits" },
  ],
} as unknown as CardInvoice
const CHAT = { conversationId: "conv-1", person: "Rəna Quliyeva", messages: [{ id: "m-1", own: true, text: "Salam! Xatırladırıq", at: "2026-12-19T06:05:00.000Z", status: "read" }, { id: "m-2", own: false, text: "Ayın 30-da köçürəcəyik", at: "2026-12-28T06:24:00.000Z", status: "delivered" }] }

describe("the invoice", () => {
  const plan = (invoice: CardInvoice) => createElement(PlanWidget, { invoice, state: cardState(invoice), answered: !!cardAnswer(invoice, CHAT), canWrite: true, mayForAll: false, onSaved: vi.fn() })

  it("the customer's words stand first with «answer», before another reminder", async () => {
    const nothing = vi.fn()
    await show(createElement(CardHero, { invoice: INVOICE, state: cardState(INVOICE), answer: cardAnswer(INVOICE, CHAT), act: null, canWrite: true, inBooks: false, restorable: false, busy: false, onAct: nothing, onDone: nothing, onAskPaper: nothing, onCopyLink: nothing, onActDocument: nothing, onRestore: nothing, onDuplicate: nothing }))
    expect(byId("card-said").textContent).toContain("«Ayın 30-da köçürəcəyik»")
    expect(byId("card-answer").getAttribute("href")).toBe("/inbox?conversation=conv-1")
    expect(byId("card-remind")).toBeTruthy()
  })

  it("the plan waits for a person: in three days, in a week, or no more", async () => {
    await show(plan(INVOICE))
    expect(byId("plan-step--3").textContent).toContain(az.invoiceBoard.plan.went)
    expect(byId("plan-step-3").textContent).toContain(az.invoiceBoard.plan.read)
    expect(byId("plan-step-14").textContent).toContain(az.invoiceBoard.plan.held)
    await press(byId("hold-3"))
    await press(byId("hold-never"))
    expect(sent.map((one) => [one.path, one.body])).toEqual([["/api/v1/invoices/inv-1/reminder-plan", { act: "again", in: 3 }], ["/api/v1/invoices/inv-1/reminder-plan", { act: "stop" }]])
  })

  it("once decided, the day it goes on stands in the list and what was before it does not go", async () => {
    await show(plan({ ...INVOICE, reminderPlan: { on: true, days: [-3, 3, 14], again: "2026-12-31", since: "2026-12-28T07:00:00.000Z" } }))
    expect(byId("plan-hold")).toBeUndefined()
    expect(byId("plan-again").textContent).toContain("31 dekabr")
    expect(byId("plan-step-14").textContent).toContain(az.invoiceBoard.plan.skipped)
  })

  it("without a plan the answer is done with as soon as a person has answered it", () => {
    const quiet = { ...INVOICE, reminderPlan: null } as CardInvoice
    expect(cardAnswer(quiet, CHAT)).toMatchObject({ text: "Ayın 30-da köçürəcəyik" })
    expect(cardAnswer(quiet, { ...CHAT, messages: [...CHAT.messages, { id: "m-3", own: true, text: "Təşəkkür edirik", at: "2026-12-28T06:40:00.000Z", status: "sent" }] })).toBeNull()
    // Who may not read the inbox still learns that an answer came.
    expect(cardAnswer(INVOICE, null)).toMatchObject({ text: null, conversationId: null })
  })

  it("the conversation is drawn with who said what, and opens in the inbox", async () => {
    await show(createElement(ChatWidget, { chat: CHAT }))
    expect(byId("card-chat").textContent).toContain("Ayın 30-da köçürəcəyik")
    expect(byId("chat-open").getAttribute("href")).toBe("/inbox?conversation=conv-1")
  })

  it("«Xatırlat» shows the approved words and sends them from the company's number; a letter instead is said", async () => {
    replies["GET /api/v1/invoices/inv-1/remind"] = { working: true, way: "whatsapp", why: null, sentence: "Salam! INV-131 xatırladılır" }
    replies["POST /api/v1/invoices/inv-1/remind"] = { whatsappUrl: null, went: "email", instead: true }
    const form = { id: "inv-1", number: "INV-131", balance: 2360, total: 2360, currency: "AZN", dueDate: "2026-12-16", late: 12, person: "Rəna", email: "rena@sahil.example", phone: "+994505550122" }
    const done = vi.fn()
    await show(createElement(InvoiceForm, { act: "remind", invoice: form, onDone: done, onClose: vi.fn() }))
    expect(byId("write-fixed").textContent).toBe("Salam! INV-131 xatırladılır")
    expect(byId("write-text")).toBeUndefined()
    await press(byId("write-go"))
    expect(sent).toEqual([{ method: "POST", path: "/api/v1/invoices/inv-1/remind", body: { channel: "whatsapp", by: "company" } }])
    expect(said).toEqual([az.invoiceBoard.write.wentLetter])
    expect(done).toHaveBeenCalled()
    // A letter may still be picked.
    await press(container.querySelector<HTMLElement>('[data-choice="email"]'))
    expect(byId("write-text")).toBeTruthy()
  })
})
