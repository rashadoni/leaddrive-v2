// @vitest-environment jsdom
/**
 * Personnel → «Vəzifələr» and the card's «Maaş və keçirilmə» (owner 2026-12-23, step 1 of
 * docs/module-plans/hr-pay-and-orders.md) — the real screens in jsdom, in Azerbaijani. The server behind `fetch` keeps what
 * is sent and refuses by the rules the real one has (src/lib/mtm/positions.ts, employment-changes.ts); what it does with it
 * is mtm-positions-postgres.test.ts's. People and sums are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }))
const { MtmAttendancePositionsPage } = await import("@/components/mtm/attendance-positions-page")
const { EmployeePayPanel } = await import("@/components/mtm/attendance-employee-pay")
import { readChangeInput } from "@/lib/mtm/employment-changes"
import { readInstructionBody, readPositionFields } from "@/lib/mtm/positions"
import type { EmploymentTerms, PayRoster } from "@/lib/mtm/employment-changes-store"
import type { PositionRow, PositionsPage } from "@/lib/mtm/positions-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const p = createTranslator({ locale: "az", messages: az, namespace: "personnelPositions" }), c = createTranslator({ locale: "az", messages: az, namespace: "personnelPay" })
const TODAY = "2026-12-23", BASE = "/api/v1/mtm/attendance/positions", CARD = "/api/v1/mtm/attendance/employees/gunel/changes"
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
const azn = (sum: number) => ({ cents: sum * 100, currency: "AZN" })
let root: Root, container: HTMLDivElement, calls: Array<{ method: string; url: string; body: any }>
let page: PositionsPage, terms: EmploymentTerms, roster: PayRoster

const seller: PositionRow = { id: "seller", name: "Satış meneceri", departmentId: "sales", teamId: null, unit: "Satış", headcount: 4, pay: azn(900), updatedAt: "2026-12-20T08:00:00Z",
  people: [{ id: "gunel", name: "Günel Həsənova", instruction: "signed" }, { id: "rauf", name: "Rauf Əliyev", instruction: "none" }], instruction: { id: "i1", version: 1, kind: "text", fileName: null, savedAt: "2026-12-20T08:00:00Z" } }
const boss: PositionRow = { id: "boss", name: "Satış rəhbəri", departmentId: "sales", teamId: null, unit: "Satış", headcount: 1, pay: azn(1400), updatedAt: "2026-12-20T08:00:00Z", people: [], instruction: null }

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (url === BASE && method === "GET") return answer(page)
  if (url === `${BASE}/from-cards`) { page = { ...page, positions: [seller, boss], unlisted: [] }; return answer({ added: 2 }) }
  if (url === `${BASE}/pay`) {
    if (method === "GET") return answer(roster)
    roster = { ...roster, people: roster.people.map((one) => { const sent = body.people.find((row: { agentId: string }) => row.agentId === one.id); return sent ? { ...one, pay: azn(Number(sent.pay)), since: body.from } : one }) }
    return answer({ written: body.people.length }, 201)
  }
  if (url === `${BASE}/settings`) { page = { ...page, payAdminOnly: body.payAdminOnly }; return answer(body) }
  if (url === `${BASE}/seller/instruction` && method === "GET") return answer({ body: { duties: "Müştərilərlə danışır", rights: "", responsibility: "", requirements: "" }, versions: [{ id: "i1", version: 1, kind: "text", fileName: null, savedAt: "2026-12-20T08:00:00Z", savedBy: "Aytən" }] })
  if (url === `${BASE}/boss/instruction` && method === "GET") return answer({ body: null, versions: [] })
  if (url.endsWith("/instruction") && method === "PUT") { const read = readInstructionBody(body); return read.ok ? answer({ id: "i2", version: 2, changed: true }) : answer(null, 400, { code: "MTM_ATTENDANCE_INSTRUCTION_INVALID", problem: read.problem }) }
  if (url === `${BASE}/seller/instruction/send`) return answer({ batchId: "b", total: 1, delivered: 1, notDelivered: 0 }, 201)
  if ((url === BASE && method === "POST") || method === "PATCH") { const read = readPositionFields(body); return read.ok ? answer({ id: "new", renamed: method === "PATCH" ? 2 : 0 }) : answer(null, 400, { code: "MTM_ATTENDANCE_POSITION_INVALID", problem: read.problem }) }
  if (method === "DELETE") return answer({ id: "boss" })
  if (url === CARD && method === "GET") return answer(terms)
  if (url === CARD && method === "POST") { const read = readChangeInput(body, TODAY, { pay: terms.current.pay }); return read.ok ? answer({ id: "new", documentId: "doc", firstSigner: "Elçin Quliyev", delivery: { whatsapp: null, email: "sent" } }, 201) : answer(null, 400, { code: "MTM_ATTENDANCE_CHANGE_INVALID", problem: read.problem }) }
  if (url.startsWith(`${CARD}/`)) return answer({ id: "x", state: "active" })
  return answer(null, 404)
}

const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
async function render(element: ReturnType<typeof createElement>) {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: element }))); await settle()
}
const byTest = <E extends HTMLElement = HTMLElement>(id: string, scope: ParentNode = container) => scope.querySelector<E>(`[data-testid="${id}"]`)
const allBy = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const click = async (element: Element | null | undefined) => { expect(element, "the element to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const type = async (selector: string, value: string) => {
  const input = container.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector)!
  expect(input, selector).toBeTruthy()
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value); input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true })) }); await settle()
}
/** The cursor goes to the field a moment after the words appear beside it. */
const focused = async (id: string) => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)) }); expect(document.activeElement?.id).toBe(id) }
const sent = (method: string, url: string) => calls.filter(call => call.method === method && call.url === url).map(call => call.body)
/** A raw key or a raw {placeholder} on the screen is a missing word. */
const noRawWords = () => expect(container.textContent).not.toMatch(/personnel(Pay|Positions|Documents)\.|\{[a-z]+\}/i)

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []
  window.history.replaceState(null, "", "/mtm/attendance/positions")
  page = { positions: [seller, boss], unlisted: [], withoutPosition: 0, departments: [{ id: "sales", name: "Satış" }], teams: [], seesPay: true, payAdminOnly: false, isAdmin: true, currency: "AZN", max: 500 }
  roster = { today: TODAY, currency: "AZN", seesPay: true, people: [
    { id: "gunel", name: "Günel Həsənova", position: "Satış meneceri", unit: "Satış", pay: null, since: null, suggested: azn(900), open: true, own: false, waiting: null },
    { id: "orxan", name: "Orxan Quliyev", position: "Satış rəhbəri", unit: "Satış", pay: azn(1400), since: "2026-10-01", suggested: azn(1400), open: false, own: false, waiting: "scheduled" },
    { id: "me", name: "Aytən Quliyeva", position: "Kadrlar", unit: "", pay: null, since: null, suggested: null, open: true, own: true, waiting: null },
  ] }
  terms = { today: TODAY, currency: "AZN", seesPay: true, editable: true, own: false, current: { position: "Satış meneceri", unit: "Satış", pay: azn(900), since: "2026-10-01", additions: [] }, firstPay: { open: true, from: "2026-10-01" },
    changes: [{ id: "first", kind: "start", state: "active", effectiveFrom: "2026-10-01", effectiveTo: null, initiative: null, number: null, issuedOn: null, before: { position: "Satış meneceri", unit: "Satış", pay: null }, after: { position: "Satış meneceri", unit: "Satış", pay: azn(900) }, allowance: null, actingFor: null, reason: "", signed: null, signedOn: null, document: null, instructionVersion: null, createdAt: "2026-10-01T08:00:00Z", createdBy: "Aytən", cancelReason: null, cancellable: false }],
    positions: [{ id: "boss", name: "Satış rəhbəri", unit: "Satış", headcount: 1, occupied: 0, pay: azn(1400), instructionVersion: 1, current: false }, { id: "full", name: "Baş mühasib", unit: "Mühasibatlıq", headcount: 1, occupied: 1, pay: null, instructionVersion: null, current: false }, { id: "seller", name: "Satış meneceri", unit: "Satış", headcount: 4, occupied: 2, pay: azn(900), instructionVersion: 1, current: true }],
    colleagues: [{ id: "orxan", name: "Orxan Quliyev", position: "Satış rəhbəri" }], companySigners: [{ id: "admin", name: "Elçin Quliyev" }], reachable: true, nextNumber: "12-D", contract: { number: "ƏM-014", signedOn: "2025-08-18" }, company: { company: "Nümunə MMC", director: "Elçin Quliyev", directorTitle: "Direktor" } }
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("Personnel → «Vəzifələr»", () => {
  it("starts with one press: the positions of the cards become the list, with places, salaries and who signed", async () => {
    page = { ...page, positions: [], unlisted: [{ name: "Satış meneceri", departmentId: "sales", teamId: null, people: 2 }, { name: "Anbardar", departmentId: null, teamId: null, people: 1 }] }
    await render(createElement(MtmAttendancePositionsPage))
    expect(byTest("positions-first")!.textContent).toContain("2 vəzifə"); expect(byTest("positions-figures")).toBeNull(); expect(byTest("positions-table-pdf")).toBeNull()
    await click(byTest("positions-gather"))
    expect(byTest("positions-tell")!.textContent).toBe(p("gathered", { count: 2 }))
    expect(allBy("position-row").map(row => [row.dataset.position, byTest("position-places", row)!.textContent, byTest("position-pay", row)!.textContent, byTest("position-instruction", row)!.textContent])).toEqual([
      ["Satış meneceri", "4 yerdən 2 tutulub, 2 boş", "900,00 ₼", "Təlimat: 2 nəfərdən 1 imzalayıb"], ["Satış rəhbəri", "1 yerdən 0 tutulub, 1 boş", "1 400,00 ₼", "Təlimat yoxdur"]])
    // Four places at 900 and one at 1 400.
    expect(byTest("positions-figure-fund")!.textContent).toContain("5 000,00 ₼"); expect(byTest("positions-figure-vacant")!.textContent).toContain("3")
    noRawWords()
  })

  it("opens a position on its people and sends the job description to who has not read it", async () => {
    await render(createElement(MtmAttendancePositionsPage))
    await click(allBy("position-open")[0])
    expect(new URL(window.location.href).searchParams.get("position")).toBe("seller")
    expect(byTest("position-people")!.textContent).toContain("Günel Həsənova" + p("reader.signed")); expect(byTest("position-people")!.querySelector("a")!.getAttribute("href")).toBe("/mtm/attendance/people/gunel?tab=pay")
    expect(byTest("position-remove")).toBeNull()
    expect(byTest("position-instruction-send")!.textContent).toBe(p("sendInstruction", { count: 1 }))
    await click(byTest("position-instruction-send"))
    expect(sent("POST", `${BASE}/seller/instruction/send`)).toHaveLength(1); expect(byTest("positions-tell")!.textContent).toBe(p("instructionSent", { total: 1 }))
    // One nobody holds may go, after a question.
    await click(allBy("position-open")[1]); await click(byTest("position-remove")); expect(sent("DELETE", `${BASE}/boss`)).toHaveLength(0)
    await click(byTest("position-remove-yes")); expect(sent("DELETE", `${BASE}/boss`)).toHaveLength(1)
    noRawWords()
  })

  it("writes a job description from a sample and says at the section what it lacks", async () => {
    await render(createElement(MtmAttendancePositionsPage))
    await click(allBy("position-open")[1]); await click(byTest("position-instruction-edit"))
    await click(byTest("instruction-save"))
    expect(byTest("field-problem")!.textContent).toBe(p("problems.duties.required")); await focused("instruction-duties")
    await click(byTest("instruction-sample"))
    expect(container.querySelector<HTMLTextAreaElement>("#instruction-duties")!.value).toContain("rəhbərinin tapşırıqlarını"); expect(byTest("instruction-sample")).toBeNull()
    await type("#instruction-duties", "Komandanı idarə edir")
    await click(byTest("instruction-save"))
    expect(sent("PUT", `${BASE}/boss/instruction`).at(-1)).toMatchObject({ duties: "Komandanı idarə edir", rights: expect.stringContaining("təklif vermək") })
    expect(byTest("positions-tell")!.textContent).toBe(p("instructionSaved", { version: 2 }))
  })

  it("keeps a new position, and says a wrong field at the field", async () => {
    await render(createElement(MtmAttendancePositionsPage))
    await click(byTest("position-new")); await type("#position-name", "Kuryer"); await type("#position-headcount", "iki"); await click(byTest("position-save"))
    expect(byTest("field-problem")!.textContent).toBe(p("problems.headcount.range"))
    await type("#position-headcount", "2"); await type("#position-pay", "650,50"); await type("#position-unit-unit", "sales"); await click(byTest("position-save"))
    expect(sent("POST", BASE).at(-1)).toMatchObject({ name: "Kuryer", headcount: "2", pay: "650,50", departmentId: "sales", teamId: null })
    expect(byTest("position-form")).toBeNull()
  })

  it("shows no sum and asks for none when salaries are the administrator's alone", async () => {
    page = { ...page, seesPay: false, isAdmin: false, payAdminOnly: true, positions: [{ ...seller, pay: null }] }
    await render(createElement(MtmAttendancePositionsPage))
    expect(container.textContent).not.toMatch(/₼|maaş yazılmayıb/); expect(byTest("positions-tab-pay")).toBeNull(); expect(byTest("positions-figure-fund")).toBeNull(); expect(byTest("positions-pay-admin-only")).toBeNull()
    await click(byTest("position-open")); await click(byTest("position-edit")); expect(container.querySelector("#position-pay")).toBeNull()
    await click(byTest("position-save")); expect(sent("PATCH", `${BASE}/seller`).at(-1)).not.toHaveProperty("pay")
  })

  it("writes down everybody's salary at once, from the position's, and leaves who has an order to their card", async () => {
    await render(createElement(MtmAttendancePositionsPage)); await click(byTest("positions-tab-pay"))
    expect(byTest("pay-roster")!.textContent).toContain(p("rosterMissing", { count: 1 }))
    const row = (id: string) => container.querySelector<HTMLElement>(`[data-person="${id}"]`)!
    expect(row("orxan").querySelector("input")).toBeNull(); expect(row("orxan").textContent).toContain(p("changeScheduled")); expect(row("me").querySelector("input")).toBeNull(); expect(row("me").textContent).toContain(p("ownRow"))
    expect(byTest<HTMLButtonElement>("roster-save")!.disabled).toBe(true)
    await click(byTest("roster-fill")); expect(row("gunel").querySelector("input")!.value).toBe("900")
    await type("#roster-gunel", "920"); await click(byTest("roster-save"))
    expect(sent("POST", `${BASE}/pay`)).toEqual([{ from: "2026-12-01", people: [{ agentId: "gunel", pay: "920" }] }])
    expect(row("gunel").textContent).toContain("1 dekabr 2026"); noRawWords()
  })
})

describe("an employee's card → «Maaş və keçirilmə»", () => {
  const show = () => render(createElement(EmployeePayPanel, { agentId: "gunel", name: "Günel Həsənova" }))
  it("moves a person: the order is on the screen while it is written, the salary comes with the position", async () => {
    await show()
    expect(byTest("pay-now-salary")!.textContent).toContain("900,00 ₼"); expect(byTest("pay-now-salary")!.textContent).toContain("1 oktyabr 2026")
    await click(byTest("pay-start-transfer"))
    const choices = [...container.querySelectorAll("#pay-positionId option")].map(option => option.textContent)
    expect(choices).toEqual(["Seçin", "Satış rəhbəri · Satış — 1 boş yer", "Baş mühasib · Mühasibatlıq — boş yer yoxdur"])
    await click(byTest("pay-submit")); expect(byTest("field-problem")!.textContent).toBe(c("problems.positionId.required")); await focused("pay-positionId")
    await type("#pay-positionId", "full"); expect(byTest("pay-no-vacancy")).not.toBeNull()
    await type("#pay-positionId", "boss"); expect(byTest("pay-no-vacancy")).toBeNull()
    expect(container.querySelector<HTMLInputElement>("#pay-pay")!.value).toBe("1400")
    const paper = byTest("document-paper")!.textContent!
    for (const words of ["ƏMR № 12-D", "Başqa vəzifəyə keçirilmə haqqında", "Satış meneceri, Satış", "Satış rəhbəri, Satış", "900,00 AZN əvəzinə 1 400,00 AZN", "№ ƏM-014, 18.08.2025", "Direktor Elçin Quliyev"]) expect(paper).toContain(words)
    expect([...byTest("pay-papers")!.children].map(item => item.textContent)).toEqual(["1. Əmr", "2. Əmək müqaviləsinə əlavə razılaşma", "3. Vəzifə təlimatı: Satış rəhbəri"])
    await click(byTest("pay-submit"))
    expect(sent("POST", CARD).at(-1)).toMatchObject({ kind: "transfer", how: "send", positionId: "boss", pay: "1400", effectiveFrom: TODAY, initiative: "agreed", number: "12-D", companySignerId: "admin", withInstruction: true })
    expect(byTest("pay-form")).toBeNull(); expect(byTest("pay-tell")!.textContent).toContain("Elçin Quliyev"); noRawWords()
  })

  it("warns that the company tells a month ahead when it decides by itself, and asks why", async () => {
    await show(); await click(byTest("pay-start-salary")); await type("#pay-pay", "850")
    expect(byTest("pay-notice")).toBeNull(); await click(byTest("pay-initiative-company")); expect(byTest("pay-notice")!.textContent).toBe(c("monthNotice"))
    await type("#pay-effectiveFrom", "2027-01-23"); expect(byTest("pay-notice")).toBeNull()
    await click(byTest("pay-submit-paper")); expect(byTest("field-problem")!.textContent).toBe(c("problems.reason.required"))
    await type("#pay-reason", "Ştat dəyişikliyi"); await click(byTest("pay-submit-paper"))
    expect(sent("POST", CARD).at(-1)).toMatchObject({ kind: "salary", how: "paper", initiative: "company", reason: "Ştat dəyişikliyi" }); expect(byTest("pay-tell")!.textContent).toBe(c("writtenPaper"))
  })

  it("says what waits for whom, and takes a signature on paper or a cancellation with its reason", async () => {
    const line = terms.changes[0]
    terms = { ...terms, firstPay: { open: false, from: null }, changes: [
      { ...line, id: "raise", kind: "salary", state: "late", effectiveFrom: "2026-12-20", initiative: "agreed", number: "11-D", before: { ...line.before, pay: azn(900) }, after: { ...line.after, pay: azn(1050) }, document: { id: "d", status: "waiting", waitingFor: "Elçin Quliyev" }, cancellable: true },
      { ...line, id: "older", kind: "salary", effectiveFrom: "2026-11-01", number: "9-D", cancellable: true }, line] }
    await show()
    // The salary replaced since is history; the last one signed is in force.
    expect(allBy("pay-change-state").map(item => item.textContent).slice(1)).toEqual([c("state.active"), c("state.replaced")])
    expect(byTest("pay-first-open")).toBeNull()
    const [waiting] = allBy("pay-change"); expect(waiting.textContent).toContain("900,00 ₼ → 1 050,00 ₼"); expect(byTest("pay-change-state", waiting)!.textContent).toBe("İmza gözləyir: Elçin Quliyev"); expect(waiting.textContent).toContain(c("lateHint"))
    // One change of salary at a time; standing in for somebody is another matter.
    expect(byTest<HTMLButtonElement>("pay-start-transfer")!.disabled).toBe(true); expect(byTest<HTMLButtonElement>("pay-start-acting")!.disabled).toBe(false)
    expect(byTest("change-send", waiting)).toBeNull()
    await click(byTest("change-paper", waiting)); await click(byTest("change-ask-yes"))
    expect(sent("POST", `${CARD}/raise`)).toEqual([{ action: "paper", signedOn: TODAY }])
    await click(byTest("change-more", allBy("pay-change")[0])!.closest("button") ?? byTest("change-more")); await click(byTest("change-cancel"))
    expect(byTest<HTMLButtonElement>("change-ask-yes")!.disabled).toBe(true); await type("#change-ask", "Səhv məbləğ"); await click(byTest("change-ask-yes"))
    expect(sent("POST", `${CARD}/raise`).at(-1)).toEqual({ action: "cancel", reason: "Səhv məbləğ" }); noRawWords()
  })

  it("writes the first salary without an order, and offers nothing to HR on their own card or without the right", async () => {
    terms = { ...terms, current: { ...terms.current, pay: null, since: null }, firstPay: { open: true, from: null }, changes: [] }
    await show(); await click(byTest("pay-first-open")); expect(container.querySelector<HTMLInputElement>("#pay-effectiveFrom")!.value).toBe("2026-12-01")
    await type("#pay-pay", "900"); await click(byTest("pay-first-save"))
    expect(sent("POST", `${BASE}/pay`)).toEqual([{ from: "2026-12-01", people: [{ agentId: "gunel", pay: "900" }] }])
    terms = { ...terms, own: true, editable: false }; await act(async () => root.unmount()); root = createRoot(container); await show()
    expect(byTest("pay-own")!.textContent).toBe(c("own")); expect(byTest("pay-start-salary")).toBeNull(); expect(byTest("pay-first-open")).toBeNull()
    terms = { ...terms, own: false, seesPay: false }; await act(async () => root.unmount()); root = createRoot(container); await show()
    expect(byTest("pay-hidden")!.textContent).toBe(c("hidden")); expect(byTest("pay-now-salary")).toBeNull()
  })
})
