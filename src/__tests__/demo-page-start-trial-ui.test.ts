// @vitest-environment jsdom
// The demo page's closing block says «14 günlük pulsuz sınaq… Kredit kartı tələb olunmur.» — and until 2026-12-22 its
// only button led to the prices: nothing on the page started the trial it promised. Its first button now leads to
// /start, where a company registers itself (src/lib/trial), in the language the visitor is reading. The real page and
// the real words of the three languages; the moving background and the module scenes are left out — they draw nothing
// this test reads.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"

const state = vi.hoisted(() => ({ locale: "az" as "az" | "ru" | "en" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const all = {
    az: (await import("../../messages/az.json")).default,
    ru: (await import("../../messages/ru.json")).default,
    en: (await import("../../messages/en.json")).default,
  }
  return {
    ...actual,
    useLocale: () => state.locale,
    useTranslations: (namespace: string) => actual.createTranslator({ locale: state.locale, messages: all[state.locale] as never, namespace: namespace as never }),
  }
})
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}))
vi.mock("@/components/ui/particles", () => ({ Particles: () => null }))
vi.mock("@/components/marketing/module-scenes", () => ({ ModuleScenes: () => null }))
vi.mock("@/lib/demo-center/form-challenge-client", () => ({ prepareDemoFormSolution: vi.fn(async () => ({ salt: "s", number: 7 })) }))

import DemoPage from "@/app/(marketing)/demo/page"

let container: HTMLDivElement
let root: Root
let sent: Array<{ url: string; body: Record<string, unknown> }> = []
let company: { state: string; name: string | null } = { state: "active", name: "«Nümunə Ticarət» MMC" }
/** What the server says of the visitor: is there a VÖEN to ask for? */
let hasVoen = true
let answer: () => Response = () => new Response(JSON.stringify({ success: true, waiting: true }), { status: 201 })
beforeEach(() => {
  sent = []
  hasVoen = true
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body: string }) => {
    if (!init) return new Response(JSON.stringify({ success: true, voen: hasVoen }))
    sent.push({ url, body: JSON.parse(init.body) })
    return url.endsWith("/company-check") ? new Response(JSON.stringify({ success: true, ...company })) : answer()
  }))
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function show(locale: "az" | "ru" | "en") {
  state.locale = locale
  await act(async () => { root.render(createElement(DemoPage)) })
  const button = container.querySelector<HTMLAnchorElement>('[data-testid="demo-start-trial"]')
  if (!button) throw new Error("the demo page has no «start the trial» button")
  return button
}
/** The block the button stands in: the nearest section. */
const blockOf = (button: HTMLElement) => button.closest("section")!

describe("the demo page starts the trial it promises", () => {
  it("leads to the sign-up page from the block that promises fourteen free days", async () => {
    const button = await show("az")
    expect(button.getAttribute("href")).toBe("/start")
    expect(button.textContent).toBe("Pulsuz sınağa başla")
    const block = blockOf(button)
    expect(block.textContent).toContain("14 günlük pulsuz sınaq real şirkətlər üçün. Kredit kartı tələb olunmur.")
    // The prices stay one press away, after the trial.
    const links = [...block.querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.textContent])
    expect(links).toEqual([["/start", "Pulsuz sınağa başla"], ["/plans", "Qiymətlərə bax"]])
  })

  it("opens the sign-up page in the language the visitor is reading", async () => {
    const russian = await show("ru")
    expect([russian.getAttribute("href"), russian.textContent]).toEqual(["/start?lang=ru", "Начать бесплатно"])
    expect(blockOf(russian).textContent).toContain("14 дней бесплатно для настоящих компаний. Кредитная карта не нужна.")
    act(() => root.unmount())
    root = createRoot(container)
    const english = await show("en")
    expect([english.getAttribute("href"), english.textContent]).toEqual(["/start?lang=en", "Start free trial"])
  })

  it("still asks for the demo with its form: the trial button replaces nothing", async () => {
    await show("az")
    expect(container.querySelector("form")!.querySelector('[data-testid="demo-voen"]')).not.toBeNull()
  })
})

describe("asking for a demo", () => {
  // Owner, 2026-12-27: «я хочу, чтоб без VÖEN они не могли запрашивать демо».
  const by = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  const field = (name: string) => container.querySelector<HTMLInputElement>(`form [name="${name}"]`)
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  async function type(element: HTMLInputElement, value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value)
      element.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await settle()
  }
  async function submit() {
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
    await settle()
  }

  it("starts with the VÖEN alone; the rest is asked once the registry has named the company", async () => {
    company = { state: "active", name: "«Nümunə Ticarət» MMC" }
    await show("az")
    expect(field("name")).toBeNull()
    expect(container.querySelector('button[type="submit"]')).toBeNull()

    await type(by("demo-voen") as HTMLInputElement, "9900000001")
    expect(by("demo-company-found")!.textContent).toBe("«Nümunə Ticarət» MMCŞirkət tapıldı, fəaliyyətdədir")
    await type(field("name")!, "Aysel Məmmədova")
    await type(field("email")!, "aysel@numune.test")
    await type(field("phone")!, "+994500000001")
    expect(field("noCopy")!.required).toBe(true)
    expect(field("consent")!.required).toBe(true)
    await act(async () => { field("noCopy")!.click(); field("consent")!.click() })
    await submit()

    expect(sent.at(-1)).toMatchObject({
      url: "/api/v1/public/demo-requests",
      body: { voen: "9900000001", company: "«Nümunə Ticarət» MMC", name: "Aysel Məmmədova", email: "aysel@numune.test", phone: "+994500000001", noCopy: true, consent: true, locale: "az", challenge: { salt: "s", number: 7 } },
    })
    // Not «check your mail, the demo is there»: somebody looks at it first.
    expect(by("demo-waiting")!.textContent).toContain("Sorğunuz bizdədir")
    expect(by("demo-waiting")!.textContent).toContain("Baxıb cavabı e-poçtunuza göndərəcəyik.")
  })

  // Owner, 2027-01-01: «если кто-то не из Азербайджана заходит, чтоб для них не спрашивал».
  it("a visitor from abroad names the company and is not asked for a VÖEN; one press brings it back", async () => {
    hasVoen = false
    answer = () => new Response(JSON.stringify({ success: true, waiting: true }), { status: 201 })
    await show("en")
    await settle()
    expect(by("demo-voen")).toBeNull()
    await type(by("demo-company") as HTMLInputElement, "Example Trading Ltd")
    await type(field("name")!, "Emma Example")
    await submit()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ url: "/api/v1/public/demo-requests", body: { voen: "", company: "Example Trading Ltd", name: "Emma Example" } })
    expect(by("demo-waiting")).not.toBeNull()
  })

  it("the server saw a visitor at home after all: the VÖEN is asked", async () => {
    hasVoen = false
    answer = () => new Response(JSON.stringify({ success: false, code: "VOEN_REQUIRED" }), { status: 400 })
    await show("en")
    await settle()
    await type(by("demo-company") as HTMLInputElement, "Example Trading Ltd")
    await submit()
    expect(by("demo-voen")).not.toBeNull()
    expect(by("demo-waiting")).toBeNull()
  })

  it.each([["missing", "Компании с таким VÖEN нет."], ["closed", "Эта компания закрыта."]])("a %s company is told so in words and offered nothing to send", async (state, words) => {
    company = { state, name: null }
    await show("ru")
    await type(by("demo-voen") as HTMLInputElement, "9900000009")
    expect(by("demo-company-refused")!.textContent).toContain(words)
    expect(field("name")).toBeNull()
    expect(container.querySelector('button[type="submit"]')).toBeNull()
  })

  it("a refusal the server knew and the page did not is said at the VÖEN, not as «could not send»", async () => {
    company = { state: "active", name: "«Nümunə Ticarət» MMC" }
    answer = () => new Response(JSON.stringify({ success: false, code: "COMPANY_CLOSED" }), { status: 400 })
    await show("en")
    await type(by("demo-voen") as HTMLInputElement, "9900000001")
    await submit()
    expect(by("demo-company-refused")!.textContent).toContain("This company is closed.")
    expect(by("demo-waiting")).toBeNull()
  })
})
