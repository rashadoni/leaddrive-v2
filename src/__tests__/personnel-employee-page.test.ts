// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const push = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (href: string) => push.calls.push(href) }) }))
// The leave section reads its own address; mtm-leave-ui.test.ts draws it.
vi.mock("@/components/mtm/leave/leave-employee", () => ({ LeaveEmployeeSection: () => null }))
const { MtmAttendanceEmployeePage } = await import("@/components/mtm/attendance-employee-page")
import type { AttendanceEmployeeDetail } from "@/lib/mtm/attendance-employee-contract"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const p = createTranslator({ locale: "ru", messages: ru, namespace: "personnel" })
const t = createTranslator({ locale: "ru", messages: ru, namespace: "mtmAttendance" })
const fetchMock = vi.fn<typeof fetch>()
const json = (data: unknown, status = 200, code?: string) => new Response(JSON.stringify({ success: status < 400, data, code }), { status })
let root: Root, container: HTMLDivElement, detail: AttendanceEmployeeDetail
const BACK = "/mtm/attendance/people?tab=employees&q=Togrul"

async function render() {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "ru", timeZone: "Asia/Baku", messages: ru, children: createElement(MtmAttendanceEmployeePage, { agentId: "togrul", back: BACK }) })))
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}
const press = async (id: string) => { const target = container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`); expect(target, id).not.toBeNull(); await act(async () => target!.click()) }
const rare = async (name: "setup" | "history" | "remove") => { await press("employee-more"); await press(`employee-more-${name}`) }
/** The page with the job's fields open: since 2026-12-22 the card is a wall of tiles, a section opens as text first. */
const renderFields = async () => { await render(); await press("employee-tile-main"); await press("employee-edit") }
const renderRare = async (name: "setup" | "history" | "remove") => { await render(); await rare(name) }
const field = (id: string) => container.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!
async function edit(id: string, value: string) {
  await act(async () => { const input = field(id); Object.getOwnPropertyDescriptor(input.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })) })
}
const submit = async (selector: string) => act(async () => { container.querySelector(selector)!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
const saveForm = `form[aria-label="${p("employeeTitle", { name: "Togrul" })}"]`
const posts = () => fetchMock.mock.calls.filter(([, options]) => options?.method === "POST")

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container)
  detail = { timezone: "Asia/Baku", today: "2026-10-16", teams: [{ id: "team-kassa", name: "Касса", departmentId: "dep-finance" }], departments: [{ id: "dep-finance", name: "Финансы" }], managers: [{ id: "m-saida", name: "Saida", position: "Главный бухгалтер" }],
    month: { from: "2026-10-01", to: "2026-10-16", workedDays: 9, workedSeconds: 292800, lateCount: 2, absentCount: 1, leaveDays: 0, sickDays: 0, isComplete: true },
    employee: { id: "togrul", name: "Togrul", phone: "+994501112233", email: null, role: "EMPLOYEE", status: "ACTIVE", loginEditable: true, position: null, personnelNumber: null, teamId: null, teamName: null, departmentId: null, departmentName: null, managerId: null,
      included: true, participationVersion: null, history: [], todayMark: { status: "STARTED", startedAt: "2026-10-16T04:57:00.000Z", completedAt: null } } }
  window.history.replaceState(null, "", "/mtm/attendance/people/togrul")
  fetchMock.mockReset(); fetchMock.mockImplementation(async (_url, options) => options?.method === "POST" ? json({ eventId: "e1", idempotent: false }) : json(detail)); vi.stubGlobal("fetch", fetchMock)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

// Owner, 2026-10-16: «просил редактируемыми сделать сотрудников»; the card under a long list meant scrolling.
describe("Personnel → employee page", () => {
  it("shows actual preparation gaps and optional approval without inventing a delivered invitation or arrival", async () => {
    detail.preparation = { checkedAt: "2026-10-16T06:00:00Z", date: detail.today, login: "CONTACT_MISSING", schedule: "DEFAULT", branch: null, installations: { required: false, approved: 0, pending: 1 } }
    detail.employee.included = false
    await renderRare("setup")
    const preparation = container.querySelector('[data-testid="employee-preparation"]')!
    expect(preparation.textContent).toContain(p("preparation.loginCONTACT_MISSING"))
    expect(preparation.textContent).toContain(p("preparation.scheduleDEFAULT"))
    expect(preparation.textContent).toContain(p("preparation.approvalOptional", { count: 0 }))
    expect(preparation.textContent).toContain(p("preparation.pending", { count: 1 }))
    expect(preparation.textContent).toContain(p("preparation.excluded"))
    expect(preparation.textContent).toContain(p("preparation.invitation"))
    expect(preparation.querySelector('a[href="#employee-phone"]')).not.toBeNull()
    expect(container.querySelector('#employee-participation')).not.toBeNull()
    expect(posts()).toHaveLength(0)
    // The number is changed in «Vəzifə və əlaqə»: the row opens its field.
    await act(async () => preparation.querySelector<HTMLAnchorElement>('a[href="#employee-phone"]')!.click())
    expect(field("employee-phone")).not.toBeNull()
  })
  it("shows the person, how they sign in, their work, this month and the history, with a way back to the same list", async () => {
    await render()
    expect(container.querySelector('[data-testid="attendance-employee-back"]')!.getAttribute("href")).toBe(BACK)
    expect(container.querySelector("h1")!.textContent).toBe("Togrul")
    expect(container.textContent).toContain(p("todayAt", { time: "08:57" }))
    // What HR should fill is named on the tile, and stands in its place inside as a button that opens the field.
    expect(container.querySelector('[data-testid="employee-tile-main-missing"]')!.textContent).toContain(`${p("employeeMissingPosition")}, ${p("employeeMissingHire")}`)
    await press("employee-tile-main")
    expect(container.querySelector('[data-testid="employee-view-main"]')!.textContent).toContain("+994501112233")
    const missing = [...container.querySelectorAll<HTMLButtonElement>('[data-testid="employee-field-missing"]')]
    expect(missing).toHaveLength(2); await act(async () => missing[0]!.click())
    expect(field("employee-name").value).toBe("Togrul"); expect(field("employee-phone").value).toBe("501112233")
    const month = container.querySelector('[data-testid="employee-section-month"]')!.textContent!
    expect(month).toContain(p("monthWorkedValue", { days: 9, hours: "81:20" })); expect(month).toContain(p("monthLate"))
    await rare("history"); expect(container.querySelector('[data-testid="employees-history"]')!.textContent).toContain(t("employeesNoHistory"))
  })

  it("saves name, phone, email, job and the first hire date in one request, then says so", async () => {
    await renderFields()
    await edit("employee-name", "Togrul Məmmədov"); await edit("employee-phone", "+994 55 000 11 22"); await edit("employee-email", "togrul@example.test")
    await edit("employee-position", "Менеджер"); await edit("employee-department", "team-kassa"); await edit("employee-manager", "m-saida"); await edit("employee-hire-date", "2026-03-02")
    // The number colleagues call (owner 2026-12-21, «Kabinetim» → «Əməkdaşlar») — not the sign-in phone.
    await edit("employee-work-phone", " +994 12 444 55 66, доб. 12 ")
    // The section names its department (owner, 2026-10-22: department above the section).
    expect(field("employee-department-unit").value).toBe("dep-finance")
    await submit(saveForm)
    expect(String(posts()[0][0])).toBe("/api/v1/mtm/attendance/employees/togrul")
    expect(JSON.parse(String(posts()[0][1]!.body))).toEqual({ name: "Togrul Məmmədov", position: "Менеджер", workPhone: "+994 12 444 55 66, доб. 12", departmentId: "dep-finance", teamId: "team-kassa", managerId: "m-saida",
      phone: "+994550001122", email: "togrul@example.test", hireDate: "2026-03-02" })
    expect(container.textContent).toContain(p("employeeSaved"))
    // Saved: the section is a text again.
    expect(container.querySelector("#employee-name")).toBeNull()
  })

  it("does not send an empty number for someone who has none yet", async () => {
    detail.employee = { ...detail.employee, phone: null }
    await renderFields(); await edit("employee-position", "Кассир"); await submit(saveForm)
    expect(JSON.parse(String(posts()[0][1]!.body))).not.toHaveProperty("phone")
  })

  it("leaves an administrator's sign-in alone and does not send it", async () => {
    detail.employee = { ...detail.employee, loginEditable: false }
    await renderFields()
    expect((field("employee-phone") as HTMLInputElement).disabled).toBe(true); expect((field("employee-email") as HTMLInputElement).disabled).toBe(true)
    expect(container.textContent).toContain(p("employeeLoginLocked"))
    await submit(saveForm)
    const body = JSON.parse(String(posts()[0][1]!.body))
    expect(body).not.toHaveProperty("phone"); expect(body).not.toHaveProperty("email")
  })

  it.each([
    ["MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN", "addEmployeePhoneTaken"],
    ["MTM_ATTENDANCE_EMPLOYEE_MANAGER_INVALID", "employeeManagerInvalid"],
    ["SOMETHING_ELSE", "employeeSaveFailed"],
  ])("says %s in words and keeps what was typed", async (code, text) => {
    fetchMock.mockImplementation(async (_url, options) => options?.method === "POST" ? json(null, 409, code) : json(detail))
    await renderFields(); await edit("employee-phone", "+994550001122"); await submit(saveForm)
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(p(text)); expect(field("employee-phone").value).toBe("550001122")
  })

  it("shows a recorded hire date instead of an input, and records history and participation on the page", async () => {
    detail.employee = { ...detail.employee, history: [{ id: "h1", kind: "HIRE", date: "2026-03-02", at: "2026-03-01T20:00:00.000Z", byName: "Saida" }], participationVersion: "pv1" }
    await renderFields()
    expect(container.querySelector("#employee-hire-date")).toBeNull()
    expect(container.querySelector('[data-testid="employee-hire"]')!.textContent).toContain("2 марта 2026")
    await rare("history")
    await edit("employment-date", "2026-10-31"); await edit("employment-reason", "По собственному желанию")
    await submit(`form[aria-label="${t("employeesRecordChange")}"]`)
    expect(JSON.parse(String(posts()[0][1]!.body))).toMatchObject({ agentId: "togrul", kind: "TERMINATION", date: "2026-10-31", previousEventId: "h1" })
    await rare("setup")
    await act(async () => container.querySelector<HTMLButtonElement>('[role="switch"]')!.click())
    expect(String(posts()[1][0])).toBe("/api/v1/mtm/attendance/employees/participation")
    expect(JSON.parse(String(posts()[1][1]!.body))).toMatchObject({ agentId: "togrul", included: false, previousEventId: "pv1" })
  })

  // Owner, 2026-10-16: «где удаление сотрудников» — his rule for agents: delete without history, dismiss with it.
  it("deletes an employee without history and returns to the list", async () => {
    push.calls = []
    detail.employee = { ...detail.employee, crmRole: "viewer" }
    await renderRare("remove")
    const block = container.querySelector('[data-testid="attendance-employee-remove"]')!
    const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!
    await act(async () => button(p("removeButton")).click())
    await act(async () => button(p("removeConfirmButton")).click())
    expect(String(posts()[0][0])).toBe("/api/v1/mtm/attendance/employees/togrul/remove")
    expect(JSON.parse(String(posts()[0][1]!.body))).toEqual({ mode: "DELETE" })
    expect(push.calls).toEqual([BACK]); expect(block).toBeTruthy()
  })

  it("offers dismissal when the server says the employee has history, and sends the last day and reason", async () => {
    detail.employee = { ...detail.employee, crmRole: "viewer" }
    fetchMock.mockImplementation(async (url, options) => options?.method === "POST"
      ? String(url).endsWith("/remove") && String(options.body).includes("DELETE") ? json(null, 409, "MTM_ATTENDANCE_EMPLOYEE_HAS_HISTORY") : json({ eventId: "e", idempotent: false })
      : json(detail))
    await renderRare("remove")
    const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!
    await act(async () => button(p("removeButton")).click()); await act(async () => button(p("removeConfirmButton")).click())
    const form = container.querySelector('[data-testid="attendance-employee-dismiss"]')!
    expect(form.textContent).toContain(p("dismissHint", { name: "Togrul" }))
    const [lastDay, reason] = [...form.querySelectorAll("input")]
    expect(lastDay.value).toBe("2026-10-16")
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(reason, "По собственному желанию"); reason.dispatchEvent(new Event("input", { bubbles: true })) })
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
    expect(JSON.parse(String(posts().at(-1)![1]!.body))).toEqual({ mode: "DISMISS", lastDay: "2026-10-16", reason: "По собственному желанию" })
  })

  it("does not offer removal of a CRM user, and says where that is done", async () => {
    detail.employee = { ...detail.employee, crmRole: "admin" }
    await renderRare("remove")
    expect(container.querySelector('[data-testid="attendance-employee-remove-crm"]')!.textContent).toBe(p("removeCrmUser"))
    expect([...container.querySelectorAll("button")].some(item => item.textContent === p("removeButton"))).toBe(false)
  })

  // Owner, 2026-11-03: «нужно чтоб автоматически присваивался уникальный номер».
  // The card shows the issued number as text: there is nothing to type, and the save does not send one.
  it("shows the issued personnel number as text and never sends one", async () => {
    detail.employee = { ...detail.employee, personnelNumber: "0007" }
    await renderFields()
    const block = container.querySelector('[data-testid="employee-personnel-number"]')!
    expect(block.querySelector("input")).toBeNull()
    expect(block.textContent).toBe(p("employeeCardPersonnelNumber") + "0007" + p("employeeCardPersonnelNumberHint"))
    await edit("employee-position", "Кассир"); await submit(saveForm)
    expect(JSON.parse(String(posts()[0][1]!.body))).not.toHaveProperty("personnelNumber")
  })

  it("says the number is on its way for someone who has none yet", async () => {
    await renderFields()
    expect(container.querySelector('[data-testid="employee-personnel-number"]')!.textContent).toBe(p("employeeCardPersonnelNumber") + "—" + p("employeeCardPersonnelNumberPending"))
  })

  // Owner, 2026-11-02: «нет редактирования названия который уже был создан». The
  // chosen department and section are renamed in place, by their own button.
  it("renames the chosen department in place and refuses a taken section name, without saving the card", async () => {
    detail.employee = { ...detail.employee, departmentId: "dep-finance", departmentName: "Финансы", teamId: "team-kassa", teamName: "Касса" }
    const patches: unknown[] = []
    fetchMock.mockImplementation(async (_url, options) => {
      if (options?.method !== "PATCH") return json(detail)
      const body = JSON.parse(String(options.body)); patches.push(body)
      return body.kind === "SECTION" ? json(null, 409, "MTM_ATTENDANCE_UNIT_NAME_TAKEN") : json({ ...body, name: body.name.trim(), changed: true })
    })
    await renderFields()
    const renameButton = (kind: string) => container.querySelector<HTMLButtonElement>(`[data-testid="unit-rename-${kind}"]`)
    expect(renameButton("department")!.textContent).toBe(p("unitRename"))
    expect(renameButton("section")).not.toBeNull()

    await act(async () => renameButton("department")!.click())
    const input = field("unit-rename-department-dep-finance") as HTMLInputElement
    expect(input.value).toBe("Финансы")
    // The editor stands in place of the list.
    expect(container.querySelector("#employee-department-unit")).toBeNull()
    await edit("unit-rename-department-dep-finance", "  Финансы и учёт ")
    // Enter inside the card's form saves the name, not the card.
    await act(async () => { field("unit-rename-department-dep-finance").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })) })
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(patches).toEqual([{ kind: "DEPARTMENT", id: "dep-finance", name: "Финансы и учёт" }])
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method && !["GET", "PATCH"].includes(options.method))).toHaveLength(0)
    const department = field("employee-department-unit") as HTMLSelectElement
    expect(department.value).toBe("dep-finance")
    expect(department.selectedOptions[0].textContent).toBe("Финансы и учёт")
    expect(container.querySelector("h1")!.parentElement!.textContent).toContain("Финансы и учёт")

    await act(async () => renameButton("section")!.click())
    await edit("unit-rename-section-team-kassa", "Бухгалтерия")
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="unit-rename-section-editor"] button')!.click())
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(container.querySelector('[data-testid="unit-rename-section-editor"] [role="alert"]')!.textContent).toBe(p("unitRenameTakenSection", { name: "Бухгалтерия" }))
    // Cancel brings the list back with the old name.
    const cancel = [...container.querySelectorAll<HTMLButtonElement>('[data-testid="unit-rename-section-editor"] button')].find(item => item.textContent === p("unitRenameCancel"))!
    await act(async () => cancel.click())
    expect((field("employee-department") as HTMLSelectElement).selectedOptions[0].textContent).toBe("Касса")
  })

  it("offers no rename until an existing department or section is chosen", async () => {
    await renderFields()
    expect(container.querySelector('[data-testid="unit-rename-department"]')).toBeNull()
    expect(container.querySelector('[data-testid="unit-rename-section"]')).toBeNull()
    await edit("employee-department-unit", "dep-finance")
    expect(container.querySelector('[data-testid="unit-rename-department"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="unit-rename-section"]')).toBeNull()
  })

  it("names a missing employee in words", async () => {
    fetchMock.mockResolvedValue(json(null, 404)); await render()
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(p("employeeNotFound"))
    expect(container.querySelector('[data-testid="attendance-employee-back"]')).not.toBeNull()
  })
})
