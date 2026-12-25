// @vitest-environment jsdom
/**
 * Personnel → papers, property and deadlines on the screen (step 4 of docs/module-plans/hr-pay-and-orders.md): the real
 * components in jsdom, in Azerbaijani, the server behind `fetch`. A tile opens one short flow; what is wrong is said at its
 * field; what somebody may not see is not offered. People and sums are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MtmAttendanceDocumentsPage } from "@/components/mtm/attendance-documents-page"
import { EmployeePropertyPanel } from "@/components/mtm/attendance-employee-property"
import { MtmAttendancePropertyPage } from "@/components/mtm/attendance-property-page"
import { PersonnelDeadlines } from "@/components/mtm/attendance-deadlines"
import { readTemplateFields, templateStart } from "@/lib/mtm/employee-templates"
import type { CertificateRow, CertificatesPage } from "@/lib/mtm/certificates-store"
import type { PropertyBook, PropertyPage, PropertyRow } from "@/lib/mtm/employee-property-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const words = (namespace: string) => createTranslator({ locale: "az", messages: az, namespace })
const c = words("personnelCertificates"), p = words("personnelProperty"), d = words("personnelDocuments"), l = words("personnelDeadlines")
const API = "/api/v1/mtm/attendance", TODAY = "2026-12-24"
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
let crowd: PropertyBook["people"] | null = null
let root: Root, container: HTMLDivElement, calls: Array<{ method: string; url: string; body: any }>, seesPay: boolean, certificates: CertificatesPage, property: PropertyPage, refusal: { code: string; problem?: string; detail?: unknown } | null, deadlines: unknown[]

const ask = (over: Partial<CertificateRow> = {}): CertificateRow => ({ id: "ask1", kind: "pay", state: "asked", addressee: "Nümunə Bank", note: "Kredit üçün", asked: true, askedAt: `${TODAY}T08:00:00Z`, number: null, issuedOn: null, delivery: null, declineReason: null, employee: { id: "elcin", name: "Elçin Babayev", position: "Mühasib" }, own: false, ...over })
const thing = (over: Partial<PropertyRow> = {}): PropertyRow => ({ id: "t1", name: "Dell noutbuk", number: "SN-204", note: null, issuedOn: "2026-12-20", issuedBy: "Aytən", returnedOn: null, returnedBy: null, ...over })
const people = [{ id: "elcin", name: "Elçin Babayev", position: "Mühasib", team: null, reachable: true, own: false }, { id: "ayten", name: "Aytən Quliyeva", position: "Kadrlar", team: null, reachable: true, own: true }]
const templates = () => templateStart({ today: TODAY, nextNumbers: { contract: "1-ƏM", hire: "1-K", trip: "1-E", bonus: "1-P", thanks: "1-Ş", reprimand: "1-T" }, position: "Mühasib", department: "Mühasibatlıq", hireDate: "2026-12-20", contract: { number: null, signedOn: null, probationMonths: 3 }, seesPay, pay: "1 400", weeklyHours: 40, leaveDays: 21 })

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (method === "POST" && refusal) return answer(null, 409, refusal)
  if (url === `${API}/documents`) return answer({ documents: [], batches: [], readyOrders: [], more: false })
  if (url === `${API}/documents/batch`) return answer({ people, savedTemplates: [] })
  if (url.startsWith(`${API}/certificates?agentId=`)) return answer({ details: { employee: "Babayev Elçin", company: { company: "Nümunə MMC", director: "Rauf Səfərov", directorTitle: "Direktor" }, position: "Mühasib", unit: "", hiredOn: "2023-11-20", pay: url.includes("kind=pay") ? { cents: 140_000, currency: "AZN" } : null } })
  if (url === `${API}/certificates` && method === "GET") return answer(certificates)
  if (url.startsWith(`${API}/certificates`) && method === "POST") { const row = ask({ state: "ready", number: body.number, issuedOn: body.issuedOn, delivery: body.delivery }); certificates = { ...certificates, waiting: [], done: [row] }; return answer(row) }
  if (url === `${API}/employees/elcin/documents` && method === "GET") return answer({ documents: [], leaveOrders: [], company: { company: "Nümunə MMC", director: "Rauf Səfərov", directorTitle: "Direktor" }, templates: templates(), currency: "AZN", savedTemplates: [], companySigners: [{ id: "rauf", name: "Rauf Səfərov" }], reachable: { phone: true, email: true }, manageable: true,
    contractParties: { company: { name: "Nümunə MMC", director: "Rauf Səfərov", directorTitle: "Direktor", voen: null, address: "Bakı", phone: null, email: null }, person: { name: "Babayev Elçin", fin: "••••O01", docKind: "id_card", docNumber: "••••001", docIssuedOn: null, docIssuedBy: null, address: null, phone: null } } })
  if (url === `${API}/employees/elcin/documents` && method === "POST") return answer({ firstSigner: "Rauf Səfərov", delivery: { whatsapp: null, email: "sent" } }, 201)
  if (url === `${API}/employees/elcin/property` && method === "GET") return answer(property)
  if (url === `${API}/employees/elcin/property` && method === "POST") { property = { ...property, held: [...body.items.map((one: PropertyRow, at: number) => thing({ ...one, id: `n${at}` })), ...property.held] }; return answer({ issued: 1 }, 201) }
  if (url === `${API}/employees/elcin/property/t1`) { property = { ...property, held: property.held.filter(one => one.id !== "t1"), returned: [thing({ returnedOn: TODAY })] }; return answer({ id: "t1" }) }
  if (url === `${API}/employees/elcin/property/act`) return answer({ firstSigner: "Elçin Babayev", delivery: { whatsapp: "sent", email: null } }, 201)
  if (url === `${API}/property`) return answer({ held: [{ ...thing(), employee: { id: "elcin", name: "Elçin Babayev", position: "Mühasib", left: false } }, { ...thing({ id: "t9", name: "Telefon", number: "T-9" }), employee: { id: "vusal", name: "Vüsal Kərimov", position: "Sürücü", left: true } }], returned: [], people: crowd ?? people, more: false } as PropertyBook)
  if (url.startsWith(`${API}/deadlines`)) { if (method === "POST") deadlines = body.closed ? [] : deadlines; return answer(method === "POST" ? { closed: body.closed } : { today: TODAY, deadlines }) }
  return answer(null, 404)
}
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const render = async (element: ReactElement) => { await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: element }))); await settle() }
const byTest = <E extends HTMLElement = HTMLElement>(id: string) => container.querySelector<E>(`[data-testid="${id}"]`)
const click = async (element: Element | null | undefined) => { expect(element, "the element to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const type = async (selector: string, value: string) => {
  const input = container.querySelector<HTMLInputElement>(selector)!
  expect(input, selector).toBeTruthy()
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }); await settle()
}
const posted = () => calls.filter((call) => call.method === "POST")
const noRawWords = () => expect(container.textContent).not.toMatch(/personnel(Certificates|Property|Documents|Deadlines)\.|\{[a-z]+\}/i)

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []; seesPay = true; refusal = null
  certificates = { today: TODAY, waiting: [ask()], done: [], nextNumber: "5-A", marks: { signature: true, stamp: true }, seesPay: true }
  crowd = null; property = { today: TODAY, held: [thing()], returned: [], editable: true, reachable: true, companySigners: [{ id: "rauf", name: "Rauf Səfərov" }], act: null, usedNames: ["Dell noutbuk"] }
  deadlines = [{ employee: { id: "orxan", name: "Orxan Əliyev", position: null }, kind: "document", dueOn: "2026-12-29", left: 5, own: false }]
  window.history.replaceState(null, "", "/mtm/attendance/documents")
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("Personnel → «Sənədlər» with the papers of step 4", () => {
  it("stands by occasion, and hides what names a salary from whoever does not see salaries", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    expect([...container.querySelectorAll('[data-testid="document-wall"] h3')].map((one) => one.textContent)).toEqual([d("occasions.hiring"), d("occasions.work"), d("occasions.certificates"), d("occasions.own")])
    for (const id of ["contract", "hire", "bonus", "thanks", "reprimand"]) expect(byTest(`document-tile-template-${id}`), id).toBeTruthy()
    expect(byTest("document-tile-certificate-pay")).toBeTruthy(); noRawWords()
    await act(async () => root.unmount()); root = createRoot(container); certificates = { ...certificates, seesPay: false }
    await render(createElement(MtmAttendanceDocumentsPage))
    for (const id of ["template-contract", "template-bonus", "certificate-pay"]) expect(byTest(`document-tile-${id}`), id).toBeNull()
    expect(byTest("certificate-make"), "somebody asks about their salary — an administrator answers").toBeNull(); expect(container.textContent).toContain(c("payHidden"))
  })

  it("makes the certificate somebody asked for: two questions, the sheet beside them, one press", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    await click(byTest("certificate-make"))
    expect(byTest("certificate-note")!.textContent).toContain("Kredit üçün")
    for (const said of ["Babayev Elçin", "20.11.2023", "1 400,00 AZN", "Nümunə Bank", "№ 5-A"]) expect(byTest("certificate-sheet")!.textContent, said).toContain(said)
    await click(byTest("certificate-delivery-paper")); expect(byTest("certificate-sheet")!.textContent).toContain(c("sheetByHand"))
    await click(byTest("certificate-delivery-file")); await click(byTest("certificate-issue"))
    expect(posted()[0]).toMatchObject({ url: `${API}/certificates/ask1`, body: { action: "issue", number: "5-A", issuedOn: TODAY, delivery: "file", addressee: "Nümunə Bank" } })
    expect(byTest("certificate-done")!.textContent).toContain("5-A"); expect(byTest("certificate-open")!.getAttribute("href")).toBe(`${API}/certificates/ask1/file`); noRawWords()
  })

  it("prints one when the company keeps no signature, and says at the number that it is taken", async () => {
    certificates = { ...certificates, waiting: [], marks: { signature: false, stamp: false } }
    await render(createElement(MtmAttendanceDocumentsPage))
    await click(byTest("document-tile-certificate-work"))
    // Somebody's own card is not in the list: an administrator makes theirs.
    expect([...container.querySelectorAll('[data-testid="certificate-person"]')]).toHaveLength(1)
    await click(byTest("certificate-person"))
    expect(byTest<HTMLButtonElement>("certificate-delivery-file")!.disabled).toBe(true); expect(container.textContent).toContain(c("marksWhere"))
    refusal = { code: "MTM_ATTENDANCE_CERTIFICATE_INVALID", problem: "number:taken" }
    await click(byTest("certificate-issue")); expect(container.textContent).toContain(c("problems.any.taken")); expect(container.querySelector("#certificate-number")).toBeTruthy()
    refusal = null; await type("#certificate-number", "6-A"); await click(byTest("certificate-issue"))
    expect(posted().at(-1)).toMatchObject({ url: `${API}/certificates`, body: { agentId: "elcin", kind: "work", number: "6-A", delivery: "paper" } })
  })

  it("declines with a reason the person will read", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    await click(byTest("certificate-decline")); expect(byTest<HTMLButtonElement>("certificate-decline-yes")!.disabled).toBe(true)
    await type('[data-testid="certificate-decline-reason"]', "Maaş hələ yazılmayıb"); await click(byTest("certificate-decline-yes"))
    expect(posted()[0].body).toEqual({ action: "decline", reason: "Maaş hələ yazılmayıb" })
  })

  it("shows the whole contract with what it would leave blank, and does not send it without the company's signature", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    await click(byTest("document-tile-template-contract")); await click(byTest("send-person"))
    const sheet = byTest("document-contract")!
    for (const said of ["ƏMƏK MÜQAVİLƏSİ № 1-ƏM", "1 400,00 AZN", "həftədə 40 saatdır", "Tərəflər"]) expect(sheet.textContent, said).toContain(said)
    expect(byTest("contract-gaps")!.textContent).toContain(d("gaps.voen")); expect(byTest("contract-gaps")!.textContent).toContain(d("gaps.address"))
    expect(byTest("template-field-endsOn") ?? container.querySelector("#template-endsOn"), "an open-ended contract has no last day").toBeNull()
    await click(byTest("template-change-term")); await click(byTest("template-term-fixed")); await click(byTest("send-next"))
    expect(byTest("template-problem-endsOn")!.textContent).toBe(d("fieldProblem.required"))
    await type("#template-endsOn", "2027-12-31"); expect(sheet.textContent).toContain("31.12.2027"); await click(byTest("send-next"))
    await click(byTest("send-signer-remove")); await click(byTest("send-submit"))
    expect(byTest("send-error")!.textContent).toBe(d("errors.signerRequired")); expect(posted()).toHaveLength(0)
    const select = byTest<HTMLSelectElement>("send-company-signer")!
    await act(async () => { select.value = "rauf"; select.dispatchEvent(new Event("change", { bubbles: true })) }); await settle(); await click(byTest("send-submit"))
    expect(posted()[0].body).toMatchObject({ source: "template", templateKey: "contract", companySignerId: "rauf", fields: { term: "fixed", endsOn: "2027-12-31", pay: "1 400" } }); noRawWords()
  })

  it("names everything the card lacks at once, and picks a bonus's month from a list", async () => {
    refusal = null; const missing = { code: "MTM_ATTENDANCE_EMPLOYEE_HIRE_REQUIRED", problem: "MTM_ATTENDANCE_EMPLOYEE_HIRE_REQUIRED,MTM_ATTENDANCE_CERTIFICATE_NO_POSITION" }
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).startsWith(`${API}/certificates?agentId=`) ? answer(null, 409, missing) : server(input, init)))
    await render(createElement(MtmAttendanceDocumentsPage)); await click(byTest("document-tile-certificate-work")); await click(byTest("certificate-person"))
    for (const code of missing.problem.split(",")) expect(byTest("certificate-error")!.textContent).toContain(c(`errors.${code}`))
    expect(byTest("certificate-error")!.querySelector("a")!.getAttribute("href")).toBe("/mtm/attendance/people/elcin?tab=main")
    await click(byTest("certificate-cancel")); await click(byTest("document-tile-template-bonus")); await click(byTest("send-person"))
    const months = [...container.querySelectorAll<HTMLOptionElement>("#template-month option")]
    expect(months.map((one) => one.value)).toEqual(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]); expect(months[2].textContent).toContain("dekabr"); expect(months[2].selected).toBe(true)
  })

  it("opens a reprimand from an explanation with the person and the days already there", async () => {
    window.history.replaceState(null, "", "/mtm/attendance/documents?template=reprimand&person=elcin&happenedOn=2026-12-20&explainedOn=2026-12-21")
    await render(createElement(MtmAttendanceDocumentsPage))
    expect(container.querySelector<HTMLInputElement>("#template-happenedOn")!.value).toBe("2026-12-20"); expect(container.querySelector<HTMLInputElement>("#template-explainedOn")!.value).toBe("2026-12-21")
    expect(window.location.search).toBe("")
    await click(byTest("send-next")); expect(byTest("template-problem-reason")).toBeTruthy()
    await type("#template-reason", "Xəbərdarlıq etmədən gecikib"); await click(byTest("send-next")); await click(byTest("send-submit"))
    const sent = posted()[0].body
    expect(sent.templateKey).toBe("reprimand"); expect(readTemplateFields("reprimand", sent.fields, TODAY).ok).toBe(true)
  })
})

describe("the card's «Əmlak» and the page of it", () => {
  it("gives a thing by its usual name, says whose number it is, takes one back", async () => {
    let changed = 0
    await render(createElement(EmployeePropertyPanel, { agentId: "elcin", name: "Elçin Babayev", onChanged: () => { changed += 1 } }))
    await click(byTest("property-add"))
    const usual = [...container.querySelectorAll<HTMLButtonElement>('[data-testid="property-usual"]')]; expect(usual.map((one) => one.textContent)).toContain(p("usual.phone"))
    await click(usual.find((one) => one.textContent === p("usual.phone"))); expect(document.activeElement?.id).toBe("property-number")
    await type("#property-number", "SN-7"); refusal = { code: "MTM_ATTENDANCE_PROPERTY_INVALID", problem: "number:taken", detail: { holder: "Vüsal Kərimov", index: 0 } }
    await click(byTest("property-give")); expect(container.textContent).toContain(p("problems.numberTakenBy", { name: "Vüsal Kərimov" }))
    refusal = null; await type("#property-number", "SN-8"); await click(byTest("property-give"))
    expect(posted().at(-1)!.body).toEqual({ items: [{ name: p("usual.phone"), number: "SN-8", note: "", issuedOn: TODAY }] })
    expect(byTest("property-tell")!.textContent).toBe(p("given", { thing: p("usual.phone") })); expect(changed).toBe(1)
    expect(container.querySelector<HTMLInputElement>("#property-name")!.value, "ready for the next thing").toBe("")
    await click([...container.querySelectorAll('[data-testid="property-return"]')].at(-1)); expect(posted().at(-1)).toMatchObject({ url: `${API}/employees/elcin/property/t1`, body: { action: "return" } })
    await click(byTest("property-past")); expect(byTest("property-past-row")!.textContent).toContain("Dell noutbuk"); noRawWords()
  })

  it("sends the act for the person alone or with the company", async () => {
    await render(createElement(EmployeePropertyPanel, { agentId: "elcin", name: "Elçin Babayev" }))
    await click(byTest("property-act-open")); await click(byTest("property-act-send"))
    expect(posted()[0]).toMatchObject({ url: `${API}/employees/elcin/property/act`, body: { companySignerId: null } }); expect(byTest("property-tell")!.textContent).toBe(d("sentOk", { name: "Elçin Babayev" }))
  })

  it("the page puts first who has left and kept a thing, and finds by a number", async () => {
    await render(createElement(MtmAttendancePropertyPage))
    const cards = () => [...container.querySelectorAll('[data-testid="property-person"] a')].map((one) => one.textContent)
    expect(cards()).toEqual(["Vüsal Kərimov", "Elçin Babayev"]); expect(byTest("property-left")!.textContent).toBe(p("leftKept", { count: 1 }))
    await type('[data-testid="property-search"]', "sn-204"); expect(cards()).toEqual(["Elçin Babayev"]); noRawWords()
  })

  it("says that more people can be given a thing than the twelve it shows, and finds the thirteenth by name", async () => {
    crowd = Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, name: i === 12 ? "Zaur Nəbiyev" : `Əməkdaş ${i + 1}`, position: "Anbardar" }))
    await render(createElement(MtmAttendancePropertyPage)); await click(byTest("property-page-give"))
    const shown = () => [...container.querySelectorAll('[data-testid="property-page-person"]')].map((one) => one.textContent)
    expect(shown()).toHaveLength(12); expect(byTest("property-page-more")!.textContent).toBe(p("morePeople", { count: 1 }))
    await type('[data-testid="property-page-who"] input', "zaur"); expect(shown().join()).toContain("Zaur Nəbiyev"); expect(byTest("property-page-more")).toBeNull(); noRawWords()
  })

  it("does not say «has not taken anything yet» of somebody who returned everything", async () => {
    property = { ...property, held: [], returned: [thing({ returnedOn: TODAY })] }
    await render(createElement(EmployeePropertyPanel, { agentId: "elcin", name: "Elçin Babayev" }))
    expect(byTest("property-none")!.textContent).toBe(p("noneNow", { name: "Elçin Babayev" })); noRawWords()
  })
})

describe("«Yaxınlaşan müddətlər»", () => {
  it("names the day and what is left, goes away when it is dealt with, and comes back when pressed by mistake", async () => {
    const kept = deadlines
    await render(createElement(PersonnelDeadlines, {}))
    expect(byTest("deadline-row")!.textContent).toContain("Orxan Əliyev"); expect(byTest("deadline-row")!.textContent).toContain(l("left", { count: 5 })); noRawWords()
    await click(byTest("deadline-close")); expect(posted()[0].body).toEqual({ agentId: "orxan", kind: "document", dueOn: "2026-12-29", closed: true }); expect(byTest("deadline-row")).toBeNull()
    deadlines = kept; await click(byTest("deadline-undo")); expect(posted()[1].body).toMatchObject({ closed: false }); expect(byTest("deadline-row")).toBeTruthy()
  })

  it("is not there when nothing is near", async () => { deadlines = []; await render(createElement(PersonnelDeadlines, {})); expect(byTest("personnel-deadlines")).toBeNull() })
})
