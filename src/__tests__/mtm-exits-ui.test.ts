// @vitest-environment jsdom
/**
 * The card's «İşdən çıxma» (owner 2026-12-24, step 2 of docs/module-plans/hr-pay-and-orders.md) — the real section in
 * jsdom, in Azerbaijani. The server behind `fetch` refuses by the rules the real one has (readExitInput); what it writes is
 * mtm-exits-postgres.test.ts's. People and dates are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const { EmployeeExitBand, EmployeeExitPanel } = await import("@/components/mtm/attendance-employee-exit")
import { EXIT_LIST_DEFAULT, readExitInput } from "@/lib/mtm/employment-exits"
import type { ExitPage, ExitView } from "@/lib/mtm/employment-exits-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const x = createTranslator({ locale: "az", messages: az, namespace: "personnelExit" })
const TODAY = "2026-12-24", CARD = "/api/v1/mtm/attendance/employees/elcin/exit"
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
let root: Root, container: HTMLDivElement, calls: Array<{ method: string; url: string; body: any }>, page: ExitPage, changed: number

const written = (over: Partial<ExitView> = {}): ExitView => ({ id: "exit1", state: "ahead", reason: "own", lastDay: "2026-12-30", noticeOn: "2026-12-01", number: "3-X", issuedOn: TODAY, ground: "", article: "",
  items: [{ id: "a", text: "Noutbuk", doneOn: null, doneBy: null }, { id: "b", text: "Ofisin açarı", doneOn: "2026-12-23", doneBy: "Aytən Quliyeva" }], signed: null, signedOn: null,
  document: { id: "doc", status: "waiting", waitingFor: "Rauf Səfərov" }, createdBy: "Aytən Quliyeva", cancelReason: null, settled: null, ...over })

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (url === CARD && method === "GET") return answer(page)
  if (url === CARD && method === "POST") {
    const read = readExitInput(body, TODAY, page.hiredOn!)
    if (!read.ok) return answer(null, 400, { code: "MTM_ATTENDANCE_EXIT_INVALID", problem: read.problem })
    page = { ...page, exit: written({ reason: body.reason, lastDay: body.lastDay, document: body.how === "send" ? { id: "doc", status: "waiting", waitingFor: "Rauf Səfərov" } : null }) }
    return answer({ id: "exit1", documentId: body.how === "send" ? "doc" : null, firstSigner: body.how === "send" ? "Rauf Səfərov" : null, delivery: body.how === "send" ? { whatsapp: "sent", email: null } : null }, 201)
  }
  if (url === `${CARD}/exit1`) {
    const exit = page.exit!
    if (body.action === "handover") page = { ...page, exit: { ...exit, items: body.add ? [...exit.items, { id: "c", text: body.add, doneOn: null, doneBy: null }] : body.remove ? exit.items.filter((one) => one.id !== body.remove) : exit.items.map((one) => (one.id === body.itemId ? { ...one, doneOn: body.done ? TODAY : null, doneBy: body.done ? "Aytən Quliyeva" : null } : one)) } }
    if (body.action === "paper") page = { ...page, exit: { ...exit, signed: "paper", signedOn: body.signedOn, document: null } }
    if (body.action === "cancel") page = { ...page, exit: null, cancelled: [{ ...exit, state: "cancelled", cancelReason: body.reason }] }
    if (body.action === "close") page = { ...page, dismissed: true, leftOn: exit.lastDay, exit: { ...exit, state: "left" } }
    return answer({ id: "exit1" })
  }
  return answer(null, 404)
}
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function render(element: ReturnType<typeof createElement> = createElement(EmployeeExitPanel, { agentId: "elcin", name: "Elçin Babayev", onChanged: () => { changed += 1 } })) {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: element }))); await settle()
}
const byTest = <E extends HTMLElement = HTMLElement>(id: string) => container.querySelector<E>(`[data-testid="${id}"]`)
const click = async (element: Element | null | undefined) => { expect(element, "the element to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const type = async (selector: string, value: string) => {
  const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
  expect(input, selector).toBeTruthy()
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }); await settle()
}
const focused = async (id: string) => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)) }); expect(document.activeElement?.id).toBe(id) }
const sent = (url = CARD) => calls.filter((call) => call.method === "POST" && call.url === url).map((call) => call.body)
const noRawWords = () => expect(container.textContent).not.toMatch(/personnel(Exit|Documents)\.|\{[a-z]+\}/i)

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []; changed = 0
  page = { today: TODAY, hiredOn: "2023-11-20", dismissed: false, leftOn: null, own: false, crmUser: false, editable: true, seesPay: true, position: "Mühasib", unit: "Mühasibatlıq",
    contract: { number: "ƏM-014", signedOn: "2023-11-18", endsOn: null }, company: { company: "Nümunə Ticarət MMC", director: "Rauf Səfərov", directorTitle: "Direktor" }, exit: null, cancelled: [], absences: [], leaveLeft: 26,
    items: [...EXIT_LIST_DEFAULT], property: [], companySigners: [{ id: "ayten", name: "Aytən Quliyeva" }, { id: "rauf", name: "Rauf Səfərov" }], reachable: true, nextNumber: "3-X" }
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("the card's «İşdən çıxma»", () => {
  it("asks why first, shows the order as it is filled in, and sends it to sign", async () => {
    await render()
    expect(container.querySelectorAll('[data-testid^="exit-reason-"]')).toHaveLength(7)
    expect(byTest("exit-submit"), "nothing else is asked before the reason").toBeNull()
    await click(byTest("exit-reason-own"))
    expect(byTest("exit-hint")!.textContent).toBe(x("reasons.own.hint"))
    await type("#exit-lastDay", "2026-12-30"); await type("#exit-noticeOn", "2026-12-01")
    for (const words of ["3-X", "Elçin Babayev", "30.12.2026", "01.12.2026", "ƏM-014"]) expect(container.textContent, words).toContain(words)
    await click(byTest("exit-submit"))
    expect(sent()[0]).toMatchObject({ reason: "own", lastDay: "2026-12-30", noticeOn: "2026-12-01", number: "3-X", issuedOn: TODAY, companySignerId: "rauf", how: "send", items: [...EXIT_LIST_DEFAULT] })
    expect(byTest("exit-tell")!.textContent).toBe(x("sent", { name: "Rauf Səfərov" }))
    expect(byTest("employee-exit")!.dataset.state).toBe("ahead"); expect(changed).toBe(1); noRawWords()
  })

  it("says what is missing at the field itself and sends nothing it could not write", async () => {
    await render(); await click(byTest("exit-reason-breach")); await click(byTest("exit-submit"))
    expect(container.textContent).toContain(x("problems.lastDay.required")); await focused("exit-lastDay")
    await type("#exit-lastDay", "2026-12-24"); await click(byTest("exit-submit"))
    expect(container.textContent).toContain(x("problems.ground.required")); await focused("exit-ground")
    await type("#exit-ground", "22.12.2026 tarixli izahat vərəqi")
    expect(container.textContent, "the words go with the mistake").not.toContain(x("problems.ground.required"))
    expect(byTest("exit-hint")!.querySelector("a")!.getAttribute("href")).toBe("/mtm/attendance/explanations")
  })

  it("asks for a date only where the reason has one, and takes the last day from a fixed-term contract", async () => {
    page = { ...page, contract: { ...page.contract, endsOn: "2027-01-15" } }
    await render(); await click(byTest("exit-reason-cut"))
    expect(container.querySelector('label[for="exit-noticeOn"]')!.textContent).toBe(x("warningDay"))
    await click(byTest("exit-reason-term"))
    expect(container.querySelector("#exit-noticeOn")).toBeNull(); expect(container.querySelector<HTMLInputElement>("#exit-lastDay")!.value).toBe("2027-01-15")
  })

  it("warns about sick leave and about leave after the last day, and still lets the person decide", async () => {
    page = { ...page, absences: [{ from: "2026-12-22", to: "2026-12-28", tone: "sick" }, { from: "2027-01-11", to: "2027-01-20", tone: "leave" }] }
    await render(); await click(byTest("exit-reason-cut")); await type("#exit-lastDay", "2026-12-28")
    expect(byTest("exit-warning-ill")!.textContent).toContain(x("warnings.ill")); expect(byTest("exit-warning-leaveAfter")!.textContent).toContain(x("warnings.leaveAfter"))
    expect(byTest<HTMLButtonElement>("exit-submit")!.disabled).toBe(false)
  })

  it("offers paper only when there is nowhere to send the link", async () => {
    page = { ...page, reachable: false }
    await render(); await click(byTest("exit-reason-agreed"))
    expect(byTest("exit-unreachable")).not.toBeNull(); expect(byTest<HTMLButtonElement>("exit-submit")!.disabled).toBe(true)
    await type("#exit-lastDay", "2026-12-31"); await click(byTest("exit-submit-paper"))
    expect(sent()[0]).toMatchObject({ how: "paper", reason: "agreed" }); expect(byTest("exit-tell")!.textContent).toBe(x("written"))
  })

  it("shows the days left, the three papers and what is handed over, and marks it with a press", async () => {
    page = { ...page, exit: written() }
    await render()
    expect(byTest("exit-head")!.textContent).toContain("30"); expect(byTest("exit-order-state")!.textContent).toBe(x("order.waitingFor", { name: "Rauf Səfərov" }))
    expect(["order", "settlement", "handover"].map((what) => byTest<HTMLAnchorElement>(`exit-file-${what}`)!.getAttribute("href"))).toEqual(["order", "settlement", "handover"].map((what) => `${CARD}/exit1/file?what=${what}`))
    expect(container.textContent).toContain("3 il 1 ay"); expect(container.textContent).toContain("26 gün")
    expect(byTest("exit-handover-count")!.textContent).toBe(x("handover.count", { done: 1, total: 2 }))
    await click(container.querySelector('[role="checkbox"][aria-label="Noutbuk"]'))
    expect(sent(`${CARD}/exit1`).at(-1)).toEqual({ action: "handover", itemId: "a", done: true }); expect(byTest("exit-handover-count")!.textContent).toBe(x("handover.count", { done: 2, total: 2 }))
    await type('[data-testid="exit-add"]', "Avtomobil"); await click(byTest("exit-add-yes"))
    expect(byTest<HTMLInputElement>("exit-add")!.value).toBe(""); expect(container.querySelector('[aria-label="Avtomobil"]')).not.toBeNull()
    await click(container.querySelector(`[aria-label="${x("handover.remove", { item: "Avtomobil" })}"]`)); expect(container.querySelector('[aria-label="Avtomobil"]')).toBeNull()
    noRawWords()
  })

  it("writes a signature on paper, and on the last day closes the sign-in after asking", async () => {
    page = { ...page, exit: written({ lastDay: TODAY, document: null }), crmUser: true }
    await render()
    await click(byTest("exit-paper")); await click(byTest("exit-ask-yes"))
    expect(sent(`${CARD}/exit1`).at(-1)).toEqual({ action: "paper", signedOn: TODAY }); expect(byTest("exit-send"), "a signed order is not sent again").toBeNull()
    await click(byTest("exit-close")); expect(byTest("exit-ask-close")!.textContent).toContain(x("closeNowAsk", { name: "Elçin Babayev" }))
    expect(sent(`${CARD}/exit1`)).toHaveLength(1)
    await click(byTest("exit-ask-yes"))
    expect(sent(`${CARD}/exit1`).at(-1)).toEqual({ action: "close" }); expect(byTest("employee-exit")!.dataset.state).toBe("left")
    expect(byTest("exit-crm-after")!.textContent).toContain(x("crmAfter")); expect(byTest("exit-cancel")).toBeNull()
  })

  it("cancels only with a reason, keeps the cancelled order below, and offers a new one", async () => {
    page = { ...page, exit: written() }
    await render(); await click(byTest("exit-cancel"))
    expect(byTest<HTMLButtonElement>("exit-ask-yes")!.disabled).toBe(true)
    await type("#exit-ask", "Fikrini dəyişdi"); await click(byTest("exit-ask-yes"))
    expect(sent(`${CARD}/exit1`).at(-1)).toEqual({ action: "cancel", reason: "Fikrini dəyişdi" })
    expect(byTest("exit-cancelled")!.textContent).toContain("Fikrini dəyişdi"); expect(byTest("exit-reason-own")).not.toBeNull()
  })

  it("asks for the hire date first, and lets nobody write their own order", async () => {
    let hire = 0
    page = { ...page, hiredOn: null }
    await render(createElement(EmployeeExitPanel, { agentId: "elcin", name: "Elçin Babayev", onHireDate: () => { hire += 1 } }))
    await click(byTest("exit-no-hire")!.querySelector("button")); expect(hire).toBe(1)
    await act(async () => root.unmount()); root = createRoot(container)
    page = { ...page, hiredOn: "2023-11-20", own: true, editable: false }
    await render(); expect(byTest("exit-own")!.textContent).toBe(x("own")); expect(byTest("exit-reason-own")).toBeNull()
  })

  it("tells the refusal of the server in words", async () => {
    page = { ...page, exit: written({ signed: "code", signedOn: TODAY, document: { id: "doc", status: "signed", waitingFor: null } }) }
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => init?.method === "POST" ? answer(null, 403, { code: "MTM_ATTENDANCE_EXIT_ADMIN_ONLY" }) : server(input, init)))
    await render(); await click(byTest("exit-cancel")); await type("#exit-ask", "Səhv"); await click(byTest("exit-ask-yes"))
    expect(byTest("exit-tell")!.textContent).toBe(x("errors.MTM_ATTENDANCE_EXIT_ADMIN_ONLY"))
  })

  it("puts the last day on top of the card, and nothing for who stays", async () => {
    let opened = 0
    const band = (revision: number) => createElement(EmployeeExitBand, { agentId: "elcin", revision, onOpen: () => { opened += 1 } })
    await render(band(0)); expect(byTest("employee-exit-band")).toBeNull()
    page = { ...page, exit: written() }
    await render(band(1)); expect(byTest("employee-exit-band")!.textContent).toContain(x("bandUnsigned")); expect(byTest("employee-exit-band")!.textContent).toContain(x("bandHandover", { done: 1, total: 2 }))
    await click(byTest("employee-exit-open")); expect(opened).toBe(1)
  })
})
