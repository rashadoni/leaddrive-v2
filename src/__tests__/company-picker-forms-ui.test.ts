// @vitest-environment jsdom

import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1" } }, status: "authenticated" }),
}))

import { CompanyPicker, type PickedCompany, type PickedCompanyCard } from "@/components/companies/company-picker"
import { TicketForm } from "@/components/ticket-form"
import { ProjectForm } from "@/components/projects/project-form"

/**
 * The company field of the ticket, project, quote and invoice forms (2026-12-07), on real React in jsdom.
 *
 * Those forms listed the first 200 or 500 companies; a company past them could not be chosen. They now
 * search (`CompanyPicker`). Two things the field learned for them: a form that knows only the id of its
 * company shows the company's name read from its card, and a form that fills from the chosen company (the
 * buyer's VÖEN of an invoice) gets the card after the pick.
 */
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let container: HTMLDivElement
let root: Root

const CARDS: Record<string, PickedCompanyCard> = {
  "co-9": { id: "co-9", name: "Uzaq Şirkət MMC", voen: "1234567891" },
  "co-a": { id: "co-a", name: "Nur Ticarət", voen: "9876543210" },
  "co-new": { id: "co-new", name: "Yeni Şirkət MMC", voen: null },
}

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const chosen = () => document.querySelector('[data-testid="company-picker-selected"]')?.textContent?.trim() ?? null
const mousedown = (node: Element) => act(async () => { node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })) })
async function typeInto(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    input.focus()
    setter.call(input, text)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function render(element: ReturnType<typeof createElement>) {
  await act(async () => { root.render(element) })
  await tick()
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
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url === "/api/v1/companies" && method === "POST") return json({ success: true, data: CARDS["co-new"] })
      const card = url.match(/^\/api\/v1\/companies\/([^/?]+)$/)
      if (card) return CARDS[card[1]] ? json({ success: true, data: CARDS[card[1]] }) : json({ error: "Not found" }, 404)
      if (url.startsWith("/api/v1/ticket-categories")) return json({ success: true, data: { categories: [
        { id: "cat-delivery", name: "Çatdırılma", slug: "delivery", scope: "both" }, { id: "cat-general", name: "General", slug: "general", scope: "ticket" },
        { id: "cat-shop", name: "Mağaza", slug: "shop", scope: "complaint" },
      ] } })
      if (url.startsWith("/api/v1/companies")) {
        const search = new URL(url, "http://x").searchParams.get("search")?.toLowerCase() ?? ""
        const all = [CARDS["co-9"], CARDS["co-a"]].map(({ id, name }) => ({ id, name }))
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

function Harness({ start, onDetails }: { start: PickedCompany | null; onDetails?: (card: PickedCompanyCard) => void }) {
  const [selected, setSelected] = useState<PickedCompany | null>(start)
  const [text, setText] = useState("")
  return createElement(CompanyPicker, { id: "co", orgId: "org-1", selected, onSelect: setSelected, text, onTextChange: setText, allowCreate: true, onDetails })
}

describe("the company field", () => {
  it("names a company the form knows only by its id, from the company's card", async () => {
    await render(createElement(Harness, { start: { id: "co-9", name: "" } }))
    expect(sent.some((request) => request.url === "/api/v1/companies/co-9")).toBe(true)
    expect(chosen()).toBe("Uzaq Şirkət MMC")
  })

  it("hands the chosen company's card to a form that fills from it — after a pick and after a create", async () => {
    const cards: PickedCompanyCard[] = []
    await render(createElement(Harness, { start: null, onDetails: (card: PickedCompanyCard) => cards.push(card) }))
    // Nothing is read for the company the form opens with, nor before a choice.
    expect(cards).toHaveLength(0)

    await typeInto(document.querySelector<HTMLInputElement>("input#co")!, "nur")
    await wait(320)
    await mousedown(document.querySelector('[data-testid="company-picker-option"]')!)
    await tick()
    expect(chosen()).toBe("Nur Ticarət")
    expect(cards.at(-1)).toMatchObject({ id: "co-a", voen: "9876543210" })

    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="company-picker-selected"] button')!.click() })
    await typeInto(document.querySelector<HTMLInputElement>("input#co")!, "Yeni Şirkət MMC")
    await wait(320)
    await mousedown(document.querySelector('[data-testid="company-picker-create"]')!)
    await tick()
    await tick()
    expect(sent.find((request) => request.method === "POST")!.body).toEqual({ name: "Yeni Şirkət MMC" })
    expect(cards.at(-1)).toMatchObject({ id: "co-new", name: "Yeni Şirkət MMC" })
  })
})

describe("the ticket form", () => {
  it("shows the ticket's company by name and takes it off when «×» is pressed", async () => {
    await render(createElement(TicketForm, {
      open: true, onOpenChange: () => {}, onSaved: () => {}, orgId: "org-1",
      initialData: { id: "t-1", subject: "Printer", companyId: "co-9" },
    }))
    expect(chosen()).toBe("Uzaq Şirkət MMC")
    expect(sent.some((request) => request.url.includes("limit=200") && request.url.startsWith("/api/v1/companies"))).toBe(false)

    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="company-picker-selected"] button')!.click() })
    await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
    await tick()
    const saved = sent.find((request) => request.method === "PUT")!
    expect(saved.url).toBe("/api/v1/tickets/t-1")
    // The ticket command reads "" as «no company»; leaving the key out kept the old one.
    expect(saved.body).toHaveProperty("companyId", "")
  })

  // The server takes only the built-in categories by word: a request in the company's own one could not be saved.
  it("keeps the company's own category on the ticket and sends it by id", async () => {
    await render(createElement(TicketForm, {
      open: true, onOpenChange: () => {}, onSaved: () => {}, orgId: "org-1",
      initialData: { id: "t-2", subject: "Kuryer gəlməyib", category: "delivery" },
    }))
    const select = document.querySelector<HTMLSelectElement>("select[id$='-category']")!
    expect(select.value).toBe("delivery")
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual(["categoryGeneral", "categoryTechnical", "categoryBilling", "categoryFeatureRequest", "Çatdırılma"])
    await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
    await tick()
    const saved = sent.find((request) => request.method === "PUT")!
    expect(saved.body).toHaveProperty("categoryId", "cat-delivery")
    expect(saved.body).not.toHaveProperty("category")
  })
})

describe("the project form", () => {
  it("a new project without a manager, company or deal is sent without those keys, not with null", async () => {
    await render(createElement(ProjectForm, { open: true, onClose: () => {}, onSaved: () => {} }))
    await typeInto(document.querySelector<HTMLInputElement>('input[placeholder="name"]')!, "Yeni layihə")
    const save = Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.trim() === "create" || button.textContent?.trim() === "save")
    expect(save, "the save button").toBeTruthy()
    await act(async () => { save!.click() })
    await tick()
    const created = sent.find((request) => request.method === "POST" && request.url === "/api/v1/projects")!
    expect(created.body).toMatchObject({ name: "Yeni layihə" })
    expect(created.body).not.toHaveProperty("companyId")
    expect(created.body).not.toHaveProperty("managerId")
    expect(created.body).not.toHaveProperty("dealId")
  })

  it("an edit that takes the company off sends null", async () => {
    await render(createElement(ProjectForm, {
      open: true, onClose: () => {}, onSaved: () => {},
      editData: { id: "p-1", name: "Köhnə", status: "active", priority: "medium", budget: 0, color: "#6366f1", currency: "AZN", tags: [], companyId: "co-9" },
    }))
    expect(chosen()).toBe("Uzaq Şirkət MMC")
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="company-picker-selected"] button')!.click() })
    const save = Array.from(document.querySelectorAll("button")).find((button) => ["save", "update", "create"].includes(button.textContent?.trim() ?? ""))
    await act(async () => { save!.click() })
    await tick()
    expect(sent.find((request) => request.method === "PUT")!.body).toHaveProperty("companyId", null)
  })
})
