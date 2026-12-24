// @vitest-environment jsdom
/** The deal's own history says what the system wrote about it in the reader's language (components/deals/activity-timeline.tsx). */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import { ActivityTimeline } from "@/components/deals/activity-timeline"
import { dealChange } from "@/lib/deals/deal-change"

declare global { var IS_REACT_ACT_ENVIRONMENT: boolean | undefined }

const row = (id: string, subject: string, description?: string) => ({ id, type: "note", subject, description, createdAt: "2026-12-24T10:00:00.000Z" })
let root: Root | null = null
const texts = () => [...document.querySelectorAll("p")].map((one) => one.textContent)
const show = async (locale: "az" | "ru") => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: { activities: [
    row("a", "Stage: PROPOSAL → NEGOTIATION", "Deal \"X\" moved to NEGOTIATION"), row("b", "Stage: NEGOTIATION → custom_1"), row("c", "Value: 900 → 1,200"), row("d", "Assigned to changed"), row("e", "Müştəri razıdır", "Sabah imzalayır"),
  ] } }))))
  const box = document.body.appendChild(document.createElement("div"))
  root = createRoot(box)
  await act(async () => root!.render(createElement(NextIntlClientProvider, { locale, messages: { az, ru }[locale], timeZone: "Asia/Baku" } as never, createElement(ActivityTimeline, { dealId: "d", stageLabels: { NEGOTIATION: "Razılaşma", custom_1: "Hüquqşünasda" } }))))
  await vi.waitFor(() => expect(texts()).toContain("Müştəri razıdır"))
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe("a deal's own rows in its history", () => {
  afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals() })

  it("are in the reader's words, the stage as this pipeline calls it", async () => {
    await show("az")
    for (const text of ["Sövdələşmənin mərhələsi: Razılaşma", "Sövdələşmənin mərhələsi: Hüquqşünasda", "Sövdələşmənin məsul şəxsi dəyişdi"]) expect(texts(), text).toContain(text)
    expect(document.body.textContent).toMatch(/məbləği dəyişdi: 1.200/)
    expect(document.body.textContent).not.toMatch(/Stage:|Value:|moved to|Assigned to/)
    // A person's note keeps its text.
    expect(texts()).toContain("Sabah imzalayır")
  })

  it("in Russian too", async () => {
    await show("ru")
    expect(texts()).toContain("Сменился ответственный за сделку")
  })

  it("only what the system writes is read as a change", () => {
    expect(dealChange({ type: "note", relatedType: "deal", subject: "Value: çox → az" })).toBeNull()
    expect(dealChange({ type: "note", relatedType: "contact", subject: "Stage: A → B" })).toBeNull()
    expect(dealChange({ type: "call", relatedType: "deal", subject: "Stage: A → B" })).toBeNull()
  })
})
