/**
 * Where a person's leaving lives (rules: src/lib/mtm/employment-exits.ts): the order with its number, signed by the company
 * and shown to the employee through «İmzalar» or on paper; the facts for the accountant and, once they are counted
 * (final-settlement-store.ts), the sums; the handover list.
 *
 * The day after the last working one the card and the sign-in close (`closeWhoLeft`): the end of the employment is written
 * to the same append-only history the card's own form writes, in the name of whoever wrote the order. Signed or not — a
 * signature that is late does not keep an entrance open. It is looked at whenever the card's section is read and every ten
 * minutes by the tick (`runEmploymentExits`). Before that day an order may be cancelled; after it the way back is a return
 * to work in the employment history.
 *
 * A person who signs in to the CRM itself (a sales manager, an administrator) leaves the same way, but that account is
 * closed in Settings → Users, where it has rules of its own: the screen says so.
 *
 * Who: an administrator or HR; not HR on their own card. Salaries stand on the accountant's sheet only for who may see them.
 * Called inside the tenant's context: the table is under FORCE RLS.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { isValidTimezone } from "@/lib/timezone"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestDetailsSchema, AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager, closeAttendanceEmployment, readAttendanceEmploymentState } from "@/lib/mtm/attendance-employee-store"
import { isOfficeLogin } from "@/lib/mtm/attendance-manager"
import { readAttendanceProjectionInTransaction } from "@/lib/mtm/attendance-report-store"
import { summarizeMtmAttendanceRows } from "@/lib/mtm/attendance-report"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import { companyFacts } from "@/lib/mtm/leave-orders"
import { leaveSpanTone, readLeaveFacts } from "@/lib/mtm/leave-store"
import { leaveBalance, leaveDueOf, leaveYearsLeft } from "@/lib/mtm/leave-year"
import { readEmployeeDossierFile } from "@/lib/mtm/employee-dossier-store"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { EMPLOYEE_DOCUMENT_DEFAULT_DAYS } from "@/lib/mtm/employee-documents"
import { auditEmployeeDocument, isOwnEmployeeCard, readSigningSide, recallEmployeeDocument, sendPreparedPaper, type SendEmployeeDocumentDeps } from "@/lib/mtm/employee-documents-store"
import { heldProperty } from "@/lib/mtm/employee-property-store"
import { propertyLine } from "@/lib/mtm/employee-property"
import { payHistoryOf } from "@/lib/mtm/employment-changes-store"
import { payAccess } from "@/lib/mtm/positions-store"
import { paperPlaces } from "@/lib/mtm/position-paper-pdf"
import { drawExitOrder, drawHandover, drawSettlement } from "@/lib/mtm/exit-paper-pdf"
import {
  EXIT_LIST_DEFAULT, EXIT_LIST_MAX, exitDocumentTitle, exitOrderText, exitState, handoverText, isExitDay, nextExitNumber, paySpans, readExitDetails, readExitInput, readExitItems, readExitList, settlementText,
  type ExitAbsence, type ExitDetails, type ExitInput, type ExitItem, type ExitPaperFacts, type ExitReason, type ExitState, type SettlementFacts,
} from "@/lib/mtm/employment-exits"
import { readSettlementSaved, settlementPaper, type SettlementSaved } from "@/lib/mtm/final-settlement"
import type { Pay } from "@/lib/mtm/positions"
import { ensureSignedFile } from "@/lib/sign-docs/files"
import { OPEN_ENVELOPE_STATUSES } from "@/lib/sign-docs/envelope"
import { documentStatus, type SignDocumentStatus } from "@/lib/sign-docs/view"

type Tx = Prisma.TransactionClient
export const EMPLOYMENT_EXITS_TABLE = "mtm_employment_exits"
/** The company's own handover list: the one the last order was written with. */
export const EXIT_LIST_SETTING = "personnelExitList"
const AUDIT_KIND = "mtm_attendance_exits"
const SICK_KINDS = new Set(["SICK_LEAVE", "UNPAID_SICK"])
export const EXIT_CANCEL_REASON_MAX = 300

const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }
const invalid = (what: string, status = 400) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_EXIT_INVALID", what, status)
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)

const seal = (organizationId: string, details: ExitDetails) => encryptForTenantBound(organizationId, EMPLOYMENT_EXITS_TABLE, "details", JSON.stringify(details))
function open(organizationId: string, sealed: string): ExitDetails {
  let details: ExitDetails | null = null
  try { details = readExitDetails(JSON.parse(decryptForTenantBound(organizationId, EMPLOYMENT_EXITS_TABLE, "details", sealed))) } catch { details = null }
  return details ?? refuse("MTM_ATTENDANCE_EXIT_UNREADABLE")
}

export const sealSettlement = (organizationId: string, saved: SettlementSaved) => encryptForTenantBound(organizationId, EMPLOYMENT_EXITS_TABLE, "settlement", JSON.stringify(saved))
/** The saved sums; null — none are. A row that does not open is refused, never read as «not counted». */
export function openSettlement(organizationId: string, sealed: string | null): SettlementSaved | null {
  if (!sealed) return null
  let saved: SettlementSaved | null = null
  try { saved = readSettlementSaved(JSON.parse(decryptForTenantBound(organizationId, EMPLOYMENT_EXITS_TABLE, "settlement", sealed))) } catch { saved = null }
  return saved ?? refuse("MTM_ATTENDANCE_EXIT_UNREADABLE")
}

const EXIT_SELECT = {
  id: true, agentId: true, reason: true, lastDay: true, noticeOn: true, issuedOn: true, orderNumber: true, details: true, handover: true, paperSignedOn: true, signedAt: true, appliedAt: true, cancelledAt: true, cancelReason: true, settlement: true, settledBy: true, settledAt: true, createdBy: true, createdAt: true,
  signDocuments: { orderBy: [{ createdAt: "desc" }], take: 5, select: { signDocumentId: true, signDocument: { select: { envelopes: { orderBy: [{ createdAt: "desc" }], take: 1,
    select: { id: true, status: true, sentAt: true, expiresAt: true, completedAt: true, signers: { where: { role: "signer" }, orderBy: { order: "asc" }, select: { fullName: true, status: true } } } } } } } },
} satisfies Prisma.MtmEmploymentExitSelect
type ExitRecord = Prisma.MtmEmploymentExitGetPayload<{ select: typeof EXIT_SELECT }>
const readExits = async (tx: Tx, organizationId: string, agentId: string) =>
  await tx.mtmEmploymentExit.findMany({ where: { organizationId, agentId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20, select: EXIT_SELECT }) as ExitRecord[]
const stateOf = (row: Pick<ExitRecord, "appliedAt" | "cancelledAt">): ExitState => exitState({ applied: row.appliedAt !== null, cancelled: row.cancelledAt !== null })
const signedCopy = (row: ExitRecord) => row.signDocuments.find((link) => link.signDocument.envelopes.some((envelope) => envelope.status === "completed")) ?? null
const completedAt = (row: ExitRecord) => row.signDocuments.flatMap((link) => link.signDocument.envelopes).find((envelope) => envelope.status === "completed")?.completedAt ?? null
const liveDocument = (row: ExitRecord, now: Date) => row.signDocuments.find((link) => link.signDocument.envelopes.some((envelope) => (OPEN_ENVELOPE_STATUSES as readonly string[]).includes(envelope.status) && (!envelope.expiresAt || envelope.expiresAt > now))) ?? null
const paperOf = (organizationId: string, row: ExitRecord): ExitPaperFacts => ({ reason: row.reason as ExitReason, lastDay: dayOf(row.lastDay), noticeOn: row.noticeOn ? dayOf(row.noticeOn) : null, number: row.orderNumber, issuedOn: dayOf(row.issuedOn), details: open(organizationId, row.details) })

/** The journal says who left, when and by which order; why and the words of the order stay in the sealed row. */
export const auditExit = (tx: Tx, organizationId: string, actorUserId: string | null, agentId: string, action: string, exitId: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId, actorUserId, agentId, entity: "mtm_employment_exit", entityId: exitId, action, metadataKind: AUDIT_KIND, newData } })

// ── The day after the last one ───────────────────────────────────────────────────────────────────────────────

type Closed = { userId: string; name: string; actorUserId: string }
/** Mark what was signed by the code, and close the cards of who does not work any more. `early` — the last day is today and HR close it now. */
async function closeWhoLeft(tx: Tx, organizationId: string, timezone: string, today: string, now: Date, only: { agentId?: string; early?: string } = {}): Promise<{ applied: number; closed: Closed[] }> {
  const waiting = await tx.mtmEmploymentExit.findMany({ where: { organizationId, ...(only.agentId ? { agentId: only.agentId } : {}), cancelledAt: null, OR: [{ appliedAt: null }, { signedAt: null }] }, orderBy: [{ lastDay: "asc" }, { createdAt: "asc" }], take: 500, select: EXIT_SELECT }) as ExitRecord[]
  let applied = 0
  const closed: Closed[] = []
  for (const row of waiting) {
    const lastDay = dayOf(row.lastDay), signs = !row.signedAt && signedCopy(row) !== null, leaves = !row.appliedAt && (lastDay < today || (only.early === row.id && lastDay === today))
    if (!signs && !leaves) continue
    // The person's history first, then the card, then the row: the order every writer of an employment takes them in.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workforce-employment:${organizationId}:${row.agentId}`}))`
    await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${row.agentId} FOR UPDATE`
    const [still] = await tx.$queryRaw<Array<{ signedAt: Date | null; appliedAt: Date | null }>>`SELECT "signedAt", "appliedAt" FROM mtm_employment_exits WHERE "organizationId" = ${organizationId} AND id = ${row.id} AND "cancelledAt" IS NULL FOR UPDATE`
    if (!still) continue
    if (signs && !still.signedAt) {
      await tx.mtmEmploymentExit.update({ where: { id: row.id }, data: { signedAt: completedAt(row) ?? now } })
      await auditExit(tx, organizationId, null, row.agentId, "MTM_ATTENDANCE_EXIT_SIGNED", row.id, { orderNumber: row.orderNumber, how: "code" })
    }
    if (!leaves || still.appliedAt) continue
    const left = await closeAttendanceEmployment(tx, { organizationId, userId: row.createdBy }, row.agentId, lastDay, timezone, `№ ${row.orderNumber}`)
    await tx.mtmEmploymentExit.update({ where: { id: row.id }, data: { appliedAt: now } })
    await auditExit(tx, organizationId, null, row.agentId, "MTM_ATTENDANCE_EXIT_APPLIED", row.id, { orderNumber: row.orderNumber, lastDay })
    applied += 1
    if (left.closedUserId) closed.push({ userId: left.closedUserId, name: left.name, actorUserId: row.createdBy })
  }
  return { applied, closed }
}
const tellUsersJournal = async (organizationId: string, closed: readonly Closed[]) => {
  for (const one of closed) await logAudit(organizationId, "user_updated", "user", one.userId, one.name, { userId: one.actorUserId, oldValue: { isActive: true }, newValue: { isActive: false, source: "personnel", mode: "EXIT" } })
}

/** The tick: every organization with somebody whose last day may be over, or an order signed by both. */
export async function runEmploymentExits(now = new Date()): Promise<{ organizations: number; applied: number }> {
  // The day after today in UTC covers every time zone; each organization then reads its own day.
  const ahead = new Date(now.getTime() + 86_400_000)
  const rows = await prisma.mtmEmploymentExit.findMany({
    where: { cancelledAt: null, OR: [{ appliedAt: null, lastDay: { lte: ahead } }, { signedAt: null, signDocuments: { some: { signDocument: { envelopes: { some: { status: "completed" } } } } } }] },
    distinct: ["organizationId"], select: { organizationId: true }, take: 200,
  }) as Array<{ organizationId: string }>
  let applied = 0
  for (const { organizationId } of rows) {
    try {
      await ensureTenantDataKeys(organizationId)
      applied += await runWithTenant(organizationId, async () => {
        const done = await prisma.$transaction(async (tx: Tx) => {
          const setting = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: "timezone" } }, select: { value: true } })
          const timezone = typeof setting?.value === "string" && isValidTimezone(setting.value) ? setting.value : "Asia/Baku"
          return closeWhoLeft(tx, organizationId, timezone, currentDateKey(now, timezone), now)
        }, { timeout: 20_000 })
        await tellUsersJournal(organizationId, done.closed)
        return done.applied
      })
    } catch (error) {
      console.error("[employment exits] organization skipped:", error instanceof Error ? error.name : typeof error)
    }
  }
  return { organizations: rows.length, applied }
}

// ── What the card shows ──────────────────────────────────────────────────────────────────────────────────────

export interface ExitView {
  id: string
  state: ExitState
  reason: ExitReason
  lastDay: string
  noticeOn: string | null
  number: string
  issuedOn: string
  ground: string
  article: string
  items: ExitItem[]
  signed: "code" | "paper" | null
  signedOn: string | null
  document: { id: string; status: SignDocumentStatus; waitingFor: string | null } | null
  createdBy: string | null
  cancelReason: string | null
  /** The saved calculation: when, and what is paid; the sum only to who sees salaries. */
  settled: { on: string; net: Pay | null } | null
}
export interface ExitPage {
  today: string
  hiredOn: string | null
  /** The card is closed already, by an order or by hand. */
  dismissed: boolean
  leftOn: string | null
  own: boolean
  /** The account of the CRM itself: closed in Settings → Users, not here. */
  crmUser: boolean
  editable: boolean
  /** Whether the reader sees salaries: only they count the final settlement. */
  seesPay: boolean
  position: string | null
  unit: string
  contract: ExitDetails["contract"] & { endsOn: string | null }
  company: ExitDetails["company"]
  /** The order ahead or the one the person left by; cancelled ones come after it. */
  exit: ExitView | null
  cancelled: ExitView[]
  absences: ExitAbsence[]
  /** Unused days of the whole work year, as on «Məzuniyyətlər»; null — not known. */
  leaveLeft: number | null
  items: string[]
  /** What the company gave them and they still have: the first lines of the list, by themselves. */
  property: string[]
  companySigners: Array<{ id: string; name: string }>
  reachable: boolean
  nextNumber: string
}

const CARD_SELECT = { id: true, userId: true, teamId: true, name: true, status: true, phone: true, email: true, position: true, createdAt: true, department: { select: { name: true } }, team: { select: { name: true } } } satisfies Prisma.MtmAgentSelect
type ExitCard = Prisma.MtmAgentGetPayload<{ select: typeof CARD_SELECT }>
export async function exitCard(tx: Tx, organizationId: string, agentId: string): Promise<ExitCard> {
  const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: CARD_SELECT }) as ExitCard | null
  return card ?? refuse("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
}
const unitOf = (card: ExitCard) => [card.department?.name, card.team?.name].filter(Boolean).join(", ")
const contractOf = (tx: Tx, organizationId: string, agentId: string) =>
  readEmployeeDossierFile(tx, organizationId, agentId).then((file) => ({ number: file.contract.number ?? null, signedOn: file.contract.signedOn ?? null, endsOn: file.contract.endsOn ?? null })).catch(() => ({ number: null, signedOn: null, endsOn: null }))
async function companyList(tx: Tx, organizationId: string): Promise<string[]> {
  const kept = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: EXIT_LIST_SETTING } }, select: { value: true } }), read = kept ? readExitList(kept.value) : null
  return read?.ok ? read.items : [...EXIT_LIST_DEFAULT]
}
async function lastNumber(tx: Tx, organizationId: string, year: number): Promise<string | null> {
  return (await tx.mtmEmploymentExit.findFirst({ where: { organizationId, orderYear: year }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { orderNumber: true } }))?.orderNumber ?? null
}
/** Approved absences of whole days that touch the time around the last day. */
async function readAbsences(tx: Tx, organizationId: string, agentId: string, from: string): Promise<ExitAbsence[]> {
  const rows = await tx.mtmHrmRequest.findMany({ where: { organizationId, agentId, status: "APPROVED", endDate: { gte: dateOf(from) } }, orderBy: { startDate: "asc" }, take: 200, select: { startDate: true, endDate: true, attendanceDetails: true } })
  return rows.flatMap((row: { startDate: Date; endDate: Date; attendanceDetails: unknown }): ExitAbsence[] => {
    const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails)
    if (!details.success || details.data.unit !== "DAYS" || details.data.kind === "TIME_CORRECTION") return []
    const tone = leaveSpanTone(details.data.dayKind)
    return tone ? [{ from: dayOf(row.startDate), to: dayOf(row.endDate), tone }] : []
  })
}

export async function readExitPage(actor: AttendanceReviewer, agentId: string, now = new Date()): Promise<ExitPage> {
  const organizationId = actor.organizationId
  const { page, closed } = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
    await exitCard(tx, organizationId, agentId)
    // Whose last day ended at midnight has left on this screen already.
    const settled = await closeWhoLeft(tx, organizationId, access.timezone, today, now, { agentId })
    const card = await exitCard(tx, organizationId, agentId), own = isOwnEmployeeCard(access, card, actor), employment = await readAttendanceEmploymentState(tx, organizationId, agentId, access.timezone)
    const records = await readExits(tx, organizationId, agentId), contract = await contractOf(tx, organizationId, agentId)
    const users = await tx.user.findMany({ where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false, role: { in: ["admin", "manager"] } }, orderBy: { name: "asc" }, take: 100, select: { id: true, name: true, email: true } })
    const writers = await tx.user.findMany({ where: { organizationId, id: { in: [...new Set(records.map((row) => row.createdBy))] } }, select: { id: true, name: true } })
    const names = new Map(writers.map((user) => [user.id, user.name ?? ""])), { seesPay } = await payAccess(tx, organizationId, access)
    const settledOf = (row: ExitRecord): ExitView["settled"] => {
      if (!row.settledAt) return null
      const kept = seesPay ? openSettlement(organizationId, row.settlement) : null
      return { on: currentDateKey(row.settledAt, access.timezone), net: kept?.result.net != null ? { cents: kept.result.net, currency: kept.currency } : null }
    }
    const view = (row: ExitRecord): ExitView => {
      const facts = paperOf(organizationId, row), link = row.signDocuments[0] ?? null, envelope = link?.signDocument.envelopes[0] ?? null, status = link ? documentStatus(envelope, now) : null
      return {
        id: row.id, state: stateOf(row), reason: facts.reason, lastDay: facts.lastDay, noticeOn: facts.noticeOn, number: facts.number, issuedOn: facts.issuedOn, ground: facts.details.ground, article: facts.details.article, items: readExitItems(row.handover),
        signed: row.signedAt ? (row.paperSignedOn ? "paper" : "code") : null, signedOn: row.paperSignedOn ? dayOf(row.paperSignedOn) : row.signedAt ? currentDateKey(row.signedAt, access.timezone) : null,
        document: link && status ? { id: link.signDocumentId, status, waitingFor: status === "waiting" ? envelope?.signers.find((signer) => signer.status !== "signed")?.fullName ?? null : null } : null,
        createdBy: names.get(row.createdBy) || null, cancelReason: row.cancelReason, settled: settledOf(row),
      }
    }
    const working = employment.state === "EMPLOYED" && card.status === "ACTIVE"
    // An order a person left by once says nothing after they came back.
    const current = records.find((row) => stateOf(row) === "ahead") ?? (employment.state === "TERMINATED" ? records.find((row) => stateOf(row) === "left") : undefined)
    // What is due on the last day, not for the whole work year: the same figure the calculation under it starts from.
    const book = employment.hiredOn && current ? await readLeaveFacts(tx, organizationId, [card], access.timezone) : null
    const login = card.userId ? await tx.user.findFirst({ where: { organizationId, id: card.userId }, select: { role: true, isActive: true, anonymizedAt: true, hiddenModules: true, mtmAttendanceAll: true, settingsSections: true } }) : null
    const page: ExitPage = {
      today, hiredOn: employment.hiredOn, dismissed: !working && employment.state !== "NEVER", leftOn: employment.leftOn, own, crmUser: Boolean(login && login.isActive && !login.anonymizedAt && !isOfficeLogin(login)), editable: !own, seesPay,
      position: card.position?.trim() || null, unit: unitOf(card), contract, company: await companyFacts(tx, organizationId),
      exit: current ? view(current) : null, cancelled: records.filter((row) => stateOf(row) === "cancelled").map(view),
      absences: await readAbsences(tx, organizationId, agentId, addDateKeyDays(today, -31)), leaveLeft: book && current ? leaveDueOf(leaveYearsLeft(book.facts.get(agentId)!, dayOf(current.lastDay))) : null,
      items: await companyList(tx, organizationId), property: (await heldProperty(tx, organizationId, agentId)).map(propertyLine), companySigners: users.filter((user) => user.email).map((user) => ({ id: user.id, name: user.name ?? user.email ?? "" })),
      reachable: Boolean(card.phone?.trim() || card.email?.trim()), nextNumber: nextExitNumber(await lastNumber(tx, organizationId, Number(today.slice(0, 4)))),
    }
    return { page, closed: settled.closed }
  }, { timeout: 15_000 }) as { page: ExitPage; closed: Closed[] }
  await tellUsersJournal(organizationId, closed)
  return page
}

// ── Writing it ───────────────────────────────────────────────────────────────────────────────────────────────

interface ReadyExit { input: ExitInput; details: ExitDetails }
const factsFor = ({ input, details }: ReadyExit): ExitPaperFacts => ({ reason: input.reason, lastDay: input.lastDay, noticeOn: input.noticeOn, number: input.number, issuedOn: input.issuedOn, details })

/** Everything the order says, read from the card, the history and the personal file. Nothing is written. */
async function prepareExit(tx: Tx, actor: AttendanceReviewer, agentId: string, raw: unknown, now: Date): Promise<ReadyExit> {
  const organizationId = actor.organizationId, access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
  const card = await exitCard(tx, organizationId, agentId)
  if (isOwnEmployeeCard(access, card, actor)) refuse("MTM_ATTENDANCE_EXIT_OWN", 403)
  const employment = await readAttendanceEmploymentState(tx, organizationId, agentId, access.timezone)
  if (employment.state === "NEVER" || !employment.hiredOn) return refuse("MTM_ATTENDANCE_EMPLOYEE_HIRE_REQUIRED")
  if (employment.state === "TERMINATED") refuse("MTM_ATTENDANCE_EXIT_LEFT")
  if ((await readExits(tx, organizationId, agentId)).some((row) => stateOf(row) === "ahead")) refuse("MTM_ATTENDANCE_EXIT_OPEN")
  const read = readExitInput(raw, today, employment.hiredOn)
  if (!read.ok) throw invalid(read.problem)
  const { number, signedOn } = await contractOf(tx, organizationId, agentId)
  return { input: read.input, details: { employee: card.name.trim(), company: await companyFacts(tx, organizationId), contract: { number, signedOn }, position: card.position?.trim() || null, unit: unitOf(card), hiredOn: employment.hiredOn, ground: read.input.ground, article: read.input.article } }
}
const fileNameOf = (title: string) => `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "document"}.pdf`

/** The order as it would go — nothing is written, the number is checked when it is. */
export async function previewEmploymentExit(actor: AttendanceReviewer, agentId: string, raw: unknown, now = new Date()): Promise<{ bytes: Buffer; fileName: string }> {
  const ready = await prisma.$transaction((tx: Tx) => prepareExit(tx, actor, agentId, raw, now), { timeout: 15_000 }) as ReadyExit
  return { bytes: drawExitOrder(exitOrderText(factsFor(ready))).bytes, fileName: fileNameOf(exitDocumentTitle(ready.input.number, "az")) }
}
function signerOf(raw: unknown): string {
  const id = (raw as { companySignerId?: unknown } | null)?.companySignerId
  if (typeof id !== "string" || !id || id.length > 191) throw invalid("companySignerId:required")
  return id
}

/** The row, with everything the order was drawn from checked again under the person's locks. */
async function insertExit(tx: Tx, actor: AttendanceReviewer, agentId: string, raw: unknown, drawn: ReadyExit, now: Date): Promise<string> {
  const organizationId = actor.organizationId
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workforce-employment:${organizationId}:${agentId}`}))`
  await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
  const ready = await prepareExit(tx, actor, agentId, raw, now)
  if (JSON.stringify(ready.details) !== JSON.stringify(drawn.details)) refuse("MTM_ATTENDANCE_EXIT_STALE")
  const { input, details } = ready, year = Number(input.issuedOn.slice(0, 4))
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-exit-orders:${organizationId}`}, 0))`
  if (await tx.mtmEmploymentExit.findFirst({ where: { organizationId, orderYear: year, orderNumber: input.number }, select: { id: true } })) throw invalid("number:taken", 409)
  const line = (text: string) => ({ id: randomUUID().slice(0, 8), text, doneOn: null, doneBy: null })
  // What was issued to the person stands first and is tied to its row; the company's own list follows.
  const items: ExitItem[] = [...(await heldProperty(tx, organizationId, agentId)).map((one) => ({ ...line(propertyLine(one)), propertyId: one.id })), ...input.items.map(line)]
  const row = await tx.mtmEmploymentExit.create({ data: {
    organizationId, agentId, reason: input.reason, lastDay: dateOf(input.lastDay), noticeOn: input.noticeOn ? dateOf(input.noticeOn) : null, issuedOn: dateOf(input.issuedOn), orderYear: year, orderNumber: input.number, details: seal(organizationId, details),
    handover: items as unknown as Prisma.InputJsonValue, createdBy: actor.userId,
  }, select: { id: true } })
  // The list this company wrote once is the one the next order starts with.
  if (input.items.length && JSON.stringify(input.items) !== JSON.stringify(await companyList(tx, organizationId)))
    await tx.mtmSetting.upsert({ where: { organizationId_key: { organizationId, key: EXIT_LIST_SETTING } }, create: { organizationId, key: EXIT_LIST_SETTING, value: input.items }, update: { value: input.items } })
  await auditExit(tx, organizationId, actor.userId, agentId, "MTM_ATTENDANCE_EXIT_WRITTEN", row.id, { orderNumber: input.number, lastDay: input.lastDay })
  return row.id
}

/** Write the order: sent to sign at once, or to be signed on paper. A last day already over closes the card with it. */
export async function createEmploymentExit(actor: AttendanceReviewer, agentId: string, raw: unknown, deps: SendEmployeeDocumentDeps): Promise<{ id: string; state: ExitState; documentId: string | null; firstSigner: string | null; delivery: { whatsapp: string | null; email: string | null } | null }> {
  const now = deps.now ?? new Date(), paper = (raw as { how?: unknown } | null)?.how === "paper"
  const ready = await prisma.$transaction((tx: Tx) => prepareExit(tx, actor, agentId, raw, now), { timeout: 15_000 }) as ReadyExit
  try {
    let id = ""
    const write = async (tx: Tx) => { id = await insertExit(tx, actor, agentId, raw, ready, now); return id }
    const sent = paper ? null : await send(actor, agentId, factsFor(ready), signerOf(raw), write, { ...deps, now })
    if (paper) await prisma.$transaction(write, { timeout: 15_000 })
    return { id, state: await settleNow(actor, agentId, id, now), documentId: sent?.documentId ?? null, firstSigner: sent?.firstSigner ?? null, delivery: sent?.delivery ?? null }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw String(error.meta?.target ?? "").includes("ahead") ? new AttendanceRequestError("MTM_ATTENDANCE_EXIT_OPEN", 409) : invalid("number:taken", 409)
    throw error
  }
}
async function settleNow(actor: AttendanceReviewer, agentId: string, exitId: string, now: Date, early = false): Promise<ExitState> {
  const organizationId = actor.organizationId
  const done = await prisma.$transaction(async (tx: Tx) => {
    const { timezone } = await attendanceEmployeeManager(tx, actor), settled = await closeWhoLeft(tx, organizationId, timezone, currentDateKey(now, timezone), now, { agentId, ...(early ? { early: exitId } : {}) })
    const row = (await readExits(tx, organizationId, agentId)).find((one) => one.id === exitId)
    return { state: row ? stateOf(row) : "cancelled" as const, closed: settled.closed }
  }, { timeout: 15_000 }) as { state: ExitState; closed: Closed[] }
  await tellUsersJournal(organizationId, done.closed)
  return done.state
}

async function send(actor: AttendanceReviewer, agentId: string, facts: ExitPaperFacts, companySignerId: string, exitId: (tx: Tx) => Promise<string>, deps: SendEmployeeDocumentDeps) {
  const side = await readSigningSide(actor, agentId, companySignerId), drawn = drawExitOrder(exitOrderText(facts)), title = exitDocumentTitle(facts.number, side.locale)
  return sendPreparedPaper(actor, side, {
    bytes: drawn.bytes, places: paperPlaces(drawn.signLines, { company: side.withCompany ? 1 : null, employee: side.withCompany ? 2 : 1 }), title, fileName: fileNameOf(title), source: "exit", message: null, expiresInDays: EMPLOYEE_DOCUMENT_DEFAULT_DAYS,
    journal: { orderNumber: facts.number }, link: async (tx) => ({ exitId: await exitId(tx) }),
  }, deps)
}

// ── What is done with it afterwards ──────────────────────────────────────────────────────────────────────────

export type OwnExit = { row: ExitRecord; facts: ExitPaperFacts; state: ExitState; today: string; timezone: string; access: Awaited<ReturnType<typeof attendanceEmployeeManager>> }
export async function ownExit(tx: Tx, actor: AttendanceReviewer, agentId: string, exitId: string, now: Date, lock: boolean): Promise<OwnExit> {
  const organizationId = actor.organizationId, access = await attendanceEmployeeManager(tx, actor), card = await exitCard(tx, organizationId, agentId)
  if (isOwnEmployeeCard(access, card, actor)) refuse("MTM_ATTENDANCE_EXIT_OWN", 403)
  // The person first, then their leaving, then a thing of theirs: every path takes them in this order (employee-property-store.ts too).
  if (lock) await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
  if (lock) await tx.$queryRaw`SELECT id FROM mtm_employment_exits WHERE "organizationId" = ${organizationId} AND id = ${exitId} FOR UPDATE`
  const row = (await readExits(tx, organizationId, agentId)).find((one) => one.id === exitId)
  if (!row) return refuse("MTM_ATTENDANCE_EXIT_NOT_FOUND", 404)
  return { row, facts: paperOf(organizationId, row), state: stateOf(row), today: currentDateKey(now, access.timezone), timezone: access.timezone, access }
}
const isSigned = (row: ExitRecord) => row.signedAt !== null || signedCopy(row) !== null

/** Send the order nobody has now: it was to be signed on paper, was declined, taken back or ran out. */
export async function resendExitOrder(actor: AttendanceReviewer, agentId: string, exitId: string, raw: unknown, deps: SendEmployeeDocumentDeps) {
  const now = deps.now ?? new Date(), companySignerId = signerOf(raw)
  const check = (exit: OwnExit) => {
    if (exit.state === "cancelled") refuse("MTM_ATTENDANCE_EXIT_CANCELLED")
    if (isSigned(exit.row)) refuse("MTM_ATTENDANCE_EXIT_SIGNED")
    if (liveDocument(exit.row, now)) refuse("MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT")
    return exit
  }
  const { facts } = check(await prisma.$transaction((tx: Tx) => ownExit(tx, actor, agentId, exitId, now, false), { timeout: 15_000 }) as OwnExit)
  return send(actor, agentId, facts, companySignerId, async (tx) => { check(await ownExit(tx, actor, agentId, exitId, now, true)); return exitId }, { ...deps, now })
}
async function takeBackLink(actor: AttendanceReviewer, agentId: string, exitId: string, deps: SendEmployeeDocumentDeps, now: Date) {
  const out = await prisma.$transaction(async (tx: Tx) => liveDocument((await ownExit(tx, actor, agentId, exitId, now, false)).row, now)?.signDocumentId ?? null, { timeout: 15_000 }) as string | null
  if (out) await recallEmployeeDocument(actor, out, { actor: deps.actor, now })
}

/** Both signed it on paper. A link still out is taken back first. */
export async function signExitOnPaper(actor: AttendanceReviewer, agentId: string, exitId: string, raw: unknown, deps: SendEmployeeDocumentDeps): Promise<{ id: string }> {
  const now = deps.now ?? new Date(), signedOn = (raw as { signedOn?: unknown } | null)?.signedOn
  if (!isExitDay(signedOn)) throw invalid("issuedOn:date")
  await takeBackLink(actor, agentId, exitId, deps, now)
  return prisma.$transaction(async (tx: Tx) => {
    const exit = await ownExit(tx, actor, agentId, exitId, now, true)
    if (exit.state === "cancelled") refuse("MTM_ATTENDANCE_EXIT_CANCELLED")
    if (isSigned(exit.row)) refuse("MTM_ATTENDANCE_EXIT_SIGNED")
    if (signedOn > exit.today) throw invalid("issuedOn:range")
    await tx.mtmEmploymentExit.update({ where: { id: exitId }, data: { paperSignedOn: dateOf(signedOn), signedAt: now } })
    await auditExit(tx, actor.organizationId, actor.userId, agentId, "MTM_ATTENDANCE_EXIT_SIGNED", exitId, { orderNumber: exit.row.orderNumber, how: "paper", signedOn })
    return { id: exitId }
  }, { timeout: 15_000 })
}

/** The person stays: before the last day is over the order is cancelled with a reason. */
export async function cancelEmploymentExit(actor: AttendanceReviewer, agentId: string, exitId: string, raw: unknown, deps: SendEmployeeDocumentDeps): Promise<{ id: string }> {
  const now = deps.now ?? new Date(), given = (raw as { reason?: unknown } | null)?.reason, reason = typeof given === "string" ? given.replace(/\s+/g, " ").trim().slice(0, EXIT_CANCEL_REASON_MAX) : ""
  if (!reason) throw invalid("reason:required")
  const allowed = (exit: OwnExit) => {
    if (exit.state === "cancelled") refuse("MTM_ATTENDANCE_EXIT_CANCELLED")
    if (exit.state === "left" || exit.facts.lastDay < exit.today) refuse("MTM_ATTENDANCE_EXIT_LEFT")
    // Signed by both, it is the company's word: only an administrator takes it back.
    if (isSigned(exit.row) && !exit.access.isAdmin) refuse("MTM_ATTENDANCE_EXIT_ADMIN_ONLY", 403)
  }
  allowed(await prisma.$transaction((tx: Tx) => ownExit(tx, actor, agentId, exitId, now, false), { timeout: 15_000 }) as OwnExit)
  await takeBackLink(actor, agentId, exitId, deps, now)
  return prisma.$transaction(async (tx: Tx) => {
    const exit = await ownExit(tx, actor, agentId, exitId, now, true)
    allowed(exit)
    await tx.mtmEmploymentExit.update({ where: { id: exitId }, data: { cancelledAt: now, cancelledBy: actor.userId, cancelReason: reason } })
    await auditExit(tx, actor.organizationId, actor.userId, agentId, "MTM_ATTENDANCE_EXIT_CANCELLED", exitId, { orderNumber: exit.row.orderNumber, wasSigned: isSigned(exit.row) })
    return { id: exitId }
  }, { timeout: 15_000 })
}

/** The last day is today and the person has gone: close the card and the sign-in without waiting for midnight. */
export async function closeExitToday(actor: AttendanceReviewer, agentId: string, exitId: string, deps: Pick<SendEmployeeDocumentDeps, "now">): Promise<{ id: string; state: ExitState }> {
  const now = deps.now ?? new Date()
  const exit = await prisma.$transaction((tx: Tx) => ownExit(tx, actor, agentId, exitId, now, false), { timeout: 15_000 }) as OwnExit
  if (exit.state === "cancelled") refuse("MTM_ATTENDANCE_EXIT_CANCELLED")
  if (exit.facts.lastDay > exit.today) refuse("MTM_ATTENDANCE_EXIT_TOO_EARLY")
  return { id: exitId, state: await settleNow(actor, agentId, exitId, now, true) }
}

/** A line of the handover list: taken over or not yet, added, or removed while nobody has taken it over. */
export async function changeHandover(actor: AttendanceReviewer, agentId: string, exitId: string, raw: unknown, now = new Date()): Promise<{ items: ExitItem[] }> {
  const r = raw && typeof raw === "object" ? (raw as { itemId?: unknown; done?: unknown; add?: unknown; remove?: unknown }) : {}
  return prisma.$transaction(async (tx: Tx) => {
    const exit = await ownExit(tx, actor, agentId, exitId, now, true)
    if (exit.state === "cancelled") refuse("MTM_ATTENDANCE_EXIT_CANCELLED")
    let items = readExitItems(exit.row.handover)
    if (typeof r.add === "string") {
      // Only the new line is judged, and only the company's own lines are counted: two issued things may read the same, and a long name is theirs.
      const added = readExitList([r.add]), text = added.ok ? added.items[0] : null, own = items.filter((one) => !one.propertyId)
      if (!added.ok) throw invalid(added.problem)
      if (!text || items.some((one) => one.text.toLocaleLowerCase("az") === text.toLocaleLowerCase("az"))) throw invalid("items:required")
      if (own.length >= EXIT_LIST_MAX) throw invalid("items:many")
      items = [...items, { id: randomUUID().slice(0, 8), text, doneOn: null, doneBy: null }]
    } else {
      const wanted = typeof r.remove === "string" ? r.remove : r.itemId, item = items.find((one) => one.id === wanted)
      if (!item) return refuse("MTM_ATTENDANCE_EXIT_ITEM_GONE")
      if (typeof r.remove === "string") {
        if (item.doneOn) refuse("MTM_ATTENDANCE_EXIT_ITEM_DONE")
        // An issued thing leaves the list by being returned, or from «Əmlak» when it was never given.
        if (item.propertyId) refuse("MTM_ATTENDANCE_EXIT_ITEM_PROPERTY")
        items = items.filter((one) => one !== item)
      } else {
        const me = r.done === true ? await tx.user.findFirst({ where: { organizationId: actor.organizationId, id: actor.userId }, select: { name: true, email: true } }) : null
        items = items.map((one) => (one === item ? { ...one, doneOn: r.done === true ? exit.today : null, doneBy: r.done === true ? me?.name ?? me?.email ?? "" : null } : one))
        // The thing itself is returned, or is with the person again.
        if (item.propertyId) await tx.mtmEmployeeProperty.updateMany({ where: { organizationId: actor.organizationId, agentId, id: item.propertyId, returnedOn: r.done === true ? null : { not: null } }, data: r.done === true ? { returnedOn: dateOf(exit.today), returnedBy: actor.userId } : { returnedOn: null, returnedBy: null } })
          // Its number is with somebody else by now: one thing cannot be with both.
          .catch((error: unknown) => (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" ? refuse("MTM_ATTENDANCE_EXIT_ITEM_TAKEN") : Promise.reject(error)))
      }
    }
    await tx.mtmEmploymentExit.update({ where: { id: exitId }, data: { handover: items as unknown as Prisma.InputJsonValue } })
    return { items }
  }, { timeout: 15_000 })
}

// ── The three files ──────────────────────────────────────────────────────────────────────────────────────────

export const EXIT_FILES = ["order", "settlement", "handover"] as const
export type ExitFile = (typeof EXIT_FILES)[number]
const FILE_TITLES: Record<Exclude<ExitFile, "order">, string> = { settlement: "Son haqq-hesab", handover: "Təhvil siyahısı" }

export async function openExitFile(actor: AttendanceReviewer, agentId: string, exitId: string, what: ExitFile, now = new Date()): Promise<{ bytes: Buffer; fileName: string }> {
  const organizationId = actor.organizationId
  const found = await prisma.$transaction(async (tx: Tx) => {
    const exit = await ownExit(tx, actor, agentId, exitId, now, false)
    await auditEmployeeDocument(tx, actor, agentId, "MTM_ATTENDANCE_DOCUMENT_OPENED", "mtm_employment_exit", exitId, { paper: what })
    const settlement = what === "settlement" ? await settlementFacts(tx, actor, agentId, exit, now) : null
    // Sums stand on the sheet of who sees salaries; for the others its lines are empty, as before anything was counted.
    const saved = settlement?.pay ? openSettlement(organizationId, exit.row.settlement) : null
    return { facts: exit.facts, items: readExitItems(exit.row.handover), signed: signedCopy(exit.row)?.signDocumentId ?? null, settlement, counted: saved ? settlementPaper(saved) : null }
  }, { timeout: 20_000 }) as { facts: ExitPaperFacts; items: ExitItem[]; signed: string | null; settlement: SettlementFacts | null; counted: ReturnType<typeof settlementPaper> | null }
  if (what === "order") {
    const fileName = fileNameOf(exitDocumentTitle(found.facts.number, "az"))
    if (found.signed) { const copy = await ensureSignedFile(organizationId, found.signed); if (copy) return { bytes: copy.bytes, fileName } }
    return { bytes: drawExitOrder(exitOrderText(found.facts)).bytes, fileName }
  }
  const fileName = fileNameOf(`${FILE_TITLES[what]}, ${found.facts.details.employee}`)
  return { bytes: what === "handover" ? drawHandover(handoverText(found.facts, found.items)) : drawSettlement({ ...settlementText(found.settlement!), counted: found.counted }), fileName }
}

/** What the accountant counts from: the timesheet of the last month, the salaries of a year, the unused leave. */
async function settlementFacts(tx: Tx, actor: AttendanceReviewer, agentId: string, exit: OwnExit, now: Date): Promise<SettlementFacts> {
  const organizationId = actor.organizationId, { lastDay } = exit.facts, asOf = lastDay < exit.today ? lastDay : exit.today
  const card = await exitCard(tx, organizationId, agentId), { seesPay } = await payAccess(tx, organizationId, exit.access)
  const first = `${lastDay.slice(0, 7)}-01`, from = first < exit.facts.details.hiredOn ? exit.facts.details.hiredOn : first
  let month: SettlementFacts["month"] = null
  // The last month has not begun yet: there is nothing to read from the timesheet.
  if (from <= asOf) try {
    const { rows } = await readAttendanceProjectionInTransaction(tx, { organizationId, authorizedEmployeeIds: [agentId], query: { from, to: asOf, employeeId: agentId, form: "ALL" }, now }), summary = summarizeMtmAttendanceRows(rows)
    month = { from, to: asOf, workedDays: summary.arrivedCount, workedMinutes: Math.floor(summary.workedSeconds / 60), absentDays: summary.absentCount, complete: summary.isComplete,
      leaveDays: rows.filter((row) => row.dayKind && ["PAID_LEAVE", "UNPAID_LEAVE"].includes(row.dayKind.group) && !SICK_KINDS.has(row.dayKind.key)).length, sickDays: rows.filter((row) => row.dayKind && SICK_KINDS.has(row.dayKind.key)).length }
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("MTM_ATTENDANCE_")) throw error
  }
  const pay = seesPay ? await payHistoryOf(tx, organizationId, agentId) : null
  const facts = (await readLeaveFacts(tx, organizationId, [card], exit.timezone)).facts.get(agentId)!
  // Leave approved for after the last day will not be taken: it is not charged.
  const taken = new Map([...facts.taken].filter(([day]) => day <= lastDay))
  return {
    exit: exit.facts, asOf, month, pay: pay ? paySpans(pay.salaries, lastDay) : null,
    additions: (pay?.additions ?? []).filter((one) => one.from <= lastDay && one.to >= addDateKeyDays(lastDay, -365)).map((one) => ({ ...one, to: one.to > lastDay ? lastDay : one.to })), leave: leaveBalance({ ...facts, taken }, lastDay, lastDay), leaveDue: leaveDueOf(leaveYearsLeft(facts, lastDay)),
  }
}
