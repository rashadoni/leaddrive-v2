/**
 * Where a person's changes of position and pay live (rules: src/lib/mtm/employment-changes.ts): the first salary written
 * down, a transfer, a new salary, standing in for somebody — each with its order and additional agreement, one PDF signed
 * by the company and the employee through «İmzalar» or on paper.
 *
 * A change comes into force when both have signed and its day has come (`settleIn`): only then a transfer is written to the
 * card. That is looked at whenever the card's section is read and every ten minutes by the tick (`runEmploymentChanges`).
 * Rows are not rewritten — the database refuses it —; what was before a change stays in it, sealed with the
 * organization's key. The journal names the change and never a sum.
 *
 * Who: an administrator or HR; not HR on their own card; and nobody who may not see salaries (positions-store.ts).
 * One change of position or salary at a time: the next is written after the last one is signed or cancelled.
 *
 * Called inside the tenant's context: the table is under FORCE RLS.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { isValidTimezone } from "@/lib/timezone"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager, ownFieldScope, refuseWiderFieldScope } from "@/lib/mtm/attendance-employee-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { companyFacts } from "@/lib/mtm/leave-orders"
import { readEmployeeDossierFile } from "@/lib/mtm/employee-dossier-store"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { EMPLOYEE_DOCUMENT_DEFAULT_DAYS, EMPLOYEE_DOCUMENT_LINK_DAYS, EMPLOYEE_DOCUMENT_MESSAGE_MAX, signaturePagePlaces } from "@/lib/mtm/employee-documents"
import { auditEmployeeDocument, isOwnEmployeeCard, readSigningSide, recallEmployeeDocument, sendPreparedPaper, type SendEmployeeDocumentDeps, type SigningSide } from "@/lib/mtm/employee-documents-store"
import { buildSignaturePage } from "@/lib/mtm/employee-document-pdf"
import { drawChangePaper, paperPlaces } from "@/lib/mtm/position-paper-pdf"
import { instructionPdf, openPay, payAccess, readInstructionFile, readPositionBook, unitName, type InstructionRecord, type PositionRecord } from "@/lib/mtm/positions-store"
import { positionOf, readPay, type InstructionPaper, type Pay } from "@/lib/mtm/positions"
import {
  changeAgreementText, changeDocumentTitle, changeOrderText, changeState, nextChangeNumber, payOn, readChangeDetails, readChangeInput, stillOpen,
  type ChangeDetails, type ChangeInitiative, type ChangeInput, type ChangeKind, type ChangePaperFacts, type ChangeState, type StoredChangeKind, type Terms, type TermsRow,
} from "@/lib/mtm/employment-changes"
import { inspectPdf, mergePdfs } from "@/lib/sign-docs/pdf-file"
import { ensureSignedFile } from "@/lib/sign-docs/files"
import { OPEN_ENVELOPE_STATUSES } from "@/lib/sign-docs/envelope"
import { documentStatus, type SignDocumentStatus } from "@/lib/sign-docs/view"
import type { SignPlace } from "@/lib/sign-docs/places"

type Tx = Prisma.TransactionClient
export const EMPLOYMENT_CHANGES_TABLE = "mtm_employment_changes"
const AUDIT_KIND = "mtm_attendance_changes"
const CHANGES_SHOWN = 200
export const CANCEL_REASON_MAX = 300

const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }
const invalid = (what: string, status = 400) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_CHANGE_INVALID", what, status)
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)

const seal = (organizationId: string, details: ChangeDetails) => encryptForTenantBound(organizationId, EMPLOYMENT_CHANGES_TABLE, "details", JSON.stringify(details))
/** A row that does not open under this organization's key is refused, never read as a person without a salary. */
function open(organizationId: string, sealed: string): ChangeDetails {
  let details: ChangeDetails | null = null
  try { details = readChangeDetails(JSON.parse(decryptForTenantBound(organizationId, EMPLOYMENT_CHANGES_TABLE, "details", sealed))) } catch { details = null }
  return details ?? refuse("MTM_ATTENDANCE_CHANGE_UNREADABLE")
}

const CHANGE_SELECT = {
  id: true, agentId: true, kind: true, effectiveFrom: true, effectiveTo: true, initiative: true, issuedOn: true, orderNumber: true, instructionId: true, details: true, paperSignedOn: true, signedAt: true, appliedAt: true,
  cancelledAt: true, cancelReason: true, createdBy: true, createdAt: true,
  signDocuments: { orderBy: [{ createdAt: "desc" }], take: 5, select: { signDocumentId: true, signDocument: { select: { envelopes: { orderBy: [{ createdAt: "desc" }], take: 1,
    select: { id: true, status: true, sentAt: true, expiresAt: true, completedAt: true, signers: { where: { role: "signer" }, orderBy: { order: "asc" }, select: { fullName: true, status: true } } } } } } } },
} satisfies Prisma.MtmEmploymentChangeSelect
type ChangeRecord = Prisma.MtmEmploymentChangeGetPayload<{ select: typeof CHANGE_SELECT }>
const readChanges = async (tx: Tx, organizationId: string, agentId: string) =>
  await tx.mtmEmploymentChange.findMany({ where: { organizationId, agentId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: CHANGES_SHOWN, select: CHANGE_SELECT }) as ChangeRecord[]

const completedAt = (row: ChangeRecord) => row.signDocuments.flatMap((link) => link.signDocument.envelopes).find((envelope) => envelope.status === "completed")?.completedAt ?? null
const isCompleted = (row: ChangeRecord) => row.signDocuments.some((link) => link.signDocument.envelopes.some((envelope) => envelope.status === "completed"))
const factsOf = (row: ChangeRecord) => ({ kind: row.kind as StoredChangeKind, effectiveFrom: dayOf(row.effectiveFrom), effectiveTo: row.effectiveTo ? dayOf(row.effectiveTo) : null, signed: row.signedAt !== null, cancelled: row.cancelledAt !== null })
const termsRow = (organizationId: string, row: ChangeRecord): TermsRow & { details: ChangeDetails } => ({ id: row.id, createdAt: row.createdAt.toISOString(), ...factsOf(row), details: open(organizationId, row.details) })

const audit = (tx: Tx, organizationId: string, actorUserId: string | null, agentId: string, action: string, changeId: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId, actorUserId, agentId, entity: "mtm_employment_change", entityId: changeId, action, metadataKind: AUDIT_KIND, newData } })

// ── Coming into force ────────────────────────────────────────────────────────────────────────────────────────

/** Sign and apply what is ready: both signatures are there and the day has come. Oldest first. */
async function settleIn(tx: Tx, organizationId: string, today: string, now: Date, agentId?: string): Promise<{ signed: number; applied: number }> {
  const waiting = await tx.mtmEmploymentChange.findMany({
    where: { organizationId, ...(agentId ? { agentId } : {}), kind: { not: "start" }, cancelledAt: null, appliedAt: null }, orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }], take: 500, select: CHANGE_SELECT,
  }) as ChangeRecord[]
  let signed = 0, applied = 0
  for (const row of waiting) {
    if (!row.signedAt && !isCompleted(row)) continue
    const due = dayOf(row.effectiveFrom) <= today
    if (row.signedAt && !due) continue
    // The card first, then the row: the same order as every writer here, and a second pass finds nothing left to do.
    await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${row.agentId} FOR UPDATE`
    const [still] = await tx.$queryRaw<Array<{ signedAt: Date | null }>>`SELECT "signedAt" FROM mtm_employment_changes WHERE "organizationId" = ${organizationId} AND id = ${row.id} AND "cancelledAt" IS NULL AND "appliedAt" IS NULL FOR UPDATE`
    if (!still) continue
    const details = open(organizationId, row.details)
    await tx.mtmEmploymentChange.update({ where: { id: row.id }, data: { ...(still.signedAt ? {} : { signedAt: completedAt(row) ?? now }), ...(due ? { appliedAt: now } : {}) } })
    if (!still.signedAt) { signed += 1; await audit(tx, organizationId, null, row.agentId, "MTM_ATTENDANCE_CHANGE_SIGNED", row.id, { kind: row.kind, orderNumber: row.orderNumber, how: "code" }) }
    if (!due) continue
    applied += 1
    if (row.kind === "transfer") await writeTerms(tx, organizationId, row.agentId, details.after)
    await audit(tx, organizationId, null, row.agentId, "MTM_ATTENDANCE_CHANGE_APPLIED", row.id, { kind: row.kind, orderNumber: row.orderNumber, effectiveFrom: dayOf(row.effectiveFrom), ...(row.kind === "transfer" ? { position: details.after.position } : {}) })
  }
  return { signed, applied }
}

/** The card's position and unit. A department or a section removed since is left empty, not a reason to stop. */
async function writeTerms(tx: Tx, organizationId: string, agentId: string, terms: Terms) {
  const department = terms.departmentId ? await tx.mtmDepartment.findFirst({ where: { organizationId, id: terms.departmentId }, select: { id: true } }) : null
  const team = terms.teamId ? await tx.mtmTeam.findFirst({ where: { organizationId, id: terms.teamId }, select: { id: true } }) : null
  await tx.mtmAgent.update({ where: { organizationId, id: agentId }, data: { position: terms.position, departmentId: department?.id ?? null, teamId: team?.id ?? null } })
}

/** The tick: every organization with a change signed by both or a signed one whose day has come. */
export async function runEmploymentChanges(now = new Date()): Promise<{ organizations: number; applied: number }> {
  // The day after today in UTC covers every time zone; each organization then reads its own day.
  const ahead = new Date(now.getTime() + 86_400_000)
  const rows = await prisma.mtmEmploymentChange.findMany({
    where: { kind: { not: "start" }, cancelledAt: null, appliedAt: null, OR: [{ signedAt: { not: null }, effectiveFrom: { lte: ahead } }, { signedAt: null, signDocuments: { some: { signDocument: { envelopes: { some: { status: "completed" } } } } } }] },
    distinct: ["organizationId"], select: { organizationId: true }, take: 200,
  }) as Array<{ organizationId: string }>
  let applied = 0
  for (const { organizationId } of rows) {
    try {
      await ensureTenantDataKeys(organizationId)
      applied += await runWithTenant(organizationId, async () => await prisma.$transaction(async (tx: Tx) => {
        const setting = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: "timezone" } }, select: { value: true } })
        const timezone = typeof setting?.value === "string" && isValidTimezone(setting.value) ? setting.value : "Asia/Baku"
        return (await settleIn(tx, organizationId, currentDateKey(now, timezone), now)).applied
      }, { timeout: 20_000 }))
    } catch (error) {
      console.error("[employment changes] organization skipped:", error instanceof Error ? error.name : typeof error)
    }
  }
  return { organizations: rows.length, applied }
}

// ── What the card shows ──────────────────────────────────────────────────────────────────────────────────────

export interface TermsView { position: string | null; unit: string; pay: Pay | null }
export interface ChangeView {
  id: string
  kind: StoredChangeKind
  state: ChangeState
  effectiveFrom: string
  effectiveTo: string | null
  initiative: ChangeInitiative | null
  number: string | null
  issuedOn: string | null
  before: TermsView
  after: TermsView
  allowance: Pay | null
  actingFor: ChangeDetails["actingFor"]
  reason: string
  signed: "code" | "paper" | null
  signedOn: string | null
  document: { id: string; status: SignDocumentStatus; waitingFor: string | null } | null
  instructionVersion: number | null
  createdAt: string
  createdBy: string | null
  cancelReason: string | null
  /** The reader may cancel it. */
  cancellable: boolean
}
export interface PositionChoice { id: string; name: string; unit: string; headcount: number; occupied: number; pay: Pay | null; instructionVersion: number | null; current: boolean }
export interface EmploymentTerms {
  today: string
  currency: string
  seesPay: boolean
  /** May write changes: sees salaries and this is not HR's own card. */
  editable: boolean
  own: boolean
  current: TermsView & { since: string | null; additions: Array<{ pay: Pay | null; until: string; actingFor: ChangeDetails["actingFor"] }> }
  /** The first salary may still be written or corrected: no change of salary stands on it. */
  firstPay: { open: boolean; from: string | null }
  changes: ChangeView[]
  positions: PositionChoice[]
  colleagues: Array<{ id: string; name: string; position: string | null }>
  companySigners: Array<{ id: string; name: string }>
  reachable: boolean
  nextNumber: string
  contract: ChangeDetails["contract"]
  /** The company's side of the papers, for the sheet on the screen. */
  company: ChangeDetails["company"]
}

const PAY_CARD_SELECT = { id: true, userId: true, name: true, phone: true, email: true, position: true, departmentId: true, teamId: true, department: { select: { name: true } }, team: { select: { name: true, departmentId: true } } } satisfies Prisma.MtmAgentSelect
type PayCard = Prisma.MtmAgentGetPayload<{ select: typeof PAY_CARD_SELECT }>
async function payCard(tx: Tx, organizationId: string, agentId: string): Promise<PayCard> {
  const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: PAY_CARD_SELECT }) as PayCard | null
  return card ?? refuse("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
}
const termsOf = (card: PayCard, pay: Pay | null): Terms => ({ position: card.position?.trim() || null, department: card.department?.name ?? null, team: card.team?.name ?? null, departmentId: card.departmentId, teamId: card.teamId, pay })
const viewOf = (terms: Terms, seesPay: boolean): TermsView => ({ position: terms.position, unit: [terms.department, terms.team].filter(Boolean).join(", "), pay: seesPay ? terms.pay : null })
/** Changes of position and salary form one line: the next stands on the last. */
const inLine = (kind: StoredChangeKind) => kind !== "acting"
const lastInLine = <R extends TermsRow>(rows: readonly R[]): R | null => rows.filter((row) => inLine(row.kind) && !row.cancelled).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt))[0] ?? null

async function lastNumber(tx: Tx, organizationId: string, year: number): Promise<string | null> {
  return (await tx.mtmEmploymentChange.findFirst({ where: { organizationId, orderYear: year }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { orderNumber: true } }))?.orderNumber ?? null
}

function documentOf(row: ChangeRecord, now: Date): ChangeView["document"] {
  const link = row.signDocuments[0], envelope = link?.signDocument.envelopes[0] ?? null
  if (!link) return null
  const status = documentStatus(envelope, now)
  return { id: link.signDocumentId, status, waitingFor: status === "waiting" ? envelope?.signers.find((signer) => signer.status !== "signed")?.fullName ?? null : null }
}

/** The salaries that came into force one after another and the additions for standing in: what the accountant's sheet of a leaving reads. */
export interface PayHistory { salaries: Array<{ from: string; pay: Pay }>; additions: Array<{ from: string; to: string; pay: Pay }> }
export const payHistoryOf = async (tx: Tx, organizationId: string, agentId: string): Promise<PayHistory> => historyOf(organizationId, await readChanges(tx, organizationId, agentId))
/** The same for a whole company at once (payroll-facts.ts). Somebody without a written salary has an empty one. */
export async function payHistoriesOf(tx: Tx, organizationId: string, agentIds: readonly string[]): Promise<Map<string, PayHistory>> {
  const rows = agentIds.length ? await tx.mtmEmploymentChange.findMany({ where: { organizationId, agentId: { in: [...agentIds] }, cancelledAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: CHANGE_SELECT }) as ChangeRecord[] : []
  const byCard = new Map<string, ChangeRecord[]>()
  for (const row of rows) byCard.set(row.agentId, [...(byCard.get(row.agentId) ?? []), row])
  return new Map(agentIds.map((id) => [id, historyOf(organizationId, byCard.get(id) ?? [])]))
}
function historyOf(organizationId: string, records: readonly ChangeRecord[]): PayHistory {
  const rows = records.map((row) => termsRow(organizationId, row)).filter((row) => !row.cancelled && (row.kind === "start" || row.signed))
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt))
  const salaries: Array<{ from: string; pay: Pay }> = [], additions: Array<{ from: string; to: string; pay: Pay }> = []
  for (const { kind, effectiveFrom, effectiveTo, details } of rows) {
    if (kind === "acting") { if (effectiveTo && details.allowance?.cents) additions.push({ from: effectiveFrom, to: effectiveTo, pay: details.allowance }) }
    else if (details.after.pay) {
      // Two on one day: the later written one is what is paid.
      if (salaries.at(-1)?.from === effectiveFrom) salaries.pop()
      if (salaries.at(-1)?.pay.cents !== details.after.pay.cents) salaries.push({ from: effectiveFrom, pay: details.after.pay })
    }
  }
  return { salaries, additions }
}

export async function readEmploymentTerms(actor: AttendanceReviewer, agentId: string, now = new Date()): Promise<EmploymentTerms> {
  const organizationId = actor.organizationId, currency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
    await payCard(tx, organizationId, agentId)
    // What was signed a minute ago is in force on this screen already.
    await settleIn(tx, organizationId, today, now, agentId)
    const card = await payCard(tx, organizationId, agentId), { seesPay } = await payAccess(tx, organizationId, access), own = isOwnEmployeeCard(access, card, actor)
    const records = await readChanges(tx, organizationId, agentId), rows = records.map((row) => termsRow(organizationId, row))
    const users = await tx.user.findMany({ where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false, role: { in: ["admin", "manager"] } }, orderBy: { name: "asc" }, take: 100, select: { id: true, name: true, email: true } })
    const writers = await tx.user.findMany({ where: { organizationId, id: { in: [...new Set(records.flatMap((row) => row.createdBy ? [row.createdBy] : []))] } }, select: { id: true, name: true } })
    const names = new Map(writers.map((user) => [user.id, user.name ?? ""]))
    const { positions, cards } = await readPositionBook(tx, organizationId), held = positionOf(card, positions)
    const occupied = new Map<string, number>()
    for (const one of cards) { const place = positionOf(one, positions); if (place) occupied.set(place.id, (occupied.get(place.id) ?? 0) + 1) }
    const inForce = payOn(rows, today), last = lastInLine(rows), dossier = await contractOf(tx, organizationId, agentId)
    return {
      today, currency, seesPay, own, editable: seesPay && !own,
      current: { ...viewOf(termsOf(card, inForce.pay), seesPay), since: seesPay ? inForce.since : null, additions: inForce.additions.map((one) => ({ pay: seesPay ? one.pay : null, until: one.until, actingFor: one.actingFor })) },
      firstPay: { open: !last || last.kind === "start", from: last?.kind === "start" ? last.effectiveFrom : null },
      changes: records.map((row, index): ChangeView => {
        const { details, ...facts } = rows[index], state = changeState(facts, today)
        return {
          id: row.id, kind: facts.kind, state, effectiveFrom: facts.effectiveFrom, effectiveTo: facts.effectiveTo, initiative: row.initiative as ChangeInitiative | null, number: row.orderNumber, issuedOn: row.issuedOn ? dayOf(row.issuedOn) : null,
          before: viewOf(details.before, seesPay), after: viewOf(details.after, seesPay), allowance: seesPay ? details.allowance : null, actingFor: details.actingFor, reason: details.reason,
          signed: row.signedAt ? (row.paperSignedOn ? "paper" : "code") : null, signedOn: row.paperSignedOn ? dayOf(row.paperSignedOn) : row.signedAt ? currentDateKey(row.signedAt, access.timezone) : null,
          document: documentOf(row, now), instructionVersion: details.instruction?.version ?? null, createdAt: row.createdAt.toISOString(), createdBy: row.createdBy ? names.get(row.createdBy) || null : null, cancelReason: row.cancelReason,
          cancellable: seesPay && !own && mayCancel(rows[index], state, last, access.isAdmin),
        }
      }),
      positions: positions.map((one) => ({ id: one.id, name: one.name, unit: unitName(one), headcount: one.headcount, occupied: occupied.get(one.id) ?? 0, pay: seesPay ? openPay(organizationId, one.pay) : null, instructionVersion: one.instructions[0]?.version ?? null, current: one.id === held?.id })),
      colleagues: cards.filter((one) => one.id !== agentId).map((one) => ({ id: one.id, name: one.name, position: one.position })),
      companySigners: users.filter((user) => user.email).map((user) => ({ id: user.id, name: user.name ?? user.email ?? "" })),
      reachable: Boolean(card.phone?.trim() || card.email?.trim()),
      nextNumber: nextChangeNumber(await lastNumber(tx, organizationId, Number(today.slice(0, 4)))),
      contract: dossier,
      company: await companyFacts(tx, organizationId),
    }
  }, { timeout: 15_000 })
}

/** The labour contract as the personal file names it; a file that does not open leaves the lines empty. */
async function contractOf(tx: Tx, organizationId: string, agentId: string): Promise<ChangeDetails["contract"]> {
  return readEmployeeDossierFile(tx, organizationId, agentId).then((file) => ({ number: file.contract.number ?? null, signedOn: file.contract.signedOn ?? null })).catch(() => ({ number: null, signedOn: null }))
}

/**
 * What is not signed yet anyone who writes changes may cancel. What is signed — only an administrator, and only the last
 * one: a change another stands on is not taken from under it.
 */
function mayCancel(row: TermsRow, state: ChangeState, last: TermsRow | null, isAdmin: boolean): boolean {
  if (state === "cancelled" || row.kind === "start") return false
  if (state === "unsigned" || state === "late") return true
  return isAdmin && (row.kind === "acting" ? state !== "ended" : row.id === last?.id)
}

// ── The first salary ─────────────────────────────────────────────────────────────────────────────────────────

const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && dayOf(dateOf(value)) === value
export const FIRST_PAY_MAX = 200

/**
 * Write down what people earn now, one or many at once: no order and nothing to sign. Written again while no change stands
 * on it, it is a correction — the row before it is cancelled, not rewritten. All of them or none.
 */
export async function writeFirstPay(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ written: number }> {
  const r = raw && typeof raw === "object" ? (raw as { from?: unknown; people?: unknown }) : {}
  if (!isDay(r.from)) throw invalid("effectiveFrom:date")
  if (!Array.isArray(r.people) || !r.people.length || r.people.length > FIRST_PAY_MAX) throw invalid("pay:required")
  const from = r.from, organizationId = actor.organizationId, currency = await resolveOrgDefaultCurrency(organizationId)
  const people = r.people.map((one: unknown) => {
    const { agentId, pay } = (one && typeof one === "object" ? one : {}) as { agentId?: unknown; pay?: unknown }, read = readPay(pay)
    if (typeof agentId !== "string" || !agentId || agentId.length > 191) throw invalid("pay:required")
    if (!read.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_CHANGE_INVALID", `pay:${read.problem}`, 400, { agentIds: [agentId] })
    if (!read.cents) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_CHANGE_INVALID", "pay:required", 400, { agentIds: [agentId] })
    return { agentId, cents: read.cents }
  })
  if (new Set(people.map((one) => one.agentId)).size !== people.length) throw invalid("pay:required")
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
    if (!(await payAccess(tx, organizationId, access)).seesPay) refuse("MTM_ATTENDANCE_PAY_FORBIDDEN", 403)
    if (from > today) throw invalid("effectiveFrom:range")
    await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ANY(${people.map((one) => one.agentId)}::text[]) ORDER BY id FOR UPDATE`
    const facts = await companyFacts(tx, organizationId)
    let written = 0
    for (const one of people) {
      const card = await payCard(tx, organizationId, one.agentId)
      if (isOwnEmployeeCard(access, card, actor)) refuse("MTM_ATTENDANCE_PAY_OWN", 403)
      const last = lastInLine((await readChanges(tx, organizationId, one.agentId)).map((row) => termsRow(organizationId, row)))
      if (last && last.kind !== "start") throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_CHANGE_STANDS", null, 409, { agentIds: [one.agentId] })
      if (last && last.details.after.pay?.cents === one.cents && last.effectiveFrom === from) continue
      if (last) await tx.mtmEmploymentChange.update({ where: { id: last.id }, data: { cancelledAt: now, cancelledBy: actor.userId, cancelReason: "corrected" } })
      const pay = { cents: one.cents, currency }, details: ChangeDetails = {
        employee: card.name.trim(), company: facts, contract: { number: null, signedOn: null }, before: termsOf(card, null), after: termsOf(card, pay), allowance: null, actingFor: null, positionId: null, instruction: null, reason: "",
      }
      const row = await tx.mtmEmploymentChange.create({ data: { organizationId, agentId: one.agentId, kind: "start", effectiveFrom: dateOf(from), details: seal(organizationId, details), appliedAt: now, createdBy: actor.userId }, select: { id: true } })
      await audit(tx, organizationId, actor.userId, one.agentId, last ? "MTM_ATTENDANCE_PAY_CORRECTED" : "MTM_ATTENDANCE_PAY_WRITTEN", row.id, { effectiveFrom: from })
      written += 1
    }
    return { written }
  }, { timeout: 30_000 })
}

/**
 * The salary of a labour contract both have signed (labour-contract-store.ts), when none was ever written: it is the first
 * one, from the contract's first day. Somebody whose salary is written already keeps it — a change has an order of its own.
 */
export async function writePayOfContract(tx: Tx, input: { organizationId: string; agentId: string; pay: Pay; from: string; createdBy: string | null; now: Date }): Promise<boolean> {
  const { organizationId, agentId, pay, from, createdBy, now } = input
  await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
  if (await tx.mtmEmploymentChange.count({ where: { organizationId, agentId, cancelledAt: null, kind: { not: "acting" } } })) return false
  const card = await payCard(tx, organizationId, agentId), details: ChangeDetails = {
    employee: card.name.trim(), company: await companyFacts(tx, organizationId), contract: await contractOf(tx, organizationId, agentId), before: termsOf(card, null), after: termsOf(card, pay), allowance: null, actingFor: null, positionId: null, instruction: null, reason: "",
  }
  const row = await tx.mtmEmploymentChange.create({ data: { organizationId, agentId, kind: "start", effectiveFrom: dateOf(from), details: seal(organizationId, details), appliedAt: now, createdBy }, select: { id: true } })
  await audit(tx, organizationId, createdBy, agentId, "MTM_ATTENDANCE_PAY_WRITTEN", row.id, { effectiveFrom: from, from: "signed_contract" })
  return true
}

/**
 * The salary as ƏMAS has it (emas-check-store.ts). The change was signed there, so there is no order of ours: it is written
 * down from a day, as the first salary is, and what was paid before that day stays. The same day again is a correction.
 * Null — the card says so already. An order of ours still waiting for its signatures or its day is not overtaken.
 */
export async function writePayOfEmas(tx: Tx, input: { organizationId: string; agentId: string; cents: number; from: string; createdBy: string; now: Date; today: string }): Promise<{ id: string; before: { cents: number; from: string } | null } | null> {
  const { organizationId, agentId, cents, from, createdBy, now, today } = input
  await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
  const card = await payCard(tx, organizationId, agentId), rows = (await readChanges(tx, organizationId, agentId)).map((row) => termsRow(organizationId, row)), last = lastInLine(rows)
  if (last && stillOpen(changeState(last, today))) refuse("MTM_ATTENDANCE_CHANGE_OPEN")
  if (last && from < last.effectiveFrom) throw invalid("effectiveFrom:order")
  if (last && payOn(rows, from).pay?.cents === cents) return null
  const corrected = last?.kind === "start" && last.effectiveFrom === from ? last : null
  if (corrected) await tx.mtmEmploymentChange.update({ where: { id: corrected.id }, data: { cancelledAt: now, cancelledBy: createdBy, cancelReason: "corrected" } })
  const details: ChangeDetails = {
    employee: card.name.trim(), company: await companyFacts(tx, organizationId), contract: await contractOf(tx, organizationId, agentId), before: termsOf(card, corrected ? null : payOn(rows, from).pay), after: termsOf(card, { cents, currency: "AZN" }), allowance: null, actingFor: null, positionId: null, instruction: null, reason: "",
  }
  const row = await tx.mtmEmploymentChange.create({ data: { organizationId, agentId, kind: "start", effectiveFrom: dateOf(from), details: seal(organizationId, details), appliedAt: now, createdBy }, select: { id: true } })
  await audit(tx, organizationId, createdBy, agentId, last ? "MTM_ATTENDANCE_PAY_CORRECTED" : "MTM_ATTENDANCE_PAY_WRITTEN", row.id, { effectiveFrom: from, from: "emas" })
  return { id: row.id, before: corrected?.details.after.pay ? { cents: corrected.details.after.pay.cents, from } : null }
}
/** Takes back what `writePayOfEmas` wrote, while nothing was written after it. */
export async function undoPayOfEmas(tx: Tx, input: { organizationId: string; agentId: string; changeId: string; before: { cents: number; from: string } | null; by: string; now: Date; today: string }): Promise<boolean> {
  const { organizationId, agentId, changeId, before, by, now, today } = input
  await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
  if (lastInLine((await readChanges(tx, organizationId, agentId)).map((row) => termsRow(organizationId, row)))?.id !== changeId) return false
  await tx.mtmEmploymentChange.update({ where: { id: changeId }, data: { cancelledAt: now, cancelledBy: by, cancelReason: "corrected" } })
  if (before) await writePayOfEmas(tx, { organizationId, agentId, ...before, createdBy: by, now, today })
  await audit(tx, organizationId, by, agentId, "MTM_ATTENDANCE_PAY_CORRECTED", changeId, { undone: true, from: "emas" })
  return true
}
/** What each of these people earns today, and whether a change of it is written and not in force yet. */
export async function payStandsOf(tx: Tx, organizationId: string, agentIds: readonly string[], today: string): Promise<Map<string, { cents: number | null; waiting: boolean }>> {
  const byPerson = new Map<string, Array<TermsRow & { details: ChangeDetails }>>()
  if (agentIds.length) for (const row of await tx.mtmEmploymentChange.findMany({ where: { organizationId, cancelledAt: null, agentId: { in: [...agentIds] } }, select: CHANGE_SELECT }) as ChangeRecord[]) byPerson.set(row.agentId, [...(byPerson.get(row.agentId) ?? []), termsRow(organizationId, row)])
  return new Map(agentIds.map((id) => { const rows = byPerson.get(id) ?? []; return [id, { cents: payOn(rows, today).pay?.cents ?? null, waiting: rows.some((row) => inLine(row.kind) && stillOpen(changeState(row, today))) }] }))
}

export interface PayRosterRow { id: string; name: string; position: string | null; unit: string; pay: Pay | null; since: string | null; suggested: Pay | null; /** The first salary may still be written or corrected here. */ open: boolean; own: boolean; waiting: ChangeState | null }
export interface PayRoster { today: string; currency: string; seesPay: boolean; people: PayRosterRow[] }
/** Everybody who works and what they earn today: the page's «Maaşlar». */
export async function readPayRoster(actor: AttendanceReviewer, now = new Date()): Promise<PayRoster> {
  const organizationId = actor.organizationId, currency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone), { seesPay } = await payAccess(tx, organizationId, access)
    if (!seesPay) return { today, currency, seesPay, people: [] }
    await settleIn(tx, organizationId, today, now)
    const { positions, cards } = await readPositionBook(tx, organizationId)
    const units = new Map((await tx.mtmAgent.findMany({ where: { organizationId, id: { in: cards.map((card) => card.id) } }, select: { id: true, department: { select: { name: true } }, team: { select: { name: true } } } })).map((card) => [card.id, unitName(card)]))
    const byPerson = new Map<string, Array<TermsRow & { details: ChangeDetails }>>()
    for (const row of await tx.mtmEmploymentChange.findMany({ where: { organizationId, cancelledAt: null, agentId: { in: cards.map((card) => card.id) } }, select: CHANGE_SELECT }) as ChangeRecord[]) byPerson.set(row.agentId, [...(byPerson.get(row.agentId) ?? []), termsRow(organizationId, row)])
    return { today, currency, seesPay, people: cards.map((card): PayRosterRow => {
      const rows = byPerson.get(card.id) ?? [], inForce = payOn(rows, today), last = lastInLine(rows), place = positionOf(card, positions)
      const waiting = rows.map((row) => changeState(row, today)).find(stillOpen) ?? null
      return { id: card.id, name: card.name, position: card.position, unit: units.get(card.id) ?? "", pay: inForce.pay, since: inForce.since, suggested: place ? openPay(organizationId, place.pay) : null, open: !last || last.kind === "start", own: isOwnEmployeeCard(access, card, actor), waiting }
    }) }
  }, { timeout: 20_000 })
}

// ── Writing a change ─────────────────────────────────────────────────────────────────────────────────────────

interface ReadyChange { input: ChangeInput; details: ChangeDetails; paper: { instruction: { row: InstructionRecord; text: InstructionPaper | null } | null } }

/** Everything the paper says, read from the card, the list of positions and the personal file. Nothing is written. */
async function prepareChange(tx: Tx, actor: AttendanceReviewer, agentId: string, raw: unknown, now: Date): Promise<ReadyChange> {
  const organizationId = actor.organizationId, access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
  if (!(await payAccess(tx, organizationId, access)).seesPay) refuse("MTM_ATTENDANCE_PAY_FORBIDDEN", 403)
  const card = await payCard(tx, organizationId, agentId)
  if (isOwnEmployeeCard(access, card, actor)) refuse("MTM_ATTENDANCE_PAY_OWN", 403)
  const rows = (await readChanges(tx, organizationId, agentId)).map((row) => termsRow(organizationId, row)), last = lastInLine(rows)
  const read = readChangeInput(raw, today, { pay: payOn(rows, today).pay })
  if (!read.ok) throw invalid(read.problem)
  const input = read.input, currency = await resolveOrgDefaultCurrency(organizationId)
  if (input.kind !== "acting") {
    if (last && stillOpen(changeState(last, today))) refuse("MTM_ATTENDANCE_CHANGE_OPEN")
    if (last && input.effectiveFrom < last.effectiveFrom) throw invalid("effectiveFrom:order")
  }
  const before = termsOf(card, payOn(rows, input.effectiveFrom).pay)
  let after: Terms = before, position: PositionRecord | null = null, instruction: ReadyChange["paper"]["instruction"] = null, actingFor: ChangeDetails["actingFor"] = null
  if (input.kind === "transfer" || input.actingFor) {
    const { positions, cards } = await readPositionBook(tx, organizationId)
    if (input.kind === "transfer") {
      position = positions.find((one) => one.id === input.positionId) ?? null
      if (!position) throw invalid("positionId:gone", 409)
      if (positionOf(card, positions)?.id === position.id) throw invalid("positionId:same")
      // A position of a department keeps the person's section when it is of that department; one of no unit keeps both.
      const anywhere = !position.departmentId && !position.teamId, keepsTeam = !position.teamId && card.teamId && (anywhere || card.team?.departmentId === position.departmentId)
      after = {
        position: position.name, departmentId: anywhere ? card.departmentId : position.departmentId, department: anywhere ? card.department?.name ?? null : position.department?.name ?? null,
        teamId: position.teamId ?? (keepsTeam ? card.teamId : null), team: position.teamId ? position.team?.name ?? null : keepsTeam ? card.team?.name ?? null : null, pay: null,
      }
      const wanted = (raw as { withInstruction?: unknown }).withInstruction !== false
      const row = wanted ? await tx.mtmPositionInstruction.findFirst({ where: { organizationId, positionId: position.id }, orderBy: { version: "desc" }, select: { id: true, version: true, kind: true, body: true, fileKey: true, fileName: true, createdAt: true, createdBy: true } }) as InstructionRecord | null : null
      if (row) instruction = { row, text: row.kind === "text" ? await instructionPdf(tx, organizationId, position, row, access.timezone, card.name) : null }
    } else if (input.actingFor!.type === "agent") {
      const colleague = cards.find((one) => one.id === input.actingFor!.id && one.id !== agentId)
      if (!colleague) throw invalid("actingFor:gone", 409)
      actingFor = { name: colleague.name, position: colleague.position?.trim() || null }
    } else {
      const place = positions.find((one) => one.id === input.actingFor!.id)
      if (!place) throw invalid("actingFor:gone", 409)
      actingFor = { name: null, position: place.name }
    }
  }
  if (input.payCents !== null) after = { ...after, pay: { cents: input.payCents, currency } }
  return {
    input,
    details: {
      employee: card.name.trim(), company: await companyFacts(tx, organizationId), contract: await contractOf(tx, organizationId, agentId), before, after, allowance: input.allowanceCents === null ? null : { cents: input.allowanceCents, currency },
      actingFor, positionId: position?.id ?? null, instruction: instruction ? { id: instruction.row.id, version: instruction.row.version } : null, reason: input.reason,
    },
    paper: { instruction },
  }
}

/** The order, the agreement and the job description as one PDF, and where each side signs. */
async function drawPaper(organizationId: string, facts: ChangePaperFacts, instruction: ReadyChange["paper"]["instruction"], side: { withCompany: boolean; locale: SigningSide["locale"]; companySigner: string | null }): Promise<{ bytes: Buffer; places: SignPlace[] }> {
  const who = { company: side.withCompany ? 1 : null, employee: side.withCompany ? 2 : 1 }
  const drawn = drawChangePaper({ order: changeOrderText(facts), agreement: changeAgreementText(facts), instruction: instruction?.text ?? null })
  const places = paperPlaces(drawn.signLines, who)
  if (!instruction || instruction.text) return { bytes: drawn.bytes, places }
  // The company's own PDF goes after the agreement as it is, with a page to sign after it.
  const file = await readInstructionFile(organizationId, instruction.row.fileKey!), read = await inspectPdf(file)
  if (!read.ok) return refuse("MTM_ATTENDANCE_INSTRUCTION_UNAVAILABLE", 503)
  const signers = [...(side.withCompany ? [{ fullName: side.companySigner ?? "", employee: false }] : []), { fullName: facts.details.employee, employee: true }]
  const page = buildSignaturePage({ title: `Vəzifə təlimatı: ${facts.details.after.position ?? ""}`, company: facts.details.company.company, locale: side.locale, signers })
  const at = drawn.pages + read.pages.length
  return { bytes: await mergePdfs([drawn.bytes, file, page]), places: [...places, ...signaturePagePlaces(signers.length, at).map((place, index) => ({ ...place, id: `hr-instruction-${index + 1}` }))] }
}

const factsFor = (ready: Pick<ReadyChange, "input" | "details">): ChangePaperFacts => ({ kind: ready.input.kind, effectiveFrom: ready.input.effectiveFrom, effectiveTo: ready.input.effectiveTo, initiative: ready.input.initiative, number: ready.input.number, issuedOn: ready.input.issuedOn, details: ready.details })
const fileNameOf = (title: string) => `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "document"}.pdf`

/** The paper as it would go — nothing is written, the number is checked when it is. */
export async function previewEmploymentChange(actor: AttendanceReviewer, agentId: string, raw: unknown, now = new Date()): Promise<{ bytes: Buffer; fileName: string }> {
  const ready = await prisma.$transaction((tx: Tx) => prepareChange(tx, actor, agentId, raw, now), { timeout: 15_000 }) as ReadyChange
  const drawn = await drawPaper(actor.organizationId, factsFor(ready), ready.paper.instruction, { withCompany: true, locale: "az", companySigner: null })
  return { bytes: drawn.bytes, fileName: fileNameOf(changeDocumentTitle(ready.input.kind, ready.input.number, "az")) }
}

function sendOptions(raw: unknown): { companySignerId: string; message: string | null; expiresInDays: number } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  if (typeof r.companySignerId !== "string" || !r.companySignerId || r.companySignerId.length > 191) throw invalid("companySignerId:required")
  const days = (EMPLOYEE_DOCUMENT_LINK_DAYS as readonly number[]).find((one) => one === r.expiresInDays) ?? EMPLOYEE_DOCUMENT_DEFAULT_DAYS
  return { companySignerId: r.companySignerId, message: typeof r.message === "string" && r.message.trim() ? r.message.trim().slice(0, EMPLOYEE_DOCUMENT_MESSAGE_MAX) : null, expiresInDays: days }
}

/** The row, with everything the paper was drawn from checked again under the card's lock. */
async function insertChange(tx: Tx, actor: AttendanceReviewer, agentId: string, raw: unknown, drawn: ReadyChange, now: Date): Promise<string> {
  const organizationId = actor.organizationId
  await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
  const ready = await prepareChange(tx, actor, agentId, raw, now)
  // The card, the salary or the position changed while the paper was being drawn: it would say what is no longer so.
  if (JSON.stringify(ready.details) !== JSON.stringify(drawn.details)) refuse("MTM_ATTENDANCE_CHANGE_STALE")
  const { input, details } = ready, year = Number(input.issuedOn.slice(0, 4))
  if (input.kind === "transfer") {
    // HR who also run a field team may not grow what they see there by moving people: measured as the card's form does it.
    const access = await attendanceEmployeeManager(tx, actor), scope = await ownFieldScope(tx, actor, access)
    if (scope) {
      await writeTerms(tx, organizationId, agentId, details.after)
      await refuseWiderFieldScope(tx, actor, access, scope)
      await writeTerms(tx, organizationId, agentId, details.before)
    }
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-employment-orders:${organizationId}`}, 0))`
  if (await tx.mtmEmploymentChange.findFirst({ where: { organizationId, orderYear: year, orderNumber: input.number }, select: { id: true } })) throw invalid("number:taken", 409)
  const row = await tx.mtmEmploymentChange.create({
    data: {
      organizationId, agentId, kind: input.kind, effectiveFrom: dateOf(input.effectiveFrom), effectiveTo: input.effectiveTo ? dateOf(input.effectiveTo) : null, initiative: input.initiative, issuedOn: dateOf(input.issuedOn), orderYear: year, orderNumber: input.number,
      instructionId: details.instruction?.id ?? null, details: seal(organizationId, details), createdBy: actor.userId,
    }, select: { id: true },
  })
  await audit(tx, organizationId, actor.userId, agentId, "MTM_ATTENDANCE_CHANGE_WRITTEN", row.id, { kind: input.kind, orderNumber: input.number, effectiveFrom: input.effectiveFrom, initiative: input.initiative, ...(input.kind === "transfer" ? { position: details.after.position } : {}) })
  return row.id
}

/** Write a change: sent to sign at once, or to be signed on paper. Both the row and the paper, or neither. */
export async function createEmploymentChange(actor: AttendanceReviewer, agentId: string, raw: unknown, deps: SendEmployeeDocumentDeps): Promise<{ id: string; documentId: string | null; firstSigner: string | null; delivery: { whatsapp: string | null; email: string | null } | null }> {
  const now = deps.now ?? new Date(), how = (raw as { how?: unknown } | null)?.how === "paper" ? "paper" : "send"
  const ready = await prisma.$transaction((tx: Tx) => prepareChange(tx, actor, agentId, raw, now), { timeout: 15_000 }) as ReadyChange
  try {
    if (how === "paper") {
      const id = await prisma.$transaction((tx: Tx) => insertChange(tx, actor, agentId, raw, ready, now), { timeout: 15_000 }) as string
      return { id, documentId: null, firstSigner: null, delivery: null }
    }
    const options = sendOptions(raw)
    let id = ""
    const sent = await send(actor, agentId, factsFor(ready), ready.paper.instruction, options, async (tx) => { id = await insertChange(tx, actor, agentId, raw, ready, now); return id }, { ...deps, now })
    return { id, ...sent }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw invalid("number:taken", 409)
    throw error
  }
}

async function send(actor: AttendanceReviewer, agentId: string, facts: ChangePaperFacts, instruction: ReadyChange["paper"]["instruction"], options: ReturnType<typeof sendOptions>, changeId: (tx: Tx) => Promise<string>, deps: SendEmployeeDocumentDeps) {
  const side = await readSigningSide(actor, agentId, options.companySignerId)
  const drawn = await drawPaper(actor.organizationId, facts, instruction, { withCompany: side.withCompany, locale: side.locale, companySigner: side.signers[0]?.fullName ?? null })
  const title = changeDocumentTitle(facts.kind, facts.number, side.locale)
  return sendPreparedPaper(actor, side, {
    bytes: drawn.bytes, places: drawn.places, title, fileName: fileNameOf(title), source: "change", message: options.message, expiresInDays: options.expiresInDays, journal: { kind: facts.kind, orderNumber: facts.number },
    link: async (tx) => ({ changeId: await changeId(tx), instructionId: facts.details.instruction?.id ?? null }),
  }, deps)
}

// ── What is done with a change afterwards ────────────────────────────────────────────────────────────────────

type OwnChange = { row: ChangeRecord; terms: TermsRow & { details: ChangeDetails }; state: ChangeState; last: TermsRow | null; today: string; isAdmin: boolean; timezone: string }
async function ownChange(tx: Tx, actor: AttendanceReviewer, agentId: string, changeId: string, now: Date, lock: boolean): Promise<OwnChange> {
  const organizationId = actor.organizationId, access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
  if (!(await payAccess(tx, organizationId, access)).seesPay) refuse("MTM_ATTENDANCE_PAY_FORBIDDEN", 403)
  const card = await payCard(tx, organizationId, agentId)
  if (isOwnEmployeeCard(access, card, actor)) refuse("MTM_ATTENDANCE_PAY_OWN", 403)
  if (lock) await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
  await settleIn(tx, organizationId, today, now, agentId)
  const records = await readChanges(tx, organizationId, agentId), row = records.find((one) => one.id === changeId)
  if (!row) return refuse("MTM_ATTENDANCE_CHANGE_NOT_FOUND", 404)
  const rows = records.map((one) => termsRow(organizationId, one)), terms = rows.find((one) => one.id === changeId)!
  return { row, terms, state: changeState(terms, today), last: lastInLine(rows), today, isAdmin: access.isAdmin, timezone: access.timezone }
}
const liveDocument = (row: ChangeRecord, now: Date) => row.signDocuments.find((link) => link.signDocument.envelopes.some((envelope) => (OPEN_ENVELOPE_STATUSES as readonly string[]).includes(envelope.status) && (!envelope.expiresAt || envelope.expiresAt > now))) ?? null

function paperFacts(change: OwnChange): ChangePaperFacts {
  const { row, terms } = change
  if (row.kind === "start" || !row.issuedOn || !row.orderNumber) return refuse("MTM_ATTENDANCE_CHANGE_NO_PAPER")
  return { kind: row.kind as ChangeKind, effectiveFrom: terms.effectiveFrom, effectiveTo: terms.effectiveTo, initiative: row.initiative as ChangeInitiative, number: row.orderNumber, issuedOn: dayOf(row.issuedOn), details: terms.details }
}
async function keptInstructionOf(tx: Tx, organizationId: string, details: ChangeDetails, timezone: string): Promise<ReadyChange["paper"]["instruction"]> {
  if (!details.instruction) return null
  const row = await tx.mtmPositionInstruction.findFirst({ where: { organizationId, id: details.instruction.id }, select: { id: true, version: true, kind: true, body: true, fileKey: true, fileName: true, createdAt: true, createdBy: true } }) as InstructionRecord | null
  if (!row) return null
  // The position as the change names it: renamed since, the paper keeps its words.
  const named = { name: details.after.position ?? "", department: details.after.department ? { name: details.after.department } : null, team: details.after.team ? { name: details.after.team } : null }
  return { row, text: row.kind === "text" ? await instructionPdf(tx, organizationId, named, row, timezone, details.employee) : null }
}

/** The paper: the signed copy once both have signed by the code, else as it is to be signed — to print, too. */
export async function openChangePaper(actor: AttendanceReviewer, agentId: string, changeId: string, now = new Date()): Promise<{ bytes: Buffer; fileName: string }> {
  const organizationId = actor.organizationId
  const found = await prisma.$transaction(async (tx: Tx) => {
    const change = await ownChange(tx, actor, agentId, changeId, now, false), facts = paperFacts(change)
    await auditEmployeeDocument(tx, actor, agentId, "MTM_ATTENDANCE_DOCUMENT_OPENED", "mtm_employment_change", changeId, {})
    return { facts, instruction: await keptInstructionOf(tx, organizationId, facts.details, change.timezone), signed: change.row.signDocuments.find((link) => link.signDocument.envelopes.some((envelope) => envelope.status === "completed"))?.signDocumentId ?? null }
  }, { timeout: 15_000 })
  const fileName = fileNameOf(changeDocumentTitle(found.facts.kind, found.facts.number, "az"))
  if (found.signed) { const copy = await ensureSignedFile(organizationId, found.signed); if (copy) return { bytes: copy.bytes, fileName } }
  return { bytes: (await drawPaper(organizationId, found.facts, found.instruction, { withCompany: true, locale: "az", companySigner: null })).bytes, fileName }
}

/** Send the paper of a change nobody has now: it was to be signed on paper, was declined, taken back or ran out. */
export async function resendEmploymentChange(actor: AttendanceReviewer, agentId: string, changeId: string, raw: unknown, deps: SendEmployeeDocumentDeps) {
  const now = deps.now ?? new Date(), options = sendOptions(raw), organizationId = actor.organizationId
  const check = (change: OwnChange) => {
    if (change.state !== "unsigned" && change.state !== "late") refuse("MTM_ATTENDANCE_CHANGE_SIGNED")
    if (liveDocument(change.row, now)) refuse("MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT")
    return change
  }
  const found = await prisma.$transaction(async (tx: Tx) => {
    const change = check(await ownChange(tx, actor, agentId, changeId, now, false)), facts = paperFacts(change)
    return { facts, instruction: await keptInstructionOf(tx, organizationId, facts.details, change.timezone) }
  }, { timeout: 15_000 })
  return send(actor, agentId, found.facts, found.instruction, options, async (tx) => { check(await ownChange(tx, actor, agentId, changeId, now, true)); return changeId }, { ...deps, now })
}

/** Both signed it on paper: from that moment it is in force on its day. A link still out is taken back first. */
export async function signChangeOnPaper(actor: AttendanceReviewer, agentId: string, changeId: string, raw: unknown, deps: SendEmployeeDocumentDeps): Promise<{ id: string; state: ChangeState }> {
  const now = deps.now ?? new Date(), signedOn = (raw as { signedOn?: unknown } | null)?.signedOn
  if (!isDay(signedOn)) throw invalid("issuedOn:date")
  await takeBackLink(actor, agentId, changeId, deps, now)
  return prisma.$transaction(async (tx: Tx) => {
    const change = await ownChange(tx, actor, agentId, changeId, now, true)
    if (change.state !== "unsigned" && change.state !== "late") refuse("MTM_ATTENDANCE_CHANGE_SIGNED")
    if (signedOn > change.today) throw invalid("issuedOn:range")
    await tx.mtmEmploymentChange.update({ where: { id: changeId }, data: { paperSignedOn: dateOf(signedOn), signedAt: now } })
    await audit(tx, actor.organizationId, actor.userId, agentId, "MTM_ATTENDANCE_CHANGE_SIGNED", changeId, { kind: change.row.kind, orderNumber: change.row.orderNumber, how: "paper", signedOn })
    await settleIn(tx, actor.organizationId, change.today, now, agentId)
    return { id: changeId, state: changeState({ ...change.terms, signed: true }, change.today) }
  }, { timeout: 15_000 })
}

async function takeBackLink(actor: AttendanceReviewer, agentId: string, changeId: string, deps: SendEmployeeDocumentDeps, now: Date) {
  const out = await prisma.$transaction(async (tx: Tx) => liveDocument((await ownChange(tx, actor, agentId, changeId, now, false)).row, now)?.signDocumentId ?? null, { timeout: 15_000 }) as string | null
  if (out) await recallEmployeeDocument(actor, out, { actor: deps.actor, now })
}

/** Cancel a change. One already written to the card gives the card back what it had, unless the card has moved on. */
export async function cancelEmploymentChange(actor: AttendanceReviewer, agentId: string, changeId: string, raw: unknown, deps: SendEmployeeDocumentDeps): Promise<{ id: string }> {
  const now = deps.now ?? new Date(), organizationId = actor.organizationId, given = (raw as { reason?: unknown } | null)?.reason
  const reason = typeof given === "string" ? given.replace(/\s+/g, " ").trim().slice(0, CANCEL_REASON_MAX) : ""
  if (!reason) throw invalid("reason:required")
  const allowed = (change: OwnChange) => {
    if (change.state === "cancelled") refuse("MTM_ATTENDANCE_CHANGE_CANCELLED")
    if (!mayCancel(change.terms, change.state, change.last, change.isAdmin)) refuse(change.isAdmin ? "MTM_ATTENDANCE_CHANGE_STANDS" : "MTM_ATTENDANCE_CHANGE_ADMIN_ONLY", change.isAdmin ? 409 : 403)
  }
  await prisma.$transaction(async (tx: Tx) => allowed(await ownChange(tx, actor, agentId, changeId, now, false)), { timeout: 15_000 })
  await takeBackLink(actor, agentId, changeId, deps, now)
  return prisma.$transaction(async (tx: Tx) => {
    const change = await ownChange(tx, actor, agentId, changeId, now, true)
    allowed(change)
    await tx.mtmEmploymentChange.update({ where: { id: changeId }, data: { cancelledAt: now, cancelledBy: actor.userId, cancelReason: reason } })
    let returned = false
    if (change.row.kind === "transfer" && change.row.appliedAt) {
      const card = await payCard(tx, organizationId, agentId), { before, after } = change.terms.details
      if ((card.position ?? null) === after.position && card.departmentId === after.departmentId && card.teamId === after.teamId) { await writeTerms(tx, organizationId, agentId, before); returned = true }
    }
    await audit(tx, organizationId, actor.userId, agentId, "MTM_ATTENDANCE_CHANGE_CANCELLED", changeId, { kind: change.row.kind, orderNumber: change.row.orderNumber, wasSigned: change.row.signedAt !== null, cardReturned: returned })
    return { id: changeId }
  }, { timeout: 15_000 })
}
