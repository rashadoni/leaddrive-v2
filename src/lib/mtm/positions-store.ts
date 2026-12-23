/**
 * Where the company's positions live (rules: src/lib/mtm/positions.ts): the list with who holds each place, the salaries
 * (sealed with the organization's key), the versions of a job description and who has signed the current one.
 *
 * Who: an administrator or HR (`attendanceEmployeeManager`). Salaries — the same people, unless the company keeps them to
 * administrators (`personnelPayAdminOnly`, switched on the page by an administrator): then HR see positions and changes
 * without a single sum, and an administrator writes the changes. The journal says what changed; it never holds a sum.
 *
 * A position people hold is not removed: the word in their cards would be left without its place. Renaming one renames it
 * in the cards that hold it, in the same transaction.
 *
 * Called inside the tenant's context (withMtmAttendanceAuth): the tables are under FORCE RLS.
 */
import path from "node:path"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceUnitInput } from "@/lib/mtm/attendance-employee-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager, personnelStaffWhere, resolveAttendanceUnit } from "@/lib/mtm/attendance-employee-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { companyFacts } from "@/lib/mtm/leave-orders"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { EMPLOYEE_BATCH_MAX } from "@/lib/mtm/employee-templates"
import { OPEN_ENVELOPE_STATUSES } from "@/lib/sign-docs/envelope"
import { inspectPdf, SIGN_FILE_MAX_BYTES } from "@/lib/sign-docs/pdf-file"
import { drawInstructionPaper, paperPlaces } from "@/lib/mtm/position-paper-pdf"
import { sendEmployeeBatch, type SendBatchDeps } from "@/lib/mtm/employee-document-batch-store"
import {
  POSITIONS_MAX, instructionPaper, keptInstruction, positionOf, readInstructionBody, readPositionFields, samePlace, sameInstruction, unlistedPositions,
  type InstructionBody, type Pay, type StaffingLine, type UnlistedPosition,
} from "@/lib/mtm/positions"

type Tx = Prisma.TransactionClient
export const POSITIONS_TABLE = "mtm_positions"
export const PAY_ADMIN_ONLY_SETTING_KEY = "personnelPayAdminOnly"
export const POSITION_INSTRUCTIONS_DIRECTORY = "position-instructions"
const AUDIT_KIND = "mtm_attendance_positions"
const STORED_NAME = /^[0-9a-f]{32}\.pdf$/
/** Cards read at once: a company of five thousand fits. */
const CARDS_MAX = 5000

const problem = (code: string, what: string | null, status = 400) => new EmployeeDocumentProblemError(code, what, status)
const refuse = (code: string, status: number): never => { throw new AttendanceRequestError(code, status) }
const audit = (tx: Tx, actor: AttendanceReviewer, action: string, entity: string, entityId: string, newData: Prisma.InputJsonValue, oldData?: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId, entity, entityId, action, metadataKind: AUDIT_KIND, newData, ...(oldData ? { oldData } : {}) } })

export const sealPay = (organizationId: string, pay: Pay | null) => (pay ? encryptForTenantBound(organizationId, POSITIONS_TABLE, "pay", JSON.stringify(pay)) : null)
export function openPay(organizationId: string, sealed: string | null): Pay | null {
  if (!sealed) return null
  const pay = JSON.parse(decryptForTenantBound(organizationId, POSITIONS_TABLE, "pay", sealed)) as Pay
  return Number.isInteger(pay.cents) && typeof pay.currency === "string" ? pay : null
}

/** Whether the reader sees salaries: an administrator always, HR unless the company keeps them to administrators. */
export async function payAccess(tx: Tx, organizationId: string, access: { isAdmin: boolean }): Promise<{ seesPay: boolean; adminOnly: boolean }> {
  const row = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: PAY_ADMIN_ONLY_SETTING_KEY } }, select: { value: true } })
  const adminOnly = row?.value === true
  return { seesPay: access.isAdmin || !adminOnly, adminOnly }
}

const POSITION_SELECT = {
  id: true, name: true, headcount: true, pay: true, departmentId: true, teamId: true, updatedAt: true,
  department: { select: { name: true } }, team: { select: { name: true } },
  instructions: { orderBy: { version: "desc" }, take: 1, select: { id: true, version: true, kind: true, fileName: true, createdAt: true } },
} satisfies Prisma.MtmPositionSelect
export type PositionRecord = Prisma.MtmPositionGetPayload<{ select: typeof POSITION_SELECT }>
const CARD_SELECT = { id: true, name: true, position: true, departmentId: true, teamId: true, phone: true, email: true, userId: true } satisfies Prisma.MtmAgentSelect
export type PositionCardRow = Prisma.MtmAgentGetPayload<{ select: typeof CARD_SELECT }>

/** The live positions and the people who work today, inside a transaction already opened. */
export async function readPositionBook(tx: Tx, organizationId: string): Promise<{ positions: PositionRecord[]; cards: PositionCardRow[] }> {
  const positions = await tx.mtmPosition.findMany({ where: { organizationId, archivedAt: null }, select: POSITION_SELECT, orderBy: [{ name: "asc" }, { id: "asc" }], take: POSITIONS_MAX }) as PositionRecord[]
  const cards = await tx.mtmAgent.findMany({ where: personnelStaffWhere(organizationId), select: CARD_SELECT, orderBy: [{ name: "asc" }, { id: "asc" }], take: CARDS_MAX }) as PositionCardRow[]
  return { positions, cards }
}
export const unitName = (row: { department: { name: string } | null; team: { name: string } | null }) => [row.department?.name, row.team?.name].filter(Boolean).join(", ")

export interface PositionPerson { id: string; name: string; /** Read and signed the current job description, has it now, or neither. */ instruction: "signed" | "waiting" | "none" }
export interface PositionRow {
  id: string
  name: string
  departmentId: string | null
  teamId: string | null
  unit: string
  headcount: number
  people: PositionPerson[]
  pay: Pay | null
  instruction: { id: string; version: number; kind: "text" | "file"; fileName: string | null; savedAt: string } | null
  updatedAt: string
}
export interface PositionsPage {
  positions: PositionRow[]
  /** Written in cards, not in the list yet. */
  unlisted: UnlistedPosition[]
  /** People whose card names no position at all. */
  withoutPosition: number
  departments: Array<{ id: string; name: string }>
  teams: Array<{ id: string; name: string; departmentId: string | null }>
  seesPay: boolean
  payAdminOnly: boolean
  isAdmin: boolean
  currency: string
  max: number
}

const LIVE = [...OPEN_ENVELOPE_STATUSES]
/** Who has the current version of a job description: signed it, or has the link now. */
async function instructionReaders(tx: Tx, organizationId: string, instructionIds: string[], now: Date): Promise<Map<string, "signed" | "waiting">> {
  if (!instructionIds.length) return new Map()
  const links = await tx.mtmEmployeeSignDocument.findMany({
    where: { organizationId, instructionId: { in: instructionIds } }, take: 20_000,
    select: { agentId: true, instructionId: true, signDocument: { select: { envelopes: { where: { OR: [{ status: "completed" }, { status: { in: LIVE }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }] }, select: { status: true } } } } },
  })
  const found = new Map<string, "signed" | "waiting">()
  for (const link of links) {
    const key = `${link.instructionId}:${link.agentId}`, statuses = link.signDocument.envelopes.map((envelope) => envelope.status)
    if (statuses.includes("completed")) found.set(key, "signed")
    else if (statuses.length && !found.has(key)) found.set(key, "waiting")
  }
  // Signed on paper together with a change that carried it.
  const paper = await tx.mtmEmploymentChange.findMany({ where: { organizationId, paperSignedOn: { not: null }, cancelledAt: null, kind: "transfer", instructionId: { in: instructionIds } }, select: { agentId: true, instructionId: true } })
  for (const row of paper) found.set(`${row.instructionId}:${row.agentId}`, "signed")
  return found
}

export async function readPositionsPage(actor: AttendanceReviewer, now = new Date()): Promise<PositionsPage> {
  const organizationId = actor.organizationId, currency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), { seesPay, adminOnly } = await payAccess(tx, organizationId, access)
    const { positions, cards } = await readPositionBook(tx, organizationId)
    const readers = await instructionReaders(tx, organizationId, positions.flatMap((position) => position.instructions.map((one) => one.id)), now)
    const people = new Map<string, PositionCardRow[]>()
    for (const card of cards) { const held = positionOf(card, positions); if (held) people.set(held.id, [...(people.get(held.id) ?? []), card]) }
    const departments = await tx.mtmDepartment.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 })
    const teams = await tx.mtmTeam.findMany({ where: { organizationId }, select: { id: true, name: true, departmentId: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 })
    return {
      positions: positions.map((position): PositionRow => {
        const current = position.instructions[0] ?? null
        return {
          id: position.id, name: position.name, departmentId: position.departmentId, teamId: position.teamId, unit: unitName(position), headcount: position.headcount,
          people: (people.get(position.id) ?? []).map((card) => ({ id: card.id, name: card.name, instruction: current ? readers.get(`${current.id}:${card.id}`) ?? "none" : "none" })),
          pay: seesPay ? openPay(organizationId, position.pay) : null,
          instruction: current ? { id: current.id, version: current.version, kind: current.kind as "text" | "file", fileName: current.fileName, savedAt: current.createdAt.toISOString() } : null,
          updatedAt: position.updatedAt.toISOString(),
        }
      }),
      unlisted: unlistedPositions(cards, positions), withoutPosition: cards.filter((card) => !card.position?.trim()).length,
      departments, teams, seesPay, payAdminOnly: adminOnly, isAdmin: access.isAdmin, currency, max: POSITIONS_MAX,
    }
  }, { timeout: 15_000 })
}

/** One lock per organization for the list of names, so two saves at once do not make namesakes. */
const lockNames = (tx: Tx, organizationId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-positions:${organizationId}`}, 0))`

const unitInput = (raw: unknown): AttendanceUnitInput => {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const id = (value: unknown) => (typeof value === "string" && value && value.length <= 191 ? value : null)
  const named = (value: unknown) => (typeof value === "string" && value.trim() ? value.replace(/\s+/g, " ").trim().slice(0, 120) : undefined)
  const newDepartmentName = named(r.newDepartmentName), newTeamName = named(r.newTeamName)
  return { departmentId: newDepartmentName ? null : id(r.departmentId), ...(newDepartmentName ? { newDepartmentName } : {}), teamId: newTeamName ? null : id(r.teamId), ...(newTeamName ? { newTeamName } : {}) }
}

/** Keep a new position (`id` null) or the one the form changed. A name is one per unit; the cards follow a new name. */
export async function savePosition(actor: AttendanceReviewer, id: string | null, raw: unknown): Promise<{ id: string; renamed: number }> {
  const read = readPositionFields(raw)
  if (!read.ok) throw problem("MTM_ATTENDANCE_POSITION_INVALID", read.problem)
  const organizationId = actor.organizationId, { name, headcount, payCents } = read.fields, currency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), { seesPay } = await payAccess(tx, organizationId, access)
    if (read.paySent && !seesPay) refuse("MTM_ATTENDANCE_PAY_FORBIDDEN", 403)
    await lockNames(tx, organizationId)
    const { positions, cards } = await readPositionBook(tx, organizationId)
    const before = id ? positions.find((position) => position.id === id) ?? null : null
    if (id && !before) refuse("MTM_ATTENDANCE_POSITION_NOT_FOUND", 404)
    if (!id && positions.length >= POSITIONS_MAX) refuse("MTM_ATTENDANCE_POSITIONS_FULL", 409)
    const unit = await resolveAttendanceUnit(tx, organizationId, unitInput(raw), before?.departmentId ?? null)
    if (positions.some((position) => position.id !== id && samePlace(position, { name, ...unit }))) throw problem("MTM_ATTENDANCE_POSITION_INVALID", "name:taken", 409)
    const pay = read.paySent ? { pay: sealPay(organizationId, payCents ? { cents: payCents, currency } : null) } : {}
    const data = { name, headcount, departmentId: unit.departmentId, teamId: unit.teamId, updatedBy: actor.userId, ...pay }
    let renamed = 0
    const saved = before
      ? await tx.mtmPosition.update({ where: { id: before.id }, data, select: { id: true } })
      : await tx.mtmPosition.create({ data: { organizationId, createdBy: actor.userId, ...data }, select: { id: true } })
    if (before && before.name !== name) {
      const held = cards.filter((card) => positionOf(card, positions)?.id === before.id).map((card) => card.id)
      if (held.length) renamed = (await tx.mtmAgent.updateMany({ where: { organizationId, id: { in: held } }, data: { position: name } })).count
    }
    const paid = before ? openPay(organizationId, before.pay)?.cents ?? null : null
    await audit(tx, actor, before ? "MTM_ATTENDANCE_POSITION_CHANGED" : "MTM_ATTENDANCE_POSITION_ADDED", "mtm_position", saved.id,
      { name, headcount, ...unit, ...(read.paySent && (payCents || null) !== paid ? { pay: "changed" } : {}), ...(renamed ? { renamedCards: renamed } : {}) },
      before ? { name: before.name, headcount: before.headcount, departmentId: before.departmentId, teamId: before.teamId } : undefined)
    return { id: saved.id, renamed }
  }, { timeout: 15_000 })
}

/** Add every position the cards name and the list does not, with as many places as people hold it. */
export async function addPositionsFromCards(actor: AttendanceReviewer): Promise<{ added: number }> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    await lockNames(tx, organizationId)
    const { positions, cards } = await readPositionBook(tx, organizationId)
    const missing = unlistedPositions(cards, positions).slice(0, Math.max(0, POSITIONS_MAX - positions.length))
    if (!missing.length) return { added: 0 }
    await tx.mtmPosition.createMany({ data: missing.map((one) => ({ organizationId, name: one.name, departmentId: one.departmentId, teamId: one.teamId, headcount: Math.min(999, one.people), createdBy: actor.userId, updatedBy: actor.userId })) })
    await audit(tx, actor, "MTM_ATTENDANCE_POSITIONS_FROM_CARDS", "organization", organizationId, { added: missing.length })
    return { added: missing.length }
  }, { timeout: 15_000 })
}

/** Put a position away. One that people hold stays: move them first. */
export async function archivePosition(actor: AttendanceReviewer, id: string): Promise<{ id: string }> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    await lockNames(tx, organizationId)
    const { positions, cards } = await readPositionBook(tx, organizationId)
    const position = positions.find((one) => one.id === id)
    if (!position) refuse("MTM_ATTENDANCE_POSITION_NOT_FOUND", 404)
    if (cards.some((card) => positionOf(card, positions)?.id === id)) refuse("MTM_ATTENDANCE_POSITION_HELD", 409)
    await tx.mtmPosition.update({ where: { id }, data: { archivedAt: new Date(), updatedBy: actor.userId } })
    await audit(tx, actor, "MTM_ATTENDANCE_POSITION_REMOVED", "mtm_position", id, { name: position!.name })
    return { id }
  })
}

/** Whether salaries are the administrators' alone. Only an administrator says so. */
export async function setPayAdminOnly(actor: AttendanceReviewer, raw: unknown): Promise<{ payAdminOnly: boolean }> {
  const value = raw && typeof raw === "object" ? (raw as { payAdminOnly?: unknown }).payAdminOnly : undefined
  if (typeof value !== "boolean") throw problem("MTM_ATTENDANCE_POSITION_INVALID", null)
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    if (!access.isAdmin) refuse("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
    await tx.mtmSetting.upsert({ where: { organizationId_key: { organizationId, key: PAY_ADMIN_ONLY_SETTING_KEY } }, create: { organizationId, key: PAY_ADMIN_ONLY_SETTING_KEY, value }, update: { value } })
    await audit(tx, actor, "MTM_ATTENDANCE_PAY_ACCESS_CHANGED", "organization", organizationId, { payAdminOnly: value })
    return { payAdminOnly: value }
  })
}

// ── Job descriptions ─────────────────────────────────────────────────────────────────────────────────────────

const INSTRUCTION_SELECT = { id: true, version: true, kind: true, body: true, fileKey: true, fileName: true, createdAt: true, createdBy: true } satisfies Prisma.MtmPositionInstructionSelect
export type InstructionRecord = Prisma.MtmPositionInstructionGetPayload<{ select: typeof INSTRUCTION_SELECT }>

function filePath(organizationId: string, key: string): string {
  if (!isSafeOrganizationPathSegment(organizationId) || !STORED_NAME.test(key)) refuse("MTM_ATTENDANCE_INSTRUCTION_NOT_FOUND", 404)
  return path.join(runtimePrivateUploadDirectory(POSITION_INSTRUCTIONS_DIRECTORY), organizationId, key)
}
export async function readInstructionFile(organizationId: string, key: string): Promise<Buffer> {
  let stored: Buffer
  try { stored = await readFile(filePath(organizationId, key)) } catch { return refuse("MTM_ATTENDANCE_INSTRUCTION_UNAVAILABLE", 503) }
  return openTenantFileBytes(organizationId, stored)
}

async function livePosition(tx: Tx, organizationId: string, id: string) {
  const position = await tx.mtmPosition.findFirst({ where: { organizationId, id, archivedAt: null }, select: { id: true, name: true, department: { select: { name: true } }, team: { select: { name: true } } } })
  if (!position) return refuse("MTM_ATTENDANCE_POSITION_NOT_FOUND", 404)
  return position
}

export interface InstructionView { body: InstructionBody | null; versions: Array<{ id: string; version: number; kind: "text" | "file"; fileName: string | null; savedAt: string; savedBy: string | null }> }
export async function readInstructions(actor: AttendanceReviewer, positionId: string): Promise<InstructionView> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    await livePosition(tx, organizationId, positionId)
    const rows = await tx.mtmPositionInstruction.findMany({ where: { organizationId, positionId }, orderBy: { version: "desc" }, take: 50, select: INSTRUCTION_SELECT }) as InstructionRecord[]
    const users = await tx.user.findMany({ where: { organizationId, id: { in: [...new Set(rows.flatMap((row) => row.createdBy ? [row.createdBy] : []))] } }, select: { id: true, name: true } })
    const names = new Map(users.map((user) => [user.id, user.name ?? ""]))
    return {
      body: rows[0]?.kind === "text" ? keptInstruction(rows[0].body) : null,
      versions: rows.map((row) => ({ id: row.id, version: row.version, kind: row.kind as "text" | "file", fileName: row.fileName, savedAt: row.createdAt.toISOString(), savedBy: row.createdBy ? names.get(row.createdBy) || null : null })),
    }
  })
}

/** Keep a new version: the text the form sent, or the company's own PDF. The same text again is no new version. */
export async function saveInstruction(actor: AttendanceReviewer, positionId: string, raw: unknown, file: { bytes: Buffer; fileName: string } | null): Promise<{ id: string; version: number; changed: boolean }> {
  const organizationId = actor.organizationId
  let body: InstructionBody | null = null, key: string | null = null, target: string | null = null
  if (file) {
    if (file.bytes.length > SIGN_FILE_MAX_BYTES) throw problem("MTM_ATTENDANCE_DOCUMENT_FILE", "TOO_LARGE", 413)
    const read = await inspectPdf(file.bytes)
    if (!read.ok) throw problem("MTM_ATTENDANCE_DOCUMENT_FILE", read.problem)
    key = `${randomBytes(16).toString("hex")}.pdf`; target = filePath(organizationId, key)
    await mkdir(path.dirname(target), { recursive: true, mode: 0o750 })
    await writeFile(target, sealTenantFile(organizationId, file.bytes), { mode: 0o640 })
  } else {
    const read = readInstructionBody(raw)
    if (!read.ok) throw problem("MTM_ATTENDANCE_INSTRUCTION_INVALID", read.problem)
    body = read.body
  }
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      await attendanceEmployeeManager(tx, actor)
      await livePosition(tx, organizationId, positionId)
      await tx.$queryRaw`SELECT id FROM mtm_positions WHERE "organizationId" = ${organizationId} AND id = ${positionId} FOR UPDATE`
      const last = await tx.mtmPositionInstruction.findFirst({ where: { organizationId, positionId }, orderBy: { version: "desc" }, select: INSTRUCTION_SELECT }) as InstructionRecord | null
      if (body && last?.kind === "text" && sameInstruction(body, keptInstruction(last.body))) return { id: last.id, version: last.version, changed: false }
      const version = (last?.version ?? 0) + 1
      const saved = await tx.mtmPositionInstruction.create({
        data: { organizationId, positionId, version, kind: body ? "text" : "file", ...(body ? { body: body as unknown as Prisma.InputJsonValue } : { fileKey: key, fileName: (file!.fileName || "təlimat.pdf").slice(0, 255) }), createdBy: actor.userId },
        select: { id: true },
      })
      await audit(tx, actor, "MTM_ATTENDANCE_INSTRUCTION_SAVED", "mtm_position", positionId, { version, kind: body ? "text" : "file" })
      return { id: saved.id, version, changed: true }
    })
  } catch (error) {
    if (target) await unlink(target).catch(() => {})
    throw error
  }
}

/** A version as a PDF, drawn for nobody in particular or for one person. */
export async function instructionPdf(tx: Tx, organizationId: string, position: { name: string; department: { name: string } | null; team: { name: string } | null }, row: InstructionRecord, timezone: string, employee: string | null) {
  const facts = await companyFacts(tx, organizationId)
  return instructionPaper({ company: facts.company, director: facts.director, directorTitle: facts.directorTitle, position: position.name, unit: unitName(position) || null, version: row.version, day: currentDateKey(row.createdAt, timezone), body: keptInstruction(row.body), employee })
}

export async function openInstruction(actor: AttendanceReviewer, positionId: string, version: number | null): Promise<{ bytes: Buffer; fileName: string }> {
  const organizationId = actor.organizationId
  const found = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const position = await livePosition(tx, organizationId, positionId)
    const row = await tx.mtmPositionInstruction.findFirst({ where: { organizationId, positionId, ...(version ? { version } : {}) }, orderBy: { version: "desc" }, select: INSTRUCTION_SELECT }) as InstructionRecord | null
    if (!row) return refuse("MTM_ATTENDANCE_INSTRUCTION_NOT_FOUND", 404)
    return { row, name: position.name, paper: row.kind === "text" ? await instructionPdf(tx, organizationId, position, row, access.timezone, null) : null }
  })
  const fileName = `${`Vəzifə təlimatı ${found.name}`.replace(/[\\/:*?"<>|]+/g, " ").trim()}.pdf`
  return { bytes: found.paper ? drawInstructionPaper(found.paper).bytes : await readInstructionFile(organizationId, found.row.fileKey!), fileName }
}

/** The current version to everyone on the position who has neither signed it nor has the link now; a copy each. */
export async function sendInstruction(actor: AttendanceReviewer, positionId: string, deps: SendBatchDeps) {
  const organizationId = actor.organizationId, now = deps.now ?? new Date()
  const ready = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const position = await livePosition(tx, organizationId, positionId)
    const row = await tx.mtmPositionInstruction.findFirst({ where: { organizationId, positionId }, orderBy: { version: "desc" }, select: INSTRUCTION_SELECT }) as InstructionRecord | null
    if (!row) return refuse("MTM_ATTENDANCE_INSTRUCTION_NOT_FOUND", 404)
    const { positions, cards } = await readPositionBook(tx, organizationId)
    const readers = await instructionReaders(tx, organizationId, [row.id], now)
    // HR do not send to themselves: an administrator does, as with every document.
    const people = cards.filter((card) => positionOf(card, positions)?.id === positionId && !readers.has(`${row.id}:${card.id}`) && (access.isAdmin || card.userId !== actor.userId))
    return { row, name: position.name, people: people.slice(0, EMPLOYEE_BATCH_MAX).map((card) => card.id), paper: row.kind === "text" ? await instructionPdf(tx, organizationId, position, row, access.timezone, null) : null }
  })
  if (!ready.people.length) refuse("MTM_ATTENDANCE_INSTRUCTION_NOBODY", 409)
  const title = `Vəzifə təlimatı: ${ready.name}`.slice(0, 200), fileName = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim()}.pdf`
  const drawn = ready.paper ? drawInstructionPaper(ready.paper) : null
  return sendEmployeeBatch(actor, { agentIds: ready.people, title }, { bytes: drawn ? drawn.bytes : await readInstructionFile(organizationId, ready.row.fileKey!), fileName },
    { ...deps, now, instructionId: ready.row.id, ...(drawn ? { places: paperPlaces([drawn.signLine], { company: null, employee: 1 }) } : {}) })
}

// ── «Ştat cədvəli» ───────────────────────────────────────────────────────────────────────────────────────────

export interface StaffingTable { company: string; director: string; day: string; lines: StaffingLine[]; withPay: boolean }
/** The list as the printed table shows it: by unit, then by name. */
export async function readStaffingTable(actor: AttendanceReviewer, now = new Date()): Promise<StaffingTable> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), { seesPay } = await payAccess(tx, organizationId, access)
    const { positions, cards } = await readPositionBook(tx, organizationId), facts = await companyFacts(tx, organizationId)
    const held = new Map<string, number>()
    for (const card of cards) { const position = positionOf(card, positions); if (position) held.set(position.id, (held.get(position.id) ?? 0) + 1) }
    const lines = positions.map((position): StaffingLine => ({ unit: unitName(position), name: position.name, headcount: position.headcount, occupied: held.get(position.id) ?? 0, pay: seesPay ? openPay(organizationId, position.pay) : null }))
      .sort((a, b) => (a.unit ? 0 : 1) - (b.unit ? 0 : 1) || a.unit.localeCompare(b.unit, "az") || a.name.localeCompare(b.name, "az"))
    return { company: facts.company, director: [facts.directorTitle || "Direktor", facts.director].filter(Boolean).join(" "), day: currentDateKey(now, access.timezone), lines, withPay: seesPay }
  })
}
