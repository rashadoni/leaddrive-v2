/**
 * Where an employee's personal file lives (src/lib/mtm/employee-dossier.ts): one row per card in
 * `mtm_employee_dossiers`, the whole file one JSON sealed with the organization's key and bound to that
 * column, and a blind index of the FİN — the only way a FİN is ever looked for.
 *
 * Who: an administrator or HR (`attendanceEmployeeManager`), the same people who open the card. HR read
 * their own file and do not change it — an administrator does, as with their own leave and employment dates.
 * A save names the version it was read at and replaces only that one: two people editing the same file do
 * not silently overwrite each other. The journal says which sections changed and who looked at the whole
 * numbers; it never holds a value.
 *
 * Called inside the tenant's context (withMtmAttendanceAuth): the table is under FORCE RLS, and the
 * organization's data key is loaded on entering it.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { blindIndexForTenant, decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { birthdayOf } from "@/lib/mtm/announcements"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import {
  DOSSIER_SECRETS, changedSections, dossierParseProblem, dossierProblem, dossierSecrets, dossierToKeep, dossierView, emptyDossier,
  employeeDossierInput, readEmployeeDossier, type DossierProblem, type DossierSecrets, type EmployeeDossier, type EmployeeDossierView,
} from "@/lib/mtm/employee-dossier"

export const EMPLOYEE_DOSSIER_TABLE = "mtm_employee_dossiers"
export const EMPLOYEE_DOSSIER_COLUMN = "dossier"
const AUDIT_KIND = "mtm_attendance_dossier"

/** A file the form may not keep as sent; `problem.field` is the field to show it at. */
export class EmployeeDossierProblemError extends AttendanceRequestError {
  constructor(public readonly problem: DossierProblem) { super("MTM_ATTENDANCE_DOSSIER_INVALID", 400) }
}

const seal = (orgId: string, dossier: EmployeeDossier) => encryptForTenantBound(orgId, EMPLOYEE_DOSSIER_TABLE, EMPLOYEE_DOSSIER_COLUMN, JSON.stringify(dossier))
/** A row that does not open under this organization's key is refused, never read as an empty file a save would then replace. */
function open(orgId: string, sealed: string): EmployeeDossier {
  try {
    return readEmployeeDossier(JSON.parse(decryptForTenantBound(orgId, EMPLOYEE_DOSSIER_TABLE, EMPLOYEE_DOSSIER_COLUMN, sealed)))
  } catch {
    throw new AttendanceRequestError("MTM_ATTENDANCE_DOSSIER_UNREADABLE", 409)
  }
}
const finIndex = (orgId: string, fin: string | null) => (fin ? blindIndexForTenant(orgId, fin) : null)

type Kept = { dossier: EmployeeDossier; version: number; updatedAt: Date | null }
async function keptFile(tx: Prisma.TransactionClient, organizationId: string, agentId: string): Promise<Kept> {
  const row = await tx.mtmEmployeeDossier.findUnique({ where: { organizationId_agentId: { organizationId, agentId } }, select: { dossier: true, version: true, updatedAt: true } })
  return row ? { dossier: open(organizationId, row.dossier), version: row.version, updatedAt: row.updatedAt } : { dossier: emptyDossier(), version: 0, updatedAt: null }
}
/** The file as kept, for a paper the module fills in from it (a hire order); an empty one when there is none. */
export async function readEmployeeDossierFile(tx: Prisma.TransactionClient, organizationId: string, agentId: string): Promise<EmployeeDossier> {
  return (await keptFile(tx, organizationId, agentId)).dossier
}

/**
 * Files kept before «Ad günləri» carry no birthday beside them: each is opened once, its day and month put beside it
 * and the row marked read. A file that does not open stays unread and is tried again next time — HR's to fix.
 */
export async function readBirthdaysOfOldFiles(tx: Prisma.TransactionClient, organizationId: string, limit = 500): Promise<number> {
  const rows = await tx.mtmEmployeeDossier.findMany({ where: { organizationId, birthdayRead: false }, select: { id: true, dossier: true, version: true }, take: limit })
  let read = 0
  for (const row of rows) {
    let birthday: string | null
    try { birthday = birthdayOf(open(organizationId, row.dossier).person.birthDate) } catch { continue }
    // Only the version it was opened at: a save in between already wrote its own. Raw, so the file's «saved at»
    // (`updatedAt`) stays the time HR saved it.
    read += await tx.$executeRaw`UPDATE "mtm_employee_dossiers" SET "birthday" = ${birthday}, "birthdayRead" = true
      WHERE "id" = ${row.id} AND "organizationId" = ${organizationId} AND "version" = ${row.version} AND NOT "birthdayRead"`
  }
  return read
}

/**
 * The person's own file, as «Kabinetim» shows it to them (src/lib/mtm/kabinet): the card's view without the three
 * secrets, never editable — what is wrong in it the person tells HR, who changes it.
 */
export async function readOwnDossierView(tx: Prisma.TransactionClient, organizationId: string, agentId: string, today: string): Promise<EmployeeDossierView> {
  const kept = await keptFile(tx, organizationId, agentId)
  return dossierView(kept.dossier, { version: kept.version, updatedAt: kept.updatedAt, editable: false }, today)
}

/** The card this file belongs to: one Personnel lists, of this organization. */
async function cardOf(tx: Prisma.TransactionClient, organizationId: string, agentId: string) {
  const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true, userId: true } })
  if (!card) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
  return card
}

/** The file as the card shows it: without the three secrets, with their masks and what is still missing. */
/** Whether the person is asked about their file already, for the card's «Özündən soruş». */
async function askedOf(tx: Prisma.TransactionClient, organizationId: string, agentId: string): Promise<EmployeeDossierView["fileRequest"]> {
  const row = await tx.mtmFileRequest.findFirst({ where: { organizationId, agentId, closedAt: null }, select: { id: true, submittedAt: true, answered: true, questions: true } })
  return row ? { id: row.id, sent: row.submittedAt !== null, answered: row.answered, total: row.questions.length } : null
}
export async function readEmployeeDossierView(actor: AttendanceReviewer, agentId: string, now = new Date()): Promise<EmployeeDossierView> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const access = await attendanceEmployeeManager(tx, actor), organizationId = actor.organizationId
    const card = await cardOf(tx, organizationId, agentId)
    const kept = await keptFile(tx, organizationId, agentId)
    return { ...dossierView(kept.dossier, { version: kept.version, updatedAt: kept.updatedAt, editable: access.isAdmin || card.userId !== actor.userId }, currentDateKey(now, access.timezone)), fileRequest: await askedOf(tx, organizationId, agentId) }
  })
}

/** Keep the file the form sent in place of the version it was read at. */
export async function saveEmployeeDossier(actor: AttendanceReviewer, agentId: string, raw: unknown, now = new Date()): Promise<EmployeeDossierView> {
  const parsed = employeeDossierInput.safeParse(raw)
  if (!parsed.success) throw new EmployeeDossierProblemError(dossierParseProblem(parsed.error))
  const input = parsed.data, organizationId = actor.organizationId
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
      const card = await cardOf(tx, organizationId, agentId)
      if (!access.isAdmin && card.userId === actor.userId) throw new AttendanceRequestError("MTM_ATTENDANCE_DOSSIER_OWN", 403)
      const problem = dossierProblem(input, today)
      if (problem) throw new EmployeeDossierProblemError(problem)
      const kept = await keptFile(tx, organizationId, agentId)
      if (kept.version !== input.expectedVersion) throw new AttendanceRequestError("MTM_ATTENDANCE_DOSSIER_STALE", 409)
      const dossier = dossierToKeep(input, kept.dossier)
      const data = { dossier: seal(organizationId, dossier), finBlindIndex: finIndex(organizationId, dossier.person.fin), updatedBy: actor.userId,
        // «Ad günləri» reads the day and the month beside the file, never the file (src/lib/mtm/announcements.ts).
        birthday: birthdayOf(dossier.person.birthDate), birthdayRead: true }
      let version = 1, updatedAt: Date
      if (kept.version === 0) {
        // Two first saves at once: the unique index lets one in, the other is told the file changed (below).
        updatedAt = (await tx.mtmEmployeeDossier.create({ data: { organizationId, agentId, ...data }, select: { updatedAt: true } })).updatedAt
      } else {
        version = kept.version + 1
        const replaced = await tx.mtmEmployeeDossier.updateMany({ where: { organizationId, agentId, version: kept.version }, data: { ...data, version } })
        if (replaced.count !== 1) throw new AttendanceRequestError("MTM_ATTENDANCE_DOSSIER_STALE", 409)
        updatedAt = (await tx.mtmEmployeeDossier.findUniqueOrThrow({ where: { organizationId_agentId: { organizationId, agentId } }, select: { updatedAt: true } })).updatedAt
      }
      const before = dossierSecrets(kept.dossier), after = dossierSecrets(dossier)
      await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "mtm_employee_dossier", entityId: agentId,
        action: "MTM_ATTENDANCE_DOSSIER_SAVED", metadataKind: AUDIT_KIND,
        newData: { version, sections: changedSections(kept.dossier, dossier), secrets: DOSSIER_SECRETS.filter((key) => before[key] !== after[key]) } } })
      return { ...dossierView(dossier, { version, updatedAt, editable: true }, today), fileRequest: await askedOf(tx, organizationId, agentId) }
    }, { timeout: 15_000 })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AttendanceRequestError("MTM_ATTENDANCE_DOSSIER_STALE", 409)
    throw error
  }
}

/**
 * A change that did not come from the card's form: a labour contract both have signed, the answers of a questionnaire HR let
 * in, or the contract as ƏMAS keeps it (emas-check-store.ts). The rest of the file stays as it was; the journal names the sections and where they came from (`from`). In the caller's
 * transaction. True — something changed.
 */
export async function changeEmployeeDossier(tx: Prisma.TransactionClient, organizationId: string, agentId: string, by: string | null, from: "signed_contract" | "questionnaire" | "emas", change: (dossier: EmployeeDossier) => EmployeeDossier): Promise<boolean> {
  const kept = await keptFile(tx, organizationId, agentId), dossier = change(kept.dossier), sections = changedSections(kept.dossier, dossier)
  if (!sections.length) return false
  const data = { dossier: seal(organizationId, dossier), finBlindIndex: finIndex(organizationId, dossier.person.fin), updatedBy: by, birthday: birthdayOf(dossier.person.birthDate), birthdayRead: true }
  if (kept.version === 0) await tx.mtmEmployeeDossier.create({ data: { organizationId, agentId, ...data } })
  else if ((await tx.mtmEmployeeDossier.updateMany({ where: { organizationId, agentId, version: kept.version }, data: { ...data, version: kept.version + 1 } })).count !== 1) throw new AttendanceRequestError("MTM_ATTENDANCE_DOSSIER_STALE", 409)
  const before = dossierSecrets(kept.dossier), after = dossierSecrets(dossier)
  await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: by, agentId, entity: "mtm_employee_dossier", entityId: agentId,
    action: "MTM_ATTENDANCE_DOSSIER_SAVED", metadataKind: AUDIT_KIND, newData: { version: kept.version + 1, sections, secrets: DOSSIER_SECRETS.filter((key) => before[key] !== after[key]), from } } })
  return true
}
/** A labour contract both have signed (labour-contract-store.ts): its number, date, term and trial go to the file. */
export async function fileSignedContract(tx: Prisma.TransactionClient, organizationId: string, agentId: string, signed: Pick<EmployeeDossier["contract"], "number" | "signedOn" | "term" | "endsOn" | "probationMonths">, by: string | null): Promise<void> {
  await changeEmployeeDossier(tx, organizationId, agentId, by, "signed_contract", (dossier) => ({ ...dossier, contract: { ...dossier.contract, ...signed } }))
}

/** The files of many people at once, for what is counted from them (personnel-deadlines-store.ts). One that does not open is left out. */
export async function readEmployeeDossierFiles(tx: Prisma.TransactionClient, organizationId: string, agentIds: readonly string[]): Promise<Map<string, EmployeeDossier>> {
  const files = new Map<string, EmployeeDossier>()
  if (!agentIds.length) return files
  for (const row of await tx.mtmEmployeeDossier.findMany({ where: { organizationId, agentId: { in: [...agentIds] } }, select: { agentId: true, dossier: true } })) {
    try { files.set(row.agentId, open(organizationId, row.dossier)) } catch { /* HR's to fix on the card, which says so */ }
  }
  return files
}

/** The three whole numbers, for the person who pressed «show» — and a line in the journal that they did. */
export async function revealEmployeeDossierSecrets(actor: AttendanceReviewer, agentId: string): Promise<DossierSecrets> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await attendanceEmployeeManager(tx, actor)
    const organizationId = actor.organizationId
    await cardOf(tx, organizationId, agentId)
    const secrets = dossierSecrets((await keptFile(tx, organizationId, agentId)).dossier)
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "mtm_employee_dossier", entityId: agentId,
      action: "MTM_ATTENDANCE_DOSSIER_REVEALED", metadataKind: AUDIT_KIND, newData: { secrets: DOSSIER_SECRETS.filter((key) => secrets[key]) } } })
    return secrets
  })
}

/** The cards of this organization whose file has exactly this FİN. A part of a FİN finds nobody. */
export async function agentIdsWithFin(organizationId: string, fin: string, client: Pick<typeof prisma, "mtmEmployeeDossier"> = prisma): Promise<string[]> {
  const index = /^[A-Z0-9]{7}$/.test(fin) ? finIndex(organizationId, fin) : null
  if (!index) return []
  const rows: Array<{ agentId: string }> = await client.mtmEmployeeDossier.findMany({ where: { organizationId, finBlindIndex: index }, select: { agentId: true } })
  return rows.map((row) => row.agentId)
}
