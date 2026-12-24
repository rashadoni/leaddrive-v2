// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

import { LeadForm } from "@/components/lead-form"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

/**
 * The new-lead window in the reader's words (found while filming the lead lesson, 2026-12-24; owner: «Да, исправь»). It was
 * written for one client: the hint under the pipeline named that client's pipelines («Memarlar, Ustalar, SMM») to every
 * company, and the priority, the sources, the brand, the category and the status stood in English on every screen.
 */
const MESSAGES = { az, ru, en } as const
type Locale = keyof typeof MESSAGES
type Pipeline = { id: string; name: string; isDefault: boolean; isActive: boolean }

const pipeline = (id: string, name: string, more: Partial<Pipeline> = {}): Pipeline => ({ id, name, isDefault: false, isActive: true, ...more })

let pipelines: Pipeline[] = []
let container: HTMLDivElement
let root: Root

const open = async (locale: Locale, initialData?: ComponentProps<typeof LeadForm>["initialData"]) => {
  await act(async () => {
    root.render(createElement(
      NextIntlClientProvider,
      { locale, messages: MESSAGES[locale] as never, timeZone: "Asia/Baku" } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(LeadForm, { open: true, onOpenChange: vi.fn(), onSaved: vi.fn(), initialData, orgId: "org-1" }),
    ))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const hint = () => document.querySelector('[data-testid="lead-form-pipeline-hint"]')?.textContent ?? null
const optionsOf = (value: string) => {
  const select = Array.from(document.querySelectorAll("select")).find((s) => Array.from(s.options).some((o) => o.value === value))
  return Object.fromEntries(Array.from(select!.options).filter((o) => o.value).map((o) => [o.value, o.textContent]))
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  pipelines = [pipeline("p1", "Kurslar", { isDefault: true })]
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const data = String(input).startsWith("/api/v1/pipelines") ? pipelines : []
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "content-type": "application/json" } })
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the new-lead window speaks to the company that opens it", () => {
  it("names the company's own pipelines, and nobody else's", async () => {
    pipelines = [pipeline("p1", "Kurslar", { isDefault: true }), pipeline("p2", "Korporativ"), pipeline("p3", "Köhnə", { isActive: false })]
    await open("ru")
    expect(hint()).toBe("По умолчанию — «Kurslar». Если нужно, выберите другую: Korporativ.")
    expect(document.body.textContent).not.toMatch(/Memarlar|Ustalar|SMM|Satış/)
  })

  it("says where the lead goes when there is one pipeline, and nothing when there is none", async () => {
    await open("az")
    expect(hint()).toBe("Lid «Kurslar» hunisinə düşəcək.")
    await act(async () => root.unmount())
    root = createRoot(container)
    pipelines = []
    await open("az")
    expect(hint()).toBeNull()
  })

  it("names three and counts the rest; the pipeline it starts on is the one the window has chosen", async () => {
    pipelines = [pipeline("p1", "Kurslar", { isDefault: true }), pipeline("p2", "Satış"), ...["A", "B", "C", "D"].map((n) => pipeline(n, n))]
    await open("az")
    expect(hint()).toBe("Standart huni: «Satış». Lazım olsa, başqasını seçin: Kurslar, A, B və daha 2.")
    expect(Array.from(document.querySelectorAll("select")).map((s) => s.value)).toContain("p2")
  })

  it("does not tell a lead that exists where new ones go", async () => {
    pipelines = [pipeline("p1", "Kurslar", { isDefault: true }), pipeline("p2", "Korporativ")]
    await open("ru", { id: "lead-1", contactName: "Rauf", pipelineId: "p2" })
    expect(hint()).toBeNull()
  })

  it.each([
    ["az", { low: "Aşağı", medium: "Orta", high: "Yüksək" }, "Soyuq zəng", "Tərəfdaş", "Kvalifikasiya edildi"],
    ["ru", { low: "Низкий", medium: "Средний", high: "Высокий" }, "Холодный звонок", "Партнёр", "Квалифицирован"],
    ["en", { low: "Low", medium: "Medium", high: "High" }, "Cold Call", "Partner", "Qualified"],
  ] as const)("says the priority, the source, the category and the status in %s", async (locale, priority, coldCall, partner, qualified) => {
    await open(locale, { id: "lead-1", contactName: "Rauf", pipelineId: "p1" })
    expect(optionsOf("medium")).toEqual(priority)
    expect(optionsOf("cold_call").cold_call).toBe(coldCall)
    expect(optionsOf("partner").partner).toBe(partner)
    expect(optionsOf("qualified").qualified).toBe(qualified)
  })

  it.each([["az", "Ad *"], ["ru", "Имя *"], ["en", "Name *"]] as const)("asks a person's name in %s, and an empty choice ends in three dots", async (locale, name) => {
    await open(locale)
    expect(document.querySelector("label")?.textContent).toBe(name)
    expect(document.body.textContent).not.toMatch(/\.{4,}/)
  })

  it.each(["az", "ru"] as const)("leaves no English word on the %s window, new or being edited", async (locale) => {
    // The same in every language: names of services, and «Status» is an Azerbaijani word too.
    const names = /LinkedIn|TikTok|Facebook|Instagram|WhatsApp|Telegram|VKontakte|SMS|VIP|Email|Status|Kurslar|Rauf/g
    const english = Object.values((en as { common: Record<string, unknown> }).common).filter((v): v is string => typeof v === "string")
    const words = new Set([...english, "Low", "Medium", "High", "Brand", "Category", "Product brand", "SMS / voice", "New", "Contacted", "Lost"].map((w) => w.trim()))
    for (const initialData of [undefined, { id: "lead-1", contactName: "Rauf", pipelineId: "p1" }]) {
      await open(locale, initialData)
      const shown = [
        ...Array.from(document.querySelectorAll("label, option, button, h2, h3, p")).map((e) => e.textContent ?? ""),
        ...Array.from(document.querySelectorAll("input, textarea")).map((e) => e.getAttribute("placeholder") ?? ""),
      ].map((text) => text.replace(names, "").trim()).filter(Boolean)
      expect(shown.filter((text) => words.has(text.replace(/[.…*]+$/, "").trim()))).toEqual([])
    }
  })
})
