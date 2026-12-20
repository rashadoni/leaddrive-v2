/**
 * «Sizin şablonlar» — PDFs of the company's own kept in the personnel module to send to employees again (owner
 * 2026-12-20, step 2b). The bytes are sealed with the organization's key in a private directory
 * (`employee-templates/<orgId>/<hex>.pdf`) and never served by address; the row only names them. One name per
 * company, as many as EMPLOYEE_SAVED_TEMPLATES_MAX.
 *
 * Who: an administrator or HR (`attendanceEmployeeManager`) — a template is the company's, not a person's, so HR
 * keep them as an administrator does. Called inside the tenant's context: the table is under FORCE RLS.
 */
import path from "node:path"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { EMPLOYEE_DOCUMENT_TITLE_MAX, employeeFileTitle } from "@/lib/mtm/employee-documents"
import { EMPLOYEE_SAVED_TEMPLATES_MAX } from "@/lib/mtm/employee-templates"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { inspectPdf, SIGN_FILE_MAX_BYTES } from "@/lib/sign-docs/pdf-file"

type Tx = Prisma.TransactionClient
export const EMPLOYEE_TEMPLATES_DIRECTORY = "employee-templates"
const STORED_NAME = /^[0-9a-f]{32}\.pdf$/
const AUDIT_KIND = "mtm_attendance_documents"

export interface SavedTemplateRow { id: string; title: string; fileName: string; pages: number; fileSize: number; createdAt: string; createdBy: string | null }

function templatePath(orgId: string, key: string): string {
  if (!isSafeOrganizationPathSegment(orgId) || !STORED_NAME.test(key)) throw new AttendanceRequestError("MTM_ATTENDANCE_TEMPLATE_NOT_FOUND", 404)
  return path.join(runtimePrivateUploadDirectory(EMPLOYEE_TEMPLATES_DIRECTORY), orgId, key)
}
const audit = (tx: Tx, actor: AttendanceReviewer, action: string, entityId: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId, entity: "mtm_employee_doc_template", entityId, action, metadataKind: AUDIT_KIND, newData } })

const SELECT = { id: true, title: true, fileName: true, pages: true, fileSize: true, createdAt: true, createdBy: true } as const
type Row = { id: string; title: string; fileName: string; pages: number; fileSize: number; createdAt: Date; createdBy: string | null }
async function withNames(tx: Tx, organizationId: string, rows: Row[]): Promise<SavedTemplateRow[]> {
  const ids = [...new Set(rows.map((row) => row.createdBy).filter((one): one is string => Boolean(one)))]
  const users = ids.length ? await tx.user.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, name: true } }) : []
  const names = new Map(users.map((user) => [user.id, user.name ?? ""]))
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), createdBy: row.createdBy ? names.get(row.createdBy) ?? null : null }))
}

/** The company's templates, the newest first, inside a transaction already opened. */
export async function listSavedTemplatesIn(tx: Tx, organizationId: string): Promise<SavedTemplateRow[]> {
  const rows = await tx.mtmEmployeeDocTemplate.findMany({ where: { organizationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: EMPLOYEE_SAVED_TEMPLATES_MAX, select: SELECT })
  return withNames(tx, organizationId, rows as Row[])
}

export async function listSavedTemplates(actor: AttendanceReviewer): Promise<SavedTemplateRow[]> {
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    return listSavedTemplatesIn(tx, actor.organizationId)
  })
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("az") === b.trim().toLocaleLowerCase("az")

/** Keep a PDF as a template: a real PDF «İmzalar» can sign, one name per company. Sealed on disk first, the row after. */
export async function addSavedTemplate(actor: AttendanceReviewer, input: { bytes: Buffer; fileName: string; title?: string | null }): Promise<SavedTemplateRow> {
  if (input.bytes.length === 0) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_TEMPLATE_INVALID", "EMPTY")
  if (input.bytes.length > SIGN_FILE_MAX_BYTES) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_TEMPLATE_INVALID", "TOO_LARGE", 413)
  const read = await inspectPdf(input.bytes)
  if (!read.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", read.problem)
  const organizationId = actor.organizationId
  const fileName = (input.fileName || "template.pdf").slice(0, 255)
  const title = employeeFileTitle(input.title, fileName).slice(0, EMPLOYEE_DOCUMENT_TITLE_MAX)
  const key = `${randomBytes(16).toString("hex")}.pdf`, target = templatePath(organizationId, key)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o750 })
  await writeFile(target, sealTenantFile(organizationId, input.bytes), { mode: 0o640 })
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      await attendanceEmployeeManager(tx, actor)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-employee-templates:${organizationId}`}, 0))`
      const kept = await tx.mtmEmployeeDocTemplate.findMany({ where: { organizationId }, select: { title: true } })
      if (kept.length >= EMPLOYEE_SAVED_TEMPLATES_MAX) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_TEMPLATE_INVALID", "TOO_MANY", 409)
      if (kept.some((one) => sameName(one.title, title))) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_TEMPLATE_NAME_TAKEN", null, 409)
      const row = await tx.mtmEmployeeDocTemplate.create({ data: { organizationId, title, fileName, fileKey: key, fileSize: input.bytes.length, pages: read.pages.length, createdBy: actor.userId }, select: SELECT })
      await audit(tx, actor, "MTM_ATTENDANCE_TEMPLATE_ADDED", row.id, { title, pages: read.pages.length })
      return (await withNames(tx, organizationId, [row as Row]))[0]
    })
  } catch (error) {
    await unlink(target).catch(() => {})
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_TEMPLATE_NAME_TAKEN", null, 409)
    throw error
  }
}

export async function removeSavedTemplate(actor: AttendanceReviewer, id: string): Promise<{ id: string }> {
  const organizationId = actor.organizationId
  const removed = await prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const [row] = await tx.$queryRaw<Array<{ id: string; fileKey: string; title: string }>>`DELETE FROM mtm_employee_doc_templates WHERE "organizationId" = ${organizationId} AND id = ${id} RETURNING id, "fileKey", title`
    if (!row) throw new AttendanceRequestError("MTM_ATTENDANCE_TEMPLATE_NOT_FOUND", 404)
    await audit(tx, actor, "MTM_ATTENDANCE_TEMPLATE_REMOVED", row.id, { title: row.title })
    return row
  })
  // Documents already sent from it keep their own copy of the file in «İmzalar».
  await unlink(templatePath(organizationId, removed.fileKey)).catch(() => {})
  return { id: removed.id }
}

/** The template's PDF, for somebody who may send it: to look at, or to send. */
export async function openSavedTemplate(actor: AttendanceReviewer, id: string): Promise<{ bytes: Buffer; title: string; fileName: string }> {
  const organizationId = actor.organizationId
  const row = await prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const found = await tx.mtmEmployeeDocTemplate.findFirst({ where: { organizationId, id }, select: { title: true, fileName: true, fileKey: true } })
    if (!found) throw new AttendanceRequestError("MTM_ATTENDANCE_TEMPLATE_NOT_FOUND", 404)
    return found
  })
  let stored: Buffer
  try {
    stored = await readFile(templatePath(organizationId, row.fileKey))
  } catch {
    throw new AttendanceRequestError("MTM_ATTENDANCE_TEMPLATE_UNAVAILABLE", 503)
  }
  return { bytes: await openTenantFileBytes(organizationId, stored), title: row.title, fileName: row.fileName }
}
