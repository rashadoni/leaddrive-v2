/**
 * «История» of a contract in words (owner 2026-12-02, mock «Договор после подписи»): the events come
 * from the facts — src/lib/clm/contract-timeline.ts — and invoices only for someone who reads them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  contract: { findFirst: vi.fn(), findMany: vi.fn() },
  contractApprovalStage: { findMany: vi.fn() },
  esignEnvelope: { findMany: vi.fn() },
  contractDocument: { findMany: vi.fn() },
  contractFile: { findMany: vi.fn() },
  contractLetter: { findMany: vi.fn() },
  auditLog: { findMany: vi.fn() },
  invoice: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import { contractTimeline, timelineSortKey } from "@/lib/clm/contract-timeline"

const d = (text: string) => new Date(`${text}T09:00:00.000Z`)

beforeEach(() => {
  for (const model of Object.values(db)) for (const fn of Object.values(model)) (fn as ReturnType<typeof vi.fn>).mockReset()
  db.contract.findFirst.mockResolvedValue({
    contractNumber: "XS/2026-0042", createdAt: d("2026-09-20"), createdBy: "u-leyla", status: "active", signedAt: d("2026-10-03"), signedBy: null,
    closedAt: null, closedBy: null, autoRenewedAt: null, endDate: d("2029-10-03"),
  })
  db.contractApprovalStage.findMany.mockResolvedValue([{ label: "Direktor", status: "approved", decidedAt: d("2026-09-25"), decidedBy: "u-admin" }])
  db.esignEnvelope.findMany.mockResolvedValue([
    { subject: "XS/2026-0042", sentAt: d("2026-09-26"), completedAt: d("2026-10-03"), documentId: null, signers: [{ fullName: "Orxan Əliyev", signedAt: d("2026-10-02"), declinedAt: null }] },
    { subject: "Protokol", sentAt: d("2026-10-01"), completedAt: d("2026-10-03"), documentId: "doc-1", signers: [] },
  ])
  db.contractDocument.findMany.mockResolvedValue([
    { id: "doc-1", kind: "price_protocol", number: 1, createdAt: d("2026-09-30"), signedAt: d("2026-10-03") },
    { id: "doc-2", kind: "acceptance_act", number: 3, createdAt: d("2026-11-01"), signedAt: d("2026-11-04") },
  ])
  db.contractFile.findMany.mockResolvedValue([
    { id: "f-in", originalName: "Məktub.pdf", purpose: "letter", createdAt: d("2026-10-08"), uploadedBy: "u-leyla" },
    // the PDF of a letter the CRM sent: the letter's own line says it, not «file added»
    { id: "f-out", originalName: "XS-2026-0042-B1.pdf", purpose: "letter", createdAt: d("2026-12-02"), uploadedBy: "u-admin" },
  ])
  db.contractLetter.findMany.mockResolvedValue([
    { kind: "non_renewal", number: 1, via: "email", sentTo: "office@kaspi.example", emailStatus: "failed", sentAt: d("2026-12-02"), sentBy: "u-admin", fileId: "f-out" },
  ])
  db.contract.findMany.mockResolvedValue([])
  db.auditLog.findMany.mockResolvedValue([
    { newValue: { deadline: "Ay üzrə akt", step: "done", repeat: "monthly", next: "2027-01-05T00:00:00.000Z" }, userId: "u-leyla", createdAt: d("2026-12-03") },
    { newValue: { amount: 1 }, userId: "u-admin", createdAt: d("2026-11-10") }, // a field change says nothing here
  ])
  db.invoice.findMany.mockResolvedValue([
    { invoiceNumber: "2026-118", totalAmount: 2360, currency: "AZN", issueDate: d("2026-10-04"), payments: [{ amount: 2360, currency: "AZN", paymentDate: d("2026-10-08") }] },
  ])
  db.user.findMany.mockResolvedValue([{ id: "u-leyla", name: "Leyla", email: "l@x" }, { id: "u-admin", name: "Admin", email: "a@x" }])
})

describe("the history of a contract", () => {
  it("is built from the facts, the latest first, with names", async () => {
    const events = await contractTimeline("org-1", "c-1", { invoices: true })
    expect(events.map((e) => `${e.at.slice(0, 10)} ${e.kind}`)).toEqual([
      "2026-12-03 deadline_done",
      "2026-12-02 letter_sent",
      "2026-11-04 document_signed", // the act, signed with no envelope
      "2026-11-01 document_created",
      "2026-10-08 invoice_paid",
      "2026-10-08 file_added",
      "2026-10-04 invoice_issued",
      "2026-10-03 signed_all",
      "2026-10-03 signed_all",
      "2026-10-02 signed_by",
      "2026-10-01 sent_for_signature",
      "2026-09-30 document_created",
      "2026-09-26 sent_for_signature",
      "2026-09-25 approved",
      "2026-09-20 created",
    ])
    expect(events[0]).toMatchObject({ kind: "deadline_done", label: "Ay üzrə akt", who: "Leyla", next: "2027-01-05T00:00:00.000Z" })
    expect(events.find((e) => e.kind === "approved")).toMatchObject({ who: "Admin", stage: "Direktor" })
    // the protocol's envelope names the protocol; signed through it, it is not repeated as «document_signed»
    expect(events.filter((e) => e.kind === "signed_all").map((e) => ("document" in e ? e.document : null))).toEqual(expect.arrayContaining([null, { kind: "price_protocol", number: 1 }]))
    expect(events.filter((e) => e.kind === "document_signed")).toHaveLength(1)
    expect(events.find((e) => e.kind === "file_added")).toMatchObject({ name: "Məktub.pdf", purpose: "letter", who: "Leyla" })
    expect(events.find((e) => e.kind === "letter_sent")).toEqual({
      kind: "letter_sent", at: "2026-12-02T09:00:00.000Z", letter: "non_renewal", number: "XS/2026-0042-B1", via: "email", to: "office@kaspi.example", emailFailed: true, who: "Admin",
    })
  })

  it("a contract signed on paper the day it was entered reads «created», then «signed» (audit 2026-12-03)", async () => {
    // The paper date is a day (00:00 UTC); the entry has its hour. Sorted by the instant, «signed on paper» stood
    // below «created» — a contract signed before it existed.
    db.contract.findFirst.mockResolvedValue({
      contractNumber: "P-1", createdAt: new Date("2026-11-26T14:20:00.000Z"), createdBy: "u-leyla", status: "active",
      signedAt: new Date("2026-11-26T00:00:00.000Z"), signedBy: "paper:u-admin", closedAt: null, closedBy: null, autoRenewedAt: null, endDate: null,
    })
    for (const fn of [db.contractApprovalStage.findMany, db.esignEnvelope.findMany, db.contractDocument.findMany, db.contractFile.findMany, db.contractLetter.findMany, db.auditLog.findMany, db.invoice.findMany]) fn.mockResolvedValue([])
    const events = await contractTimeline("org-1", "c-1", { invoices: true })
    expect(events.map((e) => e.kind)).toEqual(["signed_on_paper", "created"])
    expect(events[0].at).toBe("2026-11-26T00:00:00.000Z") // the date shown is the paper's own
  })

  it("only day-only facts move to the end of their day", () => {
    expect(timelineSortKey({ kind: "signed_on_paper", at: "2026-11-26T00:00:00.000Z" })).toBe("2026-11-26T23:59:59.999Z")
    expect(timelineSortKey({ kind: "invoice_paid", at: "2026-11-26T00:00:00.000Z" })).toBe("2026-11-26T23:59:59.999Z")
    // a fact with its hour keeps it, and so does a timed event at midnight
    expect(timelineSortKey({ kind: "signed_on_paper", at: "2026-11-26T10:00:00.000Z" })).toBe("2026-11-26T10:00:00.000Z")
    expect(timelineSortKey({ kind: "created", at: "2026-11-26T00:00:00.000Z" })).toBe("2026-11-26T00:00:00.000Z")
  })

  it("invoices and payments only for someone who reads invoices — not even read otherwise", async () => {
    const events = await contractTimeline("org-1", "c-1", { invoices: false })
    expect(events.some((e) => e.kind === "invoice_issued" || e.kind === "invoice_paid")).toBe(false)
    expect(db.invoice.findMany).not.toHaveBeenCalled()
  })

  it("another organization's contract has no history; every read is scoped to the organization", async () => {
    db.contract.findFirst.mockResolvedValue(null)
    expect(await contractTimeline("org-1", "c-x", { invoices: true })).toEqual([])
    db.contract.findFirst.mockResolvedValue({ createdAt: d("2026-09-20"), createdBy: null, status: "draft", signedAt: null, signedBy: null, closedAt: null, closedBy: null, autoRenewedAt: null, endDate: null })
    await contractTimeline("org-1", "c-1", { invoices: true })
    for (const fn of [db.contractApprovalStage.findMany, db.esignEnvelope.findMany, db.contractDocument.findMany, db.contractFile.findMany, db.contractLetter.findMany, db.auditLog.findMany, db.invoice.findMany]) {
      expect((fn.mock.calls.at(-1)![0] as { where: { organizationId: string } }).where.organizationId).toBe("org-1")
    }
  })
})
