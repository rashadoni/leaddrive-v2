// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { CampaignFirstSteps } from "@/components/campaigns/campaign-first-steps"
import type { FirstStepsData } from "@/lib/campaigns/first-steps"

/**
 * «Первые шаги» on «Рассылки» as the owner's mockup has it (2026-12-05, «Давай»): four steps, the one to do now is
 * the only dark button, what waits says so, what a person may not do is said rather than offered, and «Свернуть»
 * is remembered. Real React in jsdom; the server is stood in by `fetch`; keys stand in for the translated words.
 */

let container: HTMLDivElement
let root: Root
type Sent = { method: string; url: string; body: Record<string, unknown> | null }
let sent: Sent[] = []
let answers: FirstStepsData[] = []
let opened: boolean[] = []

const fresh = (patch: Partial<FirstStepsData> = {}): FirstStepsData => ({
  mail: { state: "none", domain: null, fromEmail: null },
  clients: { total: 0, withEmail: 0 },
  signature: { companyName: "Kofe Bağı", address: "" },
  sentAny: false,
  can: { mail: true, clients: true, signature: true },
  ...patch,
})
const live = { state: "live" as const, domain: "kofebagi.az", fromEmail: "salam@kofebagi.az" }

beforeEach(() => {
  sent = []
  answers = [fresh()]
  opened = []
  window.localStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method || "GET").toUpperCase()
    sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (method === "GET" && url === "/api/v1/campaigns/first-steps") {
      const data = answers.length > 1 ? answers.shift()! : answers[0]
      return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "content-type": "application/json" } })
    }
    if (method === "PUT" && url === "/api/v1/settings/invoice") {
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { "content-type": "application/json" } })
    }
    throw new Error(`unexpected ${method} ${url}`)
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

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function render(identity = "org-1:user-1") {
  await act(async () => {
    root.render(createElement(CampaignFirstSteps, { identity, onOpenChange: (open: boolean) => opened.push(open) }))
  })
  await settle()
}
const text = () => container.textContent || ""
const step = (id: string) => container.querySelector(`[data-step="${id}"]`) as HTMLElement
const control = (scope: HTMLElement, label: string) => {
  const found = Array.from(scope.querySelectorAll("button, a")).find((element) => element.textContent?.trim() === label)
  if (!found) throw new Error(`no control «${label}» in: ${scope.textContent}`)
  return found as HTMLElement
}
/** The dark buttons on the card: there is one, the step to do now. */
const darkControls = () => Array.from(container.querySelectorAll('[data-crm-button="default"]')).map((element) => element.textContent?.trim())
async function click(element: HTMLElement) {
  await act(async () => { element.click() })
  await settle()
}
async function type(selector: string, value: string) {
  const input = container.querySelector(selector) as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("«Первые шаги» on «Рассылки»", () => {
  it("a new company: four steps, the mail is the one to do, the campaign is locked with the reason in words", async () => {
    await render()
    expect(text()).toContain("headline")
    expect(container.querySelector("[data-testid=campaign-first-steps-progress]")?.textContent).toBe('progress{"done":0}')
    expect(Array.from(container.querySelectorAll("[data-step]")).map((element) => `${element.getAttribute("data-step")}:${element.getAttribute("data-state")}`))
      .toEqual(["mail:next", "clients:todo", "signature:todo", "first:locked"])
    expect(step("mail").getAttribute("aria-current")).toBe("step")
    expect(control(step("mail"), "mailCta").getAttribute("href")).toBe("/settings/smtp-settings")
    expect(control(step("clients"), "clientsCta").getAttribute("href")).toBe("/contacts?import=1")
    expect(darkControls()).toEqual(["mailCta"])
    expect(step("first").textContent).toContain("firstLocked")
    expect(() => control(step("first"), "firstCta")).toThrow()
    // The page's own «Новая рассылка» steps back while the card is open.
    expect(opened.at(-1)).toBe(true)
  })

  it("a mail waiting for its records says so, offers the records, and the clients become the step", async () => {
    answers = [fresh({ mail: { state: "pending", domain: "kofebagi.az", fromEmail: "salam@kofebagi.az" } })]
    await render()
    expect(step("mail").getAttribute("data-state")).toBe("waiting")
    expect(step("mail").querySelector("[role=status]")?.textContent).toBe('mailWaiting{"domain":"kofebagi.az"}')
    expect(control(step("mail"), "mailRecords").getAttribute("href")).toBe("/settings/smtp-settings")
    expect(darkControls()).toEqual(["clientsCta"])
  })

  it("clients without an address are named, so the step does not read as forgotten", async () => {
    answers = [fresh({ mail: live, clients: { total: 12, withEmail: 0 } })]
    await render()
    expect(step("mail").textContent).toContain('mailDone{"email":"salam@kofebagi.az"}')
    expect(step("clients").textContent).toContain('clientsNoEmail{"total":12}')
    expect(darkControls()).toEqual(["clientsCta"])
  })

  it("the signature is filled on the card and saved through the settings route", async () => {
    answers = [
      fresh({ mail: live, clients: { total: 3, withEmail: 3 } }),
      fresh({ mail: live, clients: { total: 3, withEmail: 3 }, signature: { companyName: "Kofe Bağı MMC", address: "Bakı, Nizami küç. 10" } }),
    ]
    await render()
    expect(darkControls()).toEqual(["signatureCta"])
    await click(control(step("signature"), "signatureCta"))
    expect((container.querySelector("#campaign-signature-name") as HTMLInputElement).value).toBe("Kofe Bağı")
    // Nothing to save while the address is empty.
    expect(control(step("signature"), "signatureSave").hasAttribute("disabled")).toBe(true)
    await type("#campaign-signature-name", " Kofe Bağı MMC ")
    await type("#campaign-signature-address", "Bakı, Nizami küç. 10")
    await click(control(step("signature"), "signatureSave"))
    expect(sent.filter((call) => call.method !== "GET")).toEqual([
      { method: "PUT", url: "/api/v1/settings/invoice", body: { companyName: "Kofe Bağı MMC", companyAddress: "Bakı, Nizami küç. 10" } },
    ])
    expect(step("signature").textContent).toContain("Kofe Bağı MMC · Bakı, Nizami küç. 10")
    // All three are there: the campaign is the step now.
    expect(text()).toContain("headlineReady")
    expect(container.querySelector("[data-testid=campaign-first-steps-progress]")?.textContent).toBe('progress{"done":3}')
    expect(control(step("first"), "firstCta").getAttribute("href")).toBe("/campaigns/new")
    expect(darkControls()).toEqual(["firstCta"])
  })

  it("a seller is told who does what they may not do, instead of being led into a refusal", async () => {
    answers = [fresh({ can: { mail: false, clients: true, signature: false } })]
    await render()
    expect(step("mail").textContent).toContain("adminDoes")
    expect(() => control(step("mail"), "mailCta")).toThrow()
    expect(step("signature").textContent).toContain("adminDoes")
    expect(() => control(step("signature"), "signatureCta")).toThrow()
    expect(control(step("clients"), "clientsCta").getAttribute("href")).toBe("/contacts?import=1")
  })

  it("«Свернуть» folds the card to one line, and stays folded for this person on the next visit", async () => {
    await render()
    await click(control(container, "collapse"))
    expect(container.querySelector("[data-testid=campaign-first-steps]")?.getAttribute("data-state")).toBe("collapsed")
    expect(text()).toContain('collapsedLine{"done":0}')
    expect(container.querySelector("[data-step]")).toBeNull()
    expect(opened.at(-1)).toBe(false)

    act(() => root.unmount())
    root = createRoot(container)
    await render()
    expect(container.querySelector("[data-testid=campaign-first-steps]")?.getAttribute("data-state")).toBe("collapsed")
    // Another person in the same company sees it open.
    act(() => root.unmount())
    root = createRoot(container)
    await render("org-1:user-2")
    expect(container.querySelector("[data-testid=campaign-first-steps]")?.getAttribute("data-state")).toBe("open")

    act(() => root.unmount())
    root = createRoot(container)
    await render()
    await click(control(container, "expand"))
    expect(container.querySelectorAll("[data-step]")).toHaveLength(4)
  })

  it("once a campaign has gone out, the card is not drawn", async () => {
    answers = [fresh({ sentAny: true })]
    await render()
    expect(container.querySelector("[data-testid=campaign-first-steps]")).toBeNull()
    expect(opened.at(-1)).toBe(false)
  })
})
