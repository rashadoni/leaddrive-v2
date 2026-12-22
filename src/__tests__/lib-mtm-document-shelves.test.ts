/**
 * Where the page «Sənədlər» keeps a document (src/lib/mtm/employee-documents.ts; mock docs/mockups/personnel-documents,
 * owner 2026-12-22 — «Давай»), and what one line says of a sending to many people.
 */
import { describe, expect, it } from "vitest"
import { documentFaces, documentReplaced, documentShelf, employeeDocumentBatch, type EmployeeDocumentSigner } from "@/lib/mtm/employee-documents"

const NOW = new Date("2026-12-22T09:00:00Z"), YESTERDAY = "2026-12-21T09:00:00Z", LONG_AGO = "2026-11-01T09:00:00Z"
const signer = (state: EmployeeDocumentSigner["state"], extra: Partial<EmployeeDocumentSigner> = {}): EmployeeDocumentSigner => ({ id: state, order: 1, fullName: "Aynur Məmmədova", employee: true, state, openedAt: null, signedAt: null, declinedAt: null, declineReason: null, remindedAt: null, notDelivered: false, ...extra })

describe("the shelf of a document", () => {
  it("waits while somebody signs, and asks for help when it will not be signed by itself", () => {
    expect(documentShelf({ status: "waiting", sentAt: YESTERDAY, undelivered: false }, NOW)).toBe("waiting")
    expect(documentShelf({ status: "waiting", sentAt: YESTERDAY, undelivered: true }, NOW)).toBe("help")
    expect(documentShelf({ status: "waiting", sentAt: YESTERDAY, undelivered: false, declined: true }, NOW)).toBe("help")
    expect(documentShelf({ status: "declined", sentAt: YESTERDAY, undelivered: false }, NOW)).toBe("help")
    expect(documentShelf({ status: "expired", sentAt: YESTERDAY, undelivered: false }, NOW)).toBe("help")
    expect(documentShelf({ status: "signed", sentAt: LONG_AGO, undelivered: false }, NOW)).toBe("signed")
  })

  it("a paper taken back goes to the archive; so does a refused one sent again, or a month old", () => {
    expect(documentShelf({ status: "recalled", sentAt: YESTERDAY, undelivered: false }, NOW)).toBe("archive")
    expect(documentShelf({ status: "declined", sentAt: LONG_AGO, undelivered: false }, NOW)).toBe("archive")
    const first = { id: "a", title: "Daxili qaydalar", sentAt: YESTERDAY, employee: { id: "e1", name: "Aynur" } }, again = { ...first, id: "b", sentAt: "2026-12-22T08:00:00Z" }
    expect(documentReplaced(first, [first, again])).toBe(true); expect(documentReplaced(again, [first, again])).toBe(false)
    expect(documentReplaced(first, [first, { ...again, employee: { id: "e2", name: "Rauf" } }])).toBe(false)
    expect(documentShelf({ status: "declined", sentAt: YESTERDAY, undelivered: false, replaced: true }, NOW)).toBe("archive")
  })

  it("a sending's line puts first those still to answer, and says whose link reached nobody", () => {
    const copy = (id: string, status: "signed" | "waiting", signers: EmployeeDocumentSigner[]) => ({ title: "Qaydalar", status, sentAt: YESTERDAY, signedAt: status === "signed" ? "2026-12-21T12:00:00Z" : null, employee: { id, name: id }, signers })
    const batch = employeeDocumentBatch("b", [copy("signed", "signed", [signer("signed")]), copy("waits", "waiting", [signer("turn")]), copy("lost", "waiting", [signer("turn", { notDelivered: true })])])
    expect(batch.people.map(one => [one.id, one.state])).toEqual([["lost", "problem"], ["waits", "waiting"], ["signed", "signed"]])
    expect(batch).toMatchObject({ undelivered: 1, signedAt: null })
    expect(employeeDocumentBatch("b", [copy("signed", "signed", [signer("signed")])]).signedAt).toBe("2026-12-21T12:00:00Z")
  })

  it("the chain of one document says who signed, whose turn it is and who comes later", () => {
    expect(documentFaces({ status: "waiting", signers: [signer("turn"), signer("waiting", { id: "next" })] }).map(face => face.state)).toEqual(["waiting", "later"])
    expect(documentFaces({ status: "expired", signers: [signer("signed"), signer("expired")] }).map(face => face.state)).toEqual(["signed", "problem"])
    expect(documentFaces({ status: "recalled", signers: [signer("expired")] }).map(face => face.state)).toEqual(["ended"])
  })
})
