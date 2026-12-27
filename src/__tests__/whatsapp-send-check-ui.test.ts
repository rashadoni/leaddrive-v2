// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import { WhatsAppSendCheck } from "@/components/campaigns/whatsapp-send-check"
import { WhatsAppCampaignPace } from "@/components/campaigns/whatsapp-campaign-pace"

/** The window before a WhatsApp campaign goes, and the card of a stopped one: real React, the real Azerbaijani words. */
let container: HTMLDivElement
let root: Root
let sent: { url: string; body: unknown }[] = []
let check: Record<string, unknown>
let onSent: string[] = []

const show = async (element: ReturnType<typeof createElement>) => {
  await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" } as never, element)) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const open = () => show(createElement(WhatsAppSendCheck, { campaignId: "c1", onClose: () => {}, onSent: (message: string) => onSent.push(message) }))
const words = () => document.body.textContent ?? ""
const button = (text: string) => [...document.querySelectorAll("button")].find((one) => one.textContent?.trim() === text) as HTMLButtonElement | undefined
const press = async (element: HTMLElement) => { await act(async () => { element.click(); await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const radios = () => [...document.querySelectorAll<HTMLInputElement>("input[type=radio]")]
const type = async (value: string) => act(async () => {
  const field = document.querySelector<HTMLInputElement>("input[inputmode=numeric]")!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value)
  field.dispatchEvent(new Event("input", { bubbles: true }))
})

beforeEach(() => {
  sent = []; onSent = []
  check = { people: 1000, neverWrote: 300, health: { quality: "GREEN", limit: 250 }, usedToday: 0, suggestedPerDay: 200 }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/whatsapp-check")) return new Response(JSON.stringify({ success: true, data: check }))
    sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    return new Response(JSON.stringify({ success: true, data: { queued: 1000, perDay: 200, days: 5 } }), { status: 202 })
  }))
  vi.stubGlobal("confirm", () => true)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div"); document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("the check before a WhatsApp send", () => {
  it("offers portions when the list is over the limit, and waits for the word about consent", async () => {
    await open()
    expect(words()).toContain("1000 nəfər mesaj alacaq")
    expect(words()).toContain("5 günə bitəcək")
    expect(radios().map((one) => [one.checked, one.disabled])).toEqual([[true, false], [false, true]])
    expect(button("Göndər")!.disabled).toBe(true)
    await press(document.querySelector<HTMLInputElement>("input[type=checkbox]")!)
    expect(button("Göndər")!.disabled).toBe(false)
    await type("251")
    expect(button("Göndər")!.disabled).toBe(true)
    await type("200")
    await press(button("Göndər")!)
    expect(sent).toEqual([{ url: "/api/v1/campaigns/c1/send", body: { perDay: 200, consent: true } }])
    expect(onSent[0]).toContain("gündə 200 nəfər")
  })
  it("a small list of people who wrote goes at once", async () => {
    check = { people: 40, neverWrote: 0, health: { quality: "GREEN", limit: 250 }, usedToday: 0, suggestedPerDay: 200 }
    await open()
    expect(document.querySelector("input[type=checkbox]")).toBeNull()
    await press(button("Göndər")!)
    expect(sent[0].body).toEqual({ perDay: null, consent: false })
  })
  it("a low number cannot send", async () => {
    check = { ...check, health: { quality: "RED", limit: 250 } }
    await open()
    expect(document.querySelector("[data-testid=wa-check-quality]")!.getAttribute("data-state")).toBe("bad")
    expect(button("Göndər")).toBeUndefined()
  })
})

describe("a stopped campaign", () => {
  it("says why, how many wait, and goes on when asked", async () => {
    let changed = 0
    await show(createElement(WhatsAppCampaignPace, { campaignId: "c1", status: "paused", pace: { perDay: 200, reason: "quality_dropped", nextAt: null }, waiting: 600, onChanged: () => { changed++ } }))
    expect(words()).toContain("Meta nömrənin keyfiyyətini aşağı saldı")
    expect(words()).toContain("600 nəfər gözləyir")
    await press(button("Davam etdir")!)
    expect(sent[0].url).toBe("/api/v1/campaigns/c1/whatsapp-resume")
    expect(changed).toBe(1)
  })
})
