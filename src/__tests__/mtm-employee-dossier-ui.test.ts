// @vitest-environment jsdom
/**
 * Personnel → an employee's card in tabs, and the personal file in four of them (owner 2026-12-20, mock «Панель,
 * карточка сотрудника, SİMA» — «Давай»). The real page in jsdom, in Azerbaijani; the server behind `fetch` answers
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
const tab = (name: string) => byTest<HTMLButtonElement>(`employee-tab-${name}`)!
const button = (scope: Element, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)
const puts = () => calls.filter(call => call.method === "PUT")
const shown = (id: string) => !byTest(id)?.closest(".hidden")

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []
  const dossier = emptyDossier()
  dossier.person = { ...dossier.person, legalName: "Məmmədova Aynur Rauf qızı", birthDate: "1992-04-11", fin: "5JK2P7Q", docNumber: "AA 1234567", registeredAddress: "Bakı şəh., Nümunə küç. 12" }
  dossier.family.maritalStatus = "married"
  dossier.contract = { ...dossier.contract, number: "ƏM-2023/014", signedOn: "2023-02-01" }
  kept = { dossier, version: 2, editable: true }
  window.history.replaceState(null, "", "/mtm/attendance/people/aynur")
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("Personnel → an employee's card in tabs, with the personal file", () => {
  it("opens on the working card, says what the file still lacks, and a missing part opens its tab", async () => {
    await render()
    expect([...container.querySelectorAll('[role="tab"]')].map(item => item.textContent)).toEqual(["Əsas", "Sənəd və ünvan", "Ailə", "Təhsil və hərbi uçot", "Əmək müqaviləsi", "Sənədlər", "Məzuniyyət", "Tarixçə"])
    expect(tab("main").getAttribute("aria-selected")).toBe("true")
    expect(container.querySelector("#employee-panel-main")!.className).not.toContain("hidden")
    // Leave and the history left the first screen; they are on the page, behind their tabs.
    expect(shown("leave-employee")).toBe(false); expect(shown("employees-history")).toBe(false); expect(byTest("dossier-panel")).toBeNull()
    const summary = byTest("dossier-summary")!
    expect(summary.textContent).toContain(d("filled", { percent: 89 }))
    expect([...summary.querySelectorAll("button")].map(item => item.textContent)).toEqual([d("gap.education")])
    await click(byTest("dossier-gap-education"))
    expect(tab("education").getAttribute("aria-selected")).toBe("true")
    expect(container.querySelector("#employee-panel-main")!.className).toContain("hidden")
    expect(shown("dossier-section-education")).toBe(true); expect(shown("dossier-section-document")).toBe(false)
    expect(new URL(window.location.href).searchParams.get("tab")).toBe("education")
    await settle(80)
    expect(document.activeElement?.id).toBe("dossier-education-add")
    await click(tab("history"))
    expect(shown("employees-history")).toBe(true); expect(byTest("dossier-panel")).toBeNull()
    await click(tab("leave"))
    expect(shown("leave-employee")).toBe(true); expect(shown("employees-history")).toBe(false)
    await click(tab("main"))
    expect(new URL(window.location.href).searchParams.get("tab")).toBeNull()
  })

  it("opens the tab the address names", async () => {
    window.history.replaceState(null, "", "/mtm/attendance/people/aynur?tab=contract")
    await render()
    expect(tab("contract").getAttribute("aria-selected")).toBe("true")
    expect(field("contract.number").value).toBe("ƏM-2023/014")
  })

  it("keeps the cursor in a field while it is typed in, and what was typed across the tabs", async () => {
    await render(); await click(tab("person"))
    const input = field("person.citizenship")
    await fill("person.citizenship", "A"); await fill("person.citizenship", "Az")
    expect(field("person.citizenship")).toBe(input); expect(input.value).toBe("Az")
    await click(tab("family")); await click(tab("main")); await click(tab("person"))
    expect(field("person.citizenship").value).toBe("Az")
    expect(byTest("dossier-unsaved")!.textContent).toBe(d("unsaved"))
  })

  it("says what is wrong at the field itself, on whichever tab it is, and sends nothing", async () => {
    await render(); await click(tab("person"))
    await click(button(byTest("dossier-secret-fin")!, d("change")))
    await fill("person.fin", "123")
    await click(tab("contract"))
    await click(byTest("dossier-save"))
    expect(puts()).toEqual([])
    expect(tab("person").getAttribute("aria-selected")).toBe("true")
    expect(byTest("dossier-problem")!.textContent).toBe(d("problem.FIN_INVALID"))
    expect(byTest("dossier-problem")!.closest('[data-testid="dossier-secret-fin"]')).not.toBeNull()
    // A family member without a name, found from another tab.
    await click(button(byTest("dossier-secret-fin")!, d("keep")))
    await click(tab("family")); await click(button(byTest("dossier-section-family")!, d("addMember")))
    await click(tab("contract")); await click(byTest("dossier-save"))
    expect(puts()).toEqual([])
    expect(tab("family").getAttribute("aria-selected")).toBe("true")
    expect(field("family.members.0.name").parentElement!.querySelector('[data-testid="dossier-problem"]')!.textContent).toBe(d("problem.INVALID"))
  })

  it("saves the whole file with only the numbers a person typed, and shows the kept ones as dots until asked", async () => {
    await render(); await click(tab("person"))
    expect(byTest("dossier-secret-fin-value")!.textContent).toBe("••••P7Q")
    expect(container.textContent).not.toContain("5JK2P7Q"); expect(container.textContent).not.toContain("AA 1234567")
    expect(byTest<HTMLButtonElement>("dossier-save")!.disabled).toBe(true)
    await fill("person.citizenship", "Azərbaycan")
    await click(button(byTest("dossier-secret-docNumber")!, d("change")))
    await fill("person.docNumber", "AB 7654321")
    await click(tab("family")); await click(button(byTest("dossier-section-family")!, d("addMember")))
    await fill("family.members.0.name", "Leyla Quliyeva"); await fill("family.members.0.birthDate", "2019-09-01")
    expect(byTest("dossier-children")!.textContent).toContain(d("childrenUnder14", { count: 1 }))
    await click(tab("education")); await click(button(byTest("dossier-section-education")!, d("addEducation")))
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
    expect(byTest("dossier-unsaved")).toBeNull()
    await click(tab("person"))
    expect(byTest("dossier-secret-docNumber-value")!.textContent).toBe("••••321")
    // «Göstər» asks the server, once, and the whole numbers leave the screen again with «Gizlət».
    await click(button(byTest("dossier-secret-fin")!, d("show")))
    expect(calls.filter(call => call.url === `${FILE}/reveal`)).toHaveLength(1)
    expect(byTest("dossier-secret-fin-value")!.textContent).toBe("5JK2P7Q"); expect(byTest("dossier-secret-docNumber-value")!.textContent).toBe("AB 7654321")
    await click(button(byTest("dossier-secret-fin")!, d("hide")))
    expect(byTest("dossier-secret-fin-value")!.textContent).toBe("••••P7Q"); expect(container.textContent).not.toContain("AB 7654321")
  })

  it("does not write over a file someone else changed meanwhile", async () => {
    await render(); await click(tab("contract"))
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
    kept.editable = false
    await render(); await click(tab("person"))
    expect(byTest("dossier-own")!.textContent).toBe(d("own"))
    expect(field("person.legalName").disabled).toBe(true)
    expect(button(byTest("dossier-secret-fin")!, d("change"))).toBeUndefined()
    expect(button(byTest("dossier-secret-fin")!, d("show"))).toBeDefined()
    expect(byTest<HTMLButtonElement>("dossier-save")!.disabled).toBe(true)
  })

  it("says so when the file cannot be opened, and tries again", async () => {
    let down = true
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => down && String(input) === FILE ? answer(null, 500) : server(input, init)))
    await render()
    expect(byTest("dossier-summary")).toBeNull()
    await click(tab("family"))
    expect(byTest("dossier-panel")!.querySelector('[role="alert"]')!.textContent).toContain(d("loadFailed"))
    down = false
    await click(button(byTest("dossier-panel")!, d("retry")))
    expect(field("family.maritalStatus").value).toBe("married")
  })
})
