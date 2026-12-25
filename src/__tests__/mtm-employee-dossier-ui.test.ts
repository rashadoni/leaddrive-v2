// @vitest-environment jsdom
/**
 * Personnel → an employee's card as a wall of tiles, and the personal file in five of them (owner 2026-12-20, mock
 * «Панель, карточка сотрудника, SİMA» — «Давай»; since 2026-12-22 tiles in place of tabs — «как же запутаны тут
 * карточки», mock `docs/mockups/personnel-card` — «Давай»). The real page in jsdom, in Azerbaijani; the server behind `fetch` answers
 * with the same rules the real route uses (src/lib/mtm/employee-dossier.ts), so what the screen sends is what the
 * server reads. People and numbers are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }))
// The leave section reads its own address; mtm-leave-ui.test.ts draws it.
vi.mock("@/components/mtm/leave/leave-employee", () => ({ LeaveEmployeeSection: () => createElement("div", { "data-testid": "leave-employee" }) }))
const { MtmAttendanceEmployeePage } = await import("@/components/mtm/attendance-employee-page")
import type { AttendanceEmployeeDetail } from "@/lib/mtm/attendance-employee-contract"
import { dossierProblem, dossierSecrets, dossierToKeep, dossierView, emptyDossier, employeeDossierInput, type EmployeeDossier } from "@/lib/mtm/employee-dossier"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const d = createTranslator({ locale: "az", messages: az, namespace: "personnelDossier" })
const TODAY = "2026-12-20", CARD = "/api/v1/mtm/attendance/employees/aynur", FILE = `${CARD}/dossier`
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
let root: Root, container: HTMLDivElement
/** What the server keeps: the file, its version, and whether this reader may change it. */
let kept: { dossier: EmployeeDossier; version: number; editable: boolean }
let calls: Array<{ method: string; url: string; body: any }>
/** The salary in force, once somebody wrote it down. */
let salary: { cents: number; currency: string } | null

const detail: AttendanceEmployeeDetail = { timezone: "Asia/Baku", today: TODAY, teams: [], departments: [], managers: [], month: null,
  employee: { id: "aynur", name: "Aynur Məmmədova", phone: "+994501112233", email: null, role: "EMPLOYEE", status: "ACTIVE", loginEditable: true, position: "Mühasib", personnelNumber: "0007", teamId: null, teamName: null,
    departmentId: null, departmentName: null, managerId: null, included: true, participationVersion: null, history: [], todayMark: null } }
const view = () => dossierView(kept.dossier, { version: kept.version, updatedAt: kept.version ? new Date("2026-12-19T08:00:00Z") : null, editable: kept.editable }, TODAY)

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (url === CARD) return answer(detail)
  if (url === FILE && method === "GET") return answer(view())
  if (url === `${FILE}/reveal` && method === "POST") return answer(dossierSecrets(kept.dossier))
  if (url === FILE && method === "PUT") {
    const parsed = employeeDossierInput.safeParse(body)
    if (!parsed.success) return answer(null, 400, { code: "MTM_ATTENDANCE_DOSSIER_INVALID", field: parsed.error.issues[0]!.path.join("."), problem: "INVALID" })
    const problem = dossierProblem(parsed.data, TODAY)
    if (problem) return answer(null, 400, { code: "MTM_ATTENDANCE_DOSSIER_INVALID", field: problem.field, problem: problem.code })
    if (parsed.data.expectedVersion !== kept.version) return answer(null, 409, { code: "MTM_ATTENDANCE_DOSSIER_STALE" })
    kept = { ...kept, dossier: dossierToKeep(parsed.data, kept.dossier), version: kept.version + 1 }
    return answer(view())
  }
  if (url === `${CARD}/changes`) return answer({ today: TODAY, currency: "AZN", seesPay: true, editable: true, own: false, current: { position: "Mühasib", unit: "", pay: salary, since: salary ? "2026-12-01" : null, additions: [] }, firstPay: { open: true, from: null }, changes: [], positions: [], colleagues: [], companySigners: [], reachable: true, nextNumber: "1-D", contract: { number: null, signedOn: null }, company: { company: "Nümunə MMC", director: "", directorTitle: "" } })
  if (url === "/api/v1/mtm/attendance/positions/pay" && method === "POST") { salary = { cents: 90000, currency: "AZN" }; return answer({ written: 1 }, 201) }
  return answer(null, 404)
}

const settle = async (ms = 0) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) }) }
async function render() {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: createElement(MtmAttendanceEmployeePage, { agentId: "aynur", back: "/mtm/attendance/people?tab=employees" }) })))
  await settle()
}
const byTest = <E extends HTMLElement = HTMLElement>(id: string) => container.querySelector<E>(`[data-testid="${id}"]`)
const field = (name: string) => container.querySelector<HTMLInputElement | HTMLSelectElement>(`#dossier-${name.replace(/\./g, "-")}`)!
async function fill(name: string, value: string) {
  await act(async () => { const input = field(name); Object.getOwnPropertyDescriptor(input.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })) })
}
const click = async (element: Element | null | undefined) => { expect(element, "the element to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const tile = (name: string) => byTest<HTMLButtonElement>(`employee-tile-${name}`)!
/** Opens a section and, when it is a text, its fields. */
const change = async (name: string) => { await click(tile(name)); const edit = byTest("employee-edit"); if (edit) await click(edit) }
const more = async (name: string) => { await click(byTest("employee-more")); await click(byTest(`employee-more-${name}`)) }
const button = (scope: Element, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)
const puts = () => calls.filter(call => call.method === "PUT")

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []; salary = null
  const dossier = emptyDossier()
  dossier.person = { ...dossier.person, legalName: "Məmmədova Aynur Rauf qızı", birthDate: "1992-04-11", fin: "5JK2P7Q", docNumber: "AA 1234567", registeredAddress: "Bakı şəh., Nümunə küç. 12" }
  dossier.family.maritalStatus = "married"
  dossier.contract = { ...dossier.contract, number: "ƏM-2023/014", signedOn: "2023-02-01" }
  kept = { dossier, version: 2, editable: true }
  window.history.replaceState(null, "", "/mtm/attendance/people/aynur")
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("Personnel → an employee's card in tiles, with the personal file", () => {
  it("stands as tiles that say what is inside or what is missing, and opens one section at a time as text", async () => {
    await render()
    expect([...container.querySelectorAll('[data-testid^="employee-tile-"][aria-expanded] b')].map(item => item.textContent)).toEqual(["Şəxsiyyət sənədi", "Ünvan və yaxın adam", "Ailə", "Təhsil və hərbi uçot", "Vəzifə və əlaqə", "Maaş və keçirilmə", "Əmək müqaviləsi", "Məzuniyyət", "Sənədlər", "Əmlak"])
    // Nothing is open and there is not one field on the page.
    expect(container.querySelector("#employee-panel")).toBeNull(); expect(container.querySelectorAll("input, select")).toHaveLength(0)
    expect(tile("person").textContent).toContain("••••567"); expect(tile("address").textContent).toContain("Nümunə küç. 12"); expect(tile("contract").textContent).toContain("№ ƏM-2023/014")
    expect(byTest("employee-tile-education-missing")!.textContent).toBe(d("tileMissing", { fields: d("gap.education") }))
    expect(byTest("employee-tile-main-missing")!.textContent).toBe(d("tileMissing", { fields: "işə qəbul tarixi" }))
    expect(byTest("dossier-summary")!.textContent).toContain("1 məlumat çatmır")
    await click(tile("person"))
    expect(tile("person").getAttribute("aria-expanded")).toBe("true")
    expect(new URL(window.location.href).searchParams.get("tab")).toBe("person")
    const read = byTest("dossier-view-person")!
    expect(read.textContent).toContain("11 aprel 1992"); expect(read.querySelectorAll("input, select")).toHaveLength(0)
    await click(tile("family"))
    expect(byTest("dossier-view-person")).toBeNull(); expect(byTest("dossier-view-family")!.textContent).toContain(d("marital.married"))
    await click(byTest("employee-panel-close"))
    expect(container.querySelector("#employee-panel")).toBeNull(); expect(document.activeElement).toBe(tile("family"))
    expect(new URL(window.location.href).searchParams.get("tab")).toBeNull()
  })

  it("stops saying there is no salary the moment one is written", async () => {
    await render(); expect(byTest("employee-tile-pay-missing")!.textContent).toBe(d("tilePayMissing"))
    await click(tile("pay")); await click(byTest("pay-first-open"))
    await act(async () => { const input = container.querySelector<HTMLInputElement>("#pay-pay")!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "900"); input.dispatchEvent(new Event("input", { bubbles: true })) })
    await click(byTest("pay-first-save")); await settle(20)
    expect(salary).not.toBeNull(); expect(tile("pay").getAttribute("aria-expanded")).toBe("true"); expect(byTest("employee-tile-pay-missing")).toBeNull()
  })

  it("keeps the rare things under «Daha çox»", async () => {
    await render(); expect(byTest("employees-history")).toBeNull()
    await more("history"); expect(byTest("employees-history")).not.toBeNull()
    await more("setup"); expect(container.querySelector("#employee-participation")).not.toBeNull(); expect(byTest("employees-history")).toBeNull()
    await more("remove"); expect(byTest("attendance-employee-remove")).not.toBeNull()
    await click(tile("leave")); expect(byTest("leave-employee")).not.toBeNull()
  })

  it("opens the section the address names, and the place a missing part is written", async () => {
    window.history.replaceState(null, "", "/mtm/attendance/people/aynur?tab=contract")
    await render()
    expect(tile("contract").getAttribute("aria-expanded")).toBe("true")
    expect(byTest("dossier-view-contract")!.textContent).toContain("ƏM-2023/014")
    // «+ Yaz» in the place of the missing value, and the name of the gap above the tiles, lead to the same field.
    await click(tile("education")); await click(byTest("dossier-need-education")); await settle(80)
    expect(document.activeElement?.id).toBe("dossier-education-add")
    await click(byTest("employee-cancel")); await click(byTest("employee-panel-close")); await click(byTest("dossier-gap-education")); await settle(80)
    expect(tile("education").getAttribute("aria-expanded")).toBe("true"); expect(document.activeElement?.id).toBe("dossier-education-add")
  })

  it("asks for what is missing one question at a time and saves each answer by itself", async () => {
    kept.dossier.person.fin = null; kept.dossier.contract.number = null
    await render()
    const ask = () => byTest("dossier-ask")!, reply = async (value: string) => { await act(async () => { const input = container.querySelector<HTMLInputElement>("#dossier-answer")!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }) }
    const send = async () => { await act(async () => { ask().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) }); await settle() }
    await click(byTest("dossier-ask-start"))
    expect(ask().textContent).toContain(d("ask.fin")); expect(ask().textContent).toContain(d("askHint.fin")); expect(document.activeElement?.id).toBe("dossier-answer")
    await send(); expect(byTest("dossier-answer-problem")!.textContent).toBe(d("askEmpty"))
    await reply("12"); await send()
    expect(byTest("dossier-answer-problem")!.textContent).toBe(d("problem.FIN_INVALID")); expect(puts()).toEqual([])
    await reply("5jk2p7q"); await send()
    expect(puts()).toHaveLength(1); expect(kept.dossier.person.fin).toBe("5JK2P7Q")
    // The next question is there at once; «Sonra» skips it, and the skipped one is still counted.
    expect(ask().textContent).toContain(d("ask.education")); await click(byTest("dossier-answer-later"))
    expect(ask().textContent).toContain(d("ask.contractNumber"))
    await reply("ƏM-7"); await send()
    expect(kept.dossier.contract.number).toBe("ƏM-7"); expect(ask().textContent).toContain(d("ask.education"))
    await reply("Nümunə Universiteti"); await send()
    expect(kept.dossier.education).toEqual([{ level: "bachelor", institution: "Nümunə Universiteti", speciality: null, graduatedYear: null }])
    expect(byTest("dossier-summary")!.textContent).toContain(d("complete")); expect(byTest("dossier-ask")).toBeNull()
  })

  it("leaves nothing of a refused answer in the file", async () => {
    kept.dossier.person.birthDate = null
    await render(); await click(byTest("dossier-ask-start"))
    await act(async () => { const input = container.querySelector<HTMLInputElement>("#dossier-answer")!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "2030-01-01"); input.dispatchEvent(new Event("input", { bubbles: true })) })
    await act(async () => { byTest("dossier-ask")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) }); await settle()
    expect(byTest("dossier-answer-problem")!.textContent).toBe(d("problem.IN_FUTURE")); expect(puts()).toEqual([])
    await change("person"); expect(field("person.birthDate").value).toBe("")
  })

  it("puts a section back with «Ləğv et» and touches no other", async () => {
    await render(); await change("person"); await fill("person.citizenship", "Azərbaycan")
    await change("address"); await fill("person.livingAddress", "Gəncə")
    await click(byTest("employee-cancel"))
    expect(byTest("dossier-view-address")!.textContent).not.toContain("Gəncə")
    await click(tile("person")); expect(field("person.citizenship").value).toBe("Azərbaycan")
  })

  it("keeps the cursor in a field while it is typed in, and what was typed across the sections", async () => {
    await render(); await change("person")
    const input = field("person.citizenship")
    await fill("person.citizenship", "A"); await fill("person.citizenship", "Az")
    expect(field("person.citizenship")).toBe(input); expect(input.value).toBe("Az")
    await click(tile("family")); await click(tile("main")); await click(tile("person"))
    expect(field("person.citizenship").value).toBe("Az")
    expect(byTest("employee-tile-person-unsaved")!.textContent).toBe(d("tileUnsaved"))
  })

  it("says what is wrong at the field itself, in whichever section it is, and sends nothing", async () => {
    await render(); await change("person")
    await click(button(byTest("dossier-secret-fin")!, d("change")))
    await fill("person.fin", "123")
    await change("contract")
    await click(byTest("dossier-save"))
    expect(puts()).toEqual([])
    expect(tile("person").getAttribute("aria-expanded")).toBe("true")
    expect(byTest("dossier-problem")!.textContent).toBe(d("problem.FIN_INVALID"))
    expect(byTest("dossier-problem")!.closest('[data-testid="dossier-secret-fin"]')).not.toBeNull()
    // A family member without a name, found from another section.
    await click(button(byTest("dossier-secret-fin")!, d("keep")))
    await change("family"); await click(button(byTest("dossier-section-family")!, d("addMember")))
    await change("contract"); await click(byTest("dossier-save"))
    expect(puts()).toEqual([])
    expect(tile("family").getAttribute("aria-expanded")).toBe("true")
    expect(field("family.members.0.name").parentElement!.querySelector('[data-testid="dossier-problem"]')!.textContent).toBe(d("problem.INVALID"))
  })

  it("saves the whole file with only the numbers a person typed, and shows the kept ones as dots until asked", async () => {
    await render(); await change("person")
    expect(byTest("dossier-secret-fin-value")!.textContent).toBe("••••P7Q")
    expect(container.textContent).not.toContain("5JK2P7Q"); expect(container.textContent).not.toContain("AA 1234567")
    expect(byTest<HTMLButtonElement>("dossier-save")!.disabled).toBe(true)
    await fill("person.citizenship", "Azərbaycan")
    await click(button(byTest("dossier-secret-docNumber")!, d("change")))
    await fill("person.docNumber", "AB 7654321")
    await change("family"); await click(button(byTest("dossier-section-family")!, d("addMember")))
    await fill("family.members.0.name", "Leyla Quliyeva"); await fill("family.members.0.birthDate", "2019-09-01")
    expect(byTest("dossier-children")!.textContent).toContain(d("childrenUnder14", { count: 1 }))
    await change("education"); await click(button(byTest("dossier-section-education")!, d("addEducation")))
    await fill("education.0.institution", "Nümunə Universiteti"); await fill("education.0.graduatedYear", "2014")
    await click(byTest("dossier-save"))
    expect(puts()).toHaveLength(1)
    const body = puts()[0]!.body
    expect(body.expectedVersion).toBe(2)
    expect(body.person).not.toHaveProperty("fin"); expect(body.contract).not.toHaveProperty("ssn")
    expect(body.person).toMatchObject({ docNumber: "AB 7654321", citizenship: "Azərbaycan", legalName: "Məmmədova Aynur Rauf qızı" })
    expect(body.family.members).toEqual([{ relation: "child", name: "Leyla Quliyeva", birthDate: "2019-09-01" }])
    expect(body.education).toEqual([{ level: "bachelor", institution: "Nümunə Universiteti", speciality: null, graduatedYear: 2014 }])
    // What the server now keeps: the FİN it was never sent is still there.
    expect(kept.dossier.person).toMatchObject({ fin: "5JK2P7Q", docNumber: "AB 7654321" }); expect(kept.version).toBe(3)
    expect(byTest("dossier-notice")!.textContent).toBe(d("saved"))
    expect(byTest("dossier-summary")!.textContent).toContain(d("complete"))
    expect(byTest("employee-tile-education-unsaved")).toBeNull()
    await change("person")
    expect(byTest("dossier-secret-docNumber-value")!.textContent).toBe("••••321")
    // «Göstər» asks the server, once, and the whole numbers leave the screen again with «Gizlət».
    await click(button(byTest("dossier-secret-fin")!, d("show")))
    expect(calls.filter(call => call.url === `${FILE}/reveal`)).toHaveLength(1)
    expect(byTest("dossier-secret-fin-value")!.textContent).toBe("5JK2P7Q"); expect(byTest("dossier-secret-docNumber-value")!.textContent).toBe("AB 7654321")
    await click(button(byTest("dossier-secret-fin")!, d("hide")))
    expect(byTest("dossier-secret-fin-value")!.textContent).toBe("••••P7Q"); expect(container.textContent).not.toContain("AB 7654321")
  })

  it("does not write over a file someone else changed meanwhile", async () => {
    await render(); await change("contract")
    await fill("contract.number", "ƏM-2026/001")
    kept = { ...kept, version: 3, dossier: { ...kept.dossier, contract: { ...kept.dossier.contract, number: "ƏM-2024/090" } } }
    await click(byTest("dossier-save"))
    expect(kept.dossier.contract.number).toBe("ƏM-2024/090")
    const notice = byTest("dossier-notice")!
    expect(notice.getAttribute("role")).toBe("alert"); expect(notice.textContent).toContain(d("stale"))
    await click(button(notice, d("reload")))
    expect(field("contract.number").value).toBe("ƏM-2024/090")
    expect(byTest("dossier-notice")).toBeNull()
  })

  it("shows HR their own file and lets them change nothing in it", async () => {
    kept.editable = false; kept.dossier.person.birthDate = null
    await render()
    // What is missing is named, but not asked of them.
    expect(byTest("dossier-summary")!.textContent).toContain(d("gap.birthDate")); expect(byTest("dossier-ask-start")).toBeNull()
    await click(tile("person"))
    expect(byTest("dossier-own")!.textContent).toBe(d("own"))
    expect(byTest("employee-edit")).toBeNull(); expect(byTest("dossier-need-birthDate")).toBeNull(); expect(byTest("dossier-view-person")!.querySelectorAll("input, select")).toHaveLength(0)
    expect(byTest("dossier-fact-fin")!.textContent).toBe("••••P7Q")
    await click(byTest("dossier-reveal")); expect(byTest("dossier-fact-fin")!.textContent).toBe("5JK2P7Q")
  })

  it("says so when the file cannot be opened, and tries again", async () => {
    let down = true
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => down && String(input) === FILE ? answer(null, 500) : server(input, init)))
    await render()
    expect(byTest("dossier-summary")).toBeNull()
    await click(tile("family"))
    expect(byTest("dossier-panel")!.querySelector('[role="alert"]')!.textContent).toContain(d("loadFailed"))
    down = false
    await click(button(byTest("dossier-panel")!, d("retry")))
    expect(byTest("dossier-view-family")!.textContent).toContain(d("marital.married"))
  })
})
