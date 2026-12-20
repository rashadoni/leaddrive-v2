/**
 * The rules of an employee's documents (src/lib/mtm/employee-documents.ts), on real PDFs where it matters: the
 * places the signatures land in are the boxes the added page draws and the order's own signature lines.
 */
import { PDFDocument } from "pdf-lib"
import { describe, expect, it } from "vitest"
import {
  EMPLOYEE_FILE_TYPES, SIGNATURE_PAGE, currentSigner, employeeDocumentCounts, employeeDocumentSendInput, employeeFileDownloadName, employeeFileTitle,
  employeeFileType, leaveOrderPlaces, signaturePagePlaces, type EmployeeDocumentRow,
} from "@/lib/mtm/employee-documents"
import { buildSignaturePage } from "@/lib/mtm/employee-document-pdf"
import { buildLeaveOrderPdf, buildLeaveOrderPdfForSigning } from "@/lib/mtm/leave-order-pdf"
import { inspectPdf, mergePdfs } from "@/lib/sign-docs/pdf-file"

const bytes = (...values: number[]) => new Uint8Array([...values, ...Array(16).fill(0)])
const inside = (place: { x: number; y: number; w: number; h: number }) => place.x >= 0 && place.y >= 0 && place.x + place.w <= 1 && place.y + place.h <= 1

describe("an employee's files", () => {
  it("are told by their own first bytes, never by the name", () => {
    expect(employeeFileType(bytes(0x25, 0x50, 0x44, 0x46, 0x2d))).toEqual({ ext: "pdf", mime: EMPLOYEE_FILE_TYPES.pdf })
    expect(employeeFileType(bytes(0xff, 0xd8, 0xff, 0xe0))).toEqual({ ext: "jpg", mime: EMPLOYEE_FILE_TYPES.jpg })
    expect(employeeFileType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toEqual({ ext: "png", mime: EMPLOYEE_FILE_TYPES.png })
    expect(employeeFileType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toEqual({ ext: "webp", mime: EMPLOYEE_FILE_TYPES.webp })
    expect(employeeFileType(new TextEncoder().encode("MZ this is a program, not a file to keep"))).toBeNull()
    expect(employeeFileType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x41, 0x56, 0x49, 0x20))).toBeNull()
    expect(employeeFileType(new Uint8Array([0x25, 0x50]))).toBeNull()
  })

  it("are shown under what HR typed, else their own name, and saved without a path", () => {
    expect(employeeFileTitle("  Şəxsiyyət   vəsiqəsi \n", "x.png")).toBe("Şəxsiyyət vəsiqəsi")
    expect(employeeFileTitle("", "emek_muqavilesi_2025.pdf")).toBe("emek muqavilesi 2025")
    expect(employeeFileTitle(null, ".pdf")).toBe("Fayl")
    expect(employeeFileDownloadName("../../etc/passwd.pdf", "pdf")).toBe("....etcpasswd.pdf")
    expect(employeeFileDownloadName("Vəsiqə: surət.png", "png")).toBe("Vəsiqə surət.png")
  })
})

describe("documents sent for signature", () => {
  const row = (status: EmployeeDocumentRow["status"], sentAt: string | null, signedAt: string | null = null): Pick<EmployeeDocumentRow, "status" | "sentAt" | "signedAt"> => ({ status, sentAt, signedAt })
  const month = (at: Date) => at.toISOString().slice(0, 7)

  it("count on the page exactly what the table lists", () => {
    const now = new Date("2026-12-20T10:00:00Z")
    expect(employeeDocumentCounts([
      row("waiting", "2026-12-19T09:00:00Z"), row("waiting", "2026-12-16T09:00:00Z"), row("waiting", "2026-12-17T10:00:01Z"),
      row("signed", "2026-12-01T09:00:00Z", "2026-12-02T09:00:00Z"), row("signed", "2026-11-20T09:00:00Z", "2026-11-28T09:00:00Z"),
      row("declined", "2026-12-10T09:00:00Z"), row("recalled", "2026-12-10T09:00:00Z"), row("expired", "2026-10-10T09:00:00Z"),
    ], now, month)).toEqual({ waiting: 3, signedThisMonth: 1, declined: 1, silent: 1 })
  })

  it("name the person whose turn it is, only while the document is out", () => {
    const signer = (id: string, state: EmployeeDocumentRow["signers"][number]["state"]) => ({ id, order: 1, fullName: id, employee: false, state, openedAt: null, signedAt: null, declinedAt: null, declineReason: null, remindedAt: null, notDelivered: false })
    expect(currentSigner({ status: "waiting", signers: [signer("director", "signed"), signer("aynur", "opened")] })?.id).toBe("aynur")
    expect(currentSigner({ status: "waiting", signers: [signer("director", "turn"), signer("aynur", "waiting")] })?.id).toBe("director")
    expect(currentSigner({ status: "recalled", signers: [signer("aynur", "expired")] })).toBeNull()
  })

  it("take only what the panel offers", () => {
    expect(employeeDocumentSendInput.safeParse({ source: "file", expiresInDays: 7 }).success).toBe(true)
    expect(employeeDocumentSendInput.safeParse({ source: "file", expiresInDays: 5 }).success).toBe(false)
    expect(employeeDocumentSendInput.safeParse({ source: "file", signers: [] }).success).toBe(false)
    expect(employeeDocumentSendInput.safeParse({ source: "email" }).success).toBe(false)
  })
})

describe("where the signatures go", () => {
  it("on the added page: one box per signer, one under the other, on that page", async () => {
    const page = buildSignaturePage({ title: "Daxili intizam qaydaları ilə tanışlıq", company: "Nümunə MMC", locale: "az", signers: [{ fullName: "Elçin Quliyev", employee: false }, { fullName: "Aynur Məmmədova", employee: true }] })
    const read = await inspectPdf(page)
    expect(read).toEqual({ ok: true, pages: [{ width: expect.closeTo(595.28, 1), height: expect.closeTo(841.89, 1) }] })
    const original = await PDFDocument.create(); original.addPage([612, 792]); original.addPage([612, 792])
    const merged = await mergePdfs([Buffer.from(await original.save()), page])
    expect((await PDFDocument.load(merged)).getPageCount()).toBe(3)
    const places = signaturePagePlaces(2, 2)
    expect(places.map(place => [place.signer, place.page, place.kind])).toEqual([[1, 3, "signature"], [2, 3, "signature"]])
    expect(places.every(inside)).toBe(true)
    expect(places[0].y + places[0].h).toBeLessThan(places[1].y)
    // The box is the one the page draws: from its line up by the box's height, right of the names.
    expect(places[0].x).toBeCloseTo((SIGNATURE_PAGE.left + 70) / 210, 4)
    expect(places[0].y).toBeCloseTo((SIGNATURE_PAGE.top + 30 - SIGNATURE_PAGE.box) / 297, 4)
  })

  it("on a leave order: above its own two lines, the director left and the employee right", () => {
    const paper = { number: "47-M", issuedOn: "2026-12-20", from: "2027-01-11", to: "2027-01-24", returnDate: "2027-01-25", days: 14, workYear: { from: "2026-03-03", to: "2027-03-02" },
      facts: { company: "Nümunə MMC", employee: "Aynur Məmmədova", position: "Mühasib", department: "Mühasibatlıq", director: "Elçin Quliyev" } } as Parameters<typeof buildLeaveOrderPdf>[0]
    const drawn = buildLeaveOrderPdfForSigning(paper)
    // The same paper the order's own PDF is.
    expect(drawn.bytes.length).toBeGreaterThan(1000)
    expect(drawn.signLine.y).toBeGreaterThan(100); expect(drawn.signLine.y).toBeLessThan(280)
    const both = leaveOrderPlaces(drawn.signLine, true)
    expect(both.map(place => place.signer)).toEqual([1, 2])
    expect(both.every(inside)).toBe(true)
    expect(both[0].x + both[0].w).toBeLessThan(both[1].x)
    expect(both[0].y + both[0].h).toBeCloseTo((drawn.signLine.y - 2) / 297, 4)
    const alone = leaveOrderPlaces(drawn.signLine, false)
    expect(alone).toEqual([expect.objectContaining({ signer: 1, x: both[1].x, y: both[1].y })])
  })
})
