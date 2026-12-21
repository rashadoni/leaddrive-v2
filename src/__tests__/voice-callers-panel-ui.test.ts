// @vitest-environment jsdom

/**
 * «Телефоны на чужом номере» on a tenant's card, as the operator uses it (owner, 2026-12-13: a demo
 * organization that answers a chosen phone on another client's number). Checked is what the card shows
 * and sends: whose number the phones are listed on, a refusal in words, removal, and that the card is
 * not there at all while no other client holds a number. Rendered through the real catalogue in all
 * three languages, so a missing key fails here.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { VoiceCallersPanel } from "@/components/admin/voice-callers-panel"
import ru from "../../messages/ru.json"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

const LINE = { e164: "+994125553065", holder: "Zeytun Pharma" }
const ROW = { id: "caller-1", callerE164: "+994552223344", lineE164: LINE.e164, label: "Demo" }
type Data = { callers: Array<typeof ROW>; lines: Array<typeof LINE> }

describe("phones on another client's number", () => {
  let container: HTMLDivElement, root: Root
  let data: Data, refusal: { status: number; body: unknown } | null
  let sent: Array<{ method: string; url: string; body: unknown }>

  const settle = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve() })
  const mount = async (messages: Record<string, unknown> = ru, locale = "ru") => {
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale, messages, onError: (error: Error) => { throw error },
        children: createElement(VoiceCallersPanel, { tenantId: "org-demo" }) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }
  const type = (label: string, value: string) => act(async () => {
    const input = container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  const press = async (label: string) => {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === label) as HTMLButtonElement
    await act(async () => { button.click() })
    await settle()
  }

  beforeEach(() => {
    data = { callers: [], lines: [LINE] }; refusal = null; sent = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method) {
        sent.push({ method: init.method, url, body: init.body ? JSON.parse(String(init.body)) : null })
        if (refusal) return new Response(JSON.stringify(refusal.body), { status: refusal.status })
        data = { ...data, callers: init.method === "POST" ? [ROW] : [] }
      }
      return new Response(JSON.stringify({ data }), { status: 200 })
    }))
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  })
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

  it("adds a phone to the only shared number, says whose number it is, and takes it off again", async () => {
    await mount()
    expect(container.textContent).toContain(ru.voiceLineNumbers.callersNone)
    // One shared number: nothing to choose.
    expect(container.querySelector("select")).toBeNull()
    await type(ru.voiceLineNumbers.callersPhone, "055 222 33 44")
    await type(ru.voiceLineNumbers.label, "Demo")
    await press(ru.voiceLineNumbers.add)
    expect(sent[0]).toEqual({ method: "POST", url: "/api/v1/admin/tenants/org-demo/voice-callers",
      body: { phone: "055 222 33 44", line: LINE.e164, label: "Demo" } })
    expect(container.textContent).toContain(ROW.callerE164)
    expect(container.textContent).toContain("на номер +994125553065 (Zeytun Pharma)")
    await press(ru.voiceLineNumbers.remove)
    expect(sent[1]).toMatchObject({ method: "DELETE", url: "/api/v1/admin/tenants/org-demo/voice-callers?callerId=caller-1" })
    expect(container.textContent).toContain(ru.voiceLineNumbers.callersNone)
  })

  it("says a refusal in words and keeps the typed phone", async () => {
    await mount()
    for (const [body, words] of [[{ error: "caller_taken", holder: "Clinic" }, "Звонки с этого телефона уже принимает «Clinic»."],
      [{ error: "no_channel" }, ru.voiceLineNumbers.callersNoChannel], [{ error: "invalid_number" }, ru.voiceLineNumbers.invalid],
      [{ error: "invalid_line" }, ru.voiceLineNumbers.generic]] as const) {
      refusal = { status: 400, body }
      await type(ru.voiceLineNumbers.callersPhone, "055 222 33 44")
      await press(ru.voiceLineNumbers.add)
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(words)
      expect((container.querySelector(`input[aria-label="${ru.voiceLineNumbers.callersPhone}"]`) as HTMLInputElement).value).toBe("055 222 33 44")
    }
  })

  it("offers the choice only among several numbers, and is not drawn where there is none", async () => {
    data = { callers: [], lines: [LINE, { e164: "+994125550000", holder: "Clinic" }] }
    await mount()
    expect([...container.querySelectorAll("option")].map((option) => option.textContent)).toEqual(["+994125553065 · Zeytun Pharma", "+994125550000 · Clinic"])
    act(() => root.unmount()); root = createRoot(container)
    data = { callers: [], lines: [] }
    await mount()
    expect(container.textContent).toBe("")
  })

  it("has its words in every language", async () => {
    for (const [locale, messages] of [["az", az], ["en", en]] as const) {
      data = { callers: [ROW], lines: [LINE] }
      await mount(messages, locale)
      expect(container.textContent).toContain(messages.voiceLineNumbers.callersTitle)
      expect(container.textContent).toContain(messages.voiceLineNumbers.callersHint)
      act(() => root.unmount()); root = createRoot(container)
    }
  })
})
