// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

import { LeadConvertDialog } from "@/components/lead-convert-dialog"
import ru from "../../messages/ru.json"

/**
 * The convert window's pipeline (owner 2026-12-24: «Да, исправь»). A lead from Instagram or WhatsApp was told «goes to the
 * SMM pipeline» and could not be given another one in every company — also in those that have no such pipeline, where the
 * server takes the one chosen here. Locked and said only where the company keeps an active «SMM».
 */
const stages = [
  { name: "LEAD", displayName: "Lead", probability: 10, isWon: false, isLost: false, sortOrder: 0 },
  { name: "QUALIFIED", displayName: "Qualified", probability: 25, isWon: false, isLost: false, sortOrder: 1 },
]
const pipeline = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, isDefault: false, isActive: true, stages, ...more })
const COURSES = pipeline("p-courses", "Kurslar", { isDefault: true })
const CORPORATE = pipeline("p-corp", "Korporativ")
const SMM = pipeline("p-smm", "SMM")

const TO_SMM = ru.forms.omnichannelDealPipelineHelp
const CHOOSE = ru.forms.dealCategoryPipelineHelp

let pipelines: unknown[] = []
let sent: Record<string, unknown> | null = null
let container: HTMLDivElement
let root: Root

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const select = () => document.querySelector<HTMLSelectElement>("#pipelineId")!
const hint = () => document.querySelector('[data-testid="convert-pipeline-hint"]')?.textContent

const open = async (lead: Record<string, unknown>) => {
  await act(async () => {
    root.render(createElement(
      NextIntlClientProvider,
      { locale: "ru", messages: ru as never, timeZone: "Asia/Baku" } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(LeadConvertDialog, { open: true, onOpenChange: vi.fn(), onConverted: vi.fn(), orgId: "org-1", lead: { id: "lead-1", contactName: "Rauf", ...lead } }),
    ))
  })
  await tick()
}
const convert = async () => {
  await act(async () => { document.querySelector<HTMLButtonElement>("button[type=submit]")!.click() })
  await tick()
  return sent
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent = null
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/convert")) sent = JSON.parse(String(init?.body))
    const data = url.startsWith("/api/v1/pipelines") ? pipelines : url.endsWith("/convert") ? { deal: { id: "deal-1" } } : { companies: [] }
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "content-type": "application/json" } })
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the convert window's pipeline", () => {
  it.each(["instagram", "whatsapp"])("a company without «SMM» chooses the pipeline of a lead from %s itself", async (source) => {
    pipelines = [COURSES, CORPORATE]
    await open({ source })
    expect(select().disabled).toBe(false)
    expect(select().value).toBe("p-courses")
    expect(hint()).toBe(CHOOSE)

    await act(async () => {
      select().value = "p-corp"
      select().dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(await convert()).toMatchObject({ pipelineId: "p-corp" })
  })

  it("starts such a lead on the pipeline it already stands in, not on the company's default", async () => {
    pipelines = [COURSES, CORPORATE]
    await open({ source: "instagram", pipelineId: "p-corp" })
    expect(select().value).toBe("p-corp")
  })

  it("a company with «SMM» sees its channel leads go there, and says so", async () => {
    pipelines = [COURSES, CORPORATE, SMM]
    await open({ source: "instagram", pipelineId: "p-corp" })
    expect(select().disabled).toBe(true)
    expect(select().value).toBe("p-smm")
    expect(hint()).toBe(TO_SMM)
    expect(await convert()).toMatchObject({ pipelineId: "p-smm" })
  })

  it("a switched-off «SMM» is no pipeline: the server refuses it, so it is neither chosen nor offered", async () => {
    pipelines = [COURSES, { ...SMM, isActive: false }]
    await open({ source: "instagram" })
    expect(select().disabled).toBe(false)
    expect(Array.from(select().options).map((o) => o.value)).toEqual(["", "p-courses"])
    expect(hint()).toBe(CHOOSE)
    expect(await convert()).toMatchObject({ pipelineId: "p-courses" })
  })

  it("a lead that did not come from a channel is not sent to «SMM»", async () => {
    pipelines = [COURSES, SMM]
    await open({ source: "website" })
    expect(select().disabled).toBe(false)
    expect(select().value).toBe("p-courses")
    expect(hint()).toBe(CHOOSE)
  })
})
