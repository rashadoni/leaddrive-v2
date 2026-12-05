// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-leyla", organizationId: "org-1", role: "admin" } }, status: "authenticated" }),
}))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { CampaignWizard } from "@/components/campaigns/campaign-wizard"
import { starterLetter } from "@/lib/campaigns/wizard-letter"
import { UNSUBSCRIBE_LABEL } from "@/lib/campaigns/content"

/**
 * «Новая рассылка» as the owner's mockup has it (2026-12-05, «Давай»): whom →
 * the letter → from whom and the subject → the check. Real React in jsdom; the
 * server is stood in by `fetch`. What is checked is what a person sees at each
 * step and what goes to the server — above all, that nothing that would fail
 * the send can be sent: no mail, an empty letter, no subject, nobody to get it.
 * Keys stand in for the translated words.
 */

let container: HTMLDivElement
let root: Root
type Sent = { method: string; url: string; body: Record<string, unknown> | null }
let sent: Sent[] = []

const readySender = { ready: true, via: "domain", fromName: "Kofe Bağı", fromEmail: "news@kofebagi.test", replyTo: "salam@kofebagi.test" }
const noSender = { ready: false, via: null, fromName: "Kofe Bağı", fromEmail: null, connection: null }
const pendingSender = { ...noSender, connection: { status: "pending", domain: "kofebagi.test", fromEmail: "news@kofebagi.test" } }

let wizardContext: Record<string, unknown>
let previews: Record<string, Record<string, unknown>>
let draftRow: Record<string, unknown> | null
let sendReply: { status: number; body: Record<string, unknown> }
let testReply: { status: number; body: Record<string, unknown> }

function baseContext(sender: Record<string, unknown> = readySender) {
  return {
    sender,
    locale: "ru",
    company: { companyName: "Kofe Bağı", address: "Bakı, Nizami küç. 10" },
    me: { email: "leyla@kafe.test", name: "Leyla Həsənova" },
    canConnectMail: true,
    groups: [
      { id: "all", kind: "all", name: null, size: 128 },
      { id: "seg-vip", kind: "segment", name: "VIP", size: 40 },
    ],
    templates: [{ id: "tpl-1", name: "Осенняя акция", subject: "Осень у нас" }],
  }
}

const previewAll = { total: 128, eligible: 96, noAddress: 18, refused: 0, unsubscribed: 9, duplicates: 5, noName: 4, sample: [{ name: "Aynur Məmmədova", company: "Nar Dental" }, { name: "Elvin Quliyev", company: null }] }
const previewVip = { total: 40, eligible: 0, noAddress: 40, refused: 0, unsubscribed: 0, duplicates: 0, noName: 0, sample: [] }

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  const method = (init?.method || "GET").toUpperCase()
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
  sent.push({ method, url, body })
  if (url === "/api/v1/campaigns/wizard") return json(200, { success: true, data: wizardContext })
  if (url === "/api/v1/campaigns/eligibility") {
    const key = body?.recipientMode === "segment" ? String(body.segmentId) : "all"
    return json(200, { success: true, data: previews[key] })
  }
  if (url === "/api/v1/campaigns" && method === "POST") return json(201, { success: true, data: { id: "camp-new", ...body } })
  if (url.startsWith("/api/v1/campaigns/") && url.endsWith("/test-send")) return json(testReply.status, testReply.body)
  if (url.startsWith("/api/v1/campaigns/") && url.endsWith("/send")) return json(sendReply.status, sendReply.body)
  if (url.startsWith("/api/v1/campaigns/") && method === "PUT") return json(200, { success: true, data: { id: url.split("/")[4], ...body } })
  if (url.startsWith("/api/v1/campaigns/") && method === "GET") {
    return draftRow ? json(200, { success: true, data: draftRow }) : json(404, { error: "Not found" })
  }
  if (url.startsWith("/api/v1/email-templates/")) return json(200, { success: true, data: { htmlBody: "<p>Шаблон: {{client_name}}</p>" } })
  throw new Error(`unexpected fetch ${method} ${url}`)
}

async function flush(times = 8) {
  for (let i = 0; i < times; i++) {
    await act(async () => { await Promise.resolve() })
  }
}

async function render(props: { draftId?: string } = {}) {
  await act(async () => { root.render(createElement(CampaignWizard, props)) })
  await flush()
}

function text() {
  return container.textContent || ""
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((element) => (element.textContent || "").trim().startsWith(label))
  if (!found) throw new Error(`no button «${label}» in: ${text().slice(0, 600)}`)
  return found as HTMLButtonElement
}

/** The bar's «Next»: the short word for a phone, then the step's name for a wider screen. */
function nextButton(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((element) => (element.textContent || "").trim() === `next${label}`)
  if (!found) throw new Error(`no «Next» button «${label}»`)
  return found as HTMLButtonElement
}

async function click(element: Element) {
  await act(async () => { (element as HTMLElement).click() })
  await flush()
}

async function type(selector: string, value: string) {
  const input = container.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement
  if (!input) throw new Error(`no field ${selector}`)
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush(2)
}

async function goToStep(n: number) {
  const steps = container.querySelectorAll("ol button")
  await click(steps[n - 1])
}

const posts = () => sent.filter((call) => call.method === "POST" && call.url === "/api/v1/campaigns")
const puts = () => sent.filter((call) => call.method === "PUT")

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent = []
  wizardContext = baseContext()
  previews = { all: previewAll, "seg-vip": previewVip }
  draftRow = null
  sendReply = { status: 200, body: { success: true, data: { sent: 96, total: 96, unsubscribed: 0, errors: [] } } }
  testReply = { status: 200, body: { success: true, data: { to: "leyla@kafe.test" } } }
  vi.stubGlobal("fetch", vi.fn(fakeFetch))
  window.scrollTo = vi.fn() as never
  window.history.replaceState = vi.fn() as never
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("campaign wizard", () => {
  it("step 1 shows who gets the letter by the send's count, and why the rest do not", async () => {
    await render()
    expect(text()).toContain('getsCount{"count":96}')
    expect(text()).toContain('skippedTitle{"count":32}')
    expect(text()).toContain("18 — reasonNoAddress")
    expect(text()).toContain("9 — reasonUnsubscribed")
    expect(text()).toContain("5 — reasonDuplicates")
    expect(text()).toContain("Aynur Məmmədova · Nar Dental")
    const firstAsk = sent.find((call) => call.url === "/api/v1/campaigns/eligibility")!
    expect(firstAsk.body).toEqual({ type: "email", recipientMode: "all" })

    // A group nobody in it can get the letter: said on the spot.
    await click(button("VIP"))
    expect(sent.filter((call) => call.url === "/api/v1/campaigns/eligibility").at(-1)!.body).toEqual({ type: "email", recipientMode: "segment", segmentId: "seg-vip" })
    expect(text()).toContain("nobodyGets")
  })

  it("moving on saves a draft: the letter as words, the group, the subject from the ready letter", async () => {
    await render()
    await click(nextButton("nextLetter"))
    expect(posts()).toHaveLength(1)
    const draft = posts()[0].body!
    const news = starterLetter("ru", "news", "Kofe Bağı")
    expect(draft).toMatchObject({
      type: "email",
      recipientMode: "all",
      segmentId: "",
      templateId: "",
      subject: news.subject,
      name: news.subject,
    })
    expect(draft.flowData).toEqual({
      wizard: true,
      emailLetter: { kind: "news", heading: news.heading, body: news.body, buttonText: news.buttonText, buttonUrl: "", preheader: news.preheader },
    })

    // The preview is the send's letter, filled for the first person who gets it.
    const frame = container.querySelector("[data-testid=wizard-letter-frame]") as HTMLIFrameElement
    const doc = frame.getAttribute("srcdoc") || ""
    expect(doc).toContain(news.heading)
    expect(doc).toContain("Здравствуйте, Aynur Məmmədova!")
    expect(doc).toContain("Bakı, Nizami küç. 10")
    expect(doc).toContain(UNSUBSCRIBE_LABEL.ru)
    expect(doc).not.toMatch(/\{\{\s*\w+\s*\}\}/)

    // The second move writes the same draft, it does not make another one.
    await click(nextButton("nextFrom"))
    expect(posts()).toHaveLength(1)
    expect(puts().at(-1)!.url).toBe("/api/v1/campaigns/camp-new")
  })

  it("a typed subject stays when another ready letter is picked; a button without an address is said", async () => {
    await render()
    await goToStep(3)
    await type("#wizard-subject", "Моя тема")
    await goToStep(2)
    await click(button("kindOffer"))
    expect((container.querySelector("#wizard-heading") as HTMLInputElement).value).toBe(starterLetter("ru", "offer", "Kofe Bağı").heading)
    await goToStep(3)
    expect((container.querySelector("#wizard-subject") as HTMLInputElement).value).toBe("Моя тема")

    await goToStep(2)
    await type("#wizard-button-url", "kofe.az")
    expect(text()).toContain("buttonUrlBad")
    await goToStep(4)
    expect(text()).toContain("checkNoButton")
  })

  it("another ready letter does not erase what the person wrote without asking", async () => {
    await render()
    await goToStep(2)
    await type("#wizard-heading", "Наш новый зал")
    await click(button("kindOffer"))
    expect(document.body.textContent).toContain("replaceTitle")
    expect(document.body.textContent).toContain('replaceText{"name":"kindOffer"}')
    expect((container.querySelector("#wizard-heading") as HTMLInputElement).value).toBe("Наш новый зал")

    // «Cancel» keeps the words.
    await click(Array.from(document.body.querySelectorAll("button")).find((element) => element.textContent === "cancel")!)
    expect(document.body.textContent).not.toContain("replaceTitle")
    expect((container.querySelector("#wizard-heading") as HTMLInputElement).value).toBe("Наш новый зал")

    // «Replace» takes the ready letter.
    await click(button("kindOffer"))
    await click(Array.from(document.body.querySelectorAll("button")).find((element) => element.textContent === "replaceConfirm")!)
    expect((container.querySelector("#wizard-heading") as HTMLInputElement).value).toBe(starterLetter("ru", "offer", "Kofe Bağı").heading)

    // The letter already chosen is not picked again.
    await type("#wizard-heading", "Своё")
    await click(button("kindOffer"))
    expect(document.body.textContent).not.toContain("replaceTitle")
    expect((container.querySelector("#wizard-heading") as HTMLInputElement).value).toBe("Своё")
  })

  it("an empty letter cannot be sent: the check says why and its button goes to the letter", async () => {
    await render()
    await goToStep(2)
    // The blank letter has no subject of its own either: both are said.
    await click(button("kindBlank"))
    await goToStep(4)
    expect(text()).toContain('verdictBad{"count":2}')
    expect(text()).toContain("checkLetterBad")
    expect(text()).toContain("checkSubjectBad")
    expect(container.querySelector("[data-testid=wizard-send]")).toBeNull()
    // The steps that need fixing are marked, not ticked.
    expect(container.querySelector("ol button[aria-label*='blockerLetter']")).not.toBeNull()
    expect(container.querySelector("ol button[aria-label*='checkSubjectBad']")).not.toBeNull()
    const locked = container.querySelector("[data-testid=wizard-locked]")!
    expect(locked.textContent).toContain("blockerLetter")
    await click(Array.from(locked.querySelectorAll("button")).find((element) => element.textContent === "blockerLetterCta")!)
    expect(container.querySelector("[data-testid=wizard-step-letter]")).not.toBeNull()
  })

  it("without mail nothing can be sent, and «Connect mail» leads to the mail settings", async () => {
    wizardContext = baseContext(noSender)
    await render()
    await goToStep(3)
    const missing = container.querySelector("[data-testid=wizard-sender-missing]")!
    expect(missing.textContent).toContain("mailMissingTitle")
    expect(missing.querySelector("a")!.getAttribute("href")).toBe("/settings/smtp-settings")

    await goToStep(4)
    expect(text()).toContain("checkSenderBad")
    const locked = container.querySelector("[data-testid=wizard-locked]")!
    expect(locked.textContent).toContain("blockerMail")
    expect(locked.querySelector("a")!.getAttribute("href")).toBe("/settings/smtp-settings")
    expect(sent.some((call) => call.url.endsWith("/send"))).toBe(false)
  })

  it("a domain still waiting for its records says so, sends nothing, and leads back to the records", async () => {
    wizardContext = baseContext(pendingSender)
    await render()
    await goToStep(3)
    const missing = container.querySelector("[data-testid=wizard-sender-missing]")!
    expect(missing.textContent).toContain('mailPendingTitle{"domain":"kofebagi.test"}')
    expect(missing.textContent).not.toContain("mailMissingTitle")
    const link = missing.querySelector("a")!
    expect(link.textContent).toBe("openRecords")
    expect(link.getAttribute("href")).toBe("/settings/smtp-settings")
    await goToStep(4)
    expect(text()).toContain("checkSenderBad")
    expect(sent.some((call) => call.url.endsWith("/send"))).toBe(false)
  })

  it("the letter leaves from the company's own address, and replies go where the company said", async () => {
    await render()
    await goToStep(3)
    const sender = container.querySelector("[data-testid=wizard-sender]")!
    expect(sender.textContent).toContain("news@kofebagi.test")
    expect(sender.textContent).toContain('viaDomain{"replyTo":"salam@kofebagi.test"}')
  })

  it("a person who cannot connect the mail is told who can", async () => {
    wizardContext = { ...baseContext(noSender), canConnectMail: false }
    await render()
    await goToStep(3)
    const missing = container.querySelector("[data-testid=wizard-sender-missing]")!
    expect(missing.textContent).toContain("connectMailAdmin")
    expect(missing.querySelector("a")).toBeNull()
  })

  it("the test goes to oneself, and the check counts it", async () => {
    await render()
    await goToStep(2)
    await click(button("sendTest"))
    expect(sent.some((call) => call.method === "POST" && call.url === "/api/v1/campaigns/camp-new/test-send")).toBe(true)
    expect(text()).toContain('testSent{"email":"leyla@kafe.test"}')
    await goToStep(4)
    expect(text()).toContain("checkTestYes")
  })

  it("a refused test says the server's reason in words", async () => {
    testReply = { status: 422, body: { code: "MAIL_NOT_CONNECTED", error: "x" } }
    await render()
    await goToStep(2)
    await click(button("sendTest"))
    expect(text()).toContain("refusedMailNotConnected")
  })

  it("sends now: the draft is written first, then sent; the result says how many", async () => {
    await render()
    await goToStep(4)
    expect(text()).toContain("verdictOk")
    expect(text()).toContain('checkNoName{"count":4}')
    await click(container.querySelector("[data-testid=wizard-send]")!)
    const order = sent.filter((call) => call.method !== "GET" && call.url !== "/api/v1/campaigns/eligibility").map((call) => `${call.method} ${call.url}`)
    expect(order.slice(-2)).toEqual(["PUT /api/v1/campaigns/camp-new", "POST /api/v1/campaigns/camp-new/send"])
    expect(text()).toContain('sentTitle{"sent":96,"total":96}')
  })

  it("a refusal from the send is shown in words, and the wizard stays", async () => {
    sendReply = { status: 422, body: { code: "LETTER_EMPTY", error: "x" } }
    await render()
    await goToStep(4)
    await click(container.querySelector("[data-testid=wizard-send]")!)
    expect(text()).toContain("refusedLetterEmpty")
    expect(container.querySelector("[data-testid=wizard-step-check]")).not.toBeNull()
  })

  it("tomorrow at 10:00 plans the campaign and sends nothing", async () => {
    await render()
    await goToStep(4)
    await click(button("whenTomorrow"))
    await click(container.querySelector("[data-testid=wizard-send]")!)
    const plan = puts().at(-1)!.body!
    expect(plan.status).toBe("scheduled")
    const at = new Date(String(plan.scheduledAt))
    expect(at.getHours()).toBe(10)
    expect(at.getMinutes()).toBe(0)
    expect(at.getTime()).toBeGreaterThan(Date.now())
    expect(sent.some((call) => call.url.endsWith("/send"))).toBe(false)
    expect(text()).toContain("scheduledTitle")
  })

  it("reopens its own draft as it was left", async () => {
    draftRow = {
      id: "camp-old", type: "email", status: "draft", name: "Ноябрь", subject: "Ноябрьские новости",
      recipientMode: "segment", segmentId: "seg-vip", templateId: "",
      flowData: { wizard: true, emailLetter: { kind: "invite", heading: "Ждём вас", body: "Субботa, 17:00", buttonText: "", buttonUrl: "", preheader: "" } },
    }
    await render({ draftId: "camp-old" })
    expect(sent.filter((call) => call.url === "/api/v1/campaigns/eligibility").at(-1)!.body).toMatchObject({ segmentId: "seg-vip" })
    await goToStep(2)
    expect((container.querySelector("#wizard-heading") as HTMLInputElement).value).toBe("Ждём вас")
    // The draft keeps its name and is written in place.
    expect(posts()).toHaveLength(0)
    expect(puts().at(-1)).toMatchObject({ url: "/api/v1/campaigns/camp-old" })
    expect(puts().at(-1)!.body).toMatchObject({ name: "Ноябрь", subject: "Ноябрьские новости" })
  })

  it("a campaign from the full form, or one already sent, is not opened here", async () => {
    draftRow = { id: "camp-form", type: "email", status: "draft", name: "x", flowData: null }
    await render({ draftId: "camp-form" })
    expect(text()).toContain("notWizard")

    await act(async () => { root.unmount() })
    root = createRoot(container)
    draftRow = { id: "camp-sent", type: "email", status: "sent", name: "x", flowData: { wizard: true } }
    await render({ draftId: "camp-sent" })
    expect(text()).toContain("notEditable")
  })

  it("a saved template is offered and previewed as it is", async () => {
    await render()
    await goToStep(2)
    await click(button("Осенняя акция"))
    expect(text()).toContain("templateNote")
    const frame = container.querySelector("[data-testid=wizard-letter-frame]") as HTMLIFrameElement
    expect(frame.getAttribute("srcdoc")).toContain("Шаблон: Aynur Məmmədova")
    // An untouched subject takes the template's own.
    await goToStep(3)
    expect((container.querySelector("#wizard-subject") as HTMLInputElement).value).toBe("Осень у нас")
    const draft = puts().at(-1)!.body!
    expect(draft).toMatchObject({ templateId: "tpl-1", flowData: { wizard: true } })
    expect((draft.flowData as Record<string, unknown>).emailLetter).toBeUndefined()
  })
})
