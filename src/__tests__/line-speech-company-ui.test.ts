// @vitest-environment jsdom

/**
 * «Название компании» on «Телефонные заказы → Речь ассистента», as an administrator uses it.
 *
 * Owner, 2026-12-13: «я не заметил, где в приветствии менять текст… чтоб для biznesdoktoru
 * тенантке я мог изменять на другие названия». The greeting was editable, but a second
 * organization's assistant still called itself Zeytun's in everything else. Checked here is what
 * the screen shows and sends:
 *
 *   1. the name the line says now is shown, and the greeting with it;
 *   2. typing another name changes the greeting on the screen while nobody rewrote the greeting,
 *      and leaves a greeting the organization wrote itself alone;
 *   3. «Сохранить» sends the name; the server's refusal of a name is said under the name;
 *   4. a longer name takes room from the notes, and the counter says so before the save;
 *   5. «Вернуть тексты по умолчанию» keeps whose line it is.
 *
 * Rendered through the real catalogue in all three languages, so a missing key fails here.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/link", () => ({ default: ({ children, href }: { children: unknown; href: string }) => createElement("a", { href }, children as never) }))

import { LineSpeechSettings } from "@/components/pharmacy-orders/line-speech-settings"
import ru from "../../messages/ru.json"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

const DEFAULTS = { company: "Zeytun Pharmaceuticals", greeting: "Zeytun Pharmaceuticals, satış şöbəsi, salam!", closing: "Sağ olun!",
  greetingFor: "{company}, satış şöbəsi, salam!" }
const OPENINGS = { unknown: "{greeting} Hansı aptekdən zəng edirsiniz?", known: "{greeting} Nömrəniz «92 Yasamal» kimi qeydə alınıb.",
  shared: "{greeting} Hansından zəng edirsiniz?" }
const answer = (speech: Record<string, string>, canEdit = true) => ({ data: { speech, defaults: DEFAULTS, openings: OPENINGS, notesMax: 900,
  companyCost: { uses: 5, free: 6 }, canEdit } })
const stored = (over: Record<string, string> = {}) => ({ company: DEFAULTS.company, greeting: DEFAULTS.greeting, closing: DEFAULTS.closing,
  manner: "", knowledge: "", rules: "", ...over })

describe("the company name on the line's speech page", () => {
  let container: HTMLDivElement, root: Root
  let fetchMock: ReturnType<typeof vi.fn>
  let sent: Array<Record<string, string>>
  let refusal: { error: string; field?: string } | null

  const mount = async (speech = stored(), messages: Record<string, unknown> = ru, locale = "ru") => {
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "PUT") return new Response(JSON.stringify(answer(speech)), { status: 200 })
      const body = JSON.parse(String(init.body)) as Record<string, string>
      sent.push(body)
      if (refusal) return new Response(JSON.stringify(refusal), { status: 400 })
      return new Response(JSON.stringify({ data: { speech: body } }), { status: 200 })
    })
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale, messages, onError: (error: Error) => { throw error },
        children: createElement(LineSpeechSettings) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
  }
  const inputs = () => [...container.querySelectorAll("input")] as HTMLInputElement[]
  const company = () => container.querySelector('[data-testid="line-speech-company"]') as HTMLInputElement
  const greeting = () => inputs()[1]
  const type = async (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
      element.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  const button = (label: string) => [...container.querySelectorAll("button")].find(item => item.textContent?.trim() === label) as HTMLButtonElement
  const press = async (label: string) => { await act(async () => { button(label).click() }); await act(async () => { await Promise.resolve(); await Promise.resolve() }) }

  beforeEach(() => {
    sent = []; refusal = null
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  })
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

  // Owner, 2026-12-14: «где менять приветствие… главное чтоб оно работало при каждом изменении».
  it("shows the whole first phrase while the greeting is being typed", async () => {
    await mount()
    const heard = () => [...container.querySelectorAll('[data-testid="line-speech-openings"] dd')].map(item => item.textContent)
    expect(heard()[0]).toBe(`«${DEFAULTS.greeting} Hansı aptekdən zəng edirsiniz?»`)
    await type(greeting(), "Salam, $& buyurun!")
    expect(heard()).toEqual(["«Salam, $& buyurun! Hansı aptekdən zəng edirsiniz?»", "«Salam, $& buyurun! Nömrəniz «92 Yasamal» kimi qeydə alınıb.»",
      "«Salam, $& buyurun! Hansından zəng edirsiniz?»"])
    // Emptied, it is the default greeting of the company named on the page.
    await type(company(), "Avromed")
    await type(greeting(), "")
    expect(heard()[0]).toBe("«Avromed, satış şöbəsi, salam! Hansı aptekdən zəng edirsiniz?»")
  })

  it("shows whose line it is, and lets the greeting follow a new name until the greeting is the organization's own", async () => {
    await mount()
    expect(container.textContent).toContain("Название компании")
    expect(company().value).toBe("Zeytun Pharmaceuticals")
    expect(greeting().value).toBe(DEFAULTS.greeting)
    await type(company(), "Avromed")
    expect(greeting().value).toBe("Avromed, satış şöbəsi, salam!")
    await press("Сохранить")
    expect(sent).toEqual([stored({ company: "Avromed", greeting: "Avromed, satış şöbəsi, salam!" })])
    expect(container.textContent).toContain(ru.pharmacyPhoneOrders.speechSaved)
    // A greeting somebody wrote stays as written when the name changes again.
    await type(greeting(), "Avromed sifariş xətti, buyurun!")
    await type(company(), "Avromed Pharma")
    expect(greeting().value).toBe("Avromed sifariş xətti, buyurun!")
  })

  it("says a refused name under the name, and what a long name costs the notes before the save", async () => {
    await mount(stored({ knowledge: "k".repeat(880) }))
    expect(container.textContent).toContain(ru.pharmacyPhoneOrders.speechBudget.replace("{left}", "20").replace("{max}", "900"))
    // 23 characters where the rules have room for 6, in five places: 85 characters fewer for the notes.
    await type(company(), "Avromed Pharmaceuticals")
    expect(container.textContent).toContain(ru.pharmacyPhoneOrders.speechBudget.replace("{left}", "0").replace("{max}", "815"))
    expect(button("Сохранить").disabled).toBe(true)
    await type(company(), "A")
    refusal = { error: "invalid", field: "company" }
    await press("Сохранить")
    expect(sent).toHaveLength(1)
    expect(container.textContent).toContain(ru.pharmacyPhoneOrders.speechInvalidCompany)
  })

  it("puts the texts back to the code's and keeps the name", async () => {
    await mount(stored({ company: "Avromed", greeting: "Avromed sifariş xətti, buyurun!", knowledge: "Çatdırılma pulsuzdur." }))
    await press(ru.pharmacyPhoneOrders.speechReset)
    expect(company().value).toBe("Avromed")
    expect(greeting().value).toBe("Avromed, satış şöbəsi, salam!")
    expect((container.querySelector("textarea") as HTMLTextAreaElement).value).toBe("")
  })

  it("has the words in every language, and shows a reader the name without letting them change it", async () => {
    for (const [locale, messages] of [["az", az], ["en", en]] as const) {
      await mount(stored({ company: "Avromed" }), messages, locale)
      expect(container.textContent).toContain(messages.pharmacyPhoneOrders.speechCompany)
      expect(container.textContent).toContain(messages.pharmacyPhoneOrders.speechCompanyHint)
      act(() => root.unmount())
      root = createRoot(container)
    }
    fetchMock = vi.fn(async () => new Response(JSON.stringify(answer(stored({ company: "Avromed" }), false)), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru,
        children: createElement(LineSpeechSettings) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(company().value).toBe("Avromed")
    expect(company().disabled).toBe(true)
    expect(button("Сохранить")).toBeUndefined()
  })
})
