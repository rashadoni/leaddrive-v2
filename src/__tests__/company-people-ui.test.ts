// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastSuccess = vi.fn()
const toastError = vi.fn()
const push = vi.fn()
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin" } } }) }))
vi.mock("sonner", () => ({
  toast: {
    success: (message: string, options?: unknown) => toastSuccess(message, options),
    error: (message: string) => toastError(message),
  },
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))

import { CompanyPeople } from "@/components/companies/company-people"

/**
 * The contacts of a company on the company's own page (owner 2026-12-06: «создаю компанию — там
 * нет привязки контакта, после нажатия добавление контакта не работает»). Real React in jsdom —
 * the real block and the real contact form — with the server stood in by `fetch`:
 *  - «Add contact» creates the contact in THIS company (the old window sent the person to a
 *    contacts list that opened no form);
 *  - «Link an existing contact» finds one, says where it is now, and sets its company;
 *  - «Remove from company» clears the company — it does not delete the contact (the old window's
 *    bin did) — and can be undone;
 *  - a refusal of the server is said in the server's words and nothing is reported as done.
 */
const COMPANY = { id: "co-toys", name: "Oyuncaq mağazası" }
const IN_COMPANY = [{ id: "c-aynur", fullName: "Aynur Məmmədova", position: "Direktor", email: "aynur@toys.az", phone: "+994501112233" }]

const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let searchRows: Array<Record<string, unknown>> = []
let putAnswer: { status: number; body: unknown } = { status: 200, body: { success: true, data: {} } }
const onChanged = vi.fn()

let container: HTMLDivElement
let root: Root

const tick = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const buttonWith = (text: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll("button")).find((button) => button.textContent?.includes(text))

async function click(element: Element | null | undefined) {
  expect(element, "the element to click is on the screen").toBeTruthy()
  await act(async () => { (element as HTMLElement).click() })
}

async function type(input: HTMLInputElement | null, value: string) {
  expect(input, "the input is on the screen").toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input!.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

async function render(contacts = IN_COMPANY) {
  await act(async () => {
    root.render(createElement(CompanyPeople, { company: COMPANY, contacts, orgId: "org-1", onChanged }))
  })
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  searchRows = []
  putAnswer = { status: 200, body: { success: true, data: {} } }
  toastSuccess.mockReset()
  toastError.mockReset()
  onChanged.mockReset()
  push.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url.startsWith("/api/v1/contacts?")) return json({ success: true, data: { contacts: searchRows, total: searchRows.length } })
      if (url === "/api/v1/contacts" && method === "POST") return json({ success: true, data: { id: "c-new" } }, 201)
      if (url.startsWith("/api/v1/contacts/") && method === "PUT") return json(putAnswer.body, putAnswer.status)
      return json({ success: true, data: {} })
    }),
  )
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("the contacts of a company, on the company's page", () => {
  it("adds a new contact straight into this company", async () => {
    await render()
    await click(byTestId("company-people-add"))
    // The form is not inside the card: the card's backdrop blur would hold a fixed dialog inside its edges.
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog, "the contact form is open").toBeTruthy()
    expect(dialog!.closest("[data-crm-card]")).toBeNull()

    // The company is said in words, not offered as a list to pick from — and no list is loaded.
    expect(document.getElementById("companyId")?.textContent).toBe("Oyuncaq mağazası")
    expect(document.querySelector("select#companyId")).toBeNull()
    expect(sent.some((request) => request.url.startsWith("/api/v1/companies"))).toBe(false)

    await type(document.querySelector<HTMLInputElement>("input#fullName"), "Kamran Əliyev")
    await click(buttonWith("create"))
    await tick()

    const created = sent.find((request) => request.method === "POST")
    expect(created?.url).toBe("/api/v1/contacts")
    expect(created?.body).toMatchObject({ fullName: "Kamran Əliyev", companyId: "co-toys" })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it("links a contact that already exists, and says where it is now", async () => {
    searchRows = [
      { id: "c-aynur", fullName: "Aynur Məmmədova", position: null, email: null, phone: null, companyId: "co-toys", company: COMPANY },
      { id: "c-free", fullName: "Aynur Quliyeva", position: "Mühasib", email: "a@q.az", phone: null, companyId: null, company: null },
      { id: "c-other", fullName: "Aynur Həsənova", position: null, email: null, phone: "+994551234567", companyId: "co-x", company: { id: "co-x", name: "Nur Ticarət" } },
    ]
    await render()
    await click(byTestId("company-people-link"))
    const panel = byTestId("company-people-search")!
    expect(panel.textContent).toContain("searchHint")

    await type(panel.querySelector("input"), "Aynur")
    await tick(400)

    const search = sent.find((request) => request.url.startsWith("/api/v1/contacts?"))
    expect(new URL(search!.url, "http://x").searchParams.get("search")).toBe("Aynur")
    // Whoever is in this company already is not offered again.
    expect(panel.textContent).not.toContain("Aynur Məmmədova")
    expect(panel.textContent).toContain("Aynur Quliyeva")
    expect(panel.textContent).toContain("noCompany")
    expect(panel.textContent).toContain('inCompany {"name":"Nur Ticarət"}')

    // A contact without a company is linked; one from another company is moved, and the screen says from where.
    const rows = panel.querySelectorAll('[data-testid="company-people-found"]')
    expect(rows).toHaveLength(2)
    await click(buttonWith("link", rows[0]))
    await tick()
    expect(sent.filter((request) => request.method === "PUT")).toEqual([
      { url: "/api/v1/contacts/c-free", method: "PUT", body: { companyId: "co-toys" } },
    ])
    expect(toastSuccess.mock.calls[0][0]).toBe('linked {"name":"Aynur Quliyeva"}')
    expect(panel.textContent).not.toContain("Aynur Quliyeva")

    await click(buttonWith("move", panel))
    await tick()
    expect(sent.filter((request) => request.method === "PUT")[1]).toEqual({
      url: "/api/v1/contacts/c-other", method: "PUT", body: { companyId: "co-toys" },
    })
    expect(toastSuccess.mock.calls[1][0]).toBe('moved {"name":"Aynur Həsənova","from":"Nur Ticarət"}')
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it("takes a contact out of the company without deleting it, and puts it back on «Undo»", async () => {
    await render()
    await click(buttonWith("remove"))
    await tick()

    expect(sent).toEqual([{ url: "/api/v1/contacts/c-aynur", method: "PUT", body: { companyId: null } }])
    expect(sent.some((request) => request.method === "DELETE")).toBe(false)
    expect(onChanged).toHaveBeenCalledTimes(1)

    const [message, options] = toastSuccess.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }]
    expect(message).toBe('removed {"name":"Aynur Məmmədova"}')
    expect(options.action.label).toBe("undo")
    await act(async () => { options.action.onClick() })
    await tick()
    expect(sent[1]).toEqual({ url: "/api/v1/contacts/c-aynur", method: "PUT", body: { companyId: "co-toys" } })
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it("says the server's refusal in the server's words and reports nothing as done", async () => {
    putAnswer = { status: 403, body: { error: "Forbidden", message: "Нет права менять контакты" } }
    await render()
    await click(buttonWith("remove"))
    await tick()

    expect(toastError).toHaveBeenCalledWith("Нет права менять контакты")
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it("opens the contact's page from its name, and tells an empty company what to do", async () => {
    await render()
    await click(buttonWith("Aynur Məmmədova"))
    expect(push).toHaveBeenCalledWith("/contacts/c-aynur")

    await render([])
    expect(byTestId("company-people")!.textContent).toContain("empty")
    expect(byTestId("company-people-add")).toBeTruthy()
    expect(byTestId("company-people-link")).toBeTruthy()
  })
})
