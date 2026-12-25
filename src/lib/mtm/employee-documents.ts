/**
 * Personnel → an employee's documents (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA», «Давай»;
 * the store is src/lib/mtm/employee-documents-store.ts). Two things on the card's «Sənədlər» tab and on the menu
 * page «Sənədlər»:
 *
 *   — the person's own files HR keeps (a copy of the identity card, a scanned contract), sealed on disk;
 *   — documents sent to the person for signature: a leave order already issued, or any PDF. The signing is
 *     «İmzalar»'s (src/lib/sign-docs): the same link, the same code in WhatsApp, the same signed copy.
 *
 * Pure — the screen and the server read the same rules.
 */
import { z } from "zod"
import type { SignPlace } from "@/lib/sign-docs/places"
import { EMPLOYEE_BATCH_MAX, EMPLOYEE_TEMPLATE_KEYS, type EmployeePaperKey } from "@/lib/mtm/employee-templates"

export const EMPLOYEE_FILE_MAX_BYTES = 10 * 1024 * 1024
export const EMPLOYEE_FILES_PER_CARD = 50
export const EMPLOYEE_FILE_TITLE_MAX = 200
export const EMPLOYEE_DOCUMENT_TITLE_MAX = 200
export const EMPLOYEE_DOCUMENT_MESSAGE_MAX = 500
/** How long the link to sign lives, as «İmzalar» offers it. */
export const EMPLOYEE_DOCUMENT_LINK_DAYS = [3, 7, 14, 30] as const
export const EMPLOYEE_DOCUMENT_DEFAULT_DAYS = 7
/** A document nobody answered for this long is counted on the page as waiting too long. */
export const EMPLOYEE_DOCUMENT_SILENT_DAYS = 3

export const EMPLOYEE_FILE_TYPES = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
} as const
export type EmployeeFileExtension = keyof typeof EMPLOYEE_FILE_TYPES
export type EmployeeFileType = { ext: EmployeeFileExtension; mime: (typeof EMPLOYEE_FILE_TYPES)[EmployeeFileExtension] }

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0) => signature.every((byte, index) => bytes[at + index] === byte)

/** What the file is, by its own first bytes — never by the name or by what the browser says it is. */
export function employeeFileType(bytes: Uint8Array): EmployeeFileType | null {
  if (bytes.length < 12) return null
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { ext: "pdf", mime: EMPLOYEE_FILE_TYPES.pdf }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { ext: "jpg", mime: EMPLOYEE_FILE_TYPES.jpg }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: "png", mime: EMPLOYEE_FILE_TYPES.png }
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { ext: "webp", mime: EMPLOYEE_FILE_TYPES.webp }
  return null
}

const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()

/** The name a file is shown under: what HR typed, else the file's own name without its extension. */
export function employeeFileTitle(given: string | null | undefined, fileName: string): string {
  const typed = oneLine(given ?? "")
  if (typed) return typed.slice(0, EMPLOYEE_FILE_TITLE_MAX)
  const own = oneLine(fileName.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_]+/g, " "))
  return (own || "Fayl").slice(0, EMPLOYEE_FILE_TITLE_MAX)
}

/** The name the file is downloaded under: letters, digits and a few signs, never a path. */
export function employeeFileDownloadName(fileName: string, ext: string): string {
  const base = oneLine(fileName.replace(/\.[a-z0-9]{1,5}$/i, "")).replace(/[^\p{L}\p{N} ._()-]+/gu, "").slice(0, 120).trim()
  return `${base || "file"}.${ext}`
}

export const EMPLOYEE_DOCUMENT_SOURCES = ["leave_order", "file", "template"] as const
/** What the send panel offers, and three papers sent from their own places: a change of position or pay, a job description, an order of leaving. */
export type EmployeeDocumentSource = (typeof EMPLOYEE_DOCUMENT_SOURCES)[number] | "change" | "instruction" | "exit"

const linkDays = z.number().int().refine((days) => (EMPLOYEE_DOCUMENT_LINK_DAYS as readonly number[]).includes(days))
const id = z.string().min(1).max(191)

/**
 * What the send panel asks: what goes, who of the company signs first, how long the link lives. A ready template
 * comes with what was filled in (`fields`, read by `readTemplateFields`); a saved template of the company goes
 * as a file of its own; a file sent may be kept as a template for the next time.
 */
export const employeeDocumentSendInput = z.object({
  source: z.enum(EMPLOYEE_DOCUMENT_SOURCES),
  leaveOrderId: id.optional(),
  templateKey: z.enum(EMPLOYEE_TEMPLATE_KEYS).optional(),
  fields: z.record(z.string(), z.unknown()).optional(),
  savedTemplateId: id.optional(),
  saveAsTemplate: z.boolean().optional(),
  title: z.string().max(EMPLOYEE_DOCUMENT_TITLE_MAX).optional(),
  companySignerId: id.nullable().optional(),
  message: z.string().max(EMPLOYEE_DOCUMENT_MESSAGE_MAX).optional(),
  expiresInDays: linkDays.optional(),
}).strict()
export type EmployeeDocumentSendInput = z.infer<typeof employeeDocumentSendInput>

/**
 * «Hamıya göndər»: one PDF — sent now or a saved template — a copy of its own to each person chosen, signed by
 * them alone. All of them or none of them.
 */
export const employeeDocumentBatchInput = z.object({
  savedTemplateId: id.optional(),
  title: z.string().max(EMPLOYEE_DOCUMENT_TITLE_MAX).optional(),
  agentIds: z.array(id).min(1).max(EMPLOYEE_BATCH_MAX).refine((ids) => new Set(ids).size === ids.length),
  message: z.string().max(EMPLOYEE_DOCUMENT_MESSAGE_MAX).optional(),
  expiresInDays: linkDays.optional(),
}).strict()
export type EmployeeDocumentBatchInput = z.infer<typeof employeeDocumentBatchInput>

export type EmployeeDocumentStatus = "waiting" | "signed" | "declined" | "recalled" | "expired" | "draft"
export type EmployeeDocumentSignerState = "waiting" | "turn" | "opened" | "signed" | "declined" | "expired"

export interface EmployeeDocumentSigner {
  id: string
  order: number
  fullName: string
  /** The employee this document is for, as opposed to the company's person who signs first. */
  employee: boolean
  state: EmployeeDocumentSignerState
  openedAt: string | null
  signedAt: string | null
  declinedAt: string | null
  declineReason: string | null
  remindedAt: string | null
  /** The link reached neither WhatsApp nor e-mail. */
  notDelivered: boolean
}

export interface EmployeeDocumentRow {
  id: string
  title: string
  source: EmployeeDocumentSource
  leaveOrderNumber: string | null
  /** The ready template it was made from, and an order's number. */
  templateKey: EmployeePaperKey | null
  orderNumber: string | null
  /** The change of position or pay it is the paper of (employment-changes.ts): sent again from there. */
  changeId?: string | null
  /** The sending «Hamıya göndər» this copy is one of. */
  batchId: string | null
  employee: { id: string; name: string }
  sentAt: string | null
  status: EmployeeDocumentStatus
  envelopeId: string | null
  signers: EmployeeDocumentSigner[]
  signedAt: string | null
  /** May the reader remind, take back or send again: HR do not act on their own card. */
  manageable: boolean
  /** The paper names a salary and the reader does not see salaries: it is listed, it does not open. */
  payHidden?: boolean
}

/** One sending «Hamıya göndər» as the page lists it: how many people, how many signed, how many still to. */
export interface EmployeeDocumentBatch {
  id: string
  title: string
  sentAt: string | null
  total: number
  signed: number
  waiting: number
  declined: number
  /** Taken back or ran out without a signature. */
  ended: number
  /** Waits while anybody's link is open; signed when everybody signed; otherwise the first other end. */
  status: EmployeeDocumentStatus
  /** Whose link reached neither WhatsApp nor e-mail. */
  undelivered: number
  /** When the last of them signed; null while somebody has not. */
  signedAt: string | null
  /** The people, those still to answer first — as many as the line shows. */
  people: EmployeeDocumentFace[]
  /** A job description is sent again from «Vəzifələr», which knows who has not read it. */
  source?: EmployeeDocumentSource
}

/** One face in a document's chain: who, and where they stand. */
export type EmployeeDocumentFaceState = "signed" | "waiting" | "later" | "problem" | "ended"
export interface EmployeeDocumentFace { id: string; name: string; state: EmployeeDocumentFaceState }
/** Faces a sending's line carries; the rest are «+N» there and all of them when it is opened. */
export const EMPLOYEE_BATCH_FACES = 12

type BatchCopy = Pick<EmployeeDocumentRow, "title" | "status" | "sentAt"> & Partial<Pick<EmployeeDocumentRow, "employee" | "signedAt" | "signers" | "source">>
const notDelivered = (row: Partial<Pick<EmployeeDocumentRow, "signers">>) => (row.signers ?? []).some((signer) => signer.notDelivered)

/** The sending's numbers, read from its copies. */
export function employeeDocumentBatch(id: string, copies: readonly BatchCopy[]): EmployeeDocumentBatch {
  const count = (status: EmployeeDocumentStatus) => copies.filter((copy) => copy.status === status).length
  const waiting = count("waiting"), signed = count("signed"), declined = count("declined")
  const status: EmployeeDocumentStatus = waiting ? "waiting" : signed === copies.length ? "signed" : declined ? "declined" : copies.find((copy) => copy.status !== "signed")?.status ?? "signed"
  const sentAt = copies.map((copy) => copy.sentAt).filter((at): at is string => Boolean(at)).sort()[0] ?? null
  const state = (copy: BatchCopy): EmployeeDocumentFaceState => copy.status === "signed" ? "signed" : copy.status === "declined" || copy.status === "expired" || (copy.status === "waiting" && notDelivered(copy)) ? "problem" : copy.status === "waiting" ? "waiting" : "ended"
  const order: EmployeeDocumentFaceState[] = ["problem", "waiting", "later", "ended", "signed"]
  const people = copies.flatMap((copy) => copy.employee ? [{ id: copy.employee.id, name: copy.employee.name, state: state(copy) }] : []).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).slice(0, EMPLOYEE_BATCH_FACES)
  return {
    id, title: copies[0]?.title ?? "", sentAt, total: copies.length, signed, waiting, declined, ended: copies.length - waiting - signed - declined, status,
    undelivered: copies.filter((copy) => copy.status === "waiting" && notDelivered(copy)).length,
    signedAt: status === "signed" ? copies.map((copy) => copy.signedAt).filter((at): at is string => Boolean(at)).sort().at(-1) ?? null : null,
    people,
    ...(copies[0]?.source ? { source: copies[0].source } : {}),
  }
}

/** The chain of one document: the company's person and the employee, in the order they sign. */
export function documentFaces(row: Pick<EmployeeDocumentRow, "status" | "signers">): EmployeeDocumentFace[] {
  return row.signers.map((signer) => ({
    id: signer.id, name: signer.fullName,
    state: signer.state === "signed" ? "signed" : signer.state === "declined" || signer.notDelivered || (row.status === "expired" && signer.state === "expired") ? "problem"
      : signer.state === "turn" || signer.state === "opened" ? "waiting" : signer.state === "waiting" ? "later" : "ended",
  }))
}

/**
 * Where the page keeps a document (owner 2026-12-22, mock docs/mockups/personnel-documents — «Давай»):
 *   waiting  — somebody still has to sign;
 *   help     — it will not be signed by itself: declined, ran out, or the link reached nobody;
 *   signed   — everybody signed;
 *   archive  — taken back; and what needed help, once the same paper went to the same person again or a month passed.
 */
export const DOCUMENT_SHELVES = ["waiting", "help", "signed", "archive"] as const
export type DocumentShelf = (typeof DOCUMENT_SHELVES)[number]
export const DOCUMENT_HELP_DAYS = 30

export function documentShelf(line: { status: EmployeeDocumentStatus; sentAt: string | null; undelivered: boolean; declined?: boolean; replaced?: boolean }, now: Date): DocumentShelf {
  if (line.status === "signed") return "signed"
  if (line.status === "waiting") return line.undelivered || line.declined ? "help" : "waiting"
  if (line.status === "recalled" || line.status === "draft" || line.replaced) return "archive"
  return line.sentAt && now.getTime() - new Date(line.sentAt).getTime() > DOCUMENT_HELP_DAYS * 86_400_000 ? "archive" : "help"
}

/** Whether the same paper went to the same person again after this one. */
export function documentReplaced(row: Pick<EmployeeDocumentRow, "id" | "title" | "sentAt" | "employee">, rows: readonly Pick<EmployeeDocumentRow, "id" | "title" | "sentAt" | "employee">[]): boolean {
  return rows.some((other) => other.id !== row.id && other.employee.id === row.employee.id && other.title === row.title && (other.sentAt ?? "") > (row.sentAt ?? ""))
}

export interface EmployeeDocumentCounts {
  waiting: number
  signedThisMonth: number
  declined: number
  silent: number
}

/** The four numbers above the page's table — read from the same rows the table shows. */
export function employeeDocumentCounts(rows: readonly Pick<EmployeeDocumentRow, "status" | "sentAt" | "signedAt">[], now: Date, monthOf: (at: Date) => string): EmployeeDocumentCounts {
  const month = monthOf(now), silentBefore = now.getTime() - EMPLOYEE_DOCUMENT_SILENT_DAYS * 86_400_000
  let waiting = 0, signedThisMonth = 0, declined = 0, silent = 0
  for (const row of rows) {
    if (row.status === "waiting") {
      waiting++
      if (row.sentAt && new Date(row.sentAt).getTime() < silentBefore) silent++
    } else if (row.status === "signed") {
      if (row.signedAt && monthOf(new Date(row.signedAt)) === month) signedThisMonth++
    } else if (row.status === "declined") declined++
  }
  return { waiting, signedThisMonth, declined, silent }
}

/** The signer who has the document now: the first who has not signed, while the document is out. */
export function currentSigner(row: Pick<EmployeeDocumentRow, "status" | "signers">): EmployeeDocumentSigner | null {
  if (row.status !== "waiting") return null
  return row.signers.find((signer) => signer.state === "turn" || signer.state === "opened") ?? null
}

// The signature page added after a file: drawn and measured from these numbers, in millimetres of an A4
// page, so the places the signers sign in are exactly the boxes the page shows.
export const A4_MM = { width: 210, height: 297 } as const
export const SIGNATURE_PAGE = { left: 25, right: 185, top: 58, row: 46, box: 22 } as const

/** Where each signer signs on the added page (0-based `page`): a box above their line, one row each. */
export function signaturePagePlaces(count: number, page: number): SignPlace[] {
  const { left, right, top, row, box } = SIGNATURE_PAGE
  return Array.from({ length: count }, (_, index) => {
    const line = top + index * row + 30
    return mmPlace(`hr-sign-${index + 1}`, index + 1, page, { x: left + 70, y: line - box, w: right - left - 70, h: box - 2 })
  })
}

/** A place of «İmzalar» from millimetres on an A4 page; `page` is 0-based here, 1-based in the place. */
export function mmPlace(id: string, signer: number, page: number, box: { x: number; y: number; w: number; h: number }): SignPlace {
  const r = (v: number) => Math.round(v * 1e5) / 1e5
  return { id, signer, kind: "signature", page: page + 1, x: r(box.x / A4_MM.width), y: r(box.y / A4_MM.height), w: r(box.w / A4_MM.width), h: r(box.h / A4_MM.height) }
}

/** On a leave order the director signs above the left line and the employee above the right one. */
export function leaveOrderPlaces(line: { y: number; left: number; right: number; half: number }, withDirector: boolean): SignPlace[] {
  const box = { y: line.y - 17, w: line.half, h: 15 }
  const employee = mmPlace("hr-order-employee", withDirector ? 2 : 1, 0, { x: line.right - line.half, ...box })
  return withDirector ? [mmPlace("hr-order-director", 1, 0, { x: line.left, ...box }), employee] : [employee]
}
