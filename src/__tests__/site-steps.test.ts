// @vitest-environment jsdom
// From the marketing site to a sale (src/lib/site-steps): what the public address takes, what the steps say, and the
// owner's card with the real words of the three languages. The counting itself, on a real Postgres, is a case of
// trial-signup-postgres.test.ts.
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const state = vi.hoisted(() => ({ locale: "az" as "az" | "ru" | "en", counted: [] as unknown[], down: false }))
vi.mock("next-intl", async (original) => {
  const actual = await original<typeof import("next-intl")>()
  const all = {
    az: (await import("../../messages/az.json")).default,
    ru: (await import("../../messages/ru.json")).default,
    en: (await import("../../messages/en.json")).default,
  }
  return { ...actual, useTranslations: (namespace: string) => actual.createTranslator({ locale: state.locale, messages: all[state.locale] as never, namespace: namespace as never }) }
})
vi.mock("@/lib/site-steps/store", () => ({
  countSiteStep: vi.fn(async (seen: unknown) => {
    if (state.down) throw new Error("the database is down")
    state.counted.push(seen)
  }),
}))

import { POST } from "@/app/api/v1/public/site-step/route"
import { SiteStepsCard } from "@/app/admin/tenants/site-steps-card"
import { SITE_STEP_URI, readSiteStep, siteFunnel } from "@/lib/site-steps/steps"

const SEEN = { page: "home", step: "open", source: "instagram" }
const send = (body: string, origin: string | null) =>
  POST(new NextRequest(`http://localhost${SITE_STEP_URI}`, { method: "POST", body, headers: origin ? { origin } : {} }))

beforeEach(() => { state.counted = []; state.down = false; state.locale = "az" })

describe("the public address of the counter", () => {
  it("counts what our own site says, and answers the same to everybody", async () => {
    expect((await send(JSON.stringify({ ...SEEN, email: "a@b.test" }), "https://leaddrivecrm.org")).status).toBe(204)
    expect(state.counted).toEqual([SEEN])
    expect((await send(JSON.stringify(SEEN), "https://elsewhere.test")).status).toBe(204)
    expect((await send(JSON.stringify(SEEN), null)).status).toBe(204)
    expect((await send("not json", "https://leaddrivecrm.org")).status).toBe(204)
    expect(state.counted).toHaveLength(1)
  })
  it("a database that is down costs a count, not an error on the visitor's page", async () => {
    state.down = true
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    expect((await send(JSON.stringify(SEEN), "https://leaddrivecrm.org")).status).toBe(204)
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
  })
  it("takes only the words it knows", () => {
    expect(readSiteStep(JSON.stringify({ ...SEEN, page: "<b>" }))).toBeNull()
    expect(readSiteStep(JSON.stringify({ ...SEEN, step: "paid" }))).toBeNull()
    expect(readSiteStep("null")).toBeNull()
    expect(readSiteStep(JSON.stringify({ ...SEEN, more: "x".repeat(300) }))).toBeNull()
  })
})

describe("the steps", () => {
  it("names the step that keeps the smallest share, and only when there is enough to judge by", () => {
    const funnel = siteFunnel(7, { open: 400, press: 60, asked: 20, allowed: 9, started: 9, paid: 0 }, { google: 100, instagram: 300 })
    expect(funnel.worst).toBe("press")
    expect(funnel.steps.map((row) => row.percent)).toEqual([null, 15, 33, 45, 100, 0])
    expect(funnel.sources).toEqual([{ source: "instagram", count: 300 }, { source: "google", count: 100 }])
  })
  it("says no share where requests came past the site", () => {
    const funnel = siteFunnel(7, { open: 0, press: 0, asked: 3, allowed: 1, started: 1, paid: 0 }, {})
    expect(funnel.steps[2].percent).toBeNull()
    expect(funnel.worst).toBeNull()
  })
})

describe("the owner's card", () => {
  let box: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    box = document.body.appendChild(document.createElement("div"))
    root = createRoot(box)
  })
  afterEach(() => { act(() => root.unmount()); box.remove() })
  const counts = { open: 400, press: 60, asked: 20, allowed: 9, started: 9, paid: 1 }
  const show = (funnels: Parameters<typeof SiteStepsCard>[0]["funnels"]) => act(() => root.render(createElement(SiteStepsCard, { funnels })))

  it.each([["az", "Ən böyük itki: «Sayt açıldı» → «Düyməyə basıldı»"], ["ru", "Больше всего теряем здесь: «Открыли сайт» → «Нажали кнопку»"], ["en", "The biggest loss: “Opened the site” → “Pressed the button”"]] as const)("says where people stop, in %s", (locale, said) => {
    state.locale = locale
    show([siteFunnel(7, counts, { tiktok: 400 }), siteFunnel(30, { ...counts, open: 900 }, {})])
    expect(box.querySelector('[data-testid="site-steps-worst"]')!.textContent).toBe(said)
    expect(box.textContent).toContain("TikTok 400")
    act(() => (box.querySelectorAll("button")[1] as HTMLButtonElement).click())
    expect(box.querySelector('[data-testid="site-step-open"]')!.textContent).toContain("900")
    expect(box.textContent).not.toContain("admin.siteSteps")
  })
  it("before the first count it says so, not a row of zeros", () => {
    show([siteFunnel(7, { open: 0, press: 0, asked: 0, allowed: 0, started: 0, paid: 0 }, {})])
    expect(box.textContent).toContain("Hələ heç nə sayılmayıb")
    expect(box.querySelector("ol")).toBeNull()
  })
})
