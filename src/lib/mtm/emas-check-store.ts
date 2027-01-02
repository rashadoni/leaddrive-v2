/**
 * Where «ƏMAS-dan gətir» meets the company's cards (rules: src/lib/mtm/emas-check.ts): the file is compared with what the
 * cards say now, and what HR settled is written by the functions Personnel already writes one person with.
 *
 * - The comparison writes nothing. Each case carries a key; it is written only while it is still the case the screen showed.
 * - What was settled is one row of `mtm_emas_checks`, sealed: the list of what to do in ƏMAS, and what stood before, so that
 *   for ten minutes it can be taken back. People added stay: a day of hire, once recorded, the database does not forget.
 * - Salaries are compared, written and shown only for whoever sees them. HR's own card is left alone, as everywhere here.
 *
 * Called inside the tenant's context (withMtmAttendanceAuth): every table here is under FORCE RLS.
 */
import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { createAttendanceEmployee } from "@/lib/mtm/attendance-employee-create"
import { importPhone } from "@/lib/mtm/attendance-employee-import"
import { attendanceEmployeeManager, readAttendanceEmployees, recordAttendanceInitialHire, updateAttendanceEmployeeCard } from "@/lib/mtm/attendance-employee-store"
import { changeEmployeeDossier, readEmployeeDossierFiles } from "@/lib/mtm/employee-dossier-store"
import { emptyDossier, type EmployeeDossier } from "@/lib/mtm/employee-dossier"
import { payStandsOf, undoPayOfEmas, writePayOfEmas } from "@/lib/mtm/employment-changes-store"
import {
  EMAS_CHUNK, EMAS_UNDO_MINUTES, emasCardName, emasName, emasOutcome, planEmas,
  type EmasAnswer, type EmasCase, type EmasCompany, type EmasFill, type EmasPerson, type EmasPlan, type EmasQuestionKind, type EmasRow, type EmasTodo,
} from "@/lib/mtm/emas-check"
import { EMAS_MAX_BYTES, readEmasFile, type EmasFile } from "@/lib/mtm/emas-check-file"
import { readLeaveFacts, readLeaveNorms, saveLeaveEntitlement } from "@/lib/mtm/leave-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { payAccess } from "@/lib/mtm/pay-store"

type Tx = Prisma.TransactionClient
export const EMAS_CHECKS_TABLE = "mtm_emas_checks"
const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }

export type EmasCaseRow = EmasCase & { key: string }
export interface EmasPreview {
  fileName: string
  error: EmasFile["error"]
  absent: EmasFile["absent"]
  unread: EmasFile["unread"]
  seesPay: boolean
  today: string
  cases: EmasCaseRow[]
  notes: EmasPlan["notes"]
}

// ── Reading the company ──────────────────────────────────────────────────────────────────────────────────────

interface Company extends EmasCompany { timezone: string; norm: number; leave: Map<string, { version: number; baseDays: number | null; extraDays: number }> }

async function readCompany(actor: AttendanceReviewer, now: Date): Promise<Company> {
  const { organizationId } = actor, directory = await readAttendanceEmployees(actor)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), { seesPay } = await payAccess(tx, organizationId, access), today = currentDateKey(now, access.timezone), ids = directory.employees.map((one) => one.id)
    const cards = await tx.mtmAgent.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, userId: true, createdAt: true } }), ownId = access.isAdmin ? null : cards.find((card) => card.userId === actor.userId)?.id ?? null
    const files = await readEmployeeDossierFiles(tx, organizationId, ids), pay = seesPay ? await payStandsOf(tx, organizationId, ids, today) : new Map<string, { cents: number | null; waiting: boolean }>()
    const book = await readLeaveFacts(tx, organizationId, cards, access.timezone), norm = (await readLeaveNorms(tx, organizationId)).history.at(-1)!.days
    const listed = new Set(cards.flatMap((card) => (card.userId ? [card.userId] : [])))
    const users = await tx.user.findMany({ where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false }, select: { id: true, name: true } })
    const checks = await tx.mtmEmasCheck.findMany({ where: { organizationId, undoneAt: null }, select: { outside: true } })
    const leave = new Map(ids.map((id) => { const held = book.versions.get(id), last = held?.list.at(-1); return [id, { version: held?.version ?? 0, baseDays: last?.baseDays ?? null, extraDays: last?.extraDays ?? 0 }] }))
    const people = directory.employees.map((one): EmasPerson => {
      const file = files.get(one.id) ?? emptyDossier(), { person, contract } = file, last = one.history.at(-1), days = leave.get(one.id)!
      return {
        id: one.id, name: one.name, active: one.status === "ACTIVE", own: one.id === ownId, fin: person.fin, birthDate: person.birthDate, position: one.position?.trim() || null, unit: one.departmentName ?? one.teamName,
        hiredOn: [...one.history].reverse().find((event) => event.kind !== "TERMINATION")?.date ?? null, leftOn: last?.kind === "TERMINATION" ? last.date : null,
        payCents: pay.get(one.id)?.cents ?? null, payWaiting: pay.get(one.id)?.waiting ?? false, leaveDays: (days.baseDays ?? norm) + days.extraDays,
        has: { legalName: !!person.legalName, ssn: !!contract.ssn, docNumber: !!person.docNumber, contractNumber: !!contract.number, signedOn: !!contract.signedOn, term: !!contract.term, regime: !!contract.regime, workplace: !!contract.workplace },
      }
    })
    return { people, seesPay, today, timezone: access.timezone, norm, leave, outside: new Set(checks.flatMap((check) => check.outside)), logins: users.filter((user) => !listed.has(user.id) && user.name).map((user) => user.name!) }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 })
}

/** A case and everything that would be written for it: changed since the screen showed it, it is not written. */
const keyOf = (one: EmasCase, row: EmasRow | undefined) => createHash("sha256").update(JSON.stringify([one, row ?? null])).digest("hex").slice(0, 32)
export type EmasLinks = Readonly<Record<string, string>>

async function planFile(actor: AttendanceReviewer, bytes: Buffer, links: EmasLinks, now: Date) {
  if (bytes.byteLength > EMAS_MAX_BYTES) refuse("MTM_ATTENDANCE_IMPORT_TOO_LARGE", 413)
  const file = await readEmasFile(bytes), company = await readCompany(actor, now), rows = new Map(file.rows.map((row) => [row.row, row]))
  // A file that is not the register says nothing about anybody: it must not read as «nobody has a contract».
  const plan: EmasPlan = file.error ? { cases: [], notes: { doubled: 0, payWaiting: 0, partial: false } } : planEmas(file.rows, company, links)
  return { file, company, rows, notes: plan.notes, cases: plan.cases.map((one): EmasCaseRow => ({ ...one, key: keyOf(one, one.row === null ? undefined : rows.get(one.row)) })) }
}

export async function previewEmasCheck(actor: AttendanceReviewer, bytes: Buffer, fileName: string, links: EmasLinks = {}, now = new Date()): Promise<EmasPreview> {
  const { file, company, cases, notes } = await planFile(actor, bytes, links, now)
  return { fileName, error: file.error, absent: file.absent, unread: file.unread, seesPay: company.seesPay, today: company.today, cases, notes }
}

// ── The kept check ───────────────────────────────────────────────────────────────────────────────────────────

type FileField = "fin" | "legalName" | "birthDate" | "docNumber" | "ssn" | "number" | "signedOn" | "term" | "endsOn" | "regime" | "workplace"
type Undo =
  | { t: "pay"; agentId: string; changeId: string; before: { cents: number; from: string } | null }
  | { t: "position"; agentId: string; from: string | null; to: string }
  | { t: "leave"; agentId: string; version: number; baseDays: number | null; extraDays: number }
  | { t: "file"; agentId: string; fields: Partial<Record<FileField, string>> }
export interface EmasWritten { kind: EmasQuestionKind | "new" | "fill"; agentId: string; name: string; value: string | number | null; was: string | number | null; from: string | null }
interface Details { v: 1; written: EmasWritten[]; todo: EmasTodo[]; undo: Undo[] }

const seal = (organizationId: string, details: Details) => encryptForTenantBound(organizationId, EMAS_CHECKS_TABLE, "details", JSON.stringify(details))
function open(organizationId: string, sealed: string): Details {
  try { const read = JSON.parse(decryptForTenantBound(organizationId, EMAS_CHECKS_TABLE, "details", sealed)) as Details; if (read.v === 1) return read } catch { /* said below */ }
  return refuse("MTM_ATTENDANCE_EMAS_UNREADABLE")
}
const lockCheck = (tx: Tx, organizationId: string, id: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-emas-check:${organizationId}:${id}`}, 0))`

async function keep(actor: AttendanceReviewer, checkId: string, more: Omit<Details, "v">, outside: string[], now: Date): Promise<void> {
  const { organizationId } = actor
  await prisma.$transaction(async (tx: Tx) => {
    await lockCheck(tx, organizationId, checkId)
    const held = await tx.mtmEmasCheck.findFirst({ where: { organizationId, id: checkId }, select: { details: true, outside: true } })
    const was: Details = held ? open(organizationId, held.details) : { v: 1, written: [], todo: [], undo: [] }
    const details = seal(organizationId, { v: 1, written: [...was.written, ...more.written], todo: [...was.todo, ...more.todo], undo: [...was.undo, ...more.undo] })
    if (held) await tx.mtmEmasCheck.updateMany({ where: { organizationId, id: checkId }, data: { details, outside: [...new Set([...held.outside, ...outside])], updatedAt: now } })
    else await tx.mtmEmasCheck.create({ data: { id: checkId, organizationId, createdBy: actor.userId, createdAt: now, updatedAt: now, details, outside } })
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, entity: "mtm_emas_check", entityId: checkId, action: "MTM_ATTENDANCE_EMAS_APPLIED", metadataKind: "mtm_attendance_emas",
      newData: { written: more.written.length, added: more.written.filter((one) => one.kind === "new").length, todo: more.todo.length } } })
  }, { timeout: 20_000 })
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface EmasApplyItem { id: string; key: string; phone?: string; payFrom?: string; answers?: Partial<Record<EmasQuestionKind, EmasAnswer>> }
export interface EmasApplyResult { id: string; outcome: "WRITTEN" | "CHANGED" | "FAILED"; code?: string }

const earlier = (a: string, b: string) => (a < b ? a : b)
const codeOf = (error: unknown) => (error instanceof AttendanceRequestError ? error.code : "FAILED")

/** The file's words put where the card has none; what the card says already stays. Returns what was added. */
function fillFile(row: EmasRow, fills: readonly EmasFill[], dossier: EmployeeDossier): { dossier: EmployeeDossier; added: Partial<Record<FileField, string>> } {
  const wants = new Set(fills), person = { ...dossier.person }, contract = { ...dossier.contract }, added: Partial<Record<FileField, string>> = {}
  const put = <O extends object, K extends keyof O & string>(into: O, key: K, fill: EmasFill, value: O[K] | null | undefined) => { if (wants.has(fill) && !into[key] && value) { into[key] = value; added[key as unknown as FileField] = String(value) } }
  put(person, "fin", "fin", row.fin); put(person, "legalName", "legalName", emasName(row.name)); put(person, "birthDate", "birthDate", row.birthDate); put(person, "docNumber", "docNumber", row.docNumber)
  put(contract, "ssn", "ssn", row.ssn); put(contract, "number", "contractNumber", row.contractNumber); put(contract, "signedOn", "signedOn", row.signedOn)
  if (wants.has("term") && !contract.term) {
    put(contract, "term", "term", row.endsOn ? "fixed" : "indefinite")
    if (row.endsOn) put(contract, "endsOn", "term", row.endsOn)
  }
  put(contract, "regime", "regime", row.regime); put(contract, "workplace", "workplace", row.workplace)
  return { dossier: { ...dossier, person, contract }, added }
}

async function setPosition(actor: AttendanceReviewer, agentId: string, change: { position?: string | null; newDepartmentName?: string }) {
  const card = await prisma.mtmAgent.findFirst({ where: { organizationId: actor.organizationId, id: agentId }, select: { position: true, teamId: true, departmentId: true, managerId: true } })
  if (!card) return refuse("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
  await updateAttendanceEmployeeCard(actor, { agentId, position: change.position === undefined ? card.position : change.position, teamId: card.teamId, managerId: card.managerId, ...(change.newDepartmentName ? { newDepartmentName: change.newDepartmentName } : { departmentId: card.departmentId }) })
}
/** The days of a year split as the card keeps them: the norm and the additional ones. */
const leaveParts = (row: EmasRow) => { const extra = row.extraDays && row.extraDays <= row.leaveDays! ? row.extraDays : 0; return { baseDays: row.leaveDays! - extra, extraDays: extra } }
async function setLeave(actor: AttendanceReviewer, checkId: string, agentId: string, version: number, days: { baseDays: number | null; extraDays: number }, now: Date): Promise<number> {
  const hex = createHash("sha256").update([actor.organizationId, checkId, agentId, version, days.baseDays, days.extraDays].join("\u0000")).digest("hex")
  const requestId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
  return (await saveLeaveEntitlement(actor, { requestId, agentId, expectedVersion: version, ...days, reason: "ƏMAS" }, now) as { version: number }).version
}

type Log = { written: EmasWritten[]; todo: EmasTodo[]; undo: Undo[]; outside: string[] }

/** The fills that live in the personal file, the hire day and the salary: one person, one transaction. */
async function writeFills(actor: AttendanceReviewer, company: Company, row: EmasRow, agentId: string, fills: readonly EmasFill[], log: Log, now: Date): Promise<void> {
  const { organizationId, userId } = actor
  const done = await prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    let added: Partial<Record<FileField, string>> = {}
    await changeEmployeeDossier(tx, organizationId, agentId, userId, "emas", (dossier) => { const filled = fillFile(row, fills, dossier); added = filled.added; return filled.dossier })
    if (fills.includes("hired")) await recordAttendanceInitialHire(tx, actor, agentId, row.startedOn!, company.timezone)
    const pay = fills.includes("pay") ? await writePayOfEmas(tx, { organizationId, agentId, cents: row.payCents!, from: earlier(row.startedOn ?? row.signedOn ?? company.today, company.today), createdBy: userId, now, today: company.today }) : null
    return { added, pay }
  }, { timeout: 15_000 }) as { added: Partial<Record<FileField, string>>; pay: { id: string } | null }
  if (Object.keys(done.added).length) log.undo.push({ t: "file", agentId, fields: done.added })
  if (done.pay) log.undo.push({ t: "pay", agentId, changeId: done.pay.id, before: null })
}

async function writeNew(actor: AttendanceReviewer, checkId: string, company: Company, row: EmasRow, item: EmasApplyItem, log: Log, now: Date): Promise<void> {
  const phone = item.phone?.trim() ? importPhone(item.phone, company.timezone) : null, name = emasCardName(row.name)
  if (item.phone?.trim() && !phone) refuse("MTM_ATTENDANCE_EMPLOYEE_PHONE_INVALID", 400)
  const hireDate = row.startedOn && row.startedOn <= company.today ? row.startedOn : undefined
  const created = await createAttendanceEmployee(actor, { name, ...(phone ? { phone } : {}), ...(row.position ? { position: row.position } : {}), ...(row.unit ? { newDepartmentName: row.unit } : {}), ...(hireDate ? { hireDate } : {}) }, { withoutPhone: !phone })
  log.written.push({ kind: "new", agentId: created.agentId, name, value: null, was: null, from: null })
  const fills: EmasFill[] = ["fin", "legalName", "birthDate", "ssn", "docNumber", "contractNumber", "signedOn", ...(row.endsOn !== undefined ? ["term" as const] : []), "regime", "workplace", ...(company.seesPay && row.payCents ? ["pay" as const] : [])]
  // Added a moment ago: what fills the card is not taken back one by one.
  await writeFills(actor, company, { ...row, birthDate: row.birthDate && row.birthDate <= company.today ? row.birthDate : null }, created.agentId, fills, { ...log, undo: [] }, now)
  if (row.leaveDays && row.leaveDays !== company.norm) await setLeave(actor, checkId, created.agentId, 0, leaveParts(row), now)
}

async function writeKnown(actor: AttendanceReviewer, checkId: string, company: Company, one: EmasCase, row: EmasRow | undefined, item: EmasApplyItem, log: Log, now: Date): Promise<void> {
  const agentId = one.agentId!, { organizationId, userId } = actor
  if (row && one.fills.length) {
    await writeFills(actor, company, row, agentId, one.fills, log, now)
    const card = { ...(one.fills.includes("position") ? { position: row.position } : {}), ...(one.fills.includes("unit") ? { newDepartmentName: row.unit! } : {}) }
    if (Object.keys(card).length) await setPosition(actor, agentId, card)
    if (one.fills.includes("position")) log.undo.push({ t: "position", agentId, from: null, to: row.position! })
    log.written.push({ kind: "fill", agentId, name: one.name, value: one.fills.length, was: null, from: null })
  }
  for (const question of one.questions) {
    const answer = item.answers?.[question.kind]
    if (!answer || question.kind === "who") continue
    const where = emasOutcome(question.kind, answer), ours = "ours" in question ? question.ours : null, emas = "emas" in question ? question.emas : null
    if (where !== "written") { log.todo.push({ where, kind: question.kind, agentId, name: one.name, value: where === "emas" ? ours : emas }); continue }
    if (answer === "outside") { log.outside.push(agentId); log.written.push({ kind: question.kind, agentId, name: one.name, value: null, was: null, from: null }); continue }
    let from: string | null = null
    if (question.kind === "pay") {
      from = item.payFrom && /^\d{4}-\d{2}-\d{2}$/.test(item.payFrom) && !Number.isNaN(Date.parse(`${item.payFrom}T00:00:00Z`)) && item.payFrom <= company.today ? item.payFrom : refuse("MTM_ATTENDANCE_EMAS_PAY_DAY", 400) as never
      const pay = await prisma.$transaction(async (tx: Tx) => { await attendanceEmployeeManager(tx, actor); return writePayOfEmas(tx, { organizationId, agentId, cents: question.emas, from: from!, createdBy: userId, now, today: company.today }) }, { timeout: 15_000 }) as Awaited<ReturnType<typeof writePayOfEmas>>
      if (pay) log.undo.push({ t: "pay", agentId, changeId: pay.id, before: pay.before })
    } else if (question.kind === "position") {
      await setPosition(actor, agentId, { position: question.emas })
      log.undo.push({ t: "position", agentId, from: question.ours, to: question.emas })
    } else if (question.kind === "leave") {
      const held = company.leave.get(agentId)!, version = await setLeave(actor, checkId, agentId, held.version, leaveParts(row!), now)
      log.undo.push({ t: "leave", agentId, version, baseDays: held.baseDays, extraDays: held.extraDays })
    }
    log.written.push({ kind: question.kind, agentId, name: one.name, value: emas, was: ours, from })
  }
}

/** Writes what HR settled, a part at a time; `checkId` is the screen's, one for all the parts of one press. */
export async function applyEmasCheck(actor: AttendanceReviewer, bytes: Buffer, input: { checkId: string; links: EmasLinks; items: readonly EmasApplyItem[] }, now = new Date()): Promise<EmasApplyResult[]> {
  if (!input.items.length || input.items.length > EMAS_CHUNK) refuse("MTM_ATTENDANCE_IMPORT_INVALID", 400)
  const held = await prisma.mtmEmasCheck.findFirst({ where: { organizationId: actor.organizationId, id: input.checkId }, select: { undoneAt: true, createdBy: true } })
  if (held && (held.undoneAt || held.createdBy !== actor.userId)) refuse("MTM_ATTENDANCE_EMAS_CLOSED")
  const { company, rows, cases } = await planFile(actor, bytes, input.links, now), byId = new Map(cases.map((one) => [one.id, one])), results: EmasApplyResult[] = []
  const log: Log = { written: [], todo: [], undo: [], outside: [] }
  for (const item of input.items) {
    const one = byId.get(item.id)
    if (!one || one.key !== item.key) { results.push({ id: item.id, outcome: "CHANGED" }); continue }
    try {
      const row = one.row === null ? undefined : rows.get(one.row)
      if (one.group === "new") await writeNew(actor, input.checkId, company, row!, item, log, now)
      else if (one.agentId) await writeKnown(actor, input.checkId, company, one, row, item, log, now)
      results.push({ id: item.id, outcome: "WRITTEN" })
    } catch (error) { results.push({ id: item.id, outcome: "FAILED", code: codeOf(error) }) }
  }
  const { outside, ...more } = log
  if (more.written.length || more.todo.length || more.undo.length) await keep(actor, input.checkId, more, outside, now)
  return results
}

// ── Afterwards ───────────────────────────────────────────────────────────────────────────────────────────────

export interface EmasLastCheck { id: string; at: string; by: string | null; written: EmasWritten[]; todo: EmasTodo[]; undone: boolean; undoUntil: string | null }

/** The latest check, or the one named: what was written and what is left to do by hand. */
export async function readEmasCheck(actor: AttendanceReviewer, id?: string, now = new Date()): Promise<EmasLastCheck | null> {
  const { organizationId } = actor
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), { seesPay } = await payAccess(tx, organizationId, access)
    const row = await tx.mtmEmasCheck.findFirst({ where: { organizationId, ...(id ? { id } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })
    if (!row) return null
    const details = open(organizationId, row.details), user = await tx.user.findFirst({ where: { organizationId, id: row.createdBy }, select: { name: true } })
    const visible = <R extends { kind: string }>(list: R[]) => list.filter((one) => seesPay || one.kind !== "pay")
    const until = new Date(row.updatedAt.getTime() + EMAS_UNDO_MINUTES * 60_000), mayUndo = !row.undoneAt && details.undo.length > 0 && until > now && (row.createdBy === actor.userId || access.isAdmin)
    return { id: row.id, at: row.createdAt.toISOString(), by: user?.name ?? null, written: visible(details.written), todo: visible(details.todo), undone: row.undoneAt !== null, undoUntil: mayUndo ? until.toISOString() : null }
  })
}

/** «Geri qaytar»: the cards as they stood. What was changed again since is left as it is and counted. */
export async function undoEmasCheck(actor: AttendanceReviewer, id: string, now = new Date()): Promise<{ restored: number; kept: number }> {
  const { organizationId, userId } = actor
  const { details, today } = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    await lockCheck(tx, organizationId, id)
    const row = await tx.mtmEmasCheck.findFirst({ where: { organizationId, id } })
    if (!row) return refuse("MTM_ATTENDANCE_EMAS_NOT_FOUND", 404)
    if (row.createdBy !== userId && !access.isAdmin) refuse("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
    if (row.undoneAt || now.getTime() > row.updatedAt.getTime() + EMAS_UNDO_MINUTES * 60_000) refuse("MTM_ATTENDANCE_EMAS_UNDO_LATE")
    await tx.mtmEmasCheck.updateMany({ where: { organizationId, id, undoneAt: null }, data: { undoneAt: now } })
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: userId, entity: "mtm_emas_check", entityId: id, action: "MTM_ATTENDANCE_EMAS_UNDONE", metadataKind: "mtm_attendance_emas", newData: {} } })
    return { details: open(organizationId, row.details), today: currentDateKey(now, access.timezone) }
  }) as { details: Details; today: string }
  let restored = 0, kept = 0
  for (const one of [...details.undo].reverse()) {
    let back = false
    try {
      if (one.t === "pay") back = await prisma.$transaction((tx: Tx) => undoPayOfEmas(tx, { organizationId, agentId: one.agentId, changeId: one.changeId, before: one.before, by: userId, now, today }), { timeout: 15_000 }) as boolean
      else if (one.t === "position") {
        const card = await prisma.mtmAgent.findFirst({ where: { organizationId, id: one.agentId }, select: { position: true } })
        if (card?.position === one.to) { await setPosition(actor, one.agentId, { position: one.from }); back = true }
      } else if (one.t === "leave") { await setLeave(actor, `${id}:undo`, one.agentId, one.version, { baseDays: one.baseDays, extraDays: one.extraDays }, now); back = true }
      else back = await prisma.$transaction((tx: Tx) => changeEmployeeDossier(tx, organizationId, one.agentId, userId, "emas", (dossier) => {
        const clear = <O extends object>(part: O): O => Object.fromEntries(Object.entries(part).map(([key, value]) => [key, value !== null && one.fields[key as FileField] === String(value) ? null : value])) as O
        return { ...dossier, person: clear(dossier.person), contract: clear(dossier.contract) }
      }), { timeout: 15_000 }) as boolean
    } catch { back = false }
    if (back) restored += 1; else kept += 1
  }
  return { restored, kept }
}
