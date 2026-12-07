// @vitest-environment jsdom

import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const who = vi.hoisted(() => ({ id: "u-me", role: "manager" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: who.id, role: who.role } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join(",")})` : key),
}))
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
// the sentence of a hint, readable without a pointer
vi.mock("@/components/hint", () => ({
  Hint: ({ text, children }: { text: string; children: ReactElement }) => createElement("span", { "data-hint": text }, children),
}))

import ContractDeadlinesPage from "@/app/(dashboard)/contracts/milestones/page"

/**
 * «Сроки и обязательства» of all contracts (owner 2026-12-05, mock «Договоры: четыре экрана», «Давай»), on real
 * React in jsdom with the server stood in by `fetch`; keys stand in for the translated words.
 *
 *  - The dates contracts have by themselves stand in one list with the deadlines people added, and every row says
 *    where it came from — with the sentence behind «из договора» and «нашёл ИИ».
 *  - A row «из договора» leads to the step that removes it: a claim letter about the invoice, «Продлить», or the
 *    decision about auto-renewal made right there by the contract's own route.
 *  - «Добавить срок» works on this page: it says what is missing and posts to the chosen contract.
 *  - An empty page says how deadlines come to be and offers the one step that makes the first.
 */
const DAY = 86_400_000
const at = (offsetDays: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) + offsetDays * DAY).toISOString()

const base = { completedAt: null, status: "pending", party: "ours", repeat: null, eventText: null, eventAt: null, afterEventDays: null, afterEventWorkingDays: false, remindDaysBefore: null, clauseRef: null, contractId: "c-1", contractNumber: "2026-09", contractTitle: "Xidmət", companyName: "«Sahil Tədris Mərkəzi» MMC" }
const autoBase = { contractId: "c-2", contractNumber: "2026-03", contractTitle: "Daşıma", counterpartyName: "«Şimal Nəqliyyat» ASC", ownerUserId: "u-me", ownerName: "Aytən Quliyeva", party: "ours", contractInForce: true }

let added: Array<Record<string, unknown>> = []
let own: Array<Record<string, unknown>> = []
let invoices = true
let contracts: Array<Record<string, unknown>> = []
let contractsTotal = 0
let postAnswer: { status: number; body: unknown } = { status: 201, body: { success: true, data: { id: "new-1" } } }
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  who.id = "u-me"
  who.role = "manager"
  sent.length = 0
  toastSuccess.mockReset()
  toastError.mockReset()
  invoices = true
  postAnswer = { status: 201, body: { success: true, data: { id: "new-1" } } }
  added = [
    { ...base, id: "by-hand", label: "Передать клиенту доступы", dueAt: at(-4), ownerUserId: "u-elvin", ownerName: "Elvin Qasımov", createdByName: "Aytən Quliyeva", foundByAi: false },
    { ...base, id: "by-ai", label: "Поставить оборудование", dueAt: null, eventText: "Оплата аванса", afterEventDays: 10, afterEventWorkingDays: true, ownerUserId: "u-elvin", ownerName: "Elvin Qasımov", createdByName: "Aytən Quliyeva", foundByAi: true },
    { ...base, id: "theirs", label: "Копия страхового полиса", dueAt: at(200), party: "counterparty", ownerUserId: "u-me", ownerName: "Aytən Quliyeva", createdByName: null, foundByAi: false },
  ]
  own = [
    { ...autoBase, id: "invoice:inv-1", kind: "invoice", contractId: "c-1", contractNumber: "2026-09", dueAt: at(-7), party: "counterparty", invoice: { id: "inv-1", number: "2026-031", amount: 1180, currency: "AZN" } },
    { ...autoBase, id: "notice:c-2", kind: "notice", dueAt: at(3), renewal: { end: at(33), nextEnd: at(398), months: 12 } },
    { ...autoBase, id: "end:c-3", kind: "end", contractId: "c-3", contractNumber: "2026-05", counterpartyName: "Kamran Əliyev", dueAt: at(5), ownerUserId: "u-elvin", ownerName: "Elvin Qasımov" },
  ]
  contracts = [
    { id: "c-1", contractNumber: "2026-09", title: "Xidmət", counterpartyName: "«Sahil Tədris Mərkəzi» MMC" },
    { id: "c-2", contractNumber: "2026-03", title: "Daşıma", counterpartyName: "«Şimal Nəqliyyat» ASC" },
  ]
  contractsTotal = 3
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url.startsWith("/api/v1/contract-milestones/automatic")) return json({ success: true, data: { rows: own, invoices, contracts, contractsTotal } })
      if (url.startsWith("/api/v1/contract-milestones?")) return json({ success: true, data: added })
      if (url === "/api/v1/contracts/people") return json({ success: true, data: [{ id: "u-me", name: "Aytən Quliyeva", email: "a@x.az", opens: true }, { id: "u-elvin", name: "Elvin Qasımov", email: "e@x.az", opens: true }, { id: "u-out", name: "Kənar", email: "k@x.az", opens: false }] })
      if (url.endsWith("/auto-renewal")) {
        own = own.filter((row) => row.id !== "notice:c-2")
        return json({ success: true, data: { contract: {} } })
      }
      if (url.endsWith("/milestones") && method === "POST") return json(postAnswer.body, postAnswer.status)
      return json({ success: true, data: {} })
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = <T extends HTMLElement = HTMLElement>(testId: string, scope: ParentNode = container) => scope.querySelector<T>(`[data-testid="${testId}"]`)
const byText = (text: string, scope: ParentNode = container) => [...scope.querySelectorAll<HTMLElement>("button, a")].find((b) => b.textContent?.trim() === text)
async function click(el: Element | null | undefined) {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
async function type(el: HTMLInputElement | HTMLSelectElement | null, value: string) {
  if (!el) throw new Error("no field")
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => { setter.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })) })
  await flush()
}
async function mount() {
  await act(async () => root.render(createElement(ContractDeadlinesPage)))
  await flush()
}
const rowIds = () => [...container.querySelectorAll<HTMLElement>('[data-testid^="deadline-row-"], [data-testid^="deadline-auto-"]')].map((el) => el.dataset.testid!.replace(/^deadline-(row|auto)-/, ""))

describe("«Сроки и обязательства» of all contracts", () => {
  it("lists what contracts say by themselves with what people added, and every row says where it came from", async () => {
    await mount()
    // one list, by day: the overdue invoice and deadline first, then the week's, then later and the waiting one
    expect(rowIds()).toEqual(["invoice:inv-1", "by-hand", "notice:c-2", "end:c-3", "theirs", "by-ai"])
    expect(q("deadlines-group-overdue")!.textContent).toContain("group_overdue(2)")
    expect(q("deadlines-group-week")!.textContent).toContain("group_week(2)")
    expect(q("deadlines-group-waiting")!.textContent).toContain("group_waiting(1)")

    const invoice = q("deadline-auto-invoice:inv-1")!
    expect(invoice.textContent).toContain("autoInvoice(2026-031,1 180,00 AZN)")
    expect(invoice.textContent).toContain("sideTheirs")
    expect(q("deadline-source-invoice:inv-1")!.textContent).toBe("srcContract")
    expect(q("deadline-source-invoice:inv-1")!.closest("[data-hint]")!.getAttribute("data-hint")).toBe("hintInvoice")
    const notice = q("deadline-auto-notice:c-2")!
    expect(notice.textContent).toContain("autoNotice")
    expect(notice.textContent).toMatch(/autoNoticeSub\(\d\d\.\d\d\.\d{4}\)/)
    // the hint says how the day was counted: the end and the thirty days to object
    expect(q("deadline-source-notice:c-2")!.closest("[data-hint]")!.getAttribute("data-hint")).toMatch(/^hintNotice\(\d\d\.\d\d\.\d{4},30\)$/)
    expect(q("deadline-auto-end:c-3")!.textContent).toContain("autoEndSub")
    expect(q("deadline-source-end:c-3")!.closest("[data-hint]")!.getAttribute("data-hint")).toBe("hintEnd")

    expect(q("deadline-source-by-hand")!.textContent).toBe("srcManual(Aytən Quliyeva)")
    expect(q("deadline-source-by-ai")!.textContent).toBe("srcAi(Aytən Quliyeva)")
    expect(q("deadline-source-by-ai")!.closest("[data-hint]")!.getAttribute("data-hint")).toBe("hintAi")
    expect(q("deadline-source-theirs")!.textContent).toBe("srcManualNoName")

    // the buttons carry how many they would show; «Мои» and «откуда» narrow the same list
    expect(q("deadlines-everybody")!.textContent).toBe("everybody6")
    expect(q("deadlines-mine")!.textContent).toBe("mine3")
    expect(q("deadlines-from-contract")!.textContent).toBe("fromContract3")
    expect(q("deadlines-from-added")!.textContent).toBe("fromAdded3")
    await click(q("deadlines-mine"))
    expect(rowIds()).toEqual(["invoice:inv-1", "notice:c-2", "theirs"])
    expect(q("deadlines-from-contract")!.textContent).toBe("fromContract2")
    await click(q("deadlines-from-added"))
    expect(rowIds()).toEqual(["theirs"])
    await click(q("deadlines-from-contract"))
    expect(rowIds()).toEqual(["invoice:inv-1", "notice:c-2"])
    expect(container.textContent).toContain("footAuto")
  })

  it("a filter that leaves nothing says so and gives the way back", async () => {
    own = []
    await mount()
    await click(q("deadlines-from-contract"))
    expect(q("deadlines-none")!.textContent).toContain("noneFiltered")
    await click(byText("showAll"))
    expect(rowIds()).toEqual(["by-hand", "theirs", "by-ai"])
  })

  it("a row «из договора» leads to the step that removes it", async () => {
    await mount()
    // the owed invoice: a claim letter from the contract's card, about this invoice and its day
    const remind = q<HTMLAnchorElement>("deadline-remind-invoice:inv-1")!
    expect(remind.textContent).toBe("remindClient")
    expect(remind.getAttribute("href")).toBe(`/contracts/c-1?letter=claim&invoiceNo=2026-031&invoiceDue=${at(-7).slice(0, 10)}`)
    // the end of a contract: its «Продлить» window
    expect(q<HTMLAnchorElement>("deadline-renew-c-3")!.getAttribute("href")).toBe("/contracts/c-3?renew=1")

    // the last day to object: two answers, right here
    expect(q("deadline-keep-c-2")).toBeNull()
    await click(q("deadline-decide-c-2"))
    expect(q("deadline-stop-c-2")!.textContent).toBe("actStop")
    await click(q("deadline-keep-c-2"))
    expect(sent.find((s) => s.method === "PUT")).toMatchObject({ url: "/api/v1/contracts/c-2/auto-renewal", body: { action: "keep" } })
    expect(toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/^keptDone\(\d\d\.\d\d\.\d{4}\)$/))
    // read again: the server no longer lists it
    expect(rowIds()).not.toContain("notice:c-2")
  })

  it("an invoice of a contract no longer in force opens the contract instead of a letter; a reader only opens", async () => {
    own = [{ ...own[0], contractInForce: false }, own[1]]
    await mount()
    expect(q("deadline-remind-invoice:inv-1")).toBeNull()
    expect(byText("actOpen", q("deadline-auto-invoice:inv-1")!)!.getAttribute("href")).toBe("/contracts/c-1")
    await act(async () => root.unmount())
    root = createRoot(container)

    who.id = "u-reader"
    who.role = "sales"
    await mount()
    expect(q("deadline-page-add")).toBeNull()
    expect(q("deadline-decide-c-2")).toBeNull()
    expect(byText("actOpen", q("deadline-auto-notice:c-2")!)!.getAttribute("href")).toBe("/contracts/c-2")
    // …and marks nothing they do not watch
    expect(byText("done", q("deadline-row-by-hand")!)).toBeUndefined()
  })

  it("«Добавить срок» says what is missing, then posts to the chosen contract and shows the new row to everybody", async () => {
    await mount()
    await click(q("deadlines-mine"))
    await click(q("deadline-page-add"))
    const form = q("deadline-page-form")!
    // people who cannot open contracts are not offered as the one who watches
    expect([...form.querySelectorAll("#dl-owner option")].map((o) => o.textContent)).toEqual(["fOwnerNone", "Aytən Quliyeva", "Elvin Qasımov"])
    expect(form.querySelector<HTMLSelectElement>("#dl-owner")!.value).toBe("u-me")
    expect(form.textContent).toContain("formNote")

    await click(q("deadline-page-save"))
    expect([...form.querySelectorAll('[role="alert"]')].map((el) => el.textContent)).toEqual(["errLabel", "errContract", "errDate"])
    expect(sent.some((s) => s.method === "POST")).toBe(false)

    await type(form.querySelector<HTMLInputElement>("#dl-label"), "  Передать акт сверки ")
    await type(form.querySelector<HTMLSelectElement>("#dl-contract"), "c-2")
    await type(form.querySelector<HTMLInputElement>("#dl-date"), at(-1).slice(0, 10))
    await click(q("deadline-page-save"))
    expect([...form.querySelectorAll('[role="alert"]')].map((el) => el.textContent)).toEqual(["errPast"])

    await type(form.querySelector<HTMLInputElement>("#dl-date"), at(9).slice(0, 10))
    await click(byText("partyTheirsLong", form))
    await type(form.querySelector<HTMLSelectElement>("#dl-owner"), "u-elvin")
    added = [...added, { ...base, id: "new-1", contractId: "c-2", label: "Передать акт сверки", dueAt: at(9), party: "counterparty", ownerUserId: "u-elvin", ownerName: "Elvin Qasımov", createdByName: "Aytən Quliyeva", foundByAi: false }]
    await click(q("deadline-page-save"))
    expect(sent.find((s) => s.method === "POST")).toMatchObject({
      url: "/api/v1/contracts/c-2/milestones",
      body: { label: "Передать акт сверки", dueAt: at(9).slice(0, 10), party: "counterparty", ownerUserId: "u-elvin" },
    })
    expect(toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/^addedDone\(/))
    expect(q("deadline-page-form")).toBeNull()
    // it is somebody else's: «Мои» would hide what was just added, so the list goes back to everybody's
    expect(q("deadlines-everybody")!.getAttribute("aria-pressed")).toBe("true")
    expect(q("deadline-row-new-1")!.className).toContain("ring-2")
  })

  it("a refusal of the server stays in the form, in words", async () => {
    await mount()
    await click(q("deadline-page-add"))
    const form = q("deadline-page-form")!
    await type(form.querySelector<HTMLInputElement>("#dl-label"), "Акт")
    await type(form.querySelector<HTMLSelectElement>("#dl-contract"), "c-1")
    await type(form.querySelector<HTMLInputElement>("#dl-date"), at(2).slice(0, 10))
    postAnswer = { status: 400, body: { error: "x", code: "OWNER_NOT_FOUND" } }
    await click(q("deadline-page-save"))
    expect(form.querySelector('[role="alert"]')!.textContent).toBe("errOwner")
    expect(q("deadline-page-form")).not.toBeNull()
  })

  it("an empty page says how deadlines come to be: the first contract when there is none, «Добавить срок» when there are", async () => {
    added = []
    own = []
    contracts = []
    contractsTotal = 0
    await mount()
    const empty = q("deadlines-empty")!
    expect(empty.textContent).toContain("waysTitle")
    expect(empty.textContent).toContain("waysTextNone")
    for (const key of ["way1", "way1Text", "way2Text", "way3Text"]) expect(empty.textContent).toContain(key)
    expect(q<HTMLAnchorElement>("deadlines-first-contract")!.getAttribute("href")).toBe("/contracts/new")
    // no filters over nothing, and no second «Добавить срок» in the header
    expect(q("deadlines-mine")).toBeNull()
    expect(q("deadline-page-add")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)

    // contracts exist, nothing is due: the step is a deadline of one's own; without Finance invoices are not promised
    contracts = [{ id: "c-1", contractNumber: "2026-09", title: "Xidmət", counterpartyName: null }]
    contractsTotal = 1
    invoices = false
    await mount()
    expect(q("deadlines-empty")!.textContent).toContain("waysTextSome")
    expect(q("deadlines-empty")!.textContent).toContain("way1TextNoInvoices")
    expect(q("deadlines-first-contract")).toBeNull()
    await click(q("deadlines-empty-add"))
    // the only contract is already chosen
    expect(q("deadline-page-form")!.querySelector<HTMLSelectElement>("#dl-contract")!.value).toBe("c-1")
  })

  it("a request that got no answer at all says so in words, and the row is there to press again (audit 2026-12-05)", async () => {
    await mount()
    // the network goes for everything that writes; reading still works
    const answering = globalThis.fetch
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" || init?.method === "PUT") { sent.push({ url, method: init.method, body: null }); throw new TypeError("Failed to fetch") }
      return answering(url, init)
    }))

    const row = q("deadline-row-by-hand")!
    await click(byText("done", row))
    expect(sent.find((x) => x.method === "POST")?.url).toBe("/api/v1/contracts/c-1/milestones/by-hand/progress")
    expect(toastError).toHaveBeenCalledWith("errSave")
    expect(toastSuccess).not.toHaveBeenCalled()
    // not left spinning: the same button can be pressed again
    expect((byText("done", q("deadline-row-by-hand")!) as HTMLButtonElement).disabled).toBe(false)

    await click(q("deadline-decide-c-2"))
    await click(q("deadline-keep-c-2"))
    expect(toastError).toHaveBeenLastCalledWith("decideFailed")
    expect(toastSuccess).not.toHaveBeenCalled()
    // the decision is still to be made: the row stays
    expect(rowIds()).toContain("notice:c-2")
    expect(toastError.mock.calls.flat().join(" ")).not.toContain("Failed to fetch")
  })

  it("reads every open deadline, not the first 200: the route's pages are read to the last (owner 2026-12-07, «пофикси»)", async () => {
    // 450 open deadlines: three pages of the route's 200
    const many = Array.from({ length: 450 }, (_, i) => ({
      ...base, id: `d-${i}`, label: `Срок ${i}`, dueAt: at(10 + (i % 300)), ownerUserId: "u-me", ownerName: "Aytən Quliyeva", createdByName: null, foundByAi: false,
    }))
    const answering = globalThis.fetch
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/v1/contract-milestones?")) {
        sent.push({ url, method: "GET", body: null })
        const params = new URL(url, "http://x").searchParams
        const page = Number(params.get("page") ?? "1")
        const size = Number(params.get("pageSize"))
        const data = many.slice((page - 1) * size, page * size)
        return { ok: true, status: 200, json: async () => ({ success: true, data, pagination: { total: many.length, page, pageSize: size, totalPages: Math.ceil(many.length / size) } }) } as Response
      }
      return answering(url, init)
    }))
    await mount()
    const reads = sent.filter((x) => x.url.startsWith("/api/v1/contract-milestones?")).map((x) => new URL(x.url, "http://x").searchParams.get("page"))
    expect(reads.sort()).toEqual(["1", "2", "3"])
    // the last page's deadline is on the page with the first one
    expect(rowIds()).toContain("d-0")
    expect(rowIds()).toContain("d-449")
    expect(rowIds().filter((id) => id.startsWith("d-"))).toHaveLength(450)
  })
})
