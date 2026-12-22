// @vitest-environment jsdom
// «Помощник настройки» on the screen (owner 2026-12-21: «мастер шагов только при желании»; mock
// `docs/mockups/menu-setup-davinci`). The invitation is an offer on one screen — «later» leaves a line, «do not show»
// leaves nothing; the page walks the steps, each saving through «Настройки → Счета», and any step can be put off.
// What the routes answer is api-settings-setup-helper.test.ts; here the server is a stand-in that keeps what is saved.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { setupStepDone, setupPreferenceKey, type SetupFacts, type SetupHome, type SetupStepId } from "@/lib/setup-helper"

const state = vi.hoisted(() => ({ role: "admin", locale: "az" as "az" | "ru" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const all = { az: (await import("../../messages/az.json")).default, ru: (await import("../../messages/ru.json")).default }
  return {
    ...actual,
    useLocale: () => state.locale,
    useTranslations: (namespace: string) => actual.createTranslator({ locale: state.locale, messages: all[state.locale] as never, namespace: namespace as never }),
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest, onClick: (event: MouseEvent) => { event.preventDefault(); (rest as { onClick?: (e: MouseEvent) => void }).onClick?.(event) } }, children),
}))
const toasts = vi.hoisted(() => ({ said: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => toasts.said.push(text), error: (text: string) => toasts.said.push(text) } }))

import { SetupHelperInvite } from "@/components/setup-helper/setup-helper-invite"
import { SetupHelperPage } from "@/components/setup-helper/setup-helper-page"

const GOOD_ACCOUNT = "AZ98NUMU00000000001234567890"
const EMPTY = (): SetupFacts => ({
  company: { name: "", voen: "", address: "", director: "" },
  tax: { regime: null, rate: null },
  bank: { bankName: "", account: "", others: 0 },
  channels: { whatsapp: 0, mail: "none", mailDomain: null },
})
/** The stand-in server: the organization's steps and what its settings hold. */
let server: { available: boolean; home: SetupHome; ids: SetupStepId[]; facts: SetupFacts }
let sent: Array<{ method: string; url: string; body: unknown }> = []
let register: () => Response
let failSave = false
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  state.role = "admin"
  state.locale = "az"
  server = { available: true, home: "finance", ids: ["company", "tax", "bank", "channels"], facts: EMPTY() }
  sent = []
  failSave = false
  toasts.said = []
  register = () => json({ data: { voen: "1234567890", name: "«Nümunə Ticarət» MMC", address: "Bakı ş., Nizami küç. 10", director: "Əli Məmmədov", active: true, vatPayer: true } })
  window.localStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (method !== "GET") sent.push({ method, url, body })
    if (url === "/api/v1/settings/setup-helper") {
      return json({ data: server.available ? { available: true, home: server.home, steps: server.ids.map((id) => ({ id, done: setupStepDone(id, server.facts) })), facts: server.facts } : { available: false } })
    }
    if (url.endsWith("/taxpayer")) return register()
    if (url === "/api/v1/settings/invoice" && method === "PUT") {
      if (failSave) return json({ error: "x" }, 500)
      const f = server.facts
      if (body.companyName !== undefined) f.company = { name: body.companyName, voen: body.companyVoen, address: body.companyAddress ?? f.company.address, director: body.signerName ?? f.company.director }
      if (body.taxRegime !== undefined) f.tax = { regime: body.taxRegime, rate: body.defaultTaxRate }
      if (body.bankAccount !== undefined) f.bank = { ...f.bank, bankName: body.bankName, account: body.bankAccount }
      return json({ success: true, data: {} })
    }
    throw new Error(`unexpected request ${method} ${url}`)
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
async function show(node: ReactNode) {
  await act(async () => { root.render(node) })
  await settle()
}
const by = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const click = async (testId: string) => { await act(async () => { by(testId)!.click() }); await settle() }
async function type(id: string, value: string) {
  const element = document.getElementById(id) as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const stored = () => JSON.parse(window.localStorage.getItem(setupPreferenceKey("org-1")) ?? "null")
const current = () => by("setup-helper-current")?.getAttribute("data-step")
const invoiceSaves = () => sent.filter((one) => one.url === "/api/v1/settings/invoice").map((one) => one.body)

describe("the invitation on a module's screen", () => {
  it("offers the steps that are left, by the modules they set up — and is only an offer", async () => {
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    const invite = by("setup-helper-invite")!
    expect(invite.textContent).toContain("Maliyyə və Kanallar — 4 qısa addımda hazır")
    expect(invite.textContent).toContain("CRM bu vaxt işləyir, heç nə bağlanmır")
    expect([...by("setup-helper-track")!.querySelectorAll("li")].map((step) => step.textContent)).toEqual([
      "Şirkət məlumatları~1 dəqiqə", "Vergi rejimi~1 dəqiqə", "Bank hesabı~1 dəqiqə", "Kanallar~1 dəqiqə",
    ])
    expect(by("setup-helper-start")!.getAttribute("href")).toBe("/settings/setup-helper")
    expect(by("setup-helper-start")!.textContent).toBe("Quraşdırmağa başla")
    // where the helper is when the invitation is gone, and that one can do without it
    expect(invite.textContent).toContain("Parametrlər → Quraşdırma köməkçisi")
  })

  it("«later» leaves a narrow line, «do not show again» leaves nothing — and both are remembered", async () => {
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    await click("setup-helper-later")
    expect(by("setup-helper-invite")).toBeNull()
    expect(by("setup-helper-strip")!.textContent).toContain("Quraşdırma köməkçisi gözləyir · 0 / 4")
    expect(by("setup-helper-continue")!.getAttribute("href")).toBe("/settings/setup-helper")
    expect(stored()).toEqual({ view: "later", skipped: [] })

    await click("setup-helper-hide")
    expect(container.innerHTML).toBe("")
    expect(stored()).toEqual({ view: "hidden", skipped: [] })
    // the next visit to the screen
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    expect(container.innerHTML).toBe("")
  })

  it("counts only what is left, and goes when nothing is", async () => {
    server.facts.company = { name: "«Nümunə Ticarət» MMC", voen: "1234567890", address: "", director: "" }
    server.facts.tax = { regime: "vat", rate: 0.18 }
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    expect(by("setup-helper-invite")!.textContent).toContain("Maliyyə və Kanallar — 2 qısa addımda hazır")
    // something is already set up: the button continues, not starts
    expect(by("setup-helper-start")!.textContent).toBe("Davam et")

    server.facts.bank = { bankName: "Nümunə Bank", account: GOOD_ACCOUNT, others: 0 }
    server.facts.channels = { whatsapp: 1, mail: "none", mailDomain: null }
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    expect(container.innerHTML).toBe("")
  })

  it("stands on the company's one screen, and not at all for a company with nothing to set up", async () => {
    await show(createElement(SetupHelperInvite, { home: "contracts" }))
    expect(container.innerHTML).toBe("")
    // a company with contracts and no «Finance»: its own screen, its own name, two steps
    server.home = "contracts"
    server.ids = ["company", "bank"]
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(SetupHelperInvite, { home: "contracts", quiet: true }))
    expect(by("setup-helper-invite")!.textContent).toContain("Müqavilələr — 2 qısa addımda hazır")
    server.available = false
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    expect(container.innerHTML).toBe("")
  })

  it("is not drawn, and the server is not asked, for someone who may not change the settings", async () => {
    state.role = "manager"
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    expect(container.innerHTML).toBe("")
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("the helper's page", () => {
  it("walks the steps: the company from the tax register, the regime, the account — each saved where the settings keep it", async () => {
    await show(createElement(SetupHelperPage))
    expect(current()).toBe("company")
    expect(by("setup-helper-page")!.textContent).toContain("0 / 4")

    // the company: ten digits, then the register's card, then the person's word
    await type("setup-voen", "12345")
    await click("setup-company-find")
    expect(by("setup-company-problem")!.textContent).toBe("VÖEN 10 rəqəmdir.")
    expect(sent).toEqual([])
    await type("setup-voen", "1234567890")
    await click("setup-company-find")
    expect(by("setup-company-card")!.textContent).toContain("«Nümunə Ticarət» MMC")
    expect(by("setup-company-card")!.textContent).toContain("Vergi orqanının məlumatı")
    expect(invoiceSaves()).toEqual([])
    await click("setup-company-confirm")
    expect(invoiceSaves()).toEqual([{ companyName: "«Nümunə Ticarət» MMC", companyVoen: "1234567890", companyAddress: "Bakı ş., Nizami küç. 10", signerName: "Əli Məmmədov" }])

    // the regime: the register counted the company a payer of ƏDV, so that option is chosen — and said to be
    expect(current()).toBe("tax")
    expect(document.querySelector('[data-testid="setup-tax-option"][aria-checked="true"]')!.getAttribute("data-regime")).toBe("vat")
    expect(by("setup-tax-suggested")!.textContent).toContain("Vergi orqanına görə")
    await click("setup-tax-confirm")
    expect(invoiceSaves()[1]).toEqual({ taxRegime: "vat", defaultTaxRate: 0.18 })

    // the account: a number whose check digits do not match is said at the field, and nothing is sent
    expect(current()).toBe("bank")
    await click("setup-bank-add")
    expect(by("setup-bank-problem")!.textContent).toBe("Bankın adını yazın.")
    expect(by("setup-account-problem")!.textContent).toBe("Hesab nömrəsini yazın.")
    await type("setup-bank", "Nümunə Bank")
    await type("setup-account", "AZ00 NUMU 0000 0000 0012 3456 7890")
    await click("setup-bank-add")
    expect(by("setup-account-problem")!.textContent).toContain("yoxlama rəqəmləri uyğun gəlmir")
    expect(invoiceSaves()).toHaveLength(2)
    await type("setup-account", "az98 numu 0000 0000 0012 3456 7890")
    await click("setup-bank-add")
    expect(invoiceSaves()[2]).toEqual({ bankName: "Nümunə Bank", bankAccount: GOOD_ACCOUNT })

    // the channels are connected on their own screens: the step leads there and can be put off
    expect(current()).toBe("channels")
    expect([...document.querySelectorAll('[data-testid="setup-channel"] a')].map((link) => link.getAttribute("href"))).toEqual(["/settings/channels", "/settings/smtp-settings"])
    await click("setup-helper-skip")
    expect(stored()).toEqual({ view: "invite", skipped: ["channels"] })

    // the round is over: what was set up, what was put off, and the way back to the module
    const done = by("setup-helper-done")!
    expect(done.textContent).toContain("Hazırdır!")
    expect(done.textContent).toContain("4 addımdan 3-i quruldu, 1-i sonraya qaldı.")
    expect([...by("setup-helper-summary")!.querySelectorAll("li")].map((row) => row.textContent)).toEqual([
      "Şirkət məlumatları«Nümunə Ticarət» MMC", "Vergi rejimiMənfəət vergisi · ƏDV ödəyicisi", "Bank hesabıNümunə Bank · •••• 7890", "Kanallarkeçildi — sonra",
    ])
    expect(by("setup-helper-go")!.getAttribute("href")).toBe("/finance")
    expect(by("setup-helper-go")!.textContent).toBe("Maliyyə bölməsinə keç")
    // leaving with a step still waiting: the module's screen shows the narrow line, not the whole invitation again
    await click("setup-helper-go")
    expect(stored()).toEqual({ view: "later", skipped: ["channels"] })
    expect(toasts.said).toEqual(["Yadda saxlanıldı", "Yadda saxlanıldı", "Yadda saxlanıldı"])
  })

  it("says why the register gave no card, and the step can still be put off", async () => {
    await show(createElement(SetupHelperPage))
    await type("setup-voen", "1234567890")
    register = () => json({ code: "NOT_FOUND" }, 404)
    await click("setup-company-find")
    expect(by("setup-company-problem")!.textContent).toBe("Bu VÖEN vergi orqanında tapılmadı. Rəqəmləri yoxlayın.")
    register = () => json({ code: "REGISTRY_UNAVAILABLE" }, 502)
    await click("setup-company-find")
    expect(by("setup-company-problem")!.textContent).toContain("Vergi orqanı indi cavab vermir")
    expect(by("setup-company-card")).toBeNull()
    await click("setup-helper-skip")
    expect(current()).toBe("tax")
    expect(invoiceSaves()).toEqual([])
    // not a payer by the register's word — nothing was said, so nothing is chosen for the company
    expect(document.querySelector('[data-testid="setup-tax-option"][aria-checked="true"]')).toBeNull()
    await click("setup-tax-confirm")
    expect(by("setup-tax-problem")!.textContent).toBe("Rejimi seçin.")
    expect(invoiceSaves()).toEqual([])
  })

  it("does not overwrite who signs for the company, and keeps the step open when the save fails", async () => {
    server.facts.company = { name: "", voen: "", address: "", director: "Leyla Həsənova" }
    await show(createElement(SetupHelperPage))
    await type("setup-voen", "1234567890")
    await click("setup-company-find")
    failSave = true
    await click("setup-company-confirm")
    expect(by("setup-company-problem")!.textContent).toBe("Yadda saxlamaq alınmadı. Yenidən cəhd edin.")
    expect(current()).toBe("company")
    failSave = false
    await click("setup-company-confirm")
    expect(invoiceSaves().at(-1)).toEqual({ companyName: "«Nümunə Ticarət» MMC", companyVoen: "1234567890", companyAddress: "Bakı ş., Nizami küç. 10" })
  })

  it("opens on the first step that waits, and a step done elsewhere shows what it holds", async () => {
    server.facts.company = { name: "«Nümunə Ticarət» MMC", voen: "1234567890", address: "Bakı", director: "" }
    server.facts.tax = { regime: null, rate: 0 }
    server.facts.bank = { bankName: "", account: "", others: 2 }
    await show(createElement(SetupHelperPage))
    expect(current()).toBe("channels")
    expect(by("setup-helper-page")!.textContent).toContain("3 / 4")
    expect([...by("setup-helper-summary")!.querySelectorAll("li")].map((row) => row.textContent)).toEqual([
      "Şirkət məlumatları«Nümunə Ticarət» MMC", "Vergi rejimiƏDV-siz", "Bank hesabıMaliyyədə artıq 2 bank hesabı var.", "Kanallarhələ qurulmayıb",
    ])
    // going back to a step that is done: its own values, and the regime the rate alone says
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="setup-helper-step"][data-step="tax"]')!.click() })
    expect(document.querySelector('[data-testid="setup-tax-option"][aria-checked="true"]')!.getAttribute("data-regime")).toBe("no_vat")
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="setup-helper-step"][data-step="company"]')!.click() })
    expect(by("setup-company-card")!.textContent).toContain("İndi parametrlərdə")
  })

  it("a connected channel is read from its own screen, and the step is simply passed", async () => {
    server.ids = ["channels"]
    server.home = "channels"
    server.facts.channels = { whatsapp: 0, mail: "pending", mailDomain: "numune.az" }
    await show(createElement(SetupHelperPage))
    expect(document.querySelector('[data-channel="mail"]')!.textContent).toContain("numune.az: DNS yazıları gözlənilir")
    expect(by("setup-channels-next")).toBeNull()

    server.facts.channels = { whatsapp: 2, mail: "pending", mailDomain: "numune.az" }
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(SetupHelperPage))
    // nothing waits any more: the page closes the round by itself
    expect(by("setup-helper-done")!.textContent).toContain("1 addımdan 1-i quruldu.")
    expect(by("setup-helper-go")!.getAttribute("href")).toBe("/settings/channels")
  })

  it("tells who it is for, and that some companies need none of it", async () => {
    state.role = "sales"
    await show(createElement(SetupHelperPage))
    expect(by("setup-helper-admin-only")!.textContent).toContain("Quraşdırmanı administrator edir")
    expect(fetch).not.toHaveBeenCalled()
    await act(async () => { root.unmount() })
    root = createRoot(container)
    state.role = "admin"
    server.available = false
    await show(createElement(SetupHelperPage))
    expect(by("setup-helper-nothing")!.textContent).toContain("Qurulacaq heç nə yoxdur")
  })

  it("speaks the reader's language", async () => {
    state.locale = "ru"
    await show(createElement(SetupHelperInvite, { home: "finance" }))
    expect(by("setup-helper-invite")!.textContent).toContain("Финансы и Каналы: готово за 4 коротких шага")
  })
})
