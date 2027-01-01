// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const reader = vi.hoisted(() => ({ role: "admin" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: reader.role } } }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))

import { ContactForm } from "@/components/contact-form"

/**
 * The company of a contact in the contact form, on real React in jsdom.
 *
 * Until 2026-12-06 «No company» on an existing contact changed nothing: the form left the key out
 * of the request, and the server keeps what it is not told about — a contact could never be taken
 * out of its company. And a contact whose company the list did not bring (a partner, or past the
 * first 500) showed «No company» while still being in one.
 *
 * Since 2026-12-07 the field is the company search (`CompanyPicker`), not a list of the first 500:
 * the chosen card sits in the field by name, «×» takes it out, typing finds another, and a name no
 * company has can be made into one right here.
 */
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let container: HTMLDivElement
let root: Root

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const field = () => document.querySelector<HTMLInputElement>("input#companyId")
const chosen = () => document.querySelector('[data-testid="company-picker-selected"]')?.textContent?.trim() ?? null
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function typeCompany(text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    field()!.focus()
    setter.call(field(), text)
    field()!.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await wait(320)
}
async function pick(name: string) {
  const option = Array.from(document.querySelectorAll('[data-testid="company-picker-option"]')).find((node) => node.textContent?.includes(name))
  expect(option, `«${name}» in the list`).toBeTruthy()
  await act(async () => { option!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })) })
}
async function unchoose() {
  await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="company-picker-selected"] button')!.click() })
}
const submit = async () => {
  await act(async () => {
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  })
  await tick()
}
async function render(initialData?: Record<string, unknown>) {
  await act(async () => {
    root.render(createElement(ContactForm, { open: true, onOpenChange: () => {}, onSaved: () => {}, orgId: "org-1", initialData }))
  })
  await tick()
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response
      if (url === "/api/v1/companies" && method === "POST") {
        return json({ success: true, data: { id: "co-new", name: "Yeni Şirkət MMC" } })
      }
      if (url.startsWith("/api/v1/companies")) {
        const search = new URL(url, "http://x").searchParams.get("search")?.toLowerCase() ?? ""
        const all = [{ id: "co-a", name: "Nur Ticarət" }, { id: "co-b", name: "Bakı Market" }]
        return json({ success: true, data: { companies: all.filter((row) => row.name.toLowerCase().includes(search)) } })
      }
      return json({ success: true, data: {} })
    }),
  )
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the company in the contact form", () => {
  it("«No company» on an existing contact takes it out of its company", async () => {
    await render({ id: "c-1", fullName: "Aynur Məmmədova", companyId: "co-a", company: { id: "co-a", name: "Nur Ticarət" } })
    expect(chosen()).toBe("Nur Ticarət")

    await unchoose()
    expect(chosen()).toBeNull()
    await submit()

    const saved = sent.find((request) => request.method === "PUT")!
    expect(saved.url).toBe("/api/v1/contacts/c-1")
    expect(saved.body).toHaveProperty("companyId", null)
  })

  it("keeps the company of a contact that is saved without touching it, and moves it when another is chosen", async () => {
    await render({ id: "c-1", fullName: "Aynur Məmmədova", companyId: "co-a" })
    await submit()
    expect(sent.find((request) => request.method === "PUT")!.body).toHaveProperty("companyId", "co-a")

    sent.length = 0
    // Another company: «×» opens the field, typing finds it.
    await unchoose()
    await typeCompany("Bakı")
    await pick("Bakı Market")
    expect(chosen()).toBe("Bakı Market")
    await submit()
    expect(sent.find((request) => request.method === "PUT")!.body).toHaveProperty("companyId", "co-b")
  })

  it("shows a company the list did not bring as chosen, by its name", async () => {
    await render({ id: "c-2", fullName: "Rəşad Həsənov", companyId: "co-partner", company: { id: "co-partner", name: "Tərəfdaş MMC" } })
    expect(chosen()).toBe("Tərəfdaş MMC")

    await submit()
    expect(sent.find((request) => request.method === "PUT")!.body).toHaveProperty("companyId", "co-partner")
  })

  it("a new contact without a company sends no company at all", async () => {
    await render()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => {
      const name = document.querySelector<HTMLInputElement>("input#fullName")!
      setter.call(name, "Yeni Kontakt")
      name.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await submit()

    const created = sent.find((request) => request.method === "POST")!
    expect(created.url).toBe("/api/v1/contacts")
    expect(created.body).not.toHaveProperty("companyId")
  })

  it("finds the company by a part of its name instead of a list of the first 500", async () => {
    await render()
    // Nothing is asked of the server until the field is used.
    expect(sent.filter((request) => request.url.startsWith("/api/v1/companies"))).toHaveLength(0)
    await typeCompany("nur")
    const asked = sent.filter((request) => request.url.startsWith("/api/v1/companies")).at(-1)!
    expect(asked.url).toContain("search=nur")
    expect(asked.url).not.toContain("limit=500")
    // Partners and suppliers are companies too: the list endpoint hides them unless asked for every category.
    expect(asked.url).toContain("category=all")
    const options = Array.from(document.querySelectorAll('[data-testid="company-picker-option"]')).map((node) => node.textContent)
    expect(options).toEqual(["Nur Ticarət"])
  })

  it("a name no company has is made into a company here, and the new contact goes into it", async () => {
    await render()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => {
      const name = document.querySelector<HTMLInputElement>("input#fullName")!
      setter.call(name, "Yeni Kontakt")
      name.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await typeCompany("Yeni Şirkət MMC")
    expect(document.querySelectorAll('[data-testid="company-picker-option"]')).toHaveLength(0)
    const create = document.querySelector('[data-testid="company-picker-create"]')!
    expect(create.textContent).toContain("Yeni Şirkət MMC")
    await act(async () => { create.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })) })
    await tick()

    const made = sent.find((request) => request.method === "POST" && request.url === "/api/v1/companies")!
    expect(made.body).toEqual({ name: "Yeni Şirkət MMC" })
    expect(chosen()).toBe("Yeni Şirkət MMC")

    await submit()
    const contact = sent.find((request) => request.method === "POST" && request.url === "/api/v1/contacts")!
    expect(contact.body).toHaveProperty("companyId", "co-new")
  })

  it("a name typed and not chosen links nothing, and the field says so", async () => {
    await render({ id: "c-1", fullName: "Aynur Məmmədova" })
    await typeCompany("Bakı")
    await act(async () => { field()!.blur() })
    expect(document.querySelector('[data-testid="company-picker-unlinked"]')).not.toBeNull()
    await submit()
    expect(sent.find((request) => request.method === "PUT")!.body).toHaveProperty("companyId", null)
  })

  it("says its labels in the reader's language, not in English", async () => {
    await render()
    // Every label and option is a dictionary key here (the translator is stood in by the key itself):
    // «Brand», «Category», «Regular»… written into the form would show as those very words.
    const words = Array.from(document.querySelectorAll("label, option")).map((node) => node.textContent?.trim())
    for (const english of ["Brand", "Category", "VIP", "Regular", "Partner", "Prospect", "Inactive", "Website", "Social"]) {
      expect(words).not.toContain(english)
    }
    expect(words).toEqual(expect.arrayContaining(["brand", "category", "categoryVip", "categoryRegular", "website", "social"]))
    expect(document.querySelector<HTMLInputElement>("input#brand")!.placeholder).toBe("")
  })
})

describe("the portal in the contact form", () => {
  const customer = { id: "c-1", fullName: "Aynur Məmmədova", email: "aynur@customer.test", portalAccessEnabled: true }
  const notice = () => document.querySelector('[data-testid="portal-email-notice"]')?.textContent ?? null
  const portalSwitch = () => document.querySelector<HTMLInputElement>("input#portalAccess")!
  const typeEmail = (text: string) => act(async () => {
    const input = document.querySelector<HTMLInputElement>("input#email")!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  afterEach(() => { reader.role = "admin" })

  it("tells an employee before he saves that a new e-mail closes the customer's portal", async () => {
    reader.role = "sales"
    await render(customer)
    expect(portalSwitch().disabled).toBe(true)
    expect(notice()).toBeNull()
    await typeEmail("other@customer.test")
    expect(notice()).toBe("portalEmailNotice")
    await typeEmail("AYNUR@customer.test ")
    expect(notice()).toBeNull()
  })

  it("tells an administrator that the old password stops working, and says nothing about a contact without the portal", async () => {
    await render(customer)
    expect(portalSwitch().disabled).toBe(false)
    await typeEmail("other@customer.test")
    expect(notice()).toBe("portalEmailNoticeAdmin")
    await render({ ...customer, id: "c-2", portalAccessEnabled: false })
    await typeEmail("third@customer.test")
    expect(notice()).toBeNull()
  })
})
