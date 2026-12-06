// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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
 */
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let container: HTMLDivElement
let root: Root

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const select = () => document.querySelector<HTMLSelectElement>("select#companyId")!
const submit = async () => {
  await act(async () => {
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  })
  await tick()
}
async function choose(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(select(), value)
    select().dispatchEvent(new Event("change", { bubbles: true }))
  })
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
      if (url.startsWith("/api/v1/companies")) {
        return json({ success: true, data: { companies: [{ id: "co-a", name: "Nur Ticarət" }, { id: "co-b", name: "Bakı Market" }] } })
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
    expect(select().value).toBe("co-a")

    await choose("")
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
    await choose("co-b")
    await submit()
    expect(sent.find((request) => request.method === "PUT")!.body).toHaveProperty("companyId", "co-b")
  })

  it("shows a company the list did not bring as chosen, by its name", async () => {
    await render({ id: "c-2", fullName: "Rəşad Həsənov", companyId: "co-partner", company: { id: "co-partner", name: "Tərəfdaş MMC" } })
    expect(select().value).toBe("co-partner")
    expect(select().selectedOptions[0].textContent).toBe("Tərəfdaş MMC")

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
