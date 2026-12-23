// @vitest-environment jsdom

/**
 * The screen of «Susan müştərilər» (components/inbox/follow-ups) on real React in jsdom with the real
 * Azerbaijani and Russian texts, and the made-up conversation beside it (lib/inbox/follow-ups-example).
 * Only `fetch` is stood in — by a server that keeps the rule with the library's own validation, so a body
 * the real route would refuse is refused here too.
 *
 * What a person reads, what each press changes, what «Yadda saxla» sends, where a refusal is said — and
 * that the example beside the form says what the pass over the database would do with the rule in the form.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import en from "../../messages/en.json"
import { mergeFollowUpInput, readFollowUpRule, type FollowUpChannel, type FollowUpResults, type FollowUpRule, type FollowUpStep } from "@/lib/inbox/follow-ups"
import { channelsPastWindow, followUpExample, type ExampleEvent } from "@/lib/inbox/follow-ups-example"
import type { FollowUpTemplate } from "@/lib/inbox/follow-ups-options"
import { FollowUpRuleScreen } from "@/components/inbox/follow-ups/follow-up-rule"

const HOUR = 60
const DAY = 24 * 60
const step = (afterMinutes: number, az = "{{contact.first_name}}, sualınız qaldısa, buradayam.", ru = "", en = ""): FollowUpStep =>
  ({ afterMinutes, kind: "text", text: { az, ru, en } })

let container: HTMLDivElement
let root: Root
let stored: FollowUpRule
let connected: FollowUpChannel[]
let access: "admin" | "manager"
/** What the reminders did, as the results route answers; null — the route fails. */
let outcome: FollowUpResults | null
let calls: Array<{ method: string; body: unknown }>
/** What the rule can be made of, as the route answers it. */
let numbers: Array<{ id: string; name: string }>
let templates: FollowUpTemplate[]
let pending: string[]
let otherTemplates: number
/** The numbers whose templates Meta was asked about. */
let synced: string[]

const template = (name: string, language: string, bodyText: string, over: Partial<FollowUpTemplate> = {}): FollowUpTemplate => ({
  channelConfigId: "wa-1", name, language, bodyText, category: "MARKETING", headerType: null, headerText: null, footerText: null, variables: [], buttons: null, ...over,
})

const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })
const saved = (body: unknown): FollowUpRule => {
  const merged = mergeFollowUpInput(stored, body, new Date("2026-12-23T10:00:00.000Z"))
  if (!merged.ok) throw new Error(JSON.stringify(merged.error))
  return merged.value
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  stored = readFollowUpRule(null)
  connected = ["whatsapp", "instagram", "telegram"]
  access = "admin"
  outcome = null
  calls = []
  numbers = [{ id: "wa-1", name: "Satış" }]
  templates = []
  pending = []
  otherTemplates = 0
  synced = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/v1/settings/inbox-follow-ups/results") return outcome ? json(200, { data: outcome }) : json(500, { error: "no" })
    const sync = String(input).match(/^\/api\/v1\/whatsapp\/templates\?channelConfigId=(.+)$/)
    if (sync && init?.method === "POST" && !init.body) {
      synced.push(sync[1])
      // Meta has decided meanwhile.
      templates = [...templates, ...pending.map((name) => template(name, "az", "Salam, {{1}}! Sorğunuzla bağlı yazırıq.", { variables: ["1"], category: "UTILITY" }))]
      pending = []
      return json(200, { success: true })
    }
    if (String(input) !== "/api/v1/settings/inbox-follow-ups") return json(404, {})
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, body })
    if (access !== "admin") return json(403, { error: "Forbidden" })
    if (method === "PUT") {
      const merged = mergeFollowUpInput(stored, body, new Date("2026-12-23T10:00:00.000Z"))
      if (!merged.ok) return json(400, { error: "Invalid rule", code: "INVALID", ...merged.error })
      stored = merged.value
    }
    return json(200, { data: {
      rule: stored, connected, timeZone: null, numbers, templates, pending, otherTemplates,
      people: [{ id: "u-aynur", name: "Aynur" }, { id: "u-kamran", name: "Kamran" }],
    } })
  }))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function open(locale: "az" | "ru" = "az") {
  const messages = locale === "az" ? az : ru
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, { locale, messages, timeZone: "UTC" } as unknown as Parameters<typeof NextIntlClientProvider>[0], createElement(FollowUpRuleScreen)))
  })
  await settle()
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const find = (testId: string, within: ParentNode = container) => within.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const all = (testId: string, within: ParentNode = container) => [...within.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)]
const text = (testId: string) => find(testId)?.textContent?.replace(/\s+/g, " ").trim() ?? null
const press = async (target: Element | null | undefined) => {
  if (!target) throw new Error("nothing to press")
  await act(async () => { (target as HTMLElement).click() })
  await settle()
}
const choose = async (select: HTMLElement | null | undefined, value: string) => {
  if (!select) throw new Error("nothing to choose in")
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!
    setter.call(select, value)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await settle()
}
const type = async (input: HTMLElement | null | undefined, value: string) => {
  if (!input) throw new Error("nothing to type in")
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await settle()
}
/** Writes into a step's text as a person would: the editor reads its own DOM. */
const write = async (editor: HTMLElement | null | undefined, value: string) => {
  if (!editor) throw new Error("no editor")
  await act(async () => {
    editor.textContent = value
    editor.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await settle()
}
const puts = () => calls.filter((call) => call.method === "PUT").map((call) => call.body as Record<string, unknown>)
/** The example's thread as a reader sees it: «kind: text». */
const thread = () => [...(find("follow-up-example-thread")?.querySelectorAll<HTMLElement>("[data-event]") ?? [])]
  .map((node) => `${node.dataset.event}: ${node.textContent?.replace(/\s+/g, " ").trim()}`)

describe("the screen of «Susan müştərilər»", () => {
  it("opens switched off, with no step, and says so", async () => {
    await open()
    expect(find("follow-up-enabled")?.getAttribute("aria-checked")).toBe("false")
    expect(text("follow-up-summary")).toBe("Söndürülüb — heç kimə heç nə göndərilmir.")
    expect(all("follow-up-step")).toHaveLength(0)
    expect(find("follow-up-save")?.hasAttribute("disabled")).toBe(true)
    expect(text("follow-up-state")).toBe("Dəyişiklik yoxdur")
    // A channel nobody connected is not offered.
    expect(find("follow-up-channel-whatsapp")?.hasAttribute("disabled")).toBe(false)
    expect(find("follow-up-channel-facebook")?.hasAttribute("disabled")).toBe(true)
    expect(find("follow-up-channel-facebook")?.textContent).toContain("qoşulmayıb")
    expect(text("follow-up-example-empty")).toBe("Kanal seçin — nümunə onu göstərəcək.")
  })

  it("is built step by step and saved as the rule the server keeps", async () => {
    await open()
    await press(find("follow-up-channel-whatsapp"))
    await press(find("follow-up-channel-telegram"))
    await press(find("follow-up-step-add"))
    await press(find("follow-up-step-add"))
    expect(all("follow-up-step")).toHaveLength(2)
    // The first step is three hours, the second a day, each with words to start from.
    expect(all("follow-up-step-n").map((input) => (input as HTMLInputElement).value)).toEqual(["3", "1"])
    expect(all("follow-up-step-unit").map((select) => (select as HTMLSelectElement).value)).toEqual(["h", "d"])
    expect(all("follow-up-step-text")[0].textContent).toBe("Müştərinin adı, sualınız qaldısa, buradayam.")
    await press(find("follow-up-enabled"))
    expect(text("follow-up-summary")).toBe("İndi: 2 addım · WhatsApp, Telegram · 09:00–21:00")
    expect(text("follow-up-state")).toBe("Saxlanmamış dəyişikliklər var")
    await press(find("follow-up-save"))
    expect(puts()).toHaveLength(1)
    expect(puts()[0]).toEqual({
      enabled: true, channels: ["whatsapp", "telegram"],
      steps: [
        { afterMinutes: 3 * HOUR, kind: "text", text: { az: "{{contact.first_name}}, sualınız qaldısa, buradayam.", ru: "", en: "" } },
        { afterMinutes: DAY, kind: "text", text: { az: "{{contact.first_name}}, hələ də maraqlanırsınız? Yazın, davam edək.", ru: "", en: "" } },
      ],
      stops: { otherChannel: true, staff: true, deal: true }, hours: { from: "09:00", to: "21:00" }, taskPeople: [],
    })
    expect(stored.enabled).toBe(true)
    expect(text("follow-up-state")).toBe("Saxlanıldı")
    expect(find("follow-up-save")?.hasAttribute("disabled")).toBe(true)
  })

  it("shows the stored rule and sends only what a person changed about it", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp", "instagram"], steps: [step(3 * HOUR, undefined, "Если остались вопросы — я на связи."), step(2 * DAY)], hours: { from: "10:00", to: "20:00" } })
    await open("ru")
    expect(text("follow-up-summary")).toBe("Сейчас: 2 шага · WhatsApp, Instagram · 10:00–20:00")
    expect(all("follow-up-step-n").map((input) => (input as HTMLInputElement).value)).toEqual(["3", "2"])
    // The Russian text is there behind its tab, in the reader's words for the name.
    await press(all("follow-up-step-lang-ru")[0])
    expect(all("follow-up-step-text")[0].textContent).toBe("Если остались вопросы — я на связи.")
    await press(find("follow-up-stop-staff"))
    await choose(find("follow-up-hours-to"), "22:00")
    await type(all("follow-up-step-n")[0], "5")
    await press(find("follow-up-save"))
    const body = puts()[0] as { steps: FollowUpStep[]; stops: unknown; hours: unknown }
    expect(body.steps.map((sent) => sent.afterMinutes)).toEqual([5 * HOUR, 2 * DAY])
    expect(body.stops).toEqual({ otherChannel: true, staff: false, deal: true })
    expect(body.hours).toEqual({ from: "10:00", to: "22:00" })
    expect(stored.channels.whatsapp).toBeDefined()
  })

  it("says a refusal at the step it is about, before anything is sent", async () => {
    stored = saved({ enabled: true, channels: ["telegram"], steps: [step(3 * HOUR), step(DAY)] })
    await open()
    // The second step earlier than the first.
    await choose(all("follow-up-step-unit")[1], "h")
    await type(all("follow-up-step-n")[1], "2")
    await press(find("follow-up-save"))
    expect(puts()).toHaveLength(0)
    const second = all("follow-up-step")[1]
    expect(find("field-problem", second)?.textContent).toBe("Hər addım əvvəlkindən ən azı 1 saat gec olmalıdır.")
    expect(find("field-problem", all("follow-up-step")[0])).toBeNull()
    // The button stays at the bottom of a long form: the line beside it says where to look.
    expect(text("follow-up-state")).toBe("Saxlanmadı — düzəliş lazım olan yer yuxarıda qırmızı ilə göstərilib.")

    // A number being retyped may stand empty for a moment; saved empty, it is refused at its own step.
    await type(all("follow-up-step-n")[1], "")
    expect((all("follow-up-step-n")[1] as HTMLInputElement).value).toBe("")
    await press(find("follow-up-save"))
    expect(puts()).toHaveLength(0)
    expect(find("field-problem", all("follow-up-step")[1])?.textContent).toBe("1 saatdan 30 günədək olmalıdır.")

    // An emptied Azerbaijani text: the problem is said under the text, on the Azerbaijani tab.
    await type(all("follow-up-step-n")[1], "30")
    await press(all("follow-up-step-lang-ru")[0])
    await press(all("follow-up-step-lang-az")[0])
    await write(all("follow-up-step-text")[0], "")
    await press(find("follow-up-save"))
    expect(puts()).toHaveLength(0)
    expect(find("field-problem", all("follow-up-step")[0])?.textContent).toBe("Azərbaycanca mətn yazın.")

    // Switched on with every step removed.
    for (const remove of all("follow-up-step-remove").reverse()) await press(remove)
    await press(find("follow-up-save"))
    expect(puts()).toHaveLength(0)
    expect(text("field-problem")).toBe("Yandırmaq üçün ən azı bir addım lazımdır.")
    expect(text("follow-up-summary")).toBe("Addım yoxdur — yandırmaq üçün ən azı bir addım yazın.")
  })

  it("warns that a late step cannot go where Meta keeps its 23 hours", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp", "telegram"], steps: [step(3 * HOUR), step(DAY)] })
    await open()
    expect(text("follow-up-meta-note")).toContain("23 saat")
    const [first, second] = all("follow-up-step")
    expect(find("follow-up-step-past-window", first)).toBeNull()
    expect(find("follow-up-step-past-window", second)?.textContent).toBe("WhatsApp: bu vaxta 23 saat keçmiş olur — mətn getməyəcək. Addım yalnız qalan kanallarda işləyir.")
    await press(find("follow-up-channel-telegram"))
    expect(find("follow-up-step-past-window", all("follow-up-step")[1])?.textContent).toBe("Seçilmiş kanalların heç birində bu addım getməyəcək: 23 saat keçmiş olur.")
  })

  it("keeps four steps at most, and lets nobody but an administrator in", async () => {
    await open()
    for (let i = 0; i < 4; i++) await press(find("follow-up-step-add"))
    expect(all("follow-up-step")).toHaveLength(4)
    expect(find("follow-up-step-add")).toBeNull()
    expect(container.textContent).toContain("Ən çox 4 addım")

    act(() => root.unmount())
    root = createRoot(container)
    access = "manager"
    await open()
    expect(container.textContent).toContain("Bu qaydanı yalnız administrator görür və dəyişir.")
    expect(find("follow-up-save")).toBeNull()
  })
})

describe("what the reminders did", () => {
  const nothing: FollowUpResults = {
    days: 30, answerHours: 48, reminded: 0, messages: 0, answered: 0, waiting: 0, tasks: 0,
    paid: { messages: 0, usd: 0 }, notSent: { outsideWindow: 0, late: 0, noTemplate: 0, limit: 0, failed: 0 }, stopped: 0,
  }
  const figure = (name: string) => text(`follow-up-result-${name}`)
  const notes = () => [...(find("follow-up-results-notes")?.querySelectorAll("li") ?? [])].map((node) => node.textContent)

  it("is told in four numbers, with what each is out of", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR)] })
    outcome = { ...nothing, reminded: 42, messages: 57, answered: 11, waiting: 3, tasks: 5, notSent: { ...nothing.notSent, outsideWindow: 6, failed: 1 }, stopped: 9 }
    await open()
    expect(find("follow-up-results")?.querySelector("h2")?.textContent).toBe("Nəticə · son 30 gün")
    expect(figure("reminded")).toBe("Xatırlatma getdi42müştəriyə · 57 mesaj")
    expect(figure("answered")).toBe("Sonra yazdı1142 müştəridən")
    expect(figure("tasks")).toBe("Əməkdaşa tapşırıq5mesaj əvəzinə")
    // Only the reasons that happened are named.
    expect(figure("not-sent")).toBe("Getmədi723 saat keçib — 6göndərilmədi — 1")
    expect(notes()).toEqual([
      "3 müştərinin 48 saatı hələ bitməyib — yaza bilərlər.",
      "Qayda 9 dəfə özü dayandı: müştəri imtina edib, başqa kanalda yazıb və ya sövdələşmə bağlanıb.",
      "23 saata görə getməyən addımları daha tez qoyun və ya addımın altında ödənişli şablonu, yaxud tapşırığı yandırın.",
    ])
  })

  it("says so in Russian, and says «everything went» when everything did", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR)] })
    outcome = { ...nothing, reminded: 21, messages: 22, answered: 1, tasks: 2 }
    await open("ru")
    expect(figure("reminded")).toBe("Напомнили21клиенту · 22 сообщения")
    expect(figure("answered")).toBe("Потом написали1из 21 клиента")
    expect(figure("not-sent")).toBe("Не ушло0ушло всё")
    expect(find("follow-up-results-notes")).toBeNull()
  })

  it("says what the paid ones cost and why some did not go", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR)] })
    outcome = { ...nothing, reminded: 14, messages: 14, paid: { messages: 14, usd: 14 * 0.086 }, notSent: { ...nothing.notSent, noTemplate: 2, limit: 3 } }
    await open("ru")
    expect(notes()).toEqual(["Платных шаблонов: 14 сообщений, примерно $1,20. Деньги берёт Meta со счёта WhatsApp компании."])
    expect(figure("not-sent")).toBe("Не ушло5нет одобренного шаблона — 2предел платных сообщений — 3")
  })

  it("is a single line before anything happened, and nothing at all while the rule is off or the count is unknown", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR)] })
    outcome = nothing
    await open()
    expect(find("follow-up-results")).toBeNull()
    expect(text("follow-up-results-empty")).toBe("Hələ nəticə yoxdur. İlk xatırlatma gedəndən sonra burada görünəcək.")

    act(() => root.unmount())
    root = createRoot(container)
    stored = readFollowUpRule(null)
    await open()
    expect(find("follow-up-results-empty")).toBeNull()

    // The route failed: the form is whole and says nothing about results.
    act(() => root.unmount())
    root = createRoot(container)
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR)] })
    outcome = null
    await open()
    expect(find("follow-up-results")).toBeNull()
    expect(find("follow-up-results-empty")).toBeNull()
    expect(all("follow-up-step")).toHaveLength(1)
  })
})

describe("a step past Meta's 23 hours", () => {
  const REPLY = "Salam, {{1}}! Sorğunuzla bağlı sizə yazırıq."
  const second = () => all("follow-up-step")[1]
  beforeEach(() => {
    templates = [
      template("operator_reply", "az", REPLY, { variables: ["1"] }),
      template("operator_reply", "ru", "Здравствуйте, {{1}}! Пишем по вашему обращению.", { variables: ["1"] }),
      template("sual_qaldi", "az", "Sualınız qaldı?", { category: "UTILITY" }),
    ]
  })

  it("asks what to do instead of the words, says the price before anything is switched on for good, and saves it", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR), step(2 * DAY)] })
    await open()
    // Both switches are off; no words are asked for where words cannot go.
    expect(find("follow-up-step-text", second())).toBeNull()
    expect(find("follow-up-late-template", second())?.getAttribute("aria-checked")).toBe("false")
    expect(find("follow-up-late-task", second())?.getAttribute("aria-checked")).toBe("false")
    expect(find("follow-up-step-past-window", second())?.textContent).toBe("Seçilmiş kanalların heç birində bu addım getməyəcək: 23 saat keçmiş olur.")

    await press(find("follow-up-late-template", second()))
    expect(find("follow-up-step-past-window", second())).toBeNull()
    // Switched on and nothing chosen: refused under the switch, before anything is sent.
    await press(find("follow-up-save"))
    expect(puts()).toEqual([])
    expect(find("field-problem", find("follow-up-late")!)?.textContent).toBe("Şablon seçin və ya bu açarı söndürün.")
    // The place that is wrong is red, and only it: the step's days are fine.
    expect(find("follow-up-late-template-name", second())?.className).toContain("border-red-500")
    expect(find("follow-up-step-n", second())?.className).not.toContain("border-red-500")

    await choose(find("follow-up-late-template-name", second()), "operator_reply")
    expect(text("follow-up-late-text")).toBe("«Salam, Orxan! Sorğunuzla bağlı sizə yazırıq.»")
    expect(text("follow-up-late-price")).toBe("Bir mesaj təxminən $0,086 — Meta onu reklam sayır.")
    expect(thread().slice(3)).toEqual([
      "reminder: 2 gün sonraSalam, Orxan! Sorğunuzla bağlı sizə yazırıq.xatırlatma · Addım 2 · ödənişli şablon ≈ $0,086",
      "end: Bununla bitir. Müştəri yenə yazsa və biz cavab versək, sayğac yenidən başlayır.",
    ])
    await choose(find("follow-up-late-template-name", second()), "sual_qaldi")
    expect(text("follow-up-late-price")).toBe("Bir mesaj təxminən $0,021 — Meta onu xidmət mesajı sayır.")

    await press(find("follow-up-save"))
    expect((puts()[0].steps as FollowUpStep[])[1].late).toEqual({ template: "sual_qaldi", task: false })
    expect(stored.lateSince).toBe("2026-12-23T10:00:00.000Z")
    expect(text("follow-up-state")).toBe("Saxlanıldı")
  })

  it("gives the task to somebody chosen by name where nothing can be written", async () => {
    stored = saved({ enabled: true, channels: ["instagram", "telegram"], steps: [step(3 * HOUR), step(2 * DAY, "Hələ də maraqlanırsınız?")] })
    connected = ["instagram", "telegram"]
    await open()
    // No WhatsApp among the channels — no paid template is offered; the words are Telegram's.
    expect(find("follow-up-late-template")).toBeNull()
    expect(text("follow-up-step-text-for")).toBe("Bu mətn yalnız burada gedir: Telegram.")
    expect(find("follow-up-task-people")).toBeNull()

    await press(find("follow-up-late-task", second()))
    expect(find("follow-up-late", second())?.textContent).toContain("Instagram: avtomatik mesaj getmir, əməkdaş özü yazır və ya zəng edir.")
    await press(find("follow-up-save"))
    expect(find("field-problem", find("follow-up-task-people")!)?.textContent).toBe("Tapşırıq alacaq ən azı bir əməkdaş seçin.")
    await press(all("follow-up-task-person")[0])
    await press(find("follow-up-save"))
    expect(puts()[0]).toMatchObject({ taskPeople: ["u-aynur"] })
    expect((puts()[0].steps as FollowUpStep[])[1].late).toEqual({ template: null, task: true })
    expect(thread().slice(3)).toEqual([
      "task: 2 gün sonraInstagram bu vaxt avtomatik mesajı qəbul etmir. Əməkdaş tapşırıq alır: Orxan Həsənov 2 gündür susur — yazın və ya zəng edin",
      "end: Bu susqunluqda başqa xatırlatma olmayacaq: iş əməkdaşdadır.",
    ])
  })

  it("shows what Meta is still checking, and takes it once Meta has decided", async () => {
    templates = []
    pending = ["operator_reply"]
    otherTemplates = 2
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR), step(2 * DAY)] })
    await open("ru")
    await press(find("follow-up-late-template", second()))
    expect(text("follow-up-late-no-templates")).toContain("Одобренного шаблона, который может уйти сам, пока нет.")
    expect(text("follow-up-late-pending")).toBe("Meta ещё проверяет: operator_reply. После одобрения появится в этом списке.")
    expect(find("follow-up-late")?.textContent).toContain("Ещё 2 шаблона здесь не подходят")
    await press(find("follow-up-late-refresh"))
    expect(synced).toEqual(["wa-1"])
    expect(find("follow-up-late-pending")).toBeNull()
    // The form kept what was switched on, unsaved.
    await choose(find("follow-up-late-template-name", second()), "operator_reply")
    expect(text("follow-up-late-text")).toBe("«Salam, Орхан! Sorğunuzla bağlı yazırıq.»")
    expect(text("follow-up-state")).toBe("Есть несохранённые изменения")
  })

  it("says when a stored template is no longer approved", async () => {
    stored = saved({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR), { ...step(2 * DAY), late: { template: "old_one", task: false } }] })
    await open()
    expect(text("follow-up-late-gone")).toBe("Bu şablon artıq təsdiqli deyil — addım getməyəcək. Başqasını seçin.")
    expect(thread().at(-1)).toBe("not_sent: 2 gün sonraAddım 2 getmədi: təsdiqlənmiş şablon yoxdur.")
  })
})

describe("the made-up conversation beside the form", () => {
  beforeEach(() => {
    stored = saved({
      enabled: true, channels: ["whatsapp", "telegram"],
      steps: [step(3 * HOUR, undefined, "{{contact.first_name}}, если остались вопросы — я на связи."), step(DAY, "Hələ də maraqlanırsınız?")],
    })
  })

  it("shows what a silent customer gets on the chosen channel, step by step", async () => {
    await open()
    // WhatsApp: the first reminder goes; a day later Meta's window is shut and nothing more goes.
    expect(thread()).toEqual([
      "customer: 3 otaqlı variant varmı?",
      "answer: Bəli, var — 120 000 AZN-dən. Planları göndərim?bizim cavab",
      "reminder: 3 saat sonraOrxan, sualınız qaldısa, buradayam.xatırlatma · Addım 1",
      "not_sent: 1 gün sonraAddım 2 getmədi: müştərinin mesajından 23 saat keçib. Sonrakı addımlar da getmir.",
    ])
    await press(find("follow-up-example-channel-telegram"))
    expect(thread().slice(2)).toEqual([
      "reminder: 3 saat sonraOrxan, sualınız qaldısa, buradayam.xatırlatma · Addım 1",
      "reminder: 1 gün sonraHələ də maraqlanırsınız?xatırlatma · Addım 2",
      "end: Bununla bitir. Müştəri yenə yazsa və biz cavab versək, sayğac yenidən başlayır.",
    ])
  })

  it("moves with the form and with what the customer does", async () => {
    await open("ru")
    // A Russian reader's example customer writes Russian: the Russian text of the step goes.
    expect(thread()[2]).toBe("reminder: через 3 часаОрхан, если остались вопросы — я на связи.напоминание · Шаг 1")
    await type(all("follow-up-step-n")[0], "5")
    expect(thread()[2]).toContain("через 5 часов")

    await press(find("follow-up-scenario-replied"))
    expect(thread().slice(3)).toEqual(["customer: через 20 минутДа, пришлите.", "end: Клиент написал — остальные напоминания отменены."])
    await press(find("follow-up-scenario-declined"))
    expect(thread()).toEqual(["customer: Не интересно, спасибо", "answer: Понятно, спасибо!наш ответ", "end: Клиент сказал «нет» — напоминания не идут."])
    await press(find("follow-up-scenario-staff"))
    expect(thread().slice(2)).toEqual([
      "task: через 5 часовКлиенту ничего не уходит. Сотрудник, который ведёт переписку, получает задачу: Орхан Гасанов молчит 5 ч — напишите или позвоните",
      "end: В этой тишине других напоминаний не будет: дело у сотрудника.",
    ])
    // Switched off, the example says it is what would happen.
    await press(find("follow-up-enabled"))
    expect(text("follow-up-example-off")).toBe("Правило выключено: это то, что будет, если его включить.")
  })
})

describe("the example's own rules", () => {
  const words = { question: "3 otaqlı variant varmı?", answer: "Bəli, var.", reply: "Bəli.", decline: "Maraqlı deyil", goodbye: "Sağ olun!" }
  const kinds = (events: ExampleEvent[]) => events.map((event) => (event.kind === "end" ? `end:${event.reason}` : event.kind))
  const steps = [step(3 * HOUR), step(22 * HOUR), step(3 * DAY)]

  it("is decided by the rules the pass uses, not by its own idea of them", () => {
    const base = { steps, customerName: "Orxan", words }
    expect(kinds(followUpExample({ ...base, channel: "telegram", scenario: "silent" }))).toEqual(["customer", "answer", "reminder", "reminder", "reminder", "end:nothing_more"])
    // The customer wrote ten minutes before our answer: at the 22-hour step 22 h 10 min have passed — still open;
    // the three-day step is past Meta's window and ends the reminders.
    expect(kinds(followUpExample({ ...base, channel: "instagram", scenario: "silent" }))).toEqual(["customer", "answer", "reminder", "reminder", "not_sent"])
    expect(kinds(followUpExample({ ...base, channel: "whatsapp", scenario: "replied" }))).toEqual(["customer", "answer", "reminder", "customer", "end:customer_replied"])
    expect(kinds(followUpExample({ ...base, channel: "whatsapp", scenario: "staff" }))).toEqual(["customer", "answer", "task", "end:handed_to_employee"])
    expect(kinds(followUpExample({ ...base, channel: "whatsapp", scenario: "declined" }))).toEqual(["customer", "answer", "end:customer_declined"])
    expect(kinds(followUpExample({ ...base, steps: [], channel: "whatsapp", scenario: "silent" }))).toEqual(["customer", "answer", "end:no_steps"])
    // A «decline» that is no refusal by the pass's own rule is not one here either.
    expect(kinds(followUpExample({ ...base, channel: "telegram", scenario: "declined", words: { ...words, decline: "Qiymət maraqlıdır?" } })))
      .toEqual(["customer", "answer", "reminder", "reminder", "reminder", "end:nothing_more"])
  })

  it("follows what is ticked for a late step, as the pass does", () => {
    const paid = (afterMinutes: number): FollowUpStep => ({ ...step(afterMinutes), late: { template: "t", task: false } })
    const base = { customerName: "Orxan", words, scenario: "silent" as const, templateText: (name: string) => (name === "t" ? "Salam!" : null) }
    const told = (events: ExampleEvent[]) => events.slice(2).map((event) =>
      event.kind === "reminder" ? `${event.step}${event.paid ? ":paid" : ""}` : event.kind === "not_sent" ? `${event.step}:${event.reason}${event.goesOn ? "+" : ""}` : event.kind === "task" ? `${event.step}:task:${event.because}` : event.kind)
    // A lost step in the middle does not take the paid one with it; the third paid one is over the limit.
    expect(told(followUpExample({ ...base, channel: "whatsapp", steps: [step(3 * HOUR), step(DAY), paid(2 * DAY)] }))).toEqual(["1", "2:outside_window+", "3:paid", "end"])
    expect(told(followUpExample({ ...base, channel: "whatsapp", steps: [paid(DAY), paid(3 * DAY), paid(5 * DAY)] }))).toEqual(["1:paid", "2:paid", "3:template_limit"])
    // On Instagram the paid tick is nothing, the task is one.
    expect(told(followUpExample({ ...base, channel: "instagram", steps: [paid(DAY)] }))).toEqual(["1:outside_window"])
    expect(told(followUpExample({ ...base, channel: "instagram", steps: [{ ...step(DAY), late: { template: "t", task: true } }] }))).toEqual(["1:task:window", "end"])
    // The template is not approved: the task when it is ticked, else nothing and why.
    expect(told(followUpExample({ ...base, channel: "whatsapp", steps: [{ ...step(DAY), late: { template: "gone", task: true } }] }))).toEqual(["1:task:window", "end"])
    expect(told(followUpExample({ ...base, channel: "whatsapp", steps: [{ ...step(DAY), late: { template: "gone", task: false } }] }))).toEqual(["1:no_template"])
  })

  it("names the channels a step is always too late for", () => {
    expect(channelsPastWindow(22 * HOUR, ["whatsapp", "telegram"])).toEqual([])
    expect(channelsPastWindow(23 * HOUR, ["whatsapp", "telegram", "instagram", "facebook", "tiktok"])).toEqual(["whatsapp", "instagram", "facebook"])
    expect(channelsPastWindow(3 * DAY, ["telegram", "tiktok"])).toEqual([])
  })

  it("has every word of the screen in three languages, the examples included", () => {
    const keys = Object.keys(az.inboxFollowUps).sort()
    expect(Object.keys(ru.inboxFollowUps).sort()).toEqual(keys)
    expect(Object.keys(en.inboxFollowUps).sort()).toEqual(keys)
    // The made-up refusal of each language is a refusal by the pass's rule: otherwise «declined» would show reminders.
    for (const messages of [az, ru, en]) {
      const events = followUpExample({ steps, channel: "telegram", scenario: "declined", customerName: "", words: {
        question: messages.inboxFollowUps.sampleQuestion, answer: messages.inboxFollowUps.sampleAnswer, reply: messages.inboxFollowUps.sampleReply,
        decline: messages.inboxFollowUps.sampleDecline, goodbye: messages.inboxFollowUps.sampleGoodbye,
      } })
      expect(kinds(events)).toEqual(["customer", "answer", "end:customer_declined"])
    }
  })
})
