/**
 * Personnel → documents, step 2b: the ready templates (src/lib/mtm/employee-templates.ts) — what each asks and
 * refuses, the next number of an order, what the paper says — and, on the PDF the paper really is, where the
 * signatures go: read back with pdf.js, the same reader «İmzalar» draws with. People and numbers are invented.
 */
import { EMPTY_TRIP_ALLOWANCE } from "@/lib/mtm/trip-allowance"
import { describe, expect, it } from "vitest"
import {
  EMPLOYEE_TEMPLATE_KEYS, nextTemplateNumber, readTemplateFields, templateDocumentTitle, templateOrderYear, templatePaperText, templateStart,
  templateTakesCompanySigner, type HireFields, type TripFields,
} from "@/lib/mtm/employee-templates"
import { employeeDocumentBatch, employeeDocumentBatchInput, employeeDocumentSendInput, leaveOrderPlaces } from "@/lib/mtm/employee-documents"
import { buildLeaveOrderPdfForSigning, drawPersonnelPaper } from "@/lib/mtm/leave-order-pdf"
import { buildSignaturePage } from "@/lib/mtm/employee-document-pdf"
import { inspectPdf } from "@/lib/sign-docs/pdf-file"

const TODAY = "2026-12-20"
const company = { company: "Nümunə MMC", director: "Elçin Quliyev", directorTitle: "Direktor" }
const hire: HireFields = { number: "31-K", issuedOn: TODAY, startDate: "2027-01-05", position: "Mühasib", department: "Mühasibatlıq", probationMonths: 3, contractNumber: "ƏM-2027/001", contractDate: "2026-12-28" }
const trip: TripFields = { number: "9-E", issuedOn: TODAY, destination: "Gəncə", from: "2027-01-12", to: "2027-01-14", purpose: "Filialın yoxlanması" }

async function textOf(bytes: Buffer) {
  const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
  const lib = (await import(/* @vite-ignore */ address)) as { GlobalWorkerOptions: { workerSrc: string }; getDocument: (o: unknown) => { promise: Promise<{ getPage(n: number): Promise<{ getViewport(o: unknown): { width: number; height: number; convertToViewportPoint(x: number, y: number): [number, number] }; getTextContent(): Promise<{ items: Array<{ str: string; transform: number[] }> }> }> }> } }
  lib.GlobalWorkerOptions.workerSrc = address.replace("pdf.min.mjs", "pdf.worker.min.mjs")
  const doc = await lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const page = await doc.getPage(1)
  const view = page.getViewport({ scale: 1 })
  return (await page.getTextContent()).items.filter((i) => i.str.trim()).map((i) => {
    const [x, y] = view.convertToViewportPoint(i.transform[4], i.transform[5])
    return { text: i.str, x: x / view.width, y: y / view.height }
  })
}

const FIRST = { contract: "1-ƏM", hire: "1-K", trip: "1-E", bonus: "1-P", thanks: "1-Ş", reprimand: "1-T" }

describe("what a ready template asks", () => {
  it("takes what the form sends, tidied", () => {
    const read = readTemplateFields("hire", { ...hire, position: "  Baş   mühasib ", probationMonths: "2" }, TODAY)
    expect(read).toEqual({ ok: true, fields: { ...hire, position: "Baş mühasib", probationMonths: 2 } })
    expect(readTemplateFields("acquaintance", { issuedOn: TODAY, document: "Daxili intizam qaydaları" }, TODAY)).toEqual({ ok: true, fields: { issuedOn: TODAY, document: "Daxili intizam qaydaları" } })
  })

  it("refuses at the first field the form shows that is wrong, saying why", () => {
    expect(readTemplateFields("trip", { ...trip, destination: " " }, TODAY)).toEqual({ ok: false, problem: "destination:required" })
    expect(readTemplateFields("trip", { ...trip, destination: "Tiflis", allowance: EMPTY_TRIP_ALLOWANCE }, TODAY)).toEqual({ ok: false, problem: "allowance:required" })
    expect(readTemplateFields("trip", { ...trip, to: "2027-01-10" }, TODAY)).toEqual({ ok: false, problem: "to:order" })
    expect(readTemplateFields("trip", { ...trip, to: "2028-02-01" }, TODAY)).toEqual({ ok: false, problem: "to:range" })
    expect(readTemplateFields("trip", { ...trip, from: "2027-02-30" }, TODAY)).toEqual({ ok: false, problem: "from:date" })
    expect(readTemplateFields("hire", { ...hire, number: "" }, TODAY)).toEqual({ ok: false, problem: "number:required" })
    expect(readTemplateFields("hire", { ...hire, probationMonths: 13 }, TODAY)).toEqual({ ok: false, problem: "probationMonths:range" })
    expect(readTemplateFields("hire", { ...hire, issuedOn: "2029-01-01" }, TODAY)).toEqual({ ok: false, problem: "issuedOn:range" })
    expect(readTemplateFields("acquaintance", { issuedOn: TODAY, document: "x".repeat(201) }, TODAY)).toEqual({ ok: false, problem: "document:long" })
    // Optional on a hire order: the department, the probation, the contract.
    expect(readTemplateFields("hire", { ...hire, department: "", probationMonths: null, contractNumber: "", contractDate: "" }, TODAY).ok).toBe(true)
  })

  it("starts from the card, the personal file and the hire date, today and the next numbers", () => {
    const start = templateStart({ today: TODAY, nextNumbers: { ...FIRST, hire: "31-K", trip: "9-E" }, position: "Mühasib", department: "Mühasibatlıq", hireDate: "2027-01-05", contract: { number: "ƏM-2027/001", signedOn: "2026-12-28", probationMonths: 3 } })
    expect(start.hire).toEqual(hire)
    expect(start.trip).toMatchObject({ number: "9-E", issuedOn: TODAY, destination: "" })
    expect(templateStart({ today: TODAY, nextNumbers: FIRST, position: null, department: null, hireDate: null, contract: { number: null, signedOn: null, probationMonths: null } }).hire)
      .toMatchObject({ startDate: TODAY, position: "", probationMonths: null, contractNumber: "", contractDate: null })
  })

  it("numbers an order after the last one of its template, and an acquaintance sheet has no company signer", () => {
    expect(nextTemplateNumber("hire", null)).toBe("1-K")
    expect(nextTemplateNumber("trip", null)).toBe("1-E")
    expect(nextTemplateNumber("hire", "30-K")).toBe("31-K")
    expect(nextTemplateNumber("trip", "ƏM/009")).toBe("ƏM/010")
    expect(templateOrderYear(hire)).toBe(2026)
    expect(EMPLOYEE_TEMPLATE_KEYS.filter(templateTakesCompanySigner)).toEqual(["contract", "hire", "trip", "bonus", "thanks", "reprimand"])
  })

  it("names the document in the organization's language", () => {
    expect(templateDocumentTitle("hire", hire, "az")).toBe("İşə qəbul əmri № 31-K")
    expect(templateDocumentTitle("trip", trip, "ru")).toBe("Приказ о командировке № 9-E")
    expect(templateDocumentTitle("acquaintance", { issuedOn: TODAY, document: "Daxili qaydalar" }, "en")).toBe("Acknowledgement sheet: Daxili qaydalar")
  })
})

describe("what the paper says", () => {
  it("a hire order: who, from when, the probation and the contract", () => {
    const text = templatePaperText("hire", hire, company, "Aynur Məmmədova")
    expect(text).toMatchObject({ title: "ƏMR № 31-K", date: "20.12.2026", subject: "İşə qəbul haqqında", director: "Direktor Elçin Quliyev", acquainted: "Aynur Məmmədova, əmrlə tanış oldum" })
    expect(text.rows).toEqual([["Əməkdaş", "Aynur Məmmədova"], ["Vəzifə, şöbə", "Mühasib, Mühasibatlıq"], ["İşə başlama tarixi", "05.01.2027"], ["Sınaq müddəti", "3 ay"], ["Əmək müqaviləsi", "№ ƏM-2027/001, 28.12.2026"]])
    expect(templatePaperText("hire", { ...hire, probationMonths: 0, contractNumber: "", contractDate: null }, company, "A").rows.slice(3)).toEqual([["Sınaq müddəti", "Sınaq müddəti yoxdur"], ["Əmək müqaviləsi", "______"]])
    // No article of a law is named: the texts are samples.
    expect(JSON.stringify(text)).not.toMatch(/maddə/i)
  })

  it("a business trip order counts its calendar days", () => {
    expect(templatePaperText("trip", trip, company, "Aynur Məmmədova").rows).toContainEqual(["Müddət", "12.01.2027 – 14.01.2027, 3 təqvim günü"])
    // An order without the CRM's count, and one written before it could, leave the sum to the accountant.
    expect(templatePaperText("trip", trip, company, "Aynur Məmmədova").payment).toBe("Mühasibat ezamiyyət xərclərini qaydaya uyğun hesablayıb ödəsin.")
    const paid = templatePaperText("trip", { ...trip, allowance: EMPTY_TRIP_ALLOWANCE }, company, "Aynur Məmmədova")
    expect(paid.rows.at(-1)).toEqual(["Ezamiyyə xərcləri", "Gəncə və Sumqayıt, gündəlik norma 95,00 AZN: mehmanxana 3 gün × 66,50 AZN, gündəlik xərclər 3 gün × 28,50 AZN. Cəmi 285,00 AZN"])
    expect(paid.payment).toBe("Mühasibat əməkdaşa ezamiyyə xərcləri üçün 285,00 AZN ödəsin. Şəhərlərarası gediş-gəliş sənədlərə əsasən ayrıca ödənilsin.")
  })

  it("an acquaintance sheet is the employee's alone", () => {
    const text = templatePaperText("acquaintance", { issuedOn: TODAY, document: "Daxili intizam qaydaları" }, company, "Aynur Məmmədova")
    expect(text).toMatchObject({ title: "TANIŞLIQ VƏRƏQİ", director: null, payment: "", acquainted: "Aynur Məmmədova, tanış oldum" })
    expect(text.basis).toContain("«Daxili intizam qaydaları» ilə tanış oldum")
  })
})

describe("where the signatures go on the paper", () => {
  it("a hire order: the director above the left line, the employee above the right one — the lines the PDF draws", async () => {
    const drawn = drawPersonnelPaper(templatePaperText("hire", hire, company, "Aynur Məmmədova"))
    expect(await inspectPdf(drawn.bytes)).toMatchObject({ ok: true, pages: [expect.anything()] })
    const words = await textOf(drawn.bytes)
    const director = words.find((w) => w.text.startsWith("Direktor"))!, employee = words.find((w) => w.text.includes("əmrlə tanış oldum"))!
    const [left, right] = leaveOrderPlaces(drawn.signLine, true)
    // Each box ends right above the text under its line, on its side of the page.
    expect(left.x).toBeCloseTo(director.x, 2); expect(right.x).toBeCloseTo(employee.x, 2)
    expect(left.y + left.h).toBeLessThan(director.y); expect(director.y - (left.y + left.h)).toBeLessThan(0.03)
    expect(words.map((w) => w.text)).toEqual(expect.arrayContaining(["ƏMR № 31-K", "İşə qəbul haqqında", "05.01.2027", "3 ay"]))
  })

  it("an acquaintance sheet: one line, the employee's, and no company line on the page", async () => {
    const drawn = drawPersonnelPaper(templatePaperText("acquaintance", { issuedOn: TODAY, document: "Daxili intizam qaydaları" }, company, "Aynur Məmmədova"))
    const words = (await textOf(drawn.bytes)).map((w) => w.text)
    expect(words).toContain("Aynur Məmmədova, tanış oldum")
    expect(words.some((w) => w.startsWith("Direktor"))).toBe(false)
    expect(leaveOrderPlaces(drawn.signLine, false)).toEqual([expect.objectContaining({ signer: 1, id: "hr-order-employee" })])
  })

  it("the leave order is drawn by the same hand, as before", async () => {
    const paper = { number: "47-M", issuedOn: TODAY, from: "2027-01-11", to: "2027-01-24", returnDate: "2027-01-25", days: 14, workYear: { from: "2026-03-03", to: "2027-03-02" },
      facts: { company: "Nümunə MMC", employee: "Aynur Məmmədova", position: "Mühasib", department: "Mühasibatlıq", director: "Elçin Quliyev", directorTitle: null } } as Parameters<typeof buildLeaveOrderPdfForSigning>[0]
    const words = (await textOf(buildLeaveOrderPdfForSigning(paper).bytes)).map((w) => w.text)
    expect(words).toEqual(expect.arrayContaining(["ƏMR № 47-M", "Mühasibat məzuniyyət haqqını hesablayıb ödəsin.", "Direktor Elçin Quliyev", "Aynur Məmmədova, əmrlə tanış oldum"]))
  })

  it("a page shared by a sending to everybody names nobody: the signature and the sheet name each person", async () => {
    const page = buildSignaturePage({ title: "Daxili qaydalar", company: "Nümunə MMC", locale: "az", signers: [{ fullName: "", employee: true }] })
    const words = (await textOf(page)).map((w) => w.text)
    expect(words).toEqual(expect.arrayContaining(["Əməkdaş", "tanış oldum"]))
    expect(words.some((w) => /^1\./.test(w))).toBe(false)
  })
})

describe("what the panels may send", () => {
  it("a send names a ready template and what was filled in; a sending to everybody names its people once each", () => {
    expect(employeeDocumentSendInput.safeParse({ source: "template", templateKey: "hire", fields: hire }).success).toBe(true)
    expect(employeeDocumentSendInput.safeParse({ source: "template", templateKey: "contract" }).success, "a template with nothing filled in is refused by its own rules").toBe(true)
    expect(employeeDocumentSendInput.safeParse({ source: "template", templateKey: "property", fields: {} }).success, "the act is sent from «Əmlak», not from the panel").toBe(false)
    expect(employeeDocumentBatchInput.safeParse({ agentIds: ["a", "b"], savedTemplateId: "t1" }).success).toBe(true)
    expect(employeeDocumentBatchInput.safeParse({ agentIds: [] }).success).toBe(false)
    expect(employeeDocumentBatchInput.safeParse({ agentIds: ["a", "a"] }).success).toBe(false)
    expect(employeeDocumentBatchInput.safeParse({ agentIds: Array.from({ length: 101 }, (_, i) => `p${i}`) }).success).toBe(false)
  })

  it("a sending's line: how many people, how many signed, still out — waits while anybody's link is open", () => {
    const copy = (status: "waiting" | "signed" | "declined" | "recalled" | "expired", sentAt = "2026-12-15T09:00:00Z") => ({ title: "Daxili qaydalar", status, sentAt })
    expect(employeeDocumentBatch("b1", [copy("signed"), copy("waiting"), copy("declined"), copy("recalled", "2026-12-14T09:00:00Z")]))
      .toEqual({ id: "b1", title: "Daxili qaydalar", sentAt: "2026-12-14T09:00:00Z", total: 4, signed: 1, waiting: 1, declined: 1, ended: 1, status: "waiting", undelivered: 0, signedAt: null, people: [] })
    expect(employeeDocumentBatch("b1", [copy("signed"), copy("signed")]).status).toBe("signed")
    expect(employeeDocumentBatch("b1", [copy("signed"), copy("expired")]).status).toBe("expired")
  })
})
