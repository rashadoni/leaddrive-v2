// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))

import { LeadForm } from "@/components/lead-form"
import { LeadConvertDialog } from "@/components/lead-convert-dialog"
import { LeadCompanyLink } from "@/components/leads/lead-company-link"

/**
 * The lead's company as a card, not only text (owner 2026-12-06: «я создаю лида не могу привязать к
 * компании и не могу через лида создать компанию»). Real React in jsdom, the server stood in by `fetch`:
 *  - the lead form finds a company as you type, links the one chosen, and sends the link only when it
 *    changed — «×» sends null, an untouched linked lead sends nothing about it;
 *  - the convert dialog sends the chosen card, a typed name, or «no company» — never a guess;
 *  - a lead with a company name and no card links an existing card or makes one from the name.
 */
const COMPANIES = [
  { id: "co-nur", name: "Nur Ticarət MMC", city: "Bakı" },
  { id: "co-pasha", name: "Paşa Holding", city: null },
]

const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let container: HTMLDivElement
let root: Root

const tick = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const allByTestId = (id: string) => Array.from(document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`))
const buttonWith = (text: string) => Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === text)

async function click(element: Element | null | undefined) {
  expect(element, "the element to click is on the screen").toBeTruthy()
  await act(async () => { (element as HTMLElement).click() })
}

async function press(element: Element | null | undefined) {
  expect(element, "the option is on the screen").toBeTruthy()
  await act(async () => { element!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })) })
}

async function type(input: HTMLInputElement | null, value: string) {
  expect(input, "the input is on the screen").toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    input!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    setter.call(input, value)
    input!.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

/** Types into the picker and waits out its 250 ms search. */
async function search(input: HTMLInputElement | null, value: string) {
  await type(input, value)
  await tick(300)
  await tick()
}

const lastTo = (pattern: RegExp, method: string) => [...sent].reverse().find((r) => pattern.test(r.url) && r.method === method)

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    if (url.startsWith("/api/v1/companies?")) {
      const q = new URL(url, "http://x").searchParams.get("search")?.toLowerCase() ?? ""
      return json({ success: true, data: { companies: COMPANIES.filter((c) => c.name.toLowerCase().includes(q)) } })
    }
    if (url === "/api/v1/companies" && method === "POST") return json({ success: true, data: { id: "co-new", name: "Brand New Ltd" } }, 201)
    if (url.startsWith("/api/v1/pipelines")) {
      // The convert dialog's pipeline is required: one is there to choose.
      return json({ success: true, data: [{ id: "pl-1", name: "Sales", isDefault: true, isActive: true, stages: [
        { name: "LEAD", displayName: "Lead", probability: 10, isWon: false, isLost: false, sortOrder: 0 },
        { name: "QUALIFIED", displayName: "Qualified", probability: 25, isWon: false, isLost: false, sortOrder: 1 },
      ] }] })
    }
    if (url.startsWith("/api/v1/users/assignable")) return json({ success: true, data: [] })
    if (url.endsWith("/convert")) return json({ success: true, data: { deal: { id: "deal-9" } } }, 201)
    return json({ success: true, data: { id: "lead-1" } })
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the lead form's company", () => {
  const onSaved = vi.fn()
  beforeEach(() => onSaved.mockClear())
  const renderForm = async (initialData?: Record<string, unknown>) => {
    await act(async () => {
      root.render(createElement(LeadForm, { open: true, onOpenChange: vi.fn(), onSaved, initialData, orgId: "org-1" }))
    })
    await tick()
  }

  it("finds a company as you type and links the one chosen", async () => {
    await renderForm()
    await type(document.querySelector<HTMLInputElement>("input[required]"), "Rauf")
    await search(document.querySelector<HTMLInputElement>("#lead-company"), "nur")
    expect(allByTestId("company-picker-option").map((o) => o.textContent)).toEqual(["Nur Ticarət MMCBakı"])
    await press(byTestId("company-picker-option"))
    expect(byTestId("company-picker-selected")?.textContent).toContain("Nur Ticarət MMC")

    await click(buttonWith("create"))
    await tick()
    expect(lastTo(/^\/api\/v1\/leads$/, "POST")?.body).toMatchObject({ contactName: "Rauf", companyName: "Nur Ticarət MMC", companyId: "co-nur" })
  })

  it("a company that is not there is made in the form and linked (owner 2026-12-14)", async () => {
    await renderForm()
    await act(async () => { document.querySelector<HTMLInputElement>("#lead-company")!.focus() })
    await tick(300)
    // Said before a letter is typed: the list alone looked like the only choice.
    expect(byTestId("company-picker-create-hint")).toBeTruthy()
    await type(document.querySelector<HTMLInputElement>("input[required]"), "Nazmiyə")
    await search(document.querySelector<HTMLInputElement>("#lead-company"), "Brand New Ltd")
    await press(byTestId("company-picker-create"))
    await tick()
    expect(lastTo(/^\/api\/v1\/companies$/, "POST")?.body).toEqual({ name: "Brand New Ltd" })
    expect(byTestId("company-picker-selected")?.textContent).toContain("Brand New Ltd")
    await click(buttonWith("create"))
    await tick()
    expect(lastTo(/^\/api\/v1\/leads$/, "POST")?.body).toMatchObject({ companyName: "Brand New Ltd", companyId: "co-new" })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "lead-1", contactName: "Nazmiyə", company: { id: "co-new", name: "Brand New Ltd" } }))
  })

  it("Enter in the field answers the list: the company of that name is taken, the form is not saved", async () => {
    await renderForm()
    await search(document.querySelector<HTMLInputElement>("#lead-company"), "paşa holding")
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    await act(async () => { document.querySelector<HTMLInputElement>("#lead-company")!.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
    expect(byTestId("company-picker-selected")?.textContent).toContain("Paşa Holding")
  })

  it("a typed name with no card chosen is sent as text and says it is not linked", async () => {
    await renderForm()
    await type(document.querySelector<HTMLInputElement>("input[required]"), "Rauf")
    await search(document.querySelector<HTMLInputElement>("#lead-company"), "Brand New Ltd")
    await act(async () => { document.querySelector<HTMLInputElement>("#lead-company")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
    expect(byTestId("company-picker-unlinked")?.textContent).toBe("notLinked")
    // The field has been left; the offer to make the company has not gone with the list.
    expect(byTestId("company-picker-create")?.tagName).toBe("BUTTON")
    await click(buttonWith("create"))
    await tick()
    const body = lastTo(/^\/api\/v1\/leads$/, "POST")?.body
    expect(body).toMatchObject({ companyName: "Brand New Ltd" })
    expect(body).not.toHaveProperty("companyId")
  })

  it("an untouched linked lead sends nothing about the link; «×» sends null and keeps the name", async () => {
    const linked = { id: "lead-1", contactName: "Rauf", companyName: "Nur Ticarət MMC", company: { id: "co-nur", name: "Nur Ticarət MMC" } }
    await renderForm(linked)
    await click(buttonWith("update"))
    await tick()
    expect(lastTo(/\/api\/v1\/leads\/lead-1$/, "PUT")?.body).not.toHaveProperty("companyId")

    await renderForm({ ...linked })
    await click(byTestId("company-picker-selected")?.querySelector("button"))
    await act(async () => { document.querySelector<HTMLInputElement>("#lead-company")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
    await click(buttonWith("update"))
    await tick()
    expect(lastTo(/\/api\/v1\/leads\/lead-1$/, "PUT")?.body).toMatchObject({ companyId: null, companyName: "Nur Ticarət MMC" })
  })
})

describe("the convert dialog's company", () => {
  const onConverted = vi.fn()
  beforeEach(() => onConverted.mockClear())
  // The pages mount the dialog for one lead and drop it on close; so does each render here.
  const renderDialog = async (lead: Record<string, unknown>) => {
    await act(async () => { root.render(null) })
    await act(async () => {
      root.render(createElement(LeadConvertDialog, {
        open: true, onOpenChange: vi.fn(), onConverted, orgId: "org-1",
        lead: { id: "lead-1", contactName: "Rauf", ...lead } as never,
      }))
    })
    await tick()
  }
  const convertBody = async () => {
    await click(buttonWith("convertBtn"))
    await tick()
    return lastTo(/\/convert$/, "POST")?.body
  }

  it("a linked lead converts with its card", async () => {
    await renderDialog({ companyName: "Nur Ticarət MMC", company: { id: "co-nur", name: "Nur Ticarət MMC" } })
    expect(await convertBody()).toMatchObject({ companyId: "co-nur" })
  })

  it("another card chosen in the dialog wins; a typed name asks for that name; «no company» asks for none", async () => {
    await renderDialog({ companyName: "Nur Ticarət MMC", company: { id: "co-nur", name: "Nur Ticarət MMC" } })
    await click(byTestId("company-picker-selected")?.querySelector("button"))
    await search(document.querySelector<HTMLInputElement>("#convert-company"), "paşa")
    await press(byTestId("company-picker-option"))
    const chosen = await convertBody()
    expect(chosen).toMatchObject({ companyId: "co-pasha" })
    expect(chosen).not.toHaveProperty("createCompany")

    await renderDialog({ companyName: "Brand New Ltd" })
    const typed = await convertBody()
    expect(typed).toMatchObject({ createCompany: true, companyName: "Brand New Ltd" })
    expect(typed).not.toHaveProperty("companyId")

    const box = byTestId("convert-company")?.querySelector<HTMLInputElement>("input[type=checkbox]")
    await click(box)
    expect(await convertBody()).toMatchObject({ createCompany: false })
  })

  it("a lead with no company converts with none unless one is chosen", async () => {
    await renderDialog({})
    // The field is there to be filled: the quote made next is for somebody.
    expect(document.querySelector("#convert-company")).toBeTruthy()
    expect(await convertBody()).toMatchObject({ createCompany: false })
  })

  it("names the deal after the customer and what they asked for, and hands the deal back to be opened", async () => {
    await renderDialog({ companyName: "Oyuncaq mağazası", interest: "Visitor Analytics" })
    expect(await convertBody()).toMatchObject({ dealTitle: "Oyuncaq mağazası — Visitor Analytics" })
    expect(onConverted).toHaveBeenCalledWith({ id: "deal-9" })

    await renderDialog({ interest: "Uzun izah\nikinci sətir" })
    expect(await convertBody()).toMatchObject({ dealTitle: "Rauf — newDealName" })
  })
})

describe("linking a lead's company on its page", () => {
  const onChanged = vi.fn()
  const renderLink = async (props: Record<string, unknown>) => {
    await act(async () => {
      root.render(createElement(LeadCompanyLink, { leadId: "lead-1", orgId: "org-1", editable: true, onChanged, company: null, companyName: null, ...props }))
    })
  }

  it("a linked card is a link to the company", async () => {
    await renderLink({ company: { id: "co-nur", name: "Nur Ticarət MMC" }, companyName: "Nur Ticarət MMC" })
    expect(byTestId("lead-company-link")?.getAttribute("href")).toBe("/companies/co-nur")
    expect(byTestId("lead-company-begin")).toBeNull()
  })

  it("opens its window over the whole page, not inside the card it sits in", async () => {
    // fanumsec 2026-12-07: the link lives in the «Lead information» card, whose backdrop blur made
    // the fixed window open inside the card.
    await act(async () => {
      root.render(createElement("div", { "data-crm-card": "" },
        createElement(LeadCompanyLink, { leadId: "lead-1", orgId: "org-1", editable: true, onChanged, company: null, companyName: "Nur" })))
    })
    await click(byTestId("lead-company-begin"))
    const dialog = document.querySelector("[role=dialog]")
    expect(dialog, "the window is open").toBeTruthy()
    expect(dialog!.closest("[data-crm-card]")).toBeNull()
  })

  it("links an existing card chosen from the list", async () => {
    await renderLink({ companyName: "Nur" })
    await click(byTestId("lead-company-begin"))
    await search(document.querySelector<HTMLInputElement>("#lead-company-pick"), "Nur")
    await press(byTestId("company-picker-option"))
    await click(byTestId("lead-company-save"))
    await tick()
    expect(lastTo(/\/api\/v1\/leads\/lead-1$/, "PUT")?.body).toEqual({ companyId: "co-nur" })
    expect(onChanged).toHaveBeenCalled()
  })

  it("makes a company from the lead's name and links it", async () => {
    await renderLink({ companyName: "Brand New Ltd" })
    await click(byTestId("lead-company-begin"))
    await tick()
    await click(byTestId("lead-company-create"))
    await tick()
    expect(lastTo(/^\/api\/v1\/companies$/, "POST")?.body).toEqual({ name: "Brand New Ltd" })
    expect(lastTo(/\/api\/v1\/leads\/lead-1$/, "PUT")?.body).toEqual({ companyId: "co-new" })
  })

  it("someone who may not change the company sees it and no button", async () => {
    await renderLink({ companyName: "Brand New Ltd", editable: false })
    expect(byTestId("lead-company")?.textContent).toContain("Brand New Ltd")
    expect(byTestId("lead-company-begin")).toBeNull()
  })
})
