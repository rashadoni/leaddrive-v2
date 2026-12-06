// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const sessionUser = vi.hoisted(() => ({ current: { id: "user-aysel", organizationId: "org-1", role: "admin", modules: { marketing: true } as Record<string, boolean> } }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: sessionUser.current }, status: "authenticated" }),
}))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { CompanyMailPanel } from "@/components/settings/company-mail"

/**
 * «Почта компании» as the owner's mockup has it (2026-12-05, «Давай»): the address → three records → connected.
 * Real React in jsdom; the server is stood in by `fetch`. Keys stand in for the translated words. What is checked
 * is what a person sees in each state and what goes to the server — and that an address that can never be proven
 * is refused on the page before anything is sent.
 */

let container: HTMLDivElement
let root: Root
type Sent = { method: string; url: string; body: Record<string, unknown> | null }
let sent: Sent[] = []
let replies: Record<string, { status: number; body: unknown }>

const RECORDS = [
  { type: "TXT", name: "resend._domainkey", value: "p=MIGf", seen: "unchecked" },
  { type: "MX", name: "send", value: "feedback-smtp.eu-west-1.amazonses.com", priority: 10, seen: "unchecked" },
  { type: "TXT", name: "send", value: "v=spf1 include:amazonses.com ~all", seen: "unchecked" },
]
const pending = (records = RECORDS, extra: Record<string, unknown> = {}) => ({
  state: "records", status: "pending", domain: "kofebagi.az", fromEmail: "salam@kofebagi.az", fromName: "Kofe Bağı",
  replyTo: "salam@kofebagi.az", records, checkedAt: null, verifiedAt: null, ...extra,
})
const live = { ...pending(RECORDS.map((r) => ({ ...r, seen: "found" }))), state: "live", status: "verified", verifiedAt: "2026-12-05T10:00:00.000Z" }
const ok = (mail: unknown, available = true) => ({ status: 200, body: { success: true, data: { mail, available } } })

beforeEach(() => {
  sent = []
  sessionUser.current = { id: "user-aysel", organizationId: "org-1", role: "admin", modules: { marketing: true } }
  replies = { "GET /api/v1/settings/company-mail": ok({ state: "none" }) }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method || "GET").toUpperCase()
    sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null })
    const reply = replies[`${method} ${url}`]
    if (!reply) throw new Error(`unexpected ${method} ${url}`)
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } })
  }))
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } })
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

async function render() {
  await act(async () => {
    root.render(createElement(CompanyMailPanel, { organizationName: "Kofe Bağı" }))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

const text = () => container.textContent || ""
const button = (label: string) => {
  const found = Array.from(container.querySelectorAll("button, a")).find((element) => element.textContent?.trim() === label)
  if (!found) throw new Error(`no button «${label}» in: ${text()}`)
  return found as HTMLElement
}
async function click(element: HTMLElement) {
  await act(async () => { element.click() })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function type(selector: string, value: string) {
  const input = container.querySelector(selector) as HTMLInputElement
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const writes = () => sent.filter((call) => call.method !== "GET")

describe("«Почта компании»", () => {
  it("starts at the address, with the company's name already filled and three steps named", async () => {
    await render()
    expect(container.querySelector("[data-testid=company-mail-address]")).not.toBeNull()
    expect(container.querySelector("ol[aria-label=stepsLabel] [aria-current=step]")?.textContent).toContain("stepAddress")
    expect((container.querySelector("#company-mail-name") as HTMLInputElement).value).toBe("Kofe Bağı")
    // Nothing typed — nothing to press.
    expect(button("next").hasAttribute("disabled")).toBe(true)
    // The questions people ask stay on every step.
    expect(text()).toContain("faq.safe.q")
    expect(text()).toContain("faq.why.q")
  })

  it("a Gmail address is refused on the page and nothing is sent", async () => {
    await render()
    await type("#company-mail-address", "kofebagi@gmail.com")
    await click(button("next"))
    const refusal = container.querySelector("[data-testid=company-mail-refusal]")!
    expect(refusal.textContent).toContain('refused.freeTitle{"domain":"gmail.com"}')
    expect(refusal.textContent).toContain("refused.freeText")
    expect(writes()).toEqual([])
  })

  it("an address on the company's domain goes to the server and the three records appear", async () => {
    replies["POST /api/v1/settings/company-mail"] = ok(pending())
    await render()
    await type("#company-mail-address", " salam@kofebagi.az ")
    await click(button("next"))
    expect(writes()).toEqual([{ method: "POST", url: "/api/v1/settings/company-mail", body: { fromEmail: "salam@kofebagi.az", fromName: "Kofe Bağı" } }])
    expect(text()).toContain('recordsTitle{"domain":"kofebagi.az"}')
    const records = container.querySelectorAll("[data-testid=company-mail-record]")
    expect(records).toHaveLength(3)
    expect(records[1].textContent).toContain('colValuePriority{"priority":10}')
    expect(records[1].textContent).toContain("send")
    expect(Array.from(records).every((record) => record.textContent?.includes("recordUnchecked"))).toBe(true)
    // «Скопировать все три» puts them on the clipboard as one text for whoever keeps the domain.
    await click(button("copyAll"))
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("MX\tsend\t10 feedback-smtp.eu-west-1.amazonses.com"))
    expect(text()).toContain("copiedAll")
  })

  it("a domain another organization holds is said in words", async () => {
    replies["POST /api/v1/settings/company-mail"] = { status: 409, body: { error: "taken", code: "DOMAIN_TAKEN", domain: "kofebagi.az" } }
    await render()
    await type("#company-mail-address", "salam@kofebagi.az")
    await click(button("next"))
    expect(container.querySelector("[data-testid=company-mail-refusal]")!.textContent).toContain('refused.takenTitle{"domain":"kofebagi.az"}')
    expect(container.querySelector("[data-testid=company-mail-records]")).toBeNull()
  })

  it("«Проверить записи» names what is there and what is not yet", async () => {
    replies["GET /api/v1/settings/company-mail"] = ok(pending())
    const looked = RECORDS.map((r, i) => ({ ...r, seen: i === 1 ? "missing" : "found" }))
    replies["POST /api/v1/settings/company-mail/check"] = ok(pending(looked, { checkedAt: "2026-12-05T10:00:00.000Z" }))
    await render()
    expect(container.querySelector("ol[aria-label=stepsLabel] [aria-current=step]")?.textContent).toContain("stepRecords")
    await click(button("check"))
    expect(writes().map((call) => `${call.method} ${call.url}`)).toEqual(["POST /api/v1/settings/company-mail/check"])
    expect(text()).toContain('someFoundTitle{"found":2,"total":3}')
    expect(text()).toContain('"missing":"MX send"')
    const pills = Array.from(container.querySelectorAll("[data-testid=company-mail-record]")).map((record) => record.textContent)
    expect(pills[0]).toContain("recordFound")
    expect(pills[1]).toContain("recordMissing")
    // The second look reads «again».
    expect(() => button("checkAgain")).not.toThrow()
  })

  it("a connected mail says where letters leave from, saves the reply address, and is turned off only when confirmed", async () => {
    replies["GET /api/v1/settings/company-mail"] = ok(live)
    replies["PATCH /api/v1/settings/company-mail"] = ok({ ...live, replyTo: "menecer@kofebagi.az" })
    replies["DELETE /api/v1/settings/company-mail"] = ok({ state: "none" })
    await render()
    expect(container.querySelector("[data-testid=company-mail-live]")).not.toBeNull()
    expect(text()).toContain('liveText{"email":"salam@kofebagi.az","name":"Kofe Bağı"}')
    expect(button("createCampaign").getAttribute("href")).toBe("/campaigns/new")

    await type("#company-mail-reply", "menecer@kofebagi.az")
    await click(button("save"))
    expect(writes()).toEqual([{ method: "PATCH", url: "/api/v1/settings/company-mail", body: { replyTo: "menecer@kofebagi.az" } }])
    expect(text()).toContain('replySaved{"email":"menecer@kofebagi.az"}')

    await click(button("turnOff"))
    expect(writes()).toHaveLength(1)
    expect(text()).toContain("turnOffAsk")
    await click(button("confirmOff"))
    expect(writes().map((call) => call.method)).toEqual(["PATCH", "DELETE"])
    expect(container.querySelector("[data-testid=company-mail-address]")).not.toBeNull()
  })

  it("without the marketing module there is no «Создать рассылку» to lead into a refusal", async () => {
    sessionUser.current = { ...sessionUser.current, modules: { marketing: false } }
    replies["GET /api/v1/settings/company-mail"] = ok(live)
    await render()
    expect(() => button("createCampaign")).toThrow()
    expect(() => button("sendTest")).not.toThrow()
  })

  it("a host without the mail service says so instead of letting a person try", async () => {
    replies["GET /api/v1/settings/company-mail"] = ok({ state: "none" }, false)
    await render()
    expect(text()).toContain("notAvailable")
    await type("#company-mail-address", "salam@kofebagi.az")
    expect(button("next").hasAttribute("disabled")).toBe(true)
  })

  it("a page that could not be read says so", async () => {
    replies["GET /api/v1/settings/company-mail"] = { status: 500, body: { error: "boom" } }
    await render()
    expect(text()).toContain("loadFailed")
  })
})
