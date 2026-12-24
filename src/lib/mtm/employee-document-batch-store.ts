/**
 * «Hamıya göndər» (owner 2026-12-20, step 2b): one PDF — sent now or a template the company keeps — a copy of its
 * own to each person chosen, signed by them alone; «İmzalar»'s «Hərəyə öz nüsxəsi» from the personnel module.
 *
 * Every copy is an ordinary document of «İmzalar» with one signer, `batchId` naming the sending (the id of its
 * first copy, as «İmzalar» does) and a row in `mtm_employee_sign_documents` naming the card — so the code, the
 * reminders, the signed PDF and the person's card see it like any other document. The copies share one file.
 *
 * All of them or none of them: who may not get it (a card of another company, HR's own card, a person with
 * neither a mobile number nor an e-mail) refuses the whole sending before anything is written, and the copies,
 * their links and their envelopes are written in one transaction.
 *
 * Who: an administrator or HR (`attendanceEmployeeManager`). Called inside the tenant's context.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { buildSignaturePage } from "@/lib/mtm/employee-document-pdf"
import { EMPLOYEE_DOCUMENT_DEFAULT_DAYS, employeeDocumentBatch, employeeDocumentBatchInput, signaturePagePlaces, type EmployeeDocumentBatch, type EmployeeDocumentRow } from "@/lib/mtm/employee-documents"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { LINK_SELECT, auditEmployeeDocument, employeeDocumentsFail, isOwnEmployeeCard, toRow, type LinkRow } from "@/lib/mtm/employee-documents-store"
import { listSavedTemplatesIn, openSavedTemplate, type SavedTemplateRow } from "@/lib/mtm/employee-doc-templates-store"
import { inspectPdf, mergePdfs, SIGN_FILE_MAX_BYTES } from "@/lib/sign-docs/pdf-file"
import { removeSignFile, storeSignFile } from "@/lib/sign-docs/files"
import { inTurns } from "@/lib/sign-docs/batch"
import { createSignEnvelopeIn, deliverToSigner, recallSignDocument, SignDocumentConflict, type Actor, type InvitedNext, type ReadySigner } from "@/lib/sign-docs/envelope"
import { readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import type { SignPlace } from "@/lib/sign-docs/places"

type Tx = Prisma.TransactionClient

export interface BatchPerson {
  id: string
  name: string
  position: string | null
  team: string | null
  /** A mobile number or an e-mail the link can go to. */
  reachable: boolean
  /** HR's own card: they do not send to themselves. */
  own: boolean
}

const PEOPLE_MAX = 1000
const CARD_SELECT = { id: true, userId: true, name: true, position: true, phone: true, email: true, team: { select: { name: true } }, department: { select: { name: true } } } as const
type CardRow = { id: string; userId: string | null; name: string; position: string | null; phone: string | null; email: string | null; team: { name: string } | null; department: { name: string } | null }

/** Who «Hamıya göndər» offers: the people Personnel keeps, and whether a link can reach each. */
export async function readBatchChoices(actor: AttendanceReviewer): Promise<{ people: BatchPerson[]; savedTemplates: SavedTemplateRow[] }> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), organizationId = actor.organizationId
    const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
    const country = signerCountryCode(organizationTimezone(organization?.settings))
    const cards = (await tx.mtmAgent.findMany({ where: { organizationId, ...ATTENDANCE_TRACKED_CARD_WHERE }, orderBy: [{ name: "asc" }, { id: "asc" }], take: PEOPLE_MAX, select: CARD_SELECT })) as CardRow[]
    return {
      people: cards.map((card) => ({
        id: card.id, name: card.name, position: card.position, team: card.department?.name ?? card.team?.name ?? null,
        reachable: readSignerContact({ phone: card.phone ?? "", email: card.email ?? "" }, country).ok,
        own: isOwnEmployeeCard(access, card, actor),
      })),
      savedTemplates: await listSavedTemplatesIn(tx, organizationId),
    }
  })
}

export interface SendBatchDeps {
  baseUrl: string
  actor: Actor
  now?: Date
  /** The file is a version of a job description (positions-store.ts): whoever signs it has read that version. */
  instructionId?: string
  /** Where the file is signed when it has a line of its own; without it a signature page is added after the file. */
  places?: SignPlace[]
}

/** Send one PDF to each of these people, a copy of their own. */
export async function sendEmployeeBatch(actor: AttendanceReviewer, raw: unknown, file: { bytes: Buffer; fileName: string } | null, deps: SendBatchDeps) {
  const parsed = employeeDocumentBatchInput.safeParse(raw)
  if (!parsed.success) {
    const people = employeeDocumentBatchInput.shape.agentIds.safeParse(raw && typeof raw === "object" ? (raw as { agentIds?: unknown }).agentIds : undefined).success
    throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID", people ? null : "PEOPLE")
  }
  const input = parsed.data, organizationId = actor.organizationId, now = deps.now ?? new Date()
  const secret = process.env.ESIGN_SECRET
  if (!secret) employeeDocumentsFail("MTM_ATTENDANCE_DOCUMENT_NOT_CONFIGURED", 503)

  const [organization, cards] = await prisma.$transaction(async (tx: Tx) => readPeople(tx, actor, input.agentIds))
  const locale = organizationLocale(organization?.settings)
  const country = signerCountryCode(organizationTimezone(organization?.settings))
  const signers = new Map<string, ReadySigner>(), unreachable: string[] = []
  for (const card of cards) {
    const contact = readSignerContact({ phone: card.phone ?? "", email: card.email ?? "" }, country)
    if (contact.ok) signers.set(card.id, { fullName: card.name.trim(), phone: contact.phone, email: contact.email, userId: card.userId })
    else unreachable.push(card.id)
  }
  if (unreachable.length) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_NO_CONTACT", "PEOPLE", 409, { agentIds: unreachable })

  // The paper: the file and a signature page after it with one place, the same for everybody.
  const own = file ?? (input.savedTemplateId ? await openSavedTemplate(actor, input.savedTemplateId) : null)
  if (!own) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID", "NO_FILE")
  if (own.bytes.length > SIGN_FILE_MAX_BYTES) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", "TOO_LARGE", 413)
  const read = await inspectPdf(own.bytes)
  if (!read.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", read.problem)
  const fileName = (own.fileName || "document.pdf").slice(0, 255)
  const ownTitle = (own as { title?: string }).title ?? ""
  const title = (input.title?.replace(/\s+/g, " ").trim() || ownTitle || fileName.replace(/\.pdf$/i, "").replace(/_+/g, " ").trim() || "PDF").slice(0, 200)
  const bytes = deps.places ? own.bytes
    : await mergePdfs([own.bytes, buildSignaturePage({ title, company: organization?.name ?? "", locale, signers: [{ fullName: "", employee: true }] })])
  const inspected = await inspectPdf(bytes)
  if (!inspected.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", inspected.problem)
  const places = deps.places ?? signaturePagePlaces(1, read.pages.length)

  const sender = [...signers.values()].some((one) => one.phone) ? await signingSender().catch(() => null) : null
  const expiresInDays = input.expiresInDays ?? EMPLOYEE_DOCUMENT_DEFAULT_DAYS
  const expiresAt = new Date(now.getTime() + expiresInDays * 86_400_000)
  const message = input.message?.trim() || null
  const stored = await storeSignFile(organizationId, bytes)
  let sent: { batchId: string; copies: Array<{ documentId: string; invited: InvitedNext }> }
  try {
    sent = await prisma.$transaction(async (tx: Tx) => {
      // Checked again with the cards locked: nobody of them left Personnel since the read.
      const [, locked] = await readPeople(tx, actor, input.agentIds, true)
      const copies: Array<{ documentId: string; invited: InvitedNext }> = []
      let batchId: string | null = null
      for (const card of locked) {
        const signer = signers.get(card.id)!
        const created: { id: string; updatedAt: Date } = await tx.signDocument.create({
          data: {
            organizationId, title, fileName, fileKey: stored.key, fileHash: stored.hash, fileSize: bytes.length, pages: inspected.pages as unknown as Prisma.InputJsonValue,
            places: places as unknown as Prisma.InputJsonValue, createdBy: actor.userId, batchId,
            draft: { signers: [{ fullName: signer.fullName, phone: signer.phone ?? "", email: signer.email ?? "", userId: signer.userId }], copies: [], expiresInDays, message: message ?? "", each: false },
          },
          select: { id: true, updatedAt: true },
        })
        // The sending is named by its first copy.
        const document: { id: string; updatedAt: Date } = batchId ? created : await tx.signDocument.update({ where: { id: created.id }, data: { batchId: created.id }, select: { id: true, updatedAt: true } })
        batchId ??= created.id
        await tx.mtmEmployeeSignDocument.create({ data: { signDocumentId: document.id, organizationId, agentId: card.id, source: deps.instructionId ? "instruction" : "file", instructionId: deps.instructionId ?? null, createdBy: actor.userId } })
        const { invited } = await createSignEnvelopeIn(tx, {
          orgId: organizationId, documentId: document.id, updatedAt: document.updatedAt, signers: [signer], copies: [], codeAvailable: signingCodeAvailable(sender),
          message, expiresAt, secret: secret!, actor: deps.actor, now,
        })
        await auditEmployeeDocument(tx, actor, card.id, "MTM_ATTENDANCE_DOCUMENT_SENT", "sign_document", document.id, { source: deps.instructionId ? "instruction" : "file", batchId, people: locked.length, fileHash: stored.hash })
        copies.push({ documentId: document.id, invited })
      }
      return { batchId: batchId!, copies }
    }, { timeout: 60_000, maxWait: 10_000 })
  } catch (error) {
    await removeSignFile(organizationId, stored.key)
    if (error instanceof SignDocumentConflict) employeeDocumentsFail("MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT", 409)
    throw error
  }

  // A few at a time: a hundred people are not a hundred requests at once.
  const reached = await inTurns(sent.copies, async ({ documentId, invited }) => {
    try {
      const delivery = await deliverToSigner(
        { orgId: organizationId, organizationName: organization?.name ?? "", locale, document: { id: documentId, title }, message, expiresAt, baseUrl: deps.baseUrl, signer: invited, skipBellFor: actor.userId },
        { sender },
      )
      return Boolean(delivery && (delivery.whatsapp === "sent" || delivery.email === "sent"))
    } catch (error) {
      console.error("[employee documents] best-effort batch delivery failed:", error instanceof Error ? error.name : typeof error)
      return false
    }
  })
  const delivered = reached.filter(Boolean).length
  return { batchId: sent.batchId, total: sent.copies.length, delivered, notDelivered: sent.copies.length - delivered }
}

async function readPeople(tx: Tx, actor: AttendanceReviewer, agentIds: readonly string[], lock = false) {
  const access = await attendanceEmployeeManager(tx, actor), organizationId = actor.organizationId
  if (lock) await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ANY(${[...agentIds]}::text[]) ORDER BY id FOR SHARE`
  const found = (await tx.mtmAgent.findMany({ where: { organizationId, id: { in: [...agentIds] }, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: CARD_SELECT })) as CardRow[]
  if (found.length !== agentIds.length) employeeDocumentsFail("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
  if (found.some((card) => isOwnEmployeeCard(access, card, actor))) employeeDocumentsFail("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
  const byId = new Map(found.map((card) => [card.id, card]))
  const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, settings: true } })
  return [organization, agentIds.map((id) => byId.get(id)!)] as const
}

/** One sending with each of its people, in the order they were sent to. */
export async function readEmployeeBatch(actor: AttendanceReviewer, batchId: string, now = new Date()): Promise<{ batch: EmployeeDocumentBatch; copies: EmployeeDocumentRow[] }> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const links = (await tx.mtmEmployeeSignDocument.findMany({ where: { organizationId: actor.organizationId, signDocument: { batchId } }, orderBy: [{ createdAt: "asc" }, { signDocumentId: "asc" }], select: LINK_SELECT })) as LinkRow[]
    if (!links.length) employeeDocumentsFail("MTM_ATTENDANCE_BATCH_NOT_FOUND", 404)
    const copies = links.map((link) => toRow(link, access, actor, now))
    return { batch: employeeDocumentBatch(batchId, copies), copies }
  })
}

/** Take back every copy still out — a sending gone wrong. HR's own copy is left to an administrator. */
export async function recallEmployeeBatch(actor: AttendanceReviewer, batchId: string, deps: { actor: Actor; now?: Date }): Promise<{ recalled: number }> {
  const now = deps.now ?? new Date()
  const { copies } = await readEmployeeBatch(actor, batchId, now)
  let recalled = 0
  for (const copy of copies.filter((one) => one.status === "waiting" && one.manageable)) {
    try {
      await recallSignDocument({ orgId: actor.organizationId, documentId: copy.id, actor: deps.actor, now })
    } catch (error) {
      if (error instanceof SignDocumentConflict) continue
      throw error
    }
    await prisma.$transaction(async (tx: Tx) => auditEmployeeDocument(tx, actor, copy.employee.id, "MTM_ATTENDANCE_DOCUMENT_RECALLED", "sign_document", copy.id, { title: copy.title, batchId }))
    recalled++
  }
  if (!recalled) employeeDocumentsFail("MTM_ATTENDANCE_DOCUMENT_NOT_OUT", 409)
  return { recalled }
}
