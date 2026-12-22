// @vitest-environment jsdom
// «Счёт поставщика из файла» in the bill's own window (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci`): the
// supplier's PDF or photo fills the form in, every field says whether its value came from the file, and the bill is
// kept as a draft with the file beside it. The reading itself saves nothing; what the file does not give stays empty.
// What the server reads and checks is api-finance-bill-read-file.test.ts and lib-bill-read.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { Bill } from "@/lib/finance/types"

const state = vi.hoisted(() => ({ role: "admin", search: "" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/ru.json")
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "ru",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "ru", messages: messages as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.search) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role } }, status: "authenticated" }) }))
const toasts = vi.hoisted(() => ({ said: [] as string[] }))
vi.mock("sonner", () => ({ toast: { success: (text: string) => toasts.said.push(text), error: (text: string) => toasts.said.push(text) } }))
// jsdom has no pdf.js: the file beside the form says it cannot be shown, and the form does not wait for it.
vi.mock("@/lib/client/pdf-view", () => ({ canvasDensity: () => 1, openPdfBytes: async () => { throw new Error("no pdf.js in jsdom") } }))

import { APDashboard } from "@/components/finance/ap-dashboard"

const existing: Bill = {
  id: "b-1", billNumber: "15", vendorName: "Azercell", vendorId: "c-1", title: "Телефоны", status: "pending", totalAmount: 100, paidAmount: 0, balanceDue: 100,
  currency: "USD", issueDate: "2026-12-01T00:00:00.000Z", dueDate: null, category: "связь", notes: null, createdAt: "2026-12-01T00:00:00.000Z", payments: [], files: [],
}
const READ = {
  values: {
    vendorName: "«Nümunə Təchizat» MMC", vendorVoen: "1234567890", billNumber: "NT-2026/118", issueDate: "2026-12-18",
    totalAmount: "2360.00", vatAmount: "360.00", currency: "AZN", title: "Ofis ləvazimatları",
  },
  gaps: { dueDate: "absent" },
  vendor: { id: "c-9", name: "Nümunə Təchizat MMC" },
}
type Sent = { method: string; url: string; body: unknown }
let sent: Sent[] = []
/** What the reading route answers: the read, or a refusal. */
let reading: () => Response
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  reading = () => json({ data: READ })
  state.role = "admin"
  state.search = ""
  toasts.said = []
  window.localStorage.clear()
  window.history.replaceState(null, "", "/finance?tab=payables")
  vi.stubGlobal("confirm", vi.fn(() => true))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    if (url.includes("default-currency")) return json({ success: true, data: { defaultCurrency: "EUR" } })
    if (url.includes("/suppliers") && method === "GET") return json({ data: { companies: [] } })
    if (url.includes("/stats")) return json({ data: { currency: "USD", currencies: ["USD"], total: 100, overdueTotal: 0, overdueCount: 0, aging: [], topVendors: [] } })
    if (method === "GET") return json({ data: [existing] })
    sent.push({ method, url, body: init?.body instanceof FormData ? (init.body.get("file") as File).name : init?.body ? JSON.parse(String(init.body)) : null })
    if (url.endsWith("/read-file")) return reading()
    if (url.includes("/files")) return json({ data: { id: `f-${sent.length}`, fileName: String(sent.at(-1)!.body), fileSize: 4, mimeType: "application/pdf" } }, 201)
    return json({ data: { ...existing, id: "b-new", status: "draft" } }, 201)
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

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
async function open() {
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(APDashboard))) })
  await settle()
  await settle()
}
const button = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].filter((one) => one.textContent?.trim() === text).at(-1)
const press = async (text: string) => { await act(async () => { button(text)!.click() }); await settle() }
const input = (id: string) => document.getElementById(id) as HTMLInputElement
async function type(id: string, value: string) {
  const element = input(id)
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}
async function read(file: File) {
  const field = document.querySelector<HTMLInputElement>('[data-testid="bill-read-input"]')!
  Object.defineProperty(field, "files", { configurable: true, value: [file] })
  await act(async () => { field.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
  await settle()
}
const reader = () => document.querySelector<HTMLElement>('[data-testid="bill-file-reader"]')
/** The mark beside each field's label: where its value came from. */
const marks = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-testid="bill-field-mark"]')].map((mark) => [
  mark.previousElementSibling?.getAttribute("for")?.replace("bill-", "") ?? "?", mark.getAttribute("data-mark"),
]))
const queued = () => [...document.querySelectorAll('[data-testid="bill-files"] li')].map((row) => row.querySelector("span.truncate")?.textContent)
const pdf = (name = "hesab-NT-118.pdf") => new File(["%PDF-1.7"], name, { type: "application/pdf" })

describe("a supplier's bill read from a file", () => {
  it("fills the form in from the file, says where each value came from, and keeps the bill as a draft with the file", async () => {
    await open()
    await press("Новый счёт")
    expect(reader()!.getAttribute("data-step")).toBe("idle")
    expect(reader()!.textContent).toContain("Da Vinci сам ничего не сохраняет и не платит")

    await read(pdf())
    expect(sent).toEqual([{ method: "POST", url: "/api/finance/payables/read-file", body: "hesab-NT-118.pdf" }])
    expect(reader()!.getAttribute("data-step")).toBe("done")
    expect(reader()!.textContent).toContain("Из файла заполнено полей: 6")
    // the supplier's own card was found by the file's VÖEN: the bill is tied to it
    expect(input("bill-vendor")).toBeNull()
    expect(document.body.textContent).toContain("Nümunə Təchizat MMC")
    expect(input("bill-billNumber").value).toBe("NT-2026/118")
    expect(input("bill-title").value).toBe("Ofis ləvazimatları")
    expect(input("bill-totalAmount").value).toBe("2360.00")
    expect(input("bill-currency").value).toBe("AZN")
    expect(input("bill-issueDate").value).toBe("2026-12-18")
    // not in the file: empty and said so, never a guess
    expect(input("bill-dueDate").value).toBe("")
    expect(marks()).toEqual({ vendor: "file", billNumber: "file", title: "file", totalAmount: "file", issueDate: "file", dueDate: "absent" })
    expect(document.querySelector('[data-testid="bill-read-vat"]')!.textContent).toBe("в том числе ƏDV 360,00 ₼")
    expect((document.getElementById("bill-notes") as HTMLTextAreaElement).value).toBe("в том числе ƏDV 360,00 ₼")
    // the file stands beside the form and among the bill's files
    expect(document.querySelector('[data-testid="bill-file-preview"]')!.textContent).toContain("hesab-NT-118.pdf")
    expect(queued()).toEqual(["hesab-NT-118.pdf"])

    // nothing was saved by the reading; the person saves — a draft, then its file
    expect(button("Создать счёт")).toBeUndefined()
    await press("Сохранить черновиком")
    expect(sent.slice(1)).toEqual([
      { method: "POST", url: "/api/finance/payables", body: {
        vendorId: "c-9", vendorName: "Nümunə Təchizat MMC", billNumber: "NT-2026/118", title: "Ofis ləvazimatları", totalAmount: 2360, currency: "AZN",
        issueDate: "2026-12-18", dueDate: null, category: null, notes: "в том числе ƏDV 360,00 ₼", status: "draft",
      } },
      { method: "POST", url: "/api/finance/payables/b-new/files", body: "hesab-NT-118.pdf" },
    ])
    expect(toasts.said).toEqual(["Черновик сохранён. Ничего не оплачено — долгом он станет после «В работу»."])
  })

  it("a field the person corrects is theirs: its mark goes, the others stay", async () => {
    await open()
    await press("Новый счёт")
    await read(pdf())
    await type("bill-billNumber", "NT-2026/119")
    await type("bill-dueDate", "2026-12-28")
    expect(marks()).toEqual({ vendor: "file", title: "file", totalAmount: "file", issueDate: "file" })
  })

  it("says what the file gave in a form that cannot be used, and does not let the bill be saved without it", async () => {
    reading = () => json({ data: { values: { vendorName: "«Nümunə Kağız» MMC", billNumber: "NK-441" }, gaps: { title: "absent", totalAmount: "unreadable", currency: "absent", issueDate: "absent", dueDate: "absent" }, vendor: null } })
    await open()
    await press("Новый счёт")
    await read(pdf("nk-441.pdf"))
    expect(marks()).toEqual({ vendor: "file", billNumber: "file", title: "absent", totalAmount: "unreadable", issueDate: "absent", dueDate: "absent" })
    expect([...document.querySelectorAll('[data-mark="unreadable"]')].map((mark) => mark.textContent)).toEqual(["не прочиталось"])
    // no card of this supplier: its name is in the field, as text
    expect(input("bill-vendor").value).toBe("«Nümunə Kağız» MMC")
    expect(input("bill-totalAmount").value).toBe("")
    await press("Сохранить черновиком")
    expect([...document.querySelectorAll('[data-testid^="bill-problem-"]')].map((one) => one.getAttribute("data-testid"))).toEqual(["bill-problem-title", "bill-problem-totalAmount"])
    expect(sent.map((one) => one.url)).toEqual(["/api/finance/payables/read-file"])
  })

  it("a file that cannot be read says why, and the bill is still entered by hand — as a bill, not a draft", async () => {
    await open()
    await press("Новый счёт")
    // not a bill's file: said before anything is sent
    await read(new File(["PK"], "hesab.docx"))
    expect(reader()!.getAttribute("data-step")).toBe("failed")
    expect(reader()!.textContent).toContain("Читается только PDF или фото")
    expect(sent).toEqual([])

    // no bill in the file
    reading = () => json({ error: "NOTHING_READ", code: "NOTHING_READ" }, 422)
    await read(pdf("reklam.pdf"))
    expect(reader()!.textContent).toContain("В этом файле счёт не найден")
    // Da Vinci is not there: the gateway's own words
    reading = () => json({ error: "Месячный лимит расходов на ИИ исчерпан.", code: "AI_UNAVAILABLE" }, 503)
    await read(pdf("hesab.pdf"))
    expect(reader()!.textContent).toContain("Месячный лимит расходов на ИИ исчерпан.")
    expect(marks()).toEqual({})
    // the last file chosen stays among the bill's files: it is still the bill's file
    expect(queued()).toEqual(["hesab.pdf"])

    await type("bill-vendor", "Bakcell")
    await type("bill-billNumber", "77")
    await type("bill-title", "Интернет")
    await type("bill-totalAmount", "120")
    await press("Создать счёт")
    const saved = sent.find((one) => one.url === "/api/finance/payables")!.body as Record<string, unknown>
    expect(saved.status).toBeUndefined()
    expect(saved.vendorName).toBe("Bakcell")
    expect(toasts.said).toEqual(["Счёт добавлен"])
  })

  it("another file takes the place of the first, in the form and among the bill's files", async () => {
    await open()
    await press("Новый счёт")
    await read(pdf("birinci.pdf"))
    reading = () => json({ data: { values: { vendorName: "«Nümunə Ofis» MMC", billNumber: "NO-77", totalAmount: "215.50" }, gaps: { title: "absent", currency: "absent", issueDate: "absent", dueDate: "absent" }, vendor: null } })
    await read(pdf("ikinci.pdf"))
    expect(queued()).toEqual(["ikinci.pdf"])
    expect(input("bill-billNumber").value).toBe("NO-77")
    expect(input("bill-vendor").value).toBe("«Nümunə Ofis» MMC")
    expect(document.querySelector('[data-testid="bill-file-preview"]')!.textContent).toContain("ikinci.pdf")
    expect(document.querySelector('[data-testid="bill-read-vat"]')).toBeNull()
  })

  it("is the window Da Vinci's job opens, and the word leaves the address", async () => {
    state.search = "tab=payables&job=bill-file"
    window.history.replaceState(null, "", "/finance?tab=payables&job=bill-file")
    await open()
    expect(reader()!.getAttribute("data-step")).toBe("idle")
    expect(window.location.search).toBe("?tab=payables")
  })

  it("is not opened for someone who may not enter a bill, and an existing bill has no such block", async () => {
    state.role = "viewer"
    state.search = "tab=payables&job=bill-file"
    await open()
    expect(reader()).toBeNull()
    state.role = "admin"
    state.search = ""
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await open()
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent?.trim() === "15")!.click() })
    await settle()
    expect(document.getElementById("bill-billNumber")).not.toBeNull()
    expect(reader()).toBeNull()
  })
})
