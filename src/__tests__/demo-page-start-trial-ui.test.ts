// @vitest-environment jsdom
// The demo page's closing block says «14 günlük pulsuz sınaq. Kredit kartı tələb olunmur.» — and until 2026-12-22 its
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
vi.mock("@/lib/demo-center/form-challenge-client", () => ({ prepareDemoFormSolution: vi.fn(async () => null) }))

import DemoPage from "@/app/(marketing)/demo/page"

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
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
    expect(block.textContent).toContain("14 günlük pulsuz sınaq. Kredit kartı tələb olunmur.")
    // The prices stay one press away, after the trial.
    const links = [...block.querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.textContent])
    expect(links).toEqual([["/start", "Pulsuz sınağa başla"], ["/plans", "Qiymətlərə bax"]])
  })

  it("opens the sign-up page in the language the visitor is reading", async () => {
    const russian = await show("ru")
    expect([russian.getAttribute("href"), russian.textContent]).toEqual(["/start?lang=ru", "Начать бесплатно"])
    expect(blockOf(russian).textContent).toContain("14 дней бесплатно. Кредитная карта не нужна.")
    act(() => root.unmount())
    root = createRoot(container)
    const english = await show("en")
    expect([english.getAttribute("href"), english.textContent]).toEqual(["/start?lang=en", "Start free trial"])
  })

  it("still asks for the demo with its form: the trial button replaces nothing", async () => {
    await show("az")
    const form = container.querySelector("form")
    expect(form).not.toBeNull()
    expect(form!.querySelector('input[name="phone"]')).not.toBeNull()
    expect(form!.querySelector('button[type="submit"]')).not.toBeNull()
  })
})
