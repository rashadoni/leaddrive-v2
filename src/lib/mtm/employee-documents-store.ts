/**
 * Where an employee's documents live (rules: src/lib/mtm/employee-documents.ts).
 *
 * Files HR keeps for a person — `mtm_employee_files`, the bytes sealed with the organization's key in a private
 * directory (`employee-files/<orgId>/<hex>.<ext>`), never served by address: a route reads them for somebody it
 * has checked, and every opening is written to the MTM journal.
 *
 * Documents sent for signature — a document of «İmzalar» (src/lib/sign-docs) plus a row in
 * `mtm_employee_sign_documents` naming the card it was sent to. The personnel module does not need «İmza və
 * sorğular»: the signing library checks nothing itself, and the people who may send, remind, take back and read
 * these documents are the personnel module's — an administrator or HR (`attendanceEmployeeManager`). HR do not
 * act on their own card, as with their own file and leave.
 *
 * The document, its link to the card and its envelope are written in one transaction: a sending either reaches
 * the first signer or leaves nothing behind. The first signer is the company's person when one is chosen, the
 * employee always last.
 *
 * Called inside the tenant's context (withMtmAttendanceAuth): the tables are under FORCE RLS.
 */
import path from "node:path"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { companyFacts, readLeaveOrderPaper } from "@/lib/mtm/leave-orders"
import { buildLeaveOrderPdfForSigning, drawPersonnelPaper } from "@/lib/mtm/leave-order-pdf"
import { readEmployeeDossierFile } from "@/lib/mtm/employee-dossier-store"
import { listSavedTemplatesIn, openSavedTemplate, addSavedTemplate, type SavedTemplateRow } from "@/lib/mtm/employee-doc-templates-store"
import {
  isNumberedTemplate, isSealedTemplate, nextTemplateNumber, NUMBERED_TEMPLATES, readTemplateFields, templateDocumentTitle, templateNamesPay, templateNeedsCompanySigner, templateOrderYear, templatePaperText, templateStart,
  templateTakesCompanySigner, type AnyTemplateFields, type ContractFields, type EmployeePaperKey, type EmployeeTemplateKey, type NumberedTemplateKey, type PersonnelPaperText, type TemplateCompany, type TemplateStart,
} from "@/lib/mtm/employee-templates"
import { labourContractText } from "@/lib/mtm/labour-contract"
import { readContractParties, type ContractParties } from "@/lib/mtm/labour-contract-parties"
import { payAccess, payInForce, requirePayAccess } from "@/lib/mtm/pay-store"
import { payField } from "@/lib/mtm/positions"
import { drawInstructionPaper, paperPlaces } from "@/lib/mtm/position-paper-pdf"
import { attendanceRuleForDate, minutesOfDay } from "@/lib/mtm/attendance-rules"
import { readAttendanceRules } from "@/lib/mtm/attendance-rule-store"
import { leaveBalance } from "@/lib/mtm/leave-year"
import { readLeaveFacts } from "@/lib/mtm/leave-store"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { leaveOrderText } from "@/lib/mtm/leave-order-text"
import type { LeaveOrderFacts } from "@/lib/mtm/leave-contract"
import { buildSignaturePage } from "@/lib/mtm/employee-document-pdf"
import {
  EMPLOYEE_DOCUMENT_DEFAULT_DAYS, EMPLOYEE_FILE_MAX_BYTES, EMPLOYEE_FILE_TYPES, EMPLOYEE_FILES_PER_CARD, employeeDocumentCounts,
  employeeDocumentBatch, employeeDocumentSendInput, employeeFileDownloadName, employeeFileTitle, employeeFileType, leaveOrderPlaces, signaturePagePlaces,
  type EmployeeDocumentBatch, type EmployeeDocumentCounts, type EmployeeDocumentRow, type EmployeeDocumentSigner, type EmployeeDocumentSource, type EmployeeFileExtension,
} from "@/lib/mtm/employee-documents"
import { inspectPdf, mergePdfs, SIGN_FILE_MAX_BYTES } from "@/lib/sign-docs/pdf-file"
import { ensureSignedFile, readSignFile, removeSignFile, signFileName, storeSignFile } from "@/lib/sign-docs/files"
import { createSignEnvelopeIn, deliverToSigner, OPEN_ENVELOPE_STATUSES, recallSignDocument, SignDocumentConflict, type Actor, type ReadySigner } from "@/lib/sign-docs/envelope"
import { documentStatus, linkNotDelivered } from "@/lib/sign-docs/view"
import { readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import type { SignPlace } from "@/lib/sign-docs/places"

type Tx = Prisma.TransactionClient
const AUDIT_KIND = "mtm_attendance_documents"
export const EMPLOYEE_FILES_DIRECTORY = "employee-files"
export const EMPLOYEE_SIGN_DOCUMENTS_TABLE = "mtm_employee_sign_documents"
/** What a contract, a bonus or a reprimand was filled in with — sealed; read by what counts from it (the month's pay, step 3). */
export const sealPaperFields = (organizationId: string, fields: AnyTemplateFields) => encryptForTenantBound(organizationId, EMPLOYEE_SIGN_DOCUMENTS_TABLE, "sealedFields", JSON.stringify(fields))
export const openPaperFields = <T extends AnyTemplateFields>(organizationId: string, sealed: string): T => JSON.parse(decryptForTenantBound(organizationId, EMPLOYEE_SIGN_DOCUMENTS_TABLE, "sealedFields", sealed)) as T
const STORED_NAME = /^[0-9a-f]{32}\.(pdf|jpg|png|webp)$/

const fail = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }

export { EmployeeDocumentProblemError }

type Card = { id: string; userId: string | null; name: string; phone: string | null; email: string | null }
async function cardOf(tx: Tx, organizationId: string, agentId: string): Promise<Card> {
  const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true, userId: true, name: true, phone: true, email: true } })
  if (!card) fail("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
  return card as Card
}
const ownCard = (access: { isAdmin: boolean }, card: { userId: string | null }, actor: AttendanceReviewer) => !access.isAdmin && card.userId === actor.userId
const audit = (tx: Tx, actor: AttendanceReviewer, agentId: string, action: string, entity: string, entityId: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId, agentId, entity, entityId, action, metadataKind: AUDIT_KIND, newData } })
/** What «Hamıya göndər» (employee-document-batch-store.ts) shares with one person's sending. */
export { ownCard as isOwnEmployeeCard, audit as auditEmployeeDocument, fail as employeeDocumentsFail }

// ── Files HR keeps for a person ────────────────────────────────────────────────────────────────────────────

export interface EmployeeFileRow { id: string; title: string; fileName: string; mimeType: string; fileSize: number; createdAt: string; uploadedBy: string | null }

function filePath(orgId: string, key: string): string {
  if (!isSafeOrganizationPathSegment(orgId) || !STORED_NAME.test(key)) fail("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
  return path.join(runtimePrivateUploadDirectory(EMPLOYEE_FILES_DIRECTORY), orgId, key)
}

export async function listEmployeeFiles(actor: AttendanceReviewer, agentId: string): Promise<{ files: EmployeeFileRow[]; manageable: boolean }> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), card = await cardOf(tx, actor.organizationId, agentId)
    const rows = await tx.mtmEmployeeFile.findMany({ where: { organizationId: actor.organizationId, agentId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: EMPLOYEE_FILES_PER_CARD,
      select: { id: true, title: true, fileName: true, mimeType: true, fileSize: true, createdAt: true, uploadedBy: true } })
    const names = await userNames(tx, actor.organizationId, rows.map((row) => row.uploadedBy))
    return {
      files: rows.map((row) => ({ id: row.id, title: row.title, fileName: row.fileName, mimeType: row.mimeType, fileSize: row.fileSize, createdAt: row.createdAt.toISOString(), uploadedBy: row.uploadedBy ? names.get(row.uploadedBy) ?? null : null })),
      manageable: !ownCard(access, card, actor),
    }
  })
}

async function userNames(tx: Tx, organizationId: string, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (!wanted.length) return new Map()
  const users = await tx.user.findMany({ where: { organizationId, id: { in: wanted } }, select: { id: true, name: true } })
  return new Map(users.map((user) => [user.id, user.name ?? ""]))
}

/** Keep a file for this person: sealed on disk first, the row after — a row never names bytes that are not there. */
export async function addEmployeeFile(actor: AttendanceReviewer, agentId: string, input: { bytes: Buffer; fileName: string; title?: string | null }): Promise<EmployeeFileRow> {
  if (input.bytes.length === 0) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "EMPTY")
  if (input.bytes.length > EMPLOYEE_FILE_MAX_BYTES) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TOO_LARGE", 413)
  const type = employeeFileType(input.bytes)
  if (!type) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TYPE")
  const organizationId = actor.organizationId
  const key = `${randomBytes(16).toString("hex")}.${type.ext}`
  const target = filePath(organizationId, key)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o750 })
  await writeFile(target, sealTenantFile(organizationId, input.bytes), { mode: 0o640 })
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      const access = await attendanceEmployeeManager(tx, actor), card = await cardOf(tx, organizationId, agentId)
      if (ownCard(access, card, actor)) fail("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
      await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
      if (await tx.mtmEmployeeFile.count({ where: { organizationId, agentId } }) >= EMPLOYEE_FILES_PER_CARD) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TOO_MANY", 409)
      const fileName = (input.fileName || `file.${type.ext}`).slice(0, 255)
      const row = await tx.mtmEmployeeFile.create({
        data: { organizationId, agentId, title: employeeFileTitle(input.title, fileName), fileName, fileKey: key, mimeType: type.mime, fileSize: input.bytes.length, uploadedBy: actor.userId },
        select: { id: true, title: true, fileName: true, mimeType: true, fileSize: true, createdAt: true },
      })
      await audit(tx, actor, agentId, "MTM_ATTENDANCE_FILE_ADDED", "mtm_employee_file", row.id, { title: row.title, mimeType: row.mimeType, fileSize: row.fileSize })
      return { ...row, createdAt: row.createdAt.toISOString(), uploadedBy: null }
    })
  } catch (error) {
    await unlink(target).catch(() => {})
    throw error
  }
}

/** The file itself, for somebody who may see it; the opening is in the journal. */
export async function openEmployeeFile(actor: AttendanceReviewer, agentId: string, fileId: string): Promise<{ bytes: Buffer; mimeType: string; downloadName: string }> {
  const organizationId = actor.organizationId
  const row = await prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    await cardOf(tx, organizationId, agentId)
    const found = await tx.mtmEmployeeFile.findFirst({ where: { organizationId, agentId, id: fileId }, select: { id: true, fileName: true, fileKey: true, mimeType: true } })
    if (!found) fail("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
    await audit(tx, actor, agentId, "MTM_ATTENDANCE_FILE_OPENED", "mtm_employee_file", found!.id, { mimeType: found!.mimeType })
    return found!
  })
  let stored: Buffer
  try {
    stored = await readFile(filePath(organizationId, row.fileKey))
  } catch {
    return fail("MTM_ATTENDANCE_FILE_UNAVAILABLE", 503)
  }
  const bytes = await openTenantFileBytes(organizationId, stored)
  const ext = (Object.entries(EMPLOYEE_FILE_TYPES).find(([, mime]) => mime === row.mimeType)?.[0] ?? "pdf") as EmployeeFileExtension
  return { bytes, mimeType: row.mimeType, downloadName: employeeFileDownloadName(row.fileName, ext) }
}

export async function removeEmployeeFile(actor: AttendanceReviewer, agentId: string, fileId: string): Promise<{ id: string }> {
  const organizationId = actor.organizationId
  const removed = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), card = await cardOf(tx, organizationId, agentId)
    if (ownCard(access, card, actor)) fail("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
    const [row] = await tx.$queryRaw<Array<{ id: string; fileKey: string; title: string }>>`DELETE FROM mtm_employee_files WHERE "organizationId" = ${organizationId} AND "agentId" = ${agentId} AND id = ${fileId} RETURNING id, "fileKey", title`
    if (!row) fail("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
    await audit(tx, actor, agentId, "MTM_ATTENDANCE_FILE_REMOVED", "mtm_employee_file", row.id, { title: row.title })
    return row
  })
  await unlink(filePath(organizationId, removed.fileKey)).catch(() => {})
  return { id: removed.id }
}

// ── Documents sent for signature ───────────────────────────────────────────────────────────────────────────

const ENVELOPE_SELECT = {
  id: true, status: true, sentAt: true, expiresAt: true, completedAt: true,
  signers: { where: { role: "signer" }, orderBy: { order: "asc" }, select: { id: true, order: true, fullName: true, status: true, phone: true, email: true, viewedAt: true, signedAt: true, declinedAt: true, declineReason: true, manualRemindedAt: true, whatsappStatus: true, emailSentAt: true } },
} as const
export const LINK_SELECT = {
  signDocumentId: true, source: true, createdAt: true, templateKey: true, orderNumber: true, changeId: true, instructionId: true,
  agent: { select: { id: true, name: true, userId: true } },
  leaveOrder: { select: { number: true } },
  signDocument: { select: { id: true, title: true, signedAt: true, batchId: true, envelopes: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: ENVELOPE_SELECT } } },
} satisfies Prisma.MtmEmployeeSignDocumentSelect
export type LinkRow = Prisma.MtmEmployeeSignDocumentGetPayload<{ select: typeof LINK_SELECT }>

/** The paper writes a salary or a sum: a change of position or pay, a contract, a bonus. */
const paperNamesPay = (link: { source: string; templateKey: string | null }) => link.source === "change" || templateNamesPay(link.templateKey as EmployeePaperKey | null)

export function toRow(link: LinkRow, access: { isAdmin: boolean }, actor: AttendanceReviewer, now: Date): EmployeeDocumentRow {
  const envelope = link.signDocument.envelopes[0] ?? null
  const status = documentStatus(envelope, now)
  const signers = (envelope?.signers ?? []) as Array<LinkRow["signDocument"]["envelopes"][number]["signers"][number]>
  const turn = status === "waiting" ? signers.find((signer) => signer.status !== "signed") ?? null : null
  return {
    id: link.signDocument.id,
    title: link.signDocument.title,
    source: link.source as EmployeeDocumentSource,
    leaveOrderNumber: link.leaveOrder?.number ?? null,
    templateKey: (link.templateKey as EmployeePaperKey | null) ?? null,
    orderNumber: link.orderNumber ?? null,
    changeId: link.changeId ?? null,
    batchId: link.signDocument.batchId ?? null,
    employee: { id: link.agent.id, name: link.agent.name },
    sentAt: envelope?.sentAt?.toISOString() ?? null,
    status,
    envelopeId: envelope?.id ?? null,
    signedAt: status === "signed" ? (envelope?.completedAt ?? link.signDocument.signedAt)?.toISOString() ?? null : null,
    manageable: !ownCard(access, link.agent, actor),
    signers: signers.map((signer, index): EmployeeDocumentSigner => ({
      id: signer.id,
      order: signer.order,
      fullName: signer.fullName,
      employee: index === signers.length - 1,
      state: signer.status === "signed" ? "signed" : signer.status === "declined" ? "declined" : status !== "waiting" ? "expired" : turn?.id === signer.id ? (signer.viewedAt ? "opened" : "turn") : "waiting",
      openedAt: signer.viewedAt?.toISOString() ?? null,
      signedAt: signer.signedAt?.toISOString() ?? null,
      declinedAt: signer.declinedAt?.toISOString() ?? null,
      declineReason: signer.declineReason ?? null,
      remindedAt: signer.manualRemindedAt?.toISOString() ?? null,
      notDelivered: turn?.id === signer.id && linkNotDelivered(signer),
    })),
  }
}

/** Sendings «Hamıya göndər» the page lists at once, the newest first. */
const BATCHES_SHOWN = 50

/**
 * Every document sent from the personnel module — or one card's — newest first, with the page's four numbers.
 * On the page a sending «Hamıya göndər» is one line (`batches`), its copies are counted one by one; on a card the
 * person's copy is a document like any other.
 */
export async function readEmployeeDocuments(actor: AttendanceReviewer, options: { agentId?: string } = {}, now = new Date()): Promise<{ documents: EmployeeDocumentRow[]; batches: EmployeeDocumentBatch[]; counts: EmployeeDocumentCounts; readyOrders: ReadyLeaveOrder[]; more: boolean }> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), organizationId = actor.organizationId
    const monthOf = (at: Date) => currentDateKey(at, access.timezone).slice(0, 7), { seesPay } = await payAccess(tx, organizationId, access)
    const rowOf = (link: LinkRow): EmployeeDocumentRow => ({ ...toRow(link, access, actor, now), ...(!seesPay && paperNamesPay(link) ? { payHidden: true } : {}) })
    if (options.agentId) {
      await cardOf(tx, organizationId, options.agentId)
      const links = await tx.mtmEmployeeSignDocument.findMany({ where: { organizationId, agentId: options.agentId }, orderBy: [{ createdAt: "desc" }, { signDocumentId: "desc" }], take: 501, select: LINK_SELECT })
      const documents = (links as LinkRow[]).slice(0, 500).map(rowOf)
      return { documents, batches: [], counts: employeeDocumentCounts(documents, now, monthOf), readyOrders: [], more: links.length > 500 }
    }
    const singles = await tx.mtmEmployeeSignDocument.findMany({ where: { organizationId, signDocument: { batchId: null } }, orderBy: [{ createdAt: "desc" }, { signDocumentId: "desc" }], take: 501, select: LINK_SELECT })
    const recent = await tx.$queryRaw<Array<{ batchId: string; at: Date }>>`
      SELECT d."batchId", max(l."createdAt") AS at FROM mtm_employee_sign_documents l JOIN sign_documents d ON d.id = l."signDocumentId"
      WHERE l."organizationId" = ${organizationId} AND d."organizationId" = ${organizationId} AND d."batchId" IS NOT NULL
      GROUP BY d."batchId" ORDER BY at DESC LIMIT ${BATCHES_SHOWN}`
    const copies = recent.length
      ? (await tx.mtmEmployeeSignDocument.findMany({ where: { organizationId, signDocument: { batchId: { in: recent.map((row) => row.batchId) } } }, orderBy: [{ createdAt: "asc" }, { signDocumentId: "asc" }], select: LINK_SELECT })) as LinkRow[]
      : []
    const documents = (singles as LinkRow[]).slice(0, 500).map(rowOf)
    const copyRows = copies.map((link) => toRow(link, access, actor, now))
    const batches = recent.map(({ batchId }) => employeeDocumentBatch(batchId, copyRows.filter((row) => row.batchId === batchId)))
    return { documents, batches, counts: employeeDocumentCounts([...documents, ...copyRows], now, monthOf), readyOrders: await readyLeaveOrders(tx, access, actor, now), more: singles.length > 500 }
  })
}

/** An issued leave order nobody was asked to sign yet: the page offers it before anything is typed. */
export interface ReadyLeaveOrder { id: string; number: string; from: string; to: string; days: number; employee: { id: string; name: string } }

/** Whether an order's paper is with somebody now or signed: only then it may not go again. */
const orderIsOut = (links: ReadonlyArray<{ signDocument: { envelopes: ReadonlyArray<{ status: string; expiresAt: Date | null }> } }>, now: Date) =>
  links.some((link) => link.signDocument.envelopes.some((envelope) => envelope.status === "completed" || !envelope.expiresAt || envelope.expiresAt > now))

/** The company's orders still to be signed, the newest first; those of a leave that has ended two months ago are left out. */
async function readyLeaveOrders(tx: Tx, access: { isAdmin: boolean }, actor: AttendanceReviewer, now: Date): Promise<ReadyLeaveOrder[]> {
  const orders = await tx.mtmLeaveOrder.findMany({
    where: { organizationId: actor.organizationId, voidedAt: null, leaveRequest: { status: { not: "CANCELLED" } }, endDate: { gte: new Date(now.getTime() - 60 * 86_400_000) }, agent: { is: ATTENDANCE_TRACKED_CARD_WHERE } },
    orderBy: [{ issuedOn: "desc" }, { id: "desc" }], take: 200,
    select: { id: true, number: true, startDate: true, endDate: true, days: true, agent: { select: { id: true, name: true, userId: true } }, signDocuments: { select: { signDocument: { select: { envelopes: { where: LIVE_SIGNATURE, select: { status: true, expiresAt: true } } } } } } },
  })
  const day = (value: Date) => value.toISOString().slice(0, 10)
  return orders.filter((order) => !orderIsOut(order.signDocuments, now) && !ownCard(access, order.agent, actor))
    .map((order) => ({ id: order.id, number: order.number, from: day(order.startDate), to: day(order.endDate), days: Number(order.days), employee: { id: order.agent.id, name: order.agent.name } }))
}

export interface EmployeeDocumentChoices {
  /** `paper` — what the order says, for the sheet on the screen. */
  leaveOrders: Array<{ id: string; number: string; from: string; to: string; days: number; sent: boolean; paper: PersonnelPaperText }>
  /** The company's side of the ready templates, for the same sheet. */
  company: TemplateCompany
  /** The ready templates as the panel starts them for this person: from the card, the personal file, the hire date. */
  templates: TemplateStart
  /** Both sides of a labour contract for the sheet on the screen; the person's numbers are masked. */
  contractParties: ContractParties
  currency: string
  /** The company's own templates. */
  savedTemplates: SavedTemplateRow[]
  companySigners: Array<{ id: string; name: string }>
  /** The employee can be reached: a mobile number (the code comes to it) or at least an e-mail. */
  reachable: { phone: boolean; email: boolean }
  manageable: boolean
}

const LIVE_SIGNATURE = { status: { in: [...OPEN_ENVELOPE_STATUSES, "completed"] } }

/** What the send panel offers for this person: their issued leave orders, the company's people who may sign first. */
export async function readEmployeeDocumentChoices(actor: AttendanceReviewer, agentId: string, now = new Date()): Promise<EmployeeDocumentChoices> {
  const currency = await resolveOrgDefaultCurrency(actor.organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), organizationId = actor.organizationId
    const card = await cardOf(tx, organizationId, agentId)
    const templates = await templateStartFor(tx, organizationId, agentId, access.timezone, now, (await payAccess(tx, organizationId, access)).seesPay)
    const contractParties = await readContractParties(tx, organizationId, card, { masked: true })
    const savedTemplates = await listSavedTemplatesIn(tx, organizationId)
    const [orders, users] = await Promise.all([
      tx.mtmLeaveOrder.findMany({
        where: { organizationId, agentId, voidedAt: null, leaveRequest: { status: { not: "CANCELLED" } } },
        orderBy: [{ issuedOn: "desc" }, { id: "desc" }], take: 20,
        select: { id: true, number: true, issuedOn: true, startDate: true, endDate: true, returnDate: true, days: true, workYearStart: true, workYearEnd: true, snapshot: true, signDocuments: { select: { signDocument: { select: { envelopes: { where: LIVE_SIGNATURE, select: { status: true, expiresAt: true } } } } } } },
      }),
      tx.user.findMany({ where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false, role: { in: ["admin", "manager"] } }, orderBy: { name: "asc" }, take: 100, select: { id: true, name: true, email: true } }),
    ])
    const day = (value: Date) => value.toISOString().slice(0, 10)
    return {
      leaveOrders: orders.map((order) => ({
        id: order.id, number: order.number, from: day(order.startDate), to: day(order.endDate), days: Number(order.days),
        sent: orderIsOut(order.signDocuments, now),
        paper: leaveOrderText({ number: order.number, issuedOn: day(order.issuedOn), from: day(order.startDate), to: day(order.endDate), returnDate: day(order.returnDate), days: Number(order.days),
          workYear: { from: day(order.workYearStart), to: day(order.workYearEnd) }, facts: order.snapshot as unknown as LeaveOrderFacts }),
      })),
      company: await companyFacts(tx, organizationId),
      templates,
      contractParties,
      currency,
      savedTemplates,
      companySigners: users.filter((user) => user.email).map((user) => ({ id: user.id, name: user.name ?? user.email ?? "" })),
      reachable: { phone: Boolean(card.phone?.trim()), email: Boolean(card.email?.trim()) },
      manageable: !ownCard(access, card, actor),
    }
  })
}

/** The number the last order of this template got in the year, by when it was sent. */
async function lastTemplateNumber(tx: Tx, organizationId: string, key: NumberedTemplateKey, year: number): Promise<string | null> {
  const row = await tx.mtmEmployeeSignDocument.findFirst({ where: { organizationId, templateKey: key, orderYear: year }, orderBy: [{ createdAt: "desc" }, { signDocumentId: "desc" }], select: { orderNumber: true } })
  return row?.orderNumber ?? null
}

async function templateStartFor(tx: Tx, organizationId: string, agentId: string, timezone: string, now: Date, seesPay: boolean): Promise<TemplateStart> {
  const today = currentDateKey(now, timezone), year = Number(today.slice(0, 4))
  const card = await tx.mtmAgent.findFirstOrThrow({ where: { organizationId, id: agentId }, select: { id: true, createdAt: true, position: true, department: { select: { name: true } }, team: { select: { name: true } } } })
  const facts = (await readLeaveFacts(tx, organizationId, [card], timezone)).facts.get(agentId)!, hireDate = facts.hireDate
  // A personal file that does not open is no reason to refuse the panel: the order starts without its contract.
  const contract = await readEmployeeDossierFile(tx, organizationId, agentId).then((file) => file.contract).catch(() => null)
  const nextNumbers = {} as Record<NumberedTemplateKey, string>
  for (const key of Object.keys(NUMBERED_TEMPLATES) as NumberedTemplateKey[]) nextNumbers[key] = nextTemplateNumber(key, await lastTemplateNumber(tx, organizationId, key, year))
  // The company's own week, not a number of ours: from its working hours, lunch and days off.
  const rule = attendanceRuleForDate(await readAttendanceRules(organizationId, tx), today), week = (minutesOfDay(rule.endTime) - minutesOfDay(rule.startTime) - rule.lunchMinutes) * (7 - rule.weekendDays.length) / 60
  const pay = seesPay ? await payInForce(tx, organizationId, agentId, hireDate && hireDate > today ? hireDate : today) : null
  return templateStart({
    today, hireDate, position: card.position ?? null, department: card.department?.name ?? card.team?.name ?? null,
    contract: { number: contract?.number ?? null, signedOn: contract?.signedOn ?? null, probationMonths: contract?.probationMonths ?? null, term: contract?.term ?? null, endsOn: contract?.endsOn ?? null },
    nextNumbers, seesPay, pay: payField(pay?.cents ?? null), leaveDays: leaveBalance(facts, today).baseDays ?? facts.norms.at(-1)?.days ?? null, weeklyHours: contract?.regime !== "part" && Number.isInteger(week) ? week : null,
  })
}

interface TemplateSide { today: string; employee: string; company: TemplateCompany; locale: string; withCompany: boolean; currency: string; /** Both sides whole; only a contract needs them. */ parties: ContractParties | null }
/** A ready template drawn for this person: the paper, where it is signed, and what goes with it. */
function templatePaper(key: EmployeeTemplateKey, raw: unknown, input: TemplateSide) {
  const read = readTemplateFields(key, raw, input.today)
  if (!read.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID", read.problem)
  const fields = read.fields as AnyTemplateFields
  const title = templateDocumentTitle(key, fields, input.locale), fileName = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "document"}.pdf`
  if (key === "contract") {
    const drawn = drawInstructionPaper(labourContractText(fields as ContractFields, input.parties!.company, input.parties!.person, input.currency))
    return { fields, bytes: drawn.bytes, places: paperPlaces([drawn.signLine], { company: input.withCompany ? 1 : null, employee: input.withCompany ? 2 : 1 }), title, fileName }
  }
  const drawn = drawPersonnelPaper(templatePaperText(key, fields, input.company, input.employee, input.currency))
  return { fields, bytes: drawn.bytes, places: leaveOrderPlaces(drawn.signLine, input.withCompany), title, fileName }
}

const LEAVE_ORDER_TITLE = { az: "Məzuniyyət əmri №", ru: "Приказ об отпуске №", en: "Leave order No." } as const

export interface SendEmployeeDocumentDeps { baseUrl: string; actor: Actor; now?: Date }

/** Who signs and in what language: read before a paper is drawn; the card is checked again under lock when it goes. */
export interface SigningSide { card: Card; signers: ReadySigner[]; withCompany: boolean; organizationName: string; locale: ReturnType<typeof organizationLocale>; timezone: string; company: TemplateCompany }
export async function readSigningSide(actor: AttendanceReviewer, agentId: string, companySignerId: string | null | undefined): Promise<SigningSide> {
  const organizationId = actor.organizationId
  const [organization, card, signer, timezone, company] = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const found = await cardOf(tx, organizationId, agentId)
    if (ownCard(access, found, actor)) fail("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
    const person = companySignerId
      ? await tx.user.findFirst({ where: { organizationId, id: companySignerId, isActive: true, anonymizedAt: null, platformSupport: false, role: { in: ["admin", "manager"] } }, select: { id: true, name: true, email: true } })
      : null
    if (companySignerId && !person?.email) fail("MTM_ATTENDANCE_DOCUMENT_SIGNER_UNAVAILABLE", 409)
    const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, settings: true } })
    return [org, found, person, access.timezone, await companyFacts(tx, organizationId)] as const
  })
  const country = signerCountryCode(organizationTimezone(organization?.settings))
  const employeeContact = readSignerContact({ phone: card.phone ?? "", email: card.email ?? "" }, country)
  if (!employeeContact.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_NO_CONTACT", employeeContact.problem, 409)
  const signers: ReadySigner[] = []
  if (signer) {
    const contact = readSignerContact({ phone: "", email: signer.email ?? "" }, country)
    if (!contact.ok) fail("MTM_ATTENDANCE_DOCUMENT_SIGNER_UNAVAILABLE", 409)
    if (contact.ok) signers.push({ fullName: (signer.name || signer.email || "").trim(), phone: null, email: contact.email, userId: signer.id })
  }
  signers.push({ fullName: card.name.trim(), phone: employeeContact.phone, email: employeeContact.email, userId: card.userId })
  return { card, signers, withCompany: signers.length > 1, organizationName: organization?.name ?? "", locale: organizationLocale(organization?.settings), timezone, company }
}

type LinkFields = Pick<Prisma.MtmEmployeeSignDocumentUncheckedCreateInput, "leaveOrderId" | "templateKey" | "orderYear" | "orderNumber" | "fields" | "sealedFields" | "changeId" | "instructionId" | "exitId">
/** A paper ready to go: what it says, where it is signed, and what it belongs to. */
export interface PreparedPaper {
  bytes: Buffer
  places: SignPlace[]
  title: string
  fileName: string
  source: EmployeeDocumentSource
  message: string | null
  expiresInDays: number
  /** Run in the transaction that writes the document, with the card checked: the last checks, and what the paper is of. */
  link: (tx: Tx) => Promise<LinkFields>
  /** What the journal says besides the source and the signers; never a value of the paper. */
  journal?: Record<string, string | number | null>
}

/** The paper, its link to the card and its envelope in one transaction, then the first signer's link. All or nothing. */
export async function sendPreparedPaper(actor: AttendanceReviewer, side: SigningSide, paper: PreparedPaper, deps: SendEmployeeDocumentDeps): Promise<{ documentId: string; firstSigner: string; delivery: { whatsapp: string | null; email: string | null } | null }> {
  const organizationId = actor.organizationId, agentId = side.card.id, now = deps.now ?? new Date(), secret = process.env.ESIGN_SECRET
  if (!secret) fail("MTM_ATTENDANCE_DOCUMENT_NOT_CONFIGURED", 503)
  const inspected = await inspectPdf(paper.bytes)
  if (!inspected.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", inspected.problem)
  const { signers } = side
  const sender = signers.some((one) => one.phone) ? await signingSender().catch(() => null) : null
  const expiresAt = new Date(now.getTime() + paper.expiresInDays * 86_400_000)
  const stored = await storeSignFile(organizationId, paper.bytes)
  let sent: { documentId: string; invited: Awaited<ReturnType<typeof createSignEnvelopeIn>>["invited"] }
  try {
    sent = await prisma.$transaction(async (tx: Tx) => {
      const access = await attendanceEmployeeManager(tx, actor)
      const locked = await cardOf(tx, organizationId, agentId)
      if (ownCard(access, locked, actor)) fail("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
      const link = await paper.link(tx)
      const document = await tx.signDocument.create({
        data: {
          organizationId, title: paper.title, fileName: paper.fileName, fileKey: stored.key, fileHash: stored.hash, fileSize: paper.bytes.length, pages: inspected.pages as unknown as Prisma.InputJsonValue,
          places: paper.places as unknown as Prisma.InputJsonValue, createdBy: actor.userId,
          draft: { signers: signers.map((one) => ({ fullName: one.fullName, phone: one.phone ?? "", email: one.email ?? "", userId: one.userId })), copies: [], expiresInDays: paper.expiresInDays, message: paper.message ?? "", each: false },
        },
        select: { id: true, updatedAt: true },
      })
      await tx.mtmEmployeeSignDocument.create({ data: { signDocumentId: document.id, organizationId, agentId, source: paper.source, createdBy: actor.userId, ...link } })
      const { invited } = await createSignEnvelopeIn(tx, {
        orgId: organizationId, documentId: document.id, updatedAt: document.updatedAt, signers, copies: [], codeAvailable: signingCodeAvailable(sender),
        message: paper.message, expiresAt, secret: secret!, actor: deps.actor, now,
      })
      await audit(tx, actor, agentId, "MTM_ATTENDANCE_DOCUMENT_SENT", "sign_document", document.id, { source: paper.source, ...(paper.journal ?? {}), signers: signers.length, fileHash: stored.hash })
      return { documentId: document.id, invited }
    }, { timeout: 20_000 })
  } catch (error) {
    await removeSignFile(organizationId, stored.key)
    if (error instanceof SignDocumentConflict) fail("MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT", 409)
    throw error
  }
  let delivery: { whatsapp: string | null; email: string | null } | null = null
  try {
    const reached = await deliverToSigner(
      { orgId: organizationId, organizationName: side.organizationName, locale: side.locale, document: { id: sent.documentId, title: paper.title }, message: paper.message, expiresAt, baseUrl: deps.baseUrl, signer: sent.invited, skipBellFor: actor.userId },
      { sender },
    )
    delivery = reached ? { whatsapp: reached.whatsapp ?? null, email: reached.email ?? null } : null
  } catch (error) {
    console.error("[employee documents] best-effort delivery failed:", error instanceof Error ? error.name : typeof error)
  }
  return { documentId: sent.documentId, firstSigner: sent.invited.fullName, delivery }
}

/**
 * Send a document to this person for signature: a leave order already issued for them, signed on its own lines,
 * or any PDF with a signature page after it. The company's person (when chosen) signs first, the employee last.
 */
export async function sendEmployeeDocument(actor: AttendanceReviewer, agentId: string, raw: unknown, file: { bytes: Buffer; fileName: string } | null, deps: SendEmployeeDocumentDeps) {
  const parsed = employeeDocumentSendInput.safeParse(raw)
  if (!parsed.success) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID")
  const input = parsed.data, organizationId = actor.organizationId, now = deps.now ?? new Date()
  if (!process.env.ESIGN_SECRET) fail("MTM_ATTENDANCE_DOCUMENT_NOT_CONFIGURED", 503)

  if (input.source === "template" && (!input.templateKey || (input.companySignerId && !templateTakesCompanySigner(input.templateKey)))) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID")
  if (input.source === "template" && templateNeedsCompanySigner(input.templateKey!) && !input.companySignerId) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID", "SIGNER")

  // Read first what the paper needs; everything is checked again under lock when it goes.
  const side = await readSigningSide(actor, agentId, input.companySignerId), { signers, withCompany, locale } = side

  // The paper and where it is signed.
  let bytes: Buffer, places: SignPlace[], title: string, fileName: string
  let leaveOrderId: string | null = null
  let template: { key: EmployeeTemplateKey; fields: AnyTemplateFields; number: string | null; year: number | null } | null = null
  let keep: { bytes: Buffer; fileName: string; title: string } | null = null
  if (input.source === "template") {
    const key = input.templateKey!, parties = await readPaperParties(actor, side.card, key)
    const paper = templatePaper(key, input.fields ?? {}, { today: currentDateKey(now, side.timezone), employee: side.card.name.trim(), company: side.company, locale, withCompany, currency: await resolveOrgDefaultCurrency(organizationId), parties })
    ;({ bytes, places, title, fileName } = paper)
    template = { key, fields: paper.fields, number: isNumberedTemplate(key) ? (paper.fields as { number: string }).number : null, year: isNumberedTemplate(key) ? templateOrderYear(paper.fields) : null }
  } else if (input.source === "leave_order") {
    if (!input.leaveOrderId) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID")
    const paper = await readLeaveOrderPaper(actor, input.leaveOrderId, now)
    if (!paper.number || !("id" in paper) || paper.agentId !== agentId || paper.voidedAt || paper.leaveCancelled) fail("MTM_ATTENDANCE_DOCUMENT_ORDER_UNAVAILABLE", 409)
    const drawn = buildLeaveOrderPdfForSigning(paper)
    bytes = drawn.bytes
    places = leaveOrderPlaces(drawn.signLine, withCompany)
    title = `${LEAVE_ORDER_TITLE[locale] ?? LEAVE_ORDER_TITLE.az} ${paper.number}`
    fileName = `${title}.pdf`
    leaveOrderId = (paper as { id: string }).id
  } else {
    // A file sent now, or a template of the company's own kept before.
    const own = file ?? (input.savedTemplateId ? await savedTemplateFile(actor, input.savedTemplateId) : null)
    if (!own) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID", "NO_FILE")
    if (own.bytes.length > SIGN_FILE_MAX_BYTES) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", "TOO_LARGE", 413)
    const read = await inspectPdf(own.bytes)
    if (!read.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", read.problem)
    fileName = (own.fileName || "document.pdf").slice(0, 255)
    title = (input.title?.replace(/\s+/g, " ").trim() || (own as { title?: string }).title || fileName.replace(/\.pdf$/i, "").replace(/_+/g, " ").trim() || "PDF").slice(0, 200)
    const page = buildSignaturePage({ title, company: side.organizationName, locale, signers: signers.map((one, index) => ({ fullName: one.fullName, employee: index === signers.length - 1 })) })
    bytes = await mergePdfs([own.bytes, page])
    places = signaturePagePlaces(signers.length, read.pages.length)
    if (file && input.saveAsTemplate) keep = { bytes: file.bytes, fileName, title }
  }

  let sent: Awaited<ReturnType<typeof sendPreparedPaper>>
  try {
    sent = await sendPreparedPaper(actor, side, {
      bytes, places, title, fileName, source: input.source, message: input.message?.trim() || null, expiresInDays: input.expiresInDays ?? EMPLOYEE_DOCUMENT_DEFAULT_DAYS,
      journal: { leaveOrderId, templateKey: template?.key ?? null, orderNumber: template?.number ?? null },
      link: async (tx) => {
        if (leaveOrderId) {
          await tx.$queryRaw`SELECT id FROM mtm_leave_orders WHERE "organizationId" = ${organizationId} AND id = ${leaveOrderId} FOR UPDATE`
          const live = await tx.mtmEmployeeSignDocument.findFirst({
            where: { organizationId, leaveOrderId, signDocument: { envelopes: { some: { OR: [{ status: "completed" }, { status: { in: OPEN_ENVELOPE_STATUSES }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }] } } } },
            select: { signDocumentId: true },
          })
          if (live) fail("MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT", 409)
        }
        if (template?.number) {
          // One number per template in a year: two sendings at once wait for each other here, the index is the last word.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-employee-orders:${organizationId}:${template.key}`}, 0))`
          const taken = await tx.mtmEmployeeSignDocument.findFirst({ where: { organizationId, templateKey: template.key, orderYear: template.year, orderNumber: template.number }, select: { signDocumentId: true } })
          if (taken) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN", "number:taken", 409)
        }
        return { leaveOrderId, ...(template ? { templateKey: template.key, orderYear: template.year, orderNumber: template.number,
          ...(isSealedTemplate(template.key) ? { sealedFields: sealPaperFields(organizationId, template.fields) } : { fields: template.fields as unknown as Prisma.InputJsonValue }) } : {}) }
      },
    }, { ...deps, now })
  } catch (error) {
    if (template?.number && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN", "number:taken", 409)
    throw error
  }

  // Kept as a template only once the document went: a refusal here does not undo the sending.
  let templateSaved: "saved" | "NAME_TAKEN" | "TOO_MANY" | "FAILED" | null = null
  if (keep) {
    try {
      await addSavedTemplate(actor, keep)
      templateSaved = "saved"
    } catch (error) {
      const problem = error instanceof EmployeeDocumentProblemError ? (error.code === "MTM_ATTENDANCE_TEMPLATE_NAME_TAKEN" ? "NAME_TAKEN" : error.problem === "TOO_MANY" ? "TOO_MANY" : "FAILED") : "FAILED"
      templateSaved = problem
    }
  }
  return { ...sent, templateSaved }
}

/** What a paper that names a salary needs: that the sender sees salaries and, for a contract, both sides whole. */
async function readPaperParties(actor: AttendanceReviewer, card: Card, key: EmployeeTemplateKey): Promise<ContractParties | null> {
  if (!templateNamesPay(key)) return null
  return prisma.$transaction(async (tx: Tx) => {
    await requirePayAccess(tx, actor.organizationId, await attendanceEmployeeManager(tx, actor))
    return key === "contract" ? readContractParties(tx, actor.organizationId, card, { masked: false }) : null
  })
}

async function savedTemplateFile(actor: AttendanceReviewer, id: string): Promise<{ bytes: Buffer; fileName: string; title: string }> {
  return openSavedTemplate(actor, id)
}

/**
 * A ready template filled in for this person as it would go — to look at before sending. Nothing is written:
 * the number is checked when the document is sent.
 */
export async function previewEmployeeTemplate(actor: AttendanceReviewer, agentId: string, raw: unknown, now = new Date()): Promise<{ bytes: Buffer; fileName: string }> {
  const parsed = employeeDocumentSendInput.safeParse(raw)
  if (!parsed.success || parsed.data.source !== "template" || !parsed.data.templateKey) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID")
  const input = parsed.data, key = input.templateKey!
  const facts = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const card = await cardOf(tx, actor.organizationId, agentId)
    // A contract carries the FİN and the document's number whole: looking at it is written down, as «show» on the card is.
    if (key === "contract") await audit(tx, actor, agentId, "MTM_ATTENDANCE_DOCUMENT_OPENED", "mtm_employee_dossier", agentId, { paper: "contract" })
    const org = await tx.organization.findUnique({ where: { id: actor.organizationId }, select: { settings: true } })
    return { card, timezone: access.timezone, company: await companyFacts(tx, actor.organizationId), locale: organizationLocale(org?.settings) }
  })
  const paper = templatePaper(key, input.fields ?? {}, { today: currentDateKey(now, facts.timezone), employee: facts.card.name.trim(), company: facts.company, locale: facts.locale, withCompany: Boolean(input.companySignerId) && templateTakesCompanySigner(key),
    currency: await resolveOrgDefaultCurrency(actor.organizationId), parties: await readPaperParties(actor, facts.card, key) })
  return { bytes: paper.bytes, fileName: paper.fileName }
}


/** A document of this module the reader may act on: theirs to remind or take back, never on their own card. */
export async function employeeDocumentForAction(actor: AttendanceReviewer, documentId: string, now = new Date()): Promise<EmployeeDocumentRow> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const link = await tx.mtmEmployeeSignDocument.findFirst({ where: { organizationId: actor.organizationId, signDocumentId: documentId }, select: LINK_SELECT })
    if (!link) fail("MTM_ATTENDANCE_DOCUMENT_NOT_FOUND", 404)
    const row = toRow(link as LinkRow, access, actor, now)
    if (!row.manageable) fail("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
    return row
  })
}

/**
 * Where the employee's link goes now, when the card says something else than the envelope: the number was wrong, HR
 * corrected it on the card and pressed «Xatırlat» — the new link must go to the new number. Null — nothing changed,
 * the card has nowhere to send to, or it is the company's person's turn (their address is their sign-in).
 */
export async function correctedEmployeeContact(actor: AttendanceReviewer, row: EmployeeDocumentRow, signerId: string): Promise<{ phone: string | null; email: string | null } | null> {
  if (!row.signers.some((signer) => signer.id === signerId && signer.employee)) return null
  return prisma.$transaction(async (tx: Tx) => {
    const [card, signer, organization] = await Promise.all([
      cardOf(tx, actor.organizationId, row.employee.id),
      tx.esignSigner.findFirst({ where: { organizationId: actor.organizationId, id: signerId }, select: { phone: true, email: true } }),
      tx.organization.findUnique({ where: { id: actor.organizationId }, select: { settings: true } }),
    ])
    const contact = readSignerContact({ phone: card.phone ?? "", email: card.email ?? "" }, signerCountryCode(organizationTimezone(organization?.settings)))
    if (!signer || !contact.ok || (contact.phone === signer.phone && contact.email === signer.email)) return null
    return { phone: contact.phone, email: contact.email }
  })
}

export async function recordEmployeeDocumentReminder(actor: AttendanceReviewer, row: EmployeeDocumentRow, signerId: string) {
  await prisma.$transaction(async (tx: Tx) => {
    await audit(tx, actor, row.employee.id, "MTM_ATTENDANCE_DOCUMENT_REMINDED", "sign_document", row.id, { signerId })
  })
}

export async function recallEmployeeDocument(actor: AttendanceReviewer, documentId: string, deps: { actor: Actor; now?: Date }) {
  const now = deps.now ?? new Date()
  const row = await employeeDocumentForAction(actor, documentId, now)
  if (row.status !== "waiting") fail("MTM_ATTENDANCE_DOCUMENT_NOT_OUT", 409)
  try {
    await recallSignDocument({ orgId: actor.organizationId, documentId, actor: deps.actor, now })
  } catch (error) {
    if (error instanceof SignDocumentConflict) fail("MTM_ATTENDANCE_DOCUMENT_NOT_OUT", 409)
    throw error
  }
  await prisma.$transaction(async (tx: Tx) => {
    await audit(tx, actor, row.employee.id, "MTM_ATTENDANCE_DOCUMENT_RECALLED", "sign_document", documentId, { title: row.title })
  })
  return { id: documentId }
}

/** The PDF: the signed copy once everybody has signed, the paper as sent before that. */
export async function employeeDocumentFile(actor: AttendanceReviewer, documentId: string): Promise<{ bytes: Buffer; fileName: string }> {
  const organizationId = actor.organizationId
  const found = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const link = await tx.mtmEmployeeSignDocument.findFirst({ where: { organizationId, signDocumentId: documentId }, select: { agentId: true, source: true, templateKey: true, signDocument: { select: { title: true, fileKey: true, fileHash: true, envelopes: { where: { status: "completed" }, take: 1, select: { id: true } } } } } })
    if (!link) fail("MTM_ATTENDANCE_DOCUMENT_NOT_FOUND", 404)
    // A paper that names a salary opens only for those who see salaries, wherever it is opened from.
    if (paperNamesPay(link!)) await requirePayAccess(tx, organizationId, access)
    await audit(tx, actor, link!.agentId, "MTM_ATTENDANCE_DOCUMENT_OPENED", "sign_document", documentId, {})
    const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
    return { link: link!, locale: organizationLocale(organization?.settings), isAdmin: access.isAdmin }
  })
  const document = found.link.signDocument
  if (document.envelopes.length) {
    const signed = await ensureSignedFile(organizationId, documentId)
    if (signed) return { bytes: signed.bytes, fileName: signFileName(signed.title, found.locale) }
  }
  return { bytes: await readSignFile(organizationId, document.fileKey, document.fileHash), fileName: signFileName(document.title) }
}
