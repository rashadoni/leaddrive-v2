// @vitest-environment jsdom
/**
 * «Сценарии продаж», step 1 of the section's plan (owner 2026-12-08: «Да, шаг 1»): one name, buttons that
 * say what they do, ready examples on the empty page, and the lead sources as ticks instead of codes typed
 * with commas. The real page on real React with the Russian copy; the server is `fetch`.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages
const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as Messages

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-1", role: "manager", organizationId: "org-1" } }, status: "authenticated" },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))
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
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import SequencesPage from "@/app/(dashboard)/sequences/page"

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
let container: HTMLDivElement
let root: Root
let posted: Array<{ url: string; body: Record<string, unknown> }>
let touches: unknown[]

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() }) }
const text = () => document.body.textContent ?? ""
const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === label)

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  posted = []
  touches = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST") {
      posted.push({ url, body: JSON.parse(String(init.body)) })
      return json({ success: true, data: { id: "seq-new" } })
    }
    if (url.startsWith("/api/v1/sequences/touches")) return json({ success: true, data: { touches, dueTotal: touches.length, overdueTotal: 0, truncated: false } })
    if (url.startsWith("/api/v1/sequences/settings")) return json({ success: true, data: { limit: null, sentToday: 0, reached: false, singleActiveEnrollment: false } })
    if (url.startsWith("/api/v1/sequences/analytics")) return json({ success: true, data: { org: null, sequences: [], funnel: [], leaderboard: [] } })
    if (url === "/api/v1/sequences") return json({ success: true, data: [] })
    return json({ success: true, data: [] })
  }))
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

describe("«Сценарии продаж» speaks with one name", () => {
  it("menu, page and help film say the same thing in every language", () => {
    for (const [messages, name] of [[ru, "Сценарии продаж"], [az, "Satış ssenariləri"], [en, "Sales Sequences"]] as const) {
      expect((messages.nav as Messages).sequences).toBe(name)
      expect((messages.sequencesPage as Messages).title).toBe(name)
    }
    // A single «sequence» is «сценарий» / «ssenari»: no «серия», «цепочка», «ardıcıllıq», «zəncir» left on the page.
    expect(JSON.stringify(ru.sequencesPage)).not.toMatch(/сери[яий]|цепочк/i)
    expect(JSON.stringify(az.sequencesPage)).not.toMatch(/ardıcıllı|zəncir/i)
  })
})

describe("the empty page", () => {
  it("offers ready examples; one fills the form and is saved as it reads", async () => {
    await act(async () => { root.render(createElement(SequencesPage)) })
    await flush()
    const examples = document.querySelectorAll("[data-template]")
    expect(examples).toHaveLength(4)
    expect(text()).toContain("Новая заявка с сайта")

    const website = document.querySelector<HTMLElement>('[data-template="website-lead"]')!
    await act(async () => { website.querySelector("button")!.click() })
    await flush()
    // An example opens a new sequence, not an edit of one that does not exist yet.
    expect(text()).toContain("Новый сценарий")
    expect(text()).not.toContain("Редактировать сценарий")
    // The sources are ticks, ticked by the example; nothing typed with commas.
    const ticks = Array.from(document.querySelectorAll<HTMLInputElement>("[data-auto-enroll] input[type=checkbox]"))
    expect(ticks.map((tick) => [tick.dataset.source, tick.checked])).toEqual([["web_form", true], ["landing_page", true]])

    await act(async () => { button("Сохранить сценарий")!.click() })
    await flush()
    expect(posted).toHaveLength(1)
    const body = posted[0].body as { name: string; autoEnrollSources: string[]; steps: Array<{ type: string; delayDays: number; subject: string; id?: string }> }
    expect(posted[0].url).toBe("/api/v1/sequences")
    expect(body.name).toBe("Новая заявка с сайта")
    expect(body.autoEnrollSources).toEqual(["web_form", "landing_page"])
    expect(body.steps.map((step) => [step.type, step.delayDays])).toEqual([["call", 0], ["email", 1], ["whatsapp", 2], ["call", 4]])
    expect(body.steps[1].subject).toBe("{{first_name}}, спасибо за заявку")
    expect(body.steps.every((step) => step.id === undefined)).toBe(true)
  })
})

describe("a touch in the queue", () => {
  it("says what each button does, in words", async () => {
    touches = [{
      enrollmentId: "e-1", entityType: "lead", entityId: "l-1", entityName: "Aynur Məmmədova", entityCompany: "Nar Mebel",
      entityPhone: "+994501112233", entityEmail: null, entityHref: "/leads/l-1", sequenceId: "s-1", sequenceName: "Новая заявка с сайта",
      stepNumber: 1, stepCount: 4, stepType: "call", stepSubject: "Позвонить по заявке", stepBody: null, dueAt: new Date().toISOString(), overdue: false,
    }]
    await act(async () => { root.render(createElement(SequencesPage)) })
    await flush()
    for (const label of ["Готово", "Не дозвонился", "Больше не связываться", "Отложить на завтра", "Пропустить"]) {
      expect(button(label), label).toBeTruthy()
    }
    expect(button("Больше не связываться")!.title).toContain("все его сценарии остановятся")
  })
})
