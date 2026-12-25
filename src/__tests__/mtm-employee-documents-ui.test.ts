// @vitest-environment jsdom
/**
 * Personnel → documents on the screen (owner 2026-12-22: «интуитивно понятно с виджетами, иконками», mock
 * docs/mockups/personnel-documents — «Давай»): the wall of tiles, the three steps with the paper beside them, the list
 * by shelves — on the page «Sənədlər» and on the employee's card, the real components in jsdom, in Azerbaijani, the server behind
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
import { leaveOrderText } from "@/lib/mtm/leave-order-text"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const t = createTranslator({ locale: "az", messages: az, namespace: "personnelDocuments" })
const CARD = "/api/v1/mtm/attendance/employees/aynur"
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
let root: Root, container: HTMLDivElement
let calls: Array<{ method: string; url: string; body: unknown }>
let manageable: boolean, sendRefusal: { code: string; problem?: string } | null, fileRefusal: { code: string; problem?: string } | null
let director: string | null, readyOrders: unknown[], documents: EmployeeDocumentRow[], batches: EmployeeDocumentBatch[]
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
const batch: EmployeeDocumentBatch = { id: "batch-1", title: "Daxili qaydaların yeni redaksiyası", sentAt: "2026-12-15T09:00:00Z", total: 3, signed: 1, waiting: 2, declined: 0, ended: 0, status: "waiting", undelivered: 0, signedAt: null,
  people: [{ id: "aynur", name: "Aynur Məmmədova", state: "waiting" }, { id: "samir", name: "Samir Kərimov", state: "waiting" }, { id: "rauf", name: "Rauf Əliyev", state: "signed" }] }
const orderPaper = (number: string) => leaveOrderText({ number, issuedOn: TODAY, from: "2027-03-01", to: "2027-03-14", returnDate: "2027-03-15", days: 14, workYear: { from: "2026-01-05", to: "2027-01-04" },
  facts: { company: "Nümunə MMC", director: "Elçin Quliyev", directorTitle: "Direktor", employee: "Aynur Məmmədova", position: "Mühasib", department: "Mühasibatlıq" } })
const ready = { id: "order-2", number: "52-M", from: "2027-03-01", to: "2027-03-14", days: 14, employee: { id: "aynur", name: "Aynur Məmmədova" } }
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
  if (url === `${CARD}/documents` && method === "GET") return answer({ documents, leaveOrders: [{ id: "order-2", number: "52-M", from: "2027-03-01", to: "2027-03-14", days: 14, sent: false, paper: orderPaper("52-M") }, { id: "order-1", number: "47-M", from: "2027-01-11", to: "2027-01-24", days: 14, sent: true, paper: orderPaper("47-M") }],
    company: { company: "Nümunə MMC", director, directorTitle: "Direktor" }, templates, savedTemplates, companySigners: [{ id: "u-director", name: "Elçin Quliyev" }], reachable: { phone: true, email: false }, manageable })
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
  if (url === "/api/v1/mtm/attendance/documents" && method === "GET") return answer({ documents, batches, readyOrders, more: false })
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
  if (url.endsWith("/documents/doc-order/recall") && method === "POST") return answer({ id: "doc-order" })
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

const say = () => allByTest("document-say").map(one => one.textContent)
const posted = (url: string) => calls.filter(call => call.method === "POST" && call.url === url).at(-1)?.body
const person = (id: string) => container.querySelector<HTMLElement>(`[data-testid="send-person"][data-person="${id}"]`)
const openPage = () => render(createElement(MtmAttendanceDocumentsPage))
const openCard = (props: { sendNow?: boolean } = {}) => render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Aynur Məmmədova", ...props }))

beforeEach(() => {
  calls = []; manageable = true; director = "Elçin Quliyev"; readyOrders = [ready]; documents = [waitingOrder, signedRules]; batches = [batch]; sendRefusal = null; fileRefusal = null; batchRefusal = null
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
  vi.spyOn(window, "confirm").mockReturnValue(true)
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("«Nə göndərək?» on the page", () => {
  it("asks one question with tiles: a leave order already issued says whom it is ready for, the company's own templates stand beside", async () => {
    await openPage()
    expect(byTest("document-tile-leave")!.textContent).toContain(t("tiles.leaveReadyFor", { name: "Aynur" }))
    expect(["template-hire", "template-trip", "template-acquaintance", "saved-tpl-rules", "pdf", "add"].every(key => byTest(`document-tile-${key}`))).toBe(true)
    // Nothing is asked before a paper is chosen.
    expect(byTest("document-send")).toBeNull()
  })

  it("a ready leave order: opened checked, with its paper beside it and the director first, and sent in two presses", async () => {
    await openPage()
    await click(byTest("document-tile-leave"))
    expect(byTest("send-step-check")!.getAttribute("aria-current")).toBe("step")
    expect(byTest("document-paper")!.textContent).toContain("ƏMR № 52-M")
    await click(byTest("send-next"))
    expect(byTest("send-signers")!.textContent).toContain("Elçin Quliyev")
    expect(byTest("send-submit")!.textContent).toBe(t("sendTo", { names: "Aynur" }))
    await click(byTest("send-submit"))
    expect(posted(`${CARD}/documents`)).toEqual({ source: "leave_order", leaveOrderId: "order-2", companySignerId: "u-director", expiresInDays: 7 })
    expect(byTest("documents-page-notice")!.textContent).toContain(t("sentOk", { name: "Elçin Quliyev" }))
    // Back at the tiles, the list on «İmza gözləyir».
    expect(byTest("document-wall")).toBeTruthy()
    expect(byTest("documents-shelf-waiting")!.getAttribute("aria-pressed")).toBe("true")
  })

  it("no order issued yet: says where one is issued instead of an empty form", async () => {
    readyOrders = []
    await openPage()
    expect(byTest("document-tile-leave")!.textContent).toContain(t("tiles.leaveNone"))
    await click(byTest("document-tile-leave"))
    expect(byTest("send-open-leave")!.getAttribute("href")).toBe("/mtm/attendance/leave")
    expect(byTest("send-submit")).toBeNull()
  })

  it("a trip order asks only what nothing fills in, says a wrong field at the field, and writes the paper as it is typed", async () => {
    await openPage()
    await click(byTest("document-tile-template-trip"))
    await type(byTest<HTMLInputElement>("send-search"), "eynur")
    expect(allByTest("send-person").map(one => one.dataset.person)).toEqual([])
    await type(byTest<HTMLInputElement>("send-search"), "AYN")
    await click(person("aynur"))
    expect(byTest("template-fact-number")!.textContent).toContain("9-E")
    await click(byTest("send-next"))
    expect(byTest("template-problem-destination")!.textContent).toBe(t("fieldProblem.required"))
    for (const [field, value] of [["destination", "Gəncə"], ["from", "2027-01-12"], ["to", "2027-01-14"], ["purpose", "Filialın yoxlanması"]]) await type(byTest<HTMLInputElement>(`template-${field}`), value)
    expect(byTest("template-problem-destination")).toBeNull()
    expect(byTest("document-paper")!.textContent).toContain("Gəncə"); expect(byTest("document-paper")!.textContent).toContain("3 təqvim günü")
    await click(byTest("send-next"))
    // The number was given to another order since: said at the number, back on the step that shows it.
    sendRefusal = { code: "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN", problem: "number:taken" }
    await click(byTest("send-submit"))
    expect(byTest("template-problem-number")!.textContent).toBe(t("fieldProblem.taken"))
    sendRefusal = null
    await type(byTest<HTMLInputElement>("template-number"), "10-E")
    await click(byTest("send-next")); await click(byTest("send-submit"))
    expect(posted(`${CARD}/documents`)).toMatchObject({ source: "template", templateKey: "trip", companySignerId: "u-director", fields: { number: "10-E", destination: "Gəncə" } })
  })

  it("a trip order counts what the trip is paid, asks for a place it does not know, and prints the sum as it is chosen", async () => {
    await openPage(); await click(byTest("document-tile-template-trip")); await type(byTest<HTMLInputElement>("send-search"), "AYN"); await click(person("aynur"))
    const block = () => byTest("trip-allowance")!.textContent!.replace(/\s/g, " "), sheet = () => byTest("document-paper")!.textContent!.replace(/\s/g, " "), words = (key: string) => az.personnelTripAllowance[key]
    expect(block()).toContain(words("waits")); expect(byTest("trip-place-baku"), "nothing to choose before there is a place").toBeNull()
    for (const [field, value] of [["destination", "Gəncə"], ["from", "2027-01-12"], ["to", "2027-01-14"], ["purpose", "Yoxlama"]]) await type(byTest<HTMLInputElement>(`template-${field}`), value)
    expect(block()).toContain("285,00 ₼"); expect(block()).toContain("Gəncə, Sumqayıt: mehmanxana 3 gün × 66,50 ₼, gündəlik xərclər 3 gün × 28,50 ₼"); expect(sheet()).toContain("Cəmi 285,00 AZN")
    // Two nights only, and then the company's own hotel.
    await click(byTest("trip-allowance-change")); await type(byTest<HTMLInputElement>("template-allowanceHotelDays"), "2"); expect(block()).toContain("218,50 ₼")
    await type(byTest<HTMLInputElement>("template-allowanceHotelDays"), "5"); expect(block()).toContain(az.personnelTripAllowance.problems.allowanceHotelDays.range); await click(byTest("trip-hotel-company")); expect(block()).toContain("85,50 ₼")
    // More than the norm is allowed and named, on the screen and in the order.
    await click(byTest("trip-hotel-employee")); await type(byTest<HTMLInputElement>("template-allowanceRate"), "150"); expect(byTest("trip-allowance-over")!.textContent!.replace(/\s/g, " ")).toContain("165,00 ₼"); expect(sheet()).toContain("Normadan artıq 165,00 AZN")
    // A place the CRM does not know is asked, not taken for a town of the country.
    await click(byTest("trip-place-ganja")); await type(byTest<HTMLInputElement>("template-destination"), "Tiflis"); expect(block(), "Gəncə's norm does not go with Tiflis").toContain(words("placeUnknown"))
    await click(byTest("trip-place-list")); await click(byTest("trip-place-abroad")); expect(block()).toContain(words("dayMissing")); await click(byTest("send-next"))
    expect(block()).toContain(az.personnelTripAllowance.problems.allowanceRate.required); await type(byTest<HTMLInputElement>("template-allowanceRate"), "120"); expect(byTest("trip-allowance-unknown")).not.toBeNull()
    await click(byTest("send-next")); await click(byTest("send-submit"))
    expect(posted(`${CARD}/documents`)).toMatchObject({ templateKey: "trip", fields: { destination: "Tiflis", allowance: { place: "abroad", rate: "120", currency: "USD" } } }); expect(container.textContent).not.toMatch(/personnelTripAllowance\./)
  })

  it("a kept template goes to everybody ticked — nobody without a number, not HR's own card — and marks whom the server could not reach", async () => {
    await openPage()
    await click(byTest("document-tile-saved-tpl-rules"))
    expect(person("samir")!.dataset.shut).toBe("true"); expect(person("samir")!.querySelector("a")!.getAttribute("href")).toBe("/mtm/attendance/people/samir?tab=main")
    expect(person("gunel")!.textContent).toContain(t("ownCardShort"))
    expect(byTest<HTMLButtonElement>("send-next")!.disabled).toBe(true)
    await choose(byTest<HTMLSelectElement>("send-team"), "Logistika")
    expect(allByTest("send-person").map(one => one.dataset.person)).toEqual(["rauf", "samir"])
    await choose(byTest<HTMLSelectElement>("send-team"), "")
    await click(byTest("send-all"))
    expect(byTest("send-next")!.textContent).toBe(t("nextWith", { names: "Aynur, Rauf" }))
    await click(byTest("send-next"))
    expect(byTest("send-company-signer")).toBeNull(); expect(byTest("send-signer-add")).toBeNull()
    batchRefusal = { code: "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT", problem: "PEOPLE", detail: { agentIds: ["rauf"] } }
    await click(byTest("send-submit"))
    expect(byTest("send-error")!.textContent).toBe(t("errors.someUnreachable"))
    expect(person("rauf")!.textContent).toContain(t("noContactShort"))
    batchRefusal = null
    await click(byTest("send-next")); await click(byTest("send-submit"))
    expect(posted("/api/v1/mtm/attendance/documents/batch")).toEqual({ agentIds: ["aynur", "rauf"], savedTemplateId: "tpl-rules", expiresInDays: 7 })
    expect(byTest("documents-page-notice")!.textContent).toContain(t("batchSent", { total: 2 }))
  })

  it("the same template to one person is an ordinary sending, where the company may sign too", async () => {
    await openPage()
    await click(byTest("document-tile-saved-tpl-rules")); await click(person("aynur")); await click(byTest("send-next"))
    await click(byTest("send-signer-add")); await choose(byTest<HTMLSelectElement>("send-company-signer"), "u-director")
    await click(byTest("send-submit"))
    expect(posted(`${CARD}/documents`)).toEqual({ source: "file", savedTemplateId: "tpl-rules", companySignerId: "u-director", expiresInDays: 7 })
  })

  it("an own PDF kept as a template for several people is kept first and goes by its id", async () => {
    await openPage()
    await click(byTest("document-tile-pdf")); await click(byTest("send-all")); await click(byTest("send-next"))
    await click(byTest("send-next"))
    expect(byTest("send-error")!.textContent).toBe(t("errors.fileMissing"))
    await pick(byTest<HTMLInputElement>("send-file"), new File(["%PDF-1.7"], "qrafik.pdf", { type: "application/pdf" }))
    await type(byTest<HTMLInputElement>("send-title"), "Yeni qrafik")
    await click(byTest("send-keep-template")); await click(byTest("send-next")); await click(byTest("send-submit"))
    expect((posted("/api/v1/mtm/attendance/document-templates") as FormData).get("title")).toBe("Yeni qrafik")
    expect(posted("/api/v1/mtm/attendance/documents/batch")).toEqual({ agentIds: ["aynur", "rauf"], savedTemplateId: "tpl-new", title: "Yeni qrafik", expiresInDays: 7 })
  })

  it("«Şablon əlavə et» keeps a PDF as a tile", async () => {
    await openPage()
    await click(byTest("document-tile-add"))
    await pick(byTest<HTMLInputElement>("template-file"), new File(["%PDF-1.7"], "telimat.pdf", { type: "application/pdf" }))
    await type(byTest<HTMLInputElement>("template-name"), "Təhlükəsizlik təlimatı")
    await click(byTest("template-add"))
    const form = posted("/api/v1/mtm/attendance/document-templates") as FormData
    expect(form.get("title")).toBe("Təhlükəsizlik təlimatı"); expect(form.get("file")).toBeInstanceOf(File)
    expect(byTest("documents-page-notice")!.textContent).toContain(t("templateAdded"))
  })
})

describe("«Göndərilənlər»", () => {
  const shelf = (name: string) => byTest(`documents-shelf-${name}`)!
  it("keeps each paper on its shelf: waiting, needing help, signed, archive — and a link that reached nobody asks for help", async () => {
    const lost = { ...waitingOrder, id: "doc-lost", sentAt: "2026-12-19T05:15:00Z", employee: { id: "rauf", name: "Rauf Əliyev" }, signers: [{ ...signer("s-rauf", "Rauf Əliyev", "turn", true), notDelivered: true }] }
    const taken = { ...waitingOrder, id: "doc-taken", status: "recalled" as const, sentAt: "2026-12-10T05:15:00Z" }
    documents = [waitingOrder, lost, signedRules, taken]
    await openPage()
    expect(["waiting", "help", "signed", "archive"].map(name => shelf(name).querySelector("span span")!.textContent)).toEqual(["2", "1", "1", "1"])
    await click(shelf("help"))
    expect(say()).toEqual([t("say.notDelivered", { name: "Rauf Əliyev" })])
    // Its number is corrected on the card; the link then goes to the new one.
    expect(byTest("document-fix-contact")!.getAttribute("href")).toBe("/mtm/attendance/people/rauf?tab=main")
    expect(byTest("document-remind")!.textContent).toBe(t("sendLinkAgain"))
    await click(shelf("signed"))
    expect(byTest("document-pdf")!.getAttribute("href")).toBe("/api/v1/mtm/attendance/documents/doc-rules/file")
  })

  it("says who the paper is with, reminds them, and takes it back from «Daha çox»", async () => {
    await openPage()
    const row = allByTest("document-row")[0]
    expect(row.textContent).toContain("Aynur Məmmədova"); expect(say()[0]).toBe(t("say.opened", { name: "Aynur" }))
    expect([...row.querySelectorAll<HTMLElement>("[data-state]")].map(face => face.dataset.state)).toEqual(["signed", "waiting"])
    await click(byTest("document-remind"))
    expect(posted("/api/v1/mtm/attendance/documents/doc-order/remind")).toEqual({ signerId: "s-aynur" })
    expect(byTest("document-tell")!.textContent).toBe(t("reminded"))
    await click(byTest("document-recall"))
    expect(calls.some(call => call.url.endsWith("/documents/doc-order/recall"))).toBe(true)
    expect(byTest("documents-page-notice")!.textContent).toContain(t("recalled"))
  })

  it("a sending to many is one line: how many signed, who is left, a reminder to them, the people inside", async () => {
    await openPage()
    const row = byTest("batch-row")!
    expect(row.textContent).toContain(t("say.batchWaiting", { signed: 1, total: 3, names: "Aynur, Samir" }))
    await click(byTest("batch-open"))
    expect(byTest("batch-copies")!.querySelectorAll('[data-testid="document-row"]')).toHaveLength(2)
    await click(byTest("batch-remind"))
    expect(calls.some(call => call.url.endsWith("/documents/batch/batch-1/remind") && call.method === "POST")).toBe(true)
    expect(byTest("document-tell")!.textContent).toBe(t("batchReminded", { count: 2 }))
  })

  it("a declined paper is sent again by one press: the same paper, the same person", async () => {
    documents = [{ ...signedRules, id: "doc-no", status: "declined", signedAt: null, sentAt: new Date(Date.now() - 86_400_000).toISOString(), signers: [{ ...signer("s-no", "Aynur Məmmədova", "declined", true), declineReason: "Tarix səhvdir" }], title: "Daxili intizam qaydaları" }]
    batches = []
    await openPage()
    // Nothing waits, something needs help: that shelf is the one open.
    expect(shelf("help").getAttribute("aria-pressed")).toBe("true")
    expect(say()).toEqual([t("say.declinedWhy", { name: "Aynur Məmmədova", reason: "Tarix səhvdir" })])
    await click(byTest("document-resend"))
    expect(byTest("document-send")!.textContent).toContain("Daxili intizam qaydaları")
    expect(person("aynur")!.getAttribute("aria-pressed")).toBe("true")
  })
})

describe("the employee's card", () => {
  it("opens the same tiles for this person: nobody is asked «to whom»", async () => {
    await openCard({ sendNow: true })
    expect(container.textContent).toContain(t("whatTitleFor", { name: "Aynur Məmmədova" }))
    expect(byTest("document-tile-add")).toBeNull()
    await click(byTest("document-tile-template-hire"))
    expect(byTest("send-step-who")).toBeNull()
    expect(byTest("template-fact-position")!.textContent).toContain("Mühasib")
    // «Dəyiş» turns the fact into a field; emptied, it is asked for at the field.
    await click(byTest("template-change-position")); await type(byTest<HTMLInputElement>("template-position"), "")
    await click(byTest("send-next"))
    expect(byTest("template-problem-position")!.textContent).toBe(t("fieldProblem.required"))
    await type(byTest<HTMLInputElement>("template-position"), "Baş mühasib")
    await click(byTest("send-next")); await click(byTest("send-submit"))
    expect(posted(`${CARD}/documents`)).toMatchObject({ source: "template", templateKey: "hire", companySignerId: "u-director", fields: { ...templates.hire, position: "Baş mühasib" } })
    expect(byTest("documents-sent")!.textContent).toBe(t("sentOk", { name: "Elçin Quliyev" }))
  })

  it("an acquaintance sheet is the employee's alone; a PDF goes as a form and a refusal comes back to the file", async () => {
    await openCard()
    await click(byTest("document-send-open")); await click(byTest("document-tile-template-acquaintance"))
    await type(byTest<HTMLInputElement>("template-document"), "Daxili intizam qaydaları")
    await click(byTest("send-next"))
    expect(byTest("send-signer-add")).toBeNull(); expect(byTest("send-signer-remove")).toBeNull()
    await click(byTest("send-submit"))
    expect(posted(`${CARD}/documents`)).toMatchObject({ templateKey: "acquaintance", companySignerId: null, fields: { document: "Daxili intizam qaydaları", issuedOn: TODAY } })
    await click(byTest("document-send-open")); await click(byTest("document-tile-pdf"))
    await pick(byTest<HTMLInputElement>("send-file"), new File(["%PDF-1.7"], "qaydalar.pdf", { type: "application/pdf" }))
    expect(byTest("send-file-name")!.textContent).toBe("qaydalar.pdf")
    await click(byTest("send-next"))
    sendRefusal = { code: "MTM_ATTENDANCE_DOCUMENT_FILE", problem: "PASSWORD" }
    await click(byTest("send-submit"))
    expect(byTest("send-step-check")!.getAttribute("aria-current")).toBe("step")
    expect(byTest("send-error")!.textContent).toBe(t("errors.pdfPassword"))
    expect(JSON.parse(String((posted(`${CARD}/documents`) as FormData).get("input")))).toEqual({ source: "file", companySignerId: null, expiresInDays: 7 })
  })

  it("lists what was sent and the files kept; adds a file and says why one is refused", async () => {
    await openCard()
    expect(allByTest("document-row").map(row => row.querySelector("p")!.textContent)).toEqual(["Məzuniyyət əmri № 47-M", "Daxili intizam qaydaları ilə tanışlıq"])
    expect(byTest("documents-shelf-waiting")).toBeNull()
    expect(allByTest("file-row")[0].textContent).toContain("Şəxsiyyət vəsiqəsinin surəti")
    fileRefusal = { code: "MTM_ATTENDANCE_FILE_INVALID", problem: "TYPE" }
    await pick(byTest<HTMLInputElement>("file-input"), new File(["not a picture"], "x.exe"))
    await type(byTest<HTMLInputElement>("file-title"), "Diplom")
    await click(byTest("file-add"))
    expect((posted(`${CARD}/files`) as FormData).get("title")).toBe("Diplom")
    expect(byTest("file-error")!.textContent).toBe(t("errors.fileType"))
  })

  it("on HR's own card: says who manages it, and offers neither sending nor adding", async () => {
    manageable = false
    await render(createElement(EmployeeDocumentsPanel, { agentId: "aynur", name: "Günel Həsənova" }))
    expect(byTest("documents-own")!.textContent).toBe(t("errors.ownCard"))
    expect(byTest("document-send-open")).toBeNull(); expect(byTest("file-add")).toBeNull(); expect(byTest("file-remove")).toBeNull()
  })
})
