// @vitest-environment jsdom
/**
 * Personnel → documents on the screen (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA» — «Давай»): the
 * card's «Sənədlər» tab and the page «Sənədlər», the real components in jsdom, in Azerbaijani, the server behind
 * `fetch`. What the screen sends is what the routes read (employeeDocumentSendInput); a refusal is said in words.
 * People and numbers are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EmployeeDocumentsPanel } from "@/components/mtm/attendance-employee-documents"
import { MtmAttendanceDocumentsPage } from "@/components/mtm/attendance-documents-page"
import { employeeDocumentBatchInput, employeeDocumentSendInput, type EmployeeDocumentBatch, type EmployeeDocumentRow } from "@/lib/mtm/employee-documents"
import { readTemplateFields, templateStart } from "@/lib/mtm/employee-templates"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const t = createTranslator({ locale: "az", messages: az, namespace: "personnelDocuments" })
const CARD = "/api/v1/mtm/attendance/employees/aynur"
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
let root: Root, container: HTMLDivElement
let calls: Array<{ method: string; url: string; body: unknown }>
let manageable: boolean, sendRefusal: { code: string; problem?: string } | null, fileRefusal: { code: string; problem?: string } | null
let batchRefusal: { code: string; problem?: string; detail?: unknown } | null

const signer = (id: string, fullName: string, state: EmployeeDocumentRow["signers"][number]["state"], employee: boolean, openedAt: string | null = null) =>
  ({ id, order: employee ? 2 : 1, fullName, employee, state, openedAt, signedAt: null, declinedAt: null, declineReason: null, remindedAt: null, notDelivered: false })
const waitingOrder: EmployeeDocumentRow = { id: "doc-order", title: "Məzuniyyət əmri № 47-M", source: "leave_order", leaveOrderNumber: "47-M", templateKey: null, orderNumber: null, batchId: null, employee: { id: "aynur", name: "Aynur Məmmədova" },
  sentAt: "2026-12-20T05:15:00Z", status: "waiting", envelopeId: "env-1", signedAt: null, manageable: true,
  signers: [signer("s-director", "Elçin Quliyev", "signed", false), signer("s-aynur", "Aynur Məmmədova", "opened", true, "2026-12-20T05:20:00Z")] }
const signedRules: EmployeeDocumentRow = { ...waitingOrder, id: "doc-rules", title: "Daxili intizam qaydaları ilə tanışlıq", source: "file", leaveOrderNumber: null, status: "signed", signedAt: "2026-12-15T10:00:00Z",
  signers: [{ ...signer("s-a2", "Aynur Məmmədova", "signed", true), signedAt: "2026-12-15T10:00:00Z" }] }

const TODAY = "2026-12-20"
const templates = templateStart({ today: TODAY, nextNumbers: { hire: "31-K", trip: "9-E" }, position: "Mühasib", department: "Mühasibatlıq", hireDate: "2027-01-05", contract: { number: "ƏM-2027/001", signedOn: "2026-12-28", probationMonths: 3 } })
const savedTemplates = [{ id: "tpl-rules", title: "Daxili intizam qaydaları", pages: 4, fileName: "qaydalar.pdf", fileSize: 4000, createdAt: "2026-12-01T09:00:00Z", createdBy: "Günel Həsənova" }]
const batch: EmployeeDocumentBatch = { id: "batch-1", title: "Daxili qaydaların yeni redaksiyası", sentAt: "2026-12-15T09:00:00Z", total: 3, signed: 1, waiting: 2, declined: 0, ended: 0, status: "waiting" }
const people = [
  { id: "aynur", name: "Aynur Məmmədova", position: "Mühasib", team: "Mühasibatlıq", reachable: true, own: false },
  { id: "rauf", name: "Rauf Əliyev", position: "Sürücü", team: "Logistika", reachable: true, own: false },
  { id: "samir", name: "Samir Kərimov", position: null, team: "Logistika", reachable: false, own: false },
  { id: "gunel", name: "Günel Həsənova", position: "HR", team: "Mühasibatlıq", reachable: true, own: true },
]

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET"
  const body = init?.body instanceof FormData ? init.body : typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (url === `${CARD}/documents` && method === "GET") return answer({ documents: [waitingOrder, signedRules], leaveOrders: [{ id: "order-2", number: "52-M", from: "2027-03-01", to: "2027-03-14", days: 14, sent: false }, { id: "order-1", number: "47-M", from: "2027-01-11", to: "2027-01-24", days: 14, sent: true }],
    templates, savedTemplates, companySigners: [{ id: "u-director", name: "Elçin Quliyev" }], reachable: { phone: true, email: false }, manageable })
  if (url === `${CARD}/files` && method === "GET") return answer({ manageable, files: [{ id: "f-1", title: "Şəxsiyyət vəsiqəsinin surəti", fileName: "vesiqe.png", mimeType: "image/png", fileSize: 120, createdAt: "2025-03-03T09:00:00Z", uploadedBy: "Günel Həsənova" }] })
  if (url === `${CARD}/files` && method === "POST") return fileRefusal ? answer(null, 400, fileRefusal) : answer({ id: "f-2" }, 201)
  if (url === `${CARD}/documents` && method === "POST") {
    const input = body instanceof FormData ? JSON.parse(String(body.get("input"))) : body
    if (!employeeDocumentSendInput.safeParse(input).success) return answer(null, 400, { code: "MTM_ATTENDANCE_DOCUMENT_INVALID" })
    if (input.source === "template") {
      // The server reads the fields with the same rules the panel's words are about.
      const read = readTemplateFields(input.templateKey, input.fields, TODAY)
      if (!read.ok) return answer(null, 400, { code: "MTM_ATTENDANCE_DOCUMENT_INVALID", problem: read.problem })
    }
    if (sendRefusal) return answer(null, sendRefusal.code === "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT" ? 409 : 400, sendRefusal)
    return answer({ documentId: "doc-new", firstSigner: input.companySignerId ? "Elçin Quliyev" : "Aynur Məmmədova", delivery: { whatsapp: null, email: "sent" } }, 201)
  }
  if (url.endsWith("/remind") && !url.includes("/batch/") && method === "POST") return answer({ ok: true })
  if (url === `${CARD}/documents/preview` && method === "POST") return new Response("%PDF-1.7", { status: 200, headers: { "content-type": "application/pdf" } })
  if (url === "/api/v1/mtm/attendance/documents" && method === "GET") return answer({ documents: [waitingOrder, signedRules], batches: [batch], counts: { waiting: 3, signedThisMonth: 2, declined: 0, silent: 0 }, more: false })
  if (url === "/api/v1/mtm/attendance/documents/batch" && method === "GET") return answer({ people, savedTemplates })
  if (url === "/api/v1/mtm/attendance/documents/batch" && method === "POST") {
    const input = body instanceof FormData ? JSON.parse(String(body.get("input"))) : body
    if (!employeeDocumentBatchInput.safeParse(input).success) return answer(null, 400, { code: "MTM_ATTENDANCE_DOCUMENT_INVALID" })
    if (batchRefusal) return answer(null, 409, batchRefusal)
    return answer({ batchId: "batch-2", total: input.agentIds.length, delivered: input.agentIds.length, notDelivered: 0 }, 201)
  }
  if (url === "/api/v1/mtm/attendance/documents/batch/batch-1" && method === "GET") return answer({ batch, copies: [
    { ...waitingOrder, id: "copy-1", title: batch.title, source: "file", leaveOrderNumber: null, batchId: "batch-1", signers: [signer("c1", "Aynur Məmmədova", "turn", true)] },
    { ...signedRules, id: "copy-2", title: batch.title, batchId: "batch-1", employee: { id: "rauf", name: "Rauf Əliyev" } },
  ] })
  if (url === "/api/v1/mtm/attendance/documents/batch/batch-1/remind" && method === "POST") return answer({ reminded: 2, recently: 0 })
  if (url === "/api/v1/mtm/attendance/document-templates" && method === "GET") return answer({ templates: savedTemplates })
  if (url === "/api/v1/mtm/attendance/document-templates" && method === "POST") return answer({ id: "tpl-new" }, 201)
  if (url === "/api/v1/mtm/attendance/employees" && method === "GET") return answer({ teams: [], employees: [{ id: "aynur", name: "Aynur Məmmədova", position: "Mühasib", status: "ACTIVE" }, { id: "rauf", name: "Rauf Əliyev", position: null, status: "ACTIVE" }] })
  return answer(null, 404)
}

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
async function render(element: ReturnType<typeof createElement>) {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: element })))
  await settle()
}
const byTest = <E extends HTMLElement = HTMLElement>(id: string) => container.querySelector<E>(`[data-testid="${id}"]`)
const allByTest = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
async function click(element: HTMLElement | null) { expect(element).toBeTruthy(); await act(async () => { element!.click() }); await settle() }
async function choose(select: HTMLSelectElement | null, value: string) {
  await act(async () => { select!.value = value; select!.dispatchEvent(new Event("change", { bubbles: true })) }); await settle()
}
async function pick(input: HTMLInputElement | null, file: File) {
  await act(async () => { Object.defineProperty(input!, "files", { value: [file], configurable: true }); input!.dispatchEvent(new Event("change", { bubbles: true })) }); await settle()
}
async function type(input: HTMLInputElement | null, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(input!, value); input!.dispatchEvent(new Event("input", { bubbles: true })) }); await settle()
}

beforeEach(() => {
  calls = []; manageable = true; sendRefusal = null; fileRefusal = null; batchRefusal = null
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
  vi.spyOn(window, "confirm").mockReturnValue(true)
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("the card's «Sənədlər» tab", () => {
  it("lists what was sent and the files kept, and reminds the person whose turn it is", async () => {
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova" }))
    const rows = allByTest("document-row")
    expect(rows.map(row => row.querySelector("p")!.textContent)).toEqual(["Məzuniyyət əmri № 47-M", "Daxili intizam qaydaları ilə tanışlıq"])
    expect(rows[0].textContent).toContain(t("status.waiting")); expect(rows[1].textContent).toContain(t("status.signed"))
    expect(rows[0].textContent).toContain("Aynur Məmmədova açıb")
    // Only the waiting one can be reminded or taken back; every one has its PDF.
    expect(rows[1].querySelector('[data-testid="document-remind"]')).toBeNull()
    expect(allByTest("document-pdf").map(link => link.getAttribute("href"))).toEqual(["/api/v1/mtm/attendance/documents/doc-order/file", "/api/v1/mtm/attendance/documents/doc-rules/file"])
    expect(allByTest("file-row")[0].textContent).toContain("Şəxsiyyət vəsiqəsinin surəti")
    await click(rows[0].querySelector<HTMLElement>('[data-testid="document-remind"]'))
    expect(calls.find(call => call.url.endsWith("/remind"))).toMatchObject({ method: "POST", url: "/api/v1/mtm/attendance/documents/doc-order/remind", body: { signerId: "s-aynur" } })
    expect(byTest("documents-notice")!.textContent).toBe(t("reminded"))
  })

  it("sends an issued leave order with the company's signer first, as the route reads it", async () => {
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova" }))
    await click(byTest("document-send-open"))
    // The order not sent yet is chosen; the one already out cannot be.
    expect(byTest<HTMLInputElement>("send-what-order-order-2")!.checked).toBe(true)
    expect(byTest<HTMLInputElement>("send-what-order-order-1")!.disabled).toBe(true)
    expect(byTest("document-send")!.textContent).toContain(t("simaSoon"))
    await choose(byTest<HTMLSelectElement>("send-company-signer"), "u-director")
    await click(byTest("send-submit"))
    expect(calls.find(call => call.method === "POST" && call.url === `${CARD}/documents`)!.body).toEqual({ source: "leave_order", leaveOrderId: "order-2", companySignerId: "u-director", expiresInDays: 7 })
    expect(byTest("documents-sent")!.textContent).toBe(t("sentOk", { name: "Elçin Quliyev" }))
    expect(byTest("document-send")).toBeNull()
  })

  it("sends a PDF as a form, and says a refusal in words", async () => {
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova" }))
    await click(byTest("document-send-open"))
    await click(byTest("send-what-file"))
    await click(byTest("send-submit"))
    expect(byTest("send-error")!.textContent).toBe(t("errors.fileMissing"))
    // The field speaks the screen's language, not the browser's, and names the file picked.
    expect(byTest("send-file-name")!.textContent).toBe(t("noFilePicked"))
    await pick(byTest<HTMLInputElement>("send-file"), new File(["%PDF-1.7"], "qaydalar.pdf", { type: "application/pdf" }))
    expect(byTest("send-file-name")!.textContent).toBe("qaydalar.pdf")
    await type(byTest<HTMLInputElement>("send-title"), "Daxili qaydalar")
    sendRefusal = { code: "MTM_ATTENDANCE_DOCUMENT_FILE", problem: "PASSWORD" }
    await click(byTest("send-submit"))
    const sent = calls.filter(call => call.method === "POST" && call.url === `${CARD}/documents`).at(-1)!.body as FormData
    expect(sent.get("file")).toBeInstanceOf(File)
    expect(JSON.parse(String(sent.get("input")))).toEqual({ source: "file", title: "Daxili qaydalar", companySignerId: null, expiresInDays: 7 })
    expect(byTest("send-error")!.textContent).toBe(t("errors.pdfPassword"))
  })

  it("adds a file as a form and says why one is refused", async () => {
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova" }))
    fileRefusal = { code: "MTM_ATTENDANCE_FILE_INVALID", problem: "TYPE" }
    await pick(byTest<HTMLInputElement>("file-input"), new File(["not a picture"], "x.exe"))
    await type(byTest<HTMLInputElement>("file-title"), "Diplom")
    await click(byTest("file-add"))
    const sent = calls.find(call => call.method === "POST" && call.url === `${CARD}/files`)!.body as FormData
    expect(sent.get("title")).toBe("Diplom"); expect(sent.get("file")).toBeInstanceOf(File)
    expect(byTest("file-error")!.textContent).toBe(t("errors.fileType"))
  })

  it("on HR's own card: says who manages it, and offers neither sending nor adding", async () => {
    manageable = false
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Günel Həsənova" }))
    expect(byTest("documents-own")!.textContent).toBe(t("errors.ownCard"))
    expect(byTest("document-send-open")).toBeNull(); expect(byTest("file-add")).toBeNull(); expect(byTest("file-remove")).toBeNull()
  })
})

describe("the page «Sənədlər»", () => {
  it("shows the four numbers and the list, and sends to the person picked", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    expect(byTest("documents-count-waiting")!.textContent).toBe(`3${t("counts.waiting")}`)
    expect(byTest("documents-count-signedThisMonth")!.textContent).toBe(`2${t("counts.signedThisMonth")}`)
    expect(allByTest("document-row")[0].textContent).toContain("Aynur Məmmədova · ")
    await click(byTest("documents-send-open"))
    await type(byTest<HTMLInputElement>("documents-pick-search"), "rauf")
    expect(allByTest("documents-pick-person").map(one => one.textContent)).toEqual(["Rauf Əliyev"])
    await type(byTest<HTMLInputElement>("documents-pick-search"), "")
    await click(allByTest("documents-pick-person")[0])
    expect(byTest("document-send")!.textContent).toContain(t("sendFor", { name: "Aynur Məmmədova" }))
    await click(byTest("send-submit"))
    expect(byTest("documents-page-notice")!.textContent).toBe(t("sentOk", { name: "Aynur Məmmədova" }))
  })
})

describe("step 2b: ready templates in the send panel", () => {
  it("starts a hire order from the card and the personal file, says a wrong field at the field, and sends what the server reads", async () => {
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova" }))
    await click(byTest("document-send-open"))
    await click(byTest("send-what-template-hire"))
    expect(byTest<HTMLInputElement>("template-number")!.value).toBe("31-K")
    expect(byTest<HTMLInputElement>("template-startDate")!.value).toBe("2027-01-05")
    expect(byTest<HTMLSelectElement>("template-probationMonths")!.value).toBe("3")
    expect(byTest("document-send")!.textContent).toContain(t("templateSample"))
    await type(byTest<HTMLInputElement>("template-position"), "")
    await click(byTest("send-submit"))
    expect(byTest("template-problem-position")!.textContent).toBe(t("fieldProblem.required"))
    expect(byTest("send-error")!.textContent).toBe(t("errors.fieldsWrong"))
    await type(byTest<HTMLInputElement>("template-position"), "Baş mühasib")
    expect(byTest("template-problem-position")).toBeNull()
    await choose(byTest<HTMLSelectElement>("send-company-signer"), "u-director")
    await click(byTest("send-submit"))
    const sent = calls.filter(call => call.method === "POST" && call.url === `${CARD}/documents`).at(-1)!.body as { source: string; templateKey: string; fields: Record<string, unknown>; companySignerId: string }
    expect(sent).toMatchObject({ source: "template", templateKey: "hire", companySignerId: "u-director", fields: { ...templates.hire, position: "Baş mühasib" } })
    expect(byTest("documents-sent")!.textContent).toBe(t("sentOk", { name: "Elçin Quliyev" }))
  })

  it("an acquaintance sheet is the employee's alone; a number given this year is said at the number", async () => {
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova" }))
    await click(byTest("document-send-open"))
    await choose(byTest<HTMLSelectElement>("send-company-signer"), "u-director")
    await click(byTest("send-what-template-acquaintance"))
    expect(byTest("send-company-signer")).toBeNull()
    expect(byTest("send-employee-only")!.textContent).toBe(t("employeeOnly"))
    await type(byTest<HTMLInputElement>("template-document"), "Daxili intizam qaydaları")
    await click(byTest("send-submit"))
    expect(calls.filter(call => call.method === "POST" && call.url === `${CARD}/documents`).at(-1)!.body).toMatchObject({ source: "template", templateKey: "acquaintance", companySignerId: null, fields: { document: "Daxili intizam qaydaları", issuedOn: TODAY } })
    // A trip order whose number was given this year.
    await click(byTest("document-send-open"))
    await click(byTest("send-what-template-trip"))
    for (const [field, value] of [["destination", "Gəncə"], ["from", "2027-01-12"], ["to", "2027-01-14"], ["purpose", "Filialın yoxlanması"]]) await type(byTest<HTMLInputElement>(`template-${field}`), value)
    sendRefusal = { code: "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN", problem: "number:taken" }
    await click(byTest("send-submit"))
    expect(byTest("template-problem-number")!.textContent).toBe(t("fieldProblem.taken"))
  })

  it("offers the company's own templates, and a file sent may be kept as one", async () => {
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova" }))
    await click(byTest("document-send-open"))
    await click(byTest("send-what-saved-tpl-rules"))
    await click(byTest("send-submit"))
    expect(calls.filter(call => call.method === "POST" && call.url === `${CARD}/documents`).at(-1)!.body).toEqual({ source: "file", savedTemplateId: "tpl-rules", companySignerId: null, expiresInDays: 7 })
    await click(byTest("document-send-open"))
    await click(byTest("send-what-file"))
    await pick(byTest<HTMLInputElement>("send-file"), new File(["%PDF-1.7"], "qaydalar.pdf", { type: "application/pdf" }))
    await click(byTest("send-keep-template"))
    await click(byTest("send-submit"))
    const form = calls.filter(call => call.method === "POST" && call.url === `${CARD}/documents`).at(-1)!.body as FormData
    expect(JSON.parse(String(form.get("input")))).toMatchObject({ source: "file", saveAsTemplate: true })
  })
})

describe("step 2b: «Hamıya göndər» on the page", () => {
  it("lists a sending as one line — how many signed, a reminder to the rest, the people inside", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    const row = byTest("batch-row")!
    expect(row.textContent).toContain("Daxili qaydaların yeni redaksiyası")
    expect(row.textContent).toContain(t("eachCopy"))
    expect(byTest("batch-progress")!.textContent).toBe("1 / 3")
    expect(byTest("batch-remind")!.textContent).toBe(t("batchRemind", { count: 2 }))
    await click(byTest("batch-open"))
    expect(allByTest("batch-copies")[0].querySelectorAll('[data-testid="document-row"]')).toHaveLength(2)
    await click(byTest("batch-remind"))
    expect(calls.some(call => call.url.endsWith("/documents/batch/batch-1/remind") && call.method === "POST")).toBe(true)
    expect(byTest("batch-notice")!.textContent).toBe(t("batchReminded", { count: 2 }))
  })

  it("sends a template to everybody chosen — nobody without a number, not HR's own card — and marks who the server could not reach", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    await click(byTest("documents-batch-open"))
    expect(byTest<HTMLInputElement>("batch-what-saved-tpl-rules")!.checked).toBe(true)
    expect(byTest<HTMLInputElement>("batch-person-samir")!.disabled).toBe(true)
    expect(byTest<HTMLInputElement>("batch-person-gunel")!.disabled).toBe(true)
    await choose(byTest<HTMLSelectElement>("batch-team"), "Logistika")
    expect(allByTest("batch-person").map(one => one.textContent)).toEqual([expect.stringContaining("Rauf Əliyev"), expect.stringContaining("Samir Kərimov")])
    await choose(byTest<HTMLSelectElement>("batch-team"), "")
    await click(byTest("batch-all"))
    expect(byTest("batch-count")!.textContent).toBe(t("chosenCount", { count: 2 }))
    batchRefusal = { code: "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT", problem: "PEOPLE", detail: { agentIds: ["rauf"] } }
    await click(byTest("batch-submit"))
    expect(byTest("batch-error")!.textContent).toBe(t("errors.someUnreachable"))
    expect(allByTest("batch-person").find(one => one.textContent!.includes("Rauf"))!.textContent).toContain(t("noContactShort"))
    batchRefusal = null
    await click(byTest("batch-submit"))
    expect(calls.filter(call => call.method === "POST" && call.url.endsWith("/documents/batch")).at(-1)!.body).toEqual({ agentIds: ["aynur", "rauf"], savedTemplateId: "tpl-rules", expiresInDays: 7 })
    expect(byTest("documents-page-notice")!.textContent).toBe(t("batchSent", { total: 2 }))
  })

  it("keeps the company's templates: adds one as a form, lists them", async () => {
    await render(createElement(MtmAttendanceDocumentsPage))
    expect(allByTest("template-row")[0].textContent).toContain("Daxili intizam qaydaları")
    await pick(byTest<HTMLInputElement>("template-file"), new File(["%PDF-1.7"], "telimat.pdf", { type: "application/pdf" }))
    await type(byTest<HTMLInputElement>("template-name"), "Təhlükəsizlik təlimatı")
    await click(byTest("template-add"))
    const form = calls.find(call => call.method === "POST" && call.url.endsWith("/document-templates"))!.body as FormData
    expect(form.get("title")).toBe("Təhlükəsizlik təlimatı"); expect(form.get("file")).toBeInstanceOf(File)
  })
})
