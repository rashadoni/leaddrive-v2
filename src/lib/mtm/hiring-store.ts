/**
 * Where vacancies and candidates live (rules: src/lib/mtm/hiring.ts).
 *
 * Who: an administrator or HR see every vacancy, open and close them, write candidates in, take them on and erase them.
 * Whoever leads a vacancy — a manager named in it — sees that vacancy alone and works with its candidates: calls, meetings,
 * the offer, a refusal; taking on is left to HR. Nobody else sees a candidate: not sales, not campaigns.
 *
 * The name, the number, the note and the file's name are sealed with the organization's key; the MTM journal and the
 * notices say which vacancy, never who. Six months after a vacancy was closed its candidates and their files are erased;
 * how many there were stays. Called inside the tenant's context: the tables are under FORCE RLS.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { blindIndexForTenant, decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { checkPermission, type Role } from "@/lib/permissions"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { isValidTimezone, localDateTimeToUtc } from "@/lib/timezone"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { hiringNotice, type HiringNoticeWhat } from "@/lib/notifications/crm-notice-text"
import { readAttendanceFeature } from "@/lib/mtm/attendance-feature"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { resolveAttendanceReviewerScope, type AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { createAttendanceEmployee } from "@/lib/mtm/attendance-employee-create"
import { isCrmAdminRole, isPersonnelManager } from "@/lib/mtm/attendance-manager"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { companyFacts } from "@/lib/mtm/leave-orders"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { findPhoneOwner } from "@/lib/mtm/mobile-login-phone"
import { payAccess } from "@/lib/mtm/pay-store"
import { personnelManagerIds } from "@/lib/mtm/personnel-managers"
import { PERSONNEL_HIRING_NOTIFICATION_ENTITY, PERSONNEL_HIRING_NOTIFICATION_KIND } from "@/lib/mtm/personnel-notices"
import { openPay, readPositionBook, unitName } from "@/lib/mtm/positions-store"
import { positionOf, POSITION_NAME_MAX } from "@/lib/mtm/positions"
import { dropResume, keepResume, readResume, type KeptResume } from "@/lib/mtm/hiring-files"
import { hiringPageOpen, readVacancyToken, vacancyToken } from "@/lib/mtm/hiring-link"
import {
  CANDIDATE_NOTE_MAX, HIRING_LINK_SOURCES, HIRING_SETTING_KEY, RESUME_TYPES, candidateStep, candidateTodo, eraseOn, readCandidate, readVacancy, resumeShown, waitingToday,
  type CandidateEventKind, type CandidateFields, type CandidateState, type CandidateStep, type CandidateTodo, type HiringSource, type HiringStage, type RejectReason, type VacancyFields, type WaitingKind,
} from "@/lib/mtm/hiring"

type Tx = Prisma.TransactionClient
export const CANDIDATES_TABLE = "mtm_candidates"
const AUDIT_KIND = "mtm_attendance_hiring"
/** Read at once: a vacancy with more has been open for years. */
const CANDIDATES_MAX = 2000
const VACANCIES_MAX = 300

const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }
const vacancyInvalid = (what: string, status = 400) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_VACANCY_INVALID", what, status)
const candidateInvalid = (what: string, status = 400) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_CANDIDATE_INVALID", what, status)
/** Which vacancy or candidate and what was done; never a name. */
const audit = (tx: Tx, organizationId: string, actorUserId: string | null, action: string, entity: "mtm_vacancy" | "mtm_candidate", entityId: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId, actorUserId, entity, entityId, action, metadataKind: AUDIT_KIND, newData } })

interface Details { name: string; phone: string; email: string | null; note: string; fileName: string | null }
const seal = (organizationId: string, details: Details) => encryptForTenantBound(organizationId, CANDIDATES_TABLE, "details", JSON.stringify(details))
function open(organizationId: string, sealed: string): Details {
  const read = JSON.parse(decryptForTenantBound(organizationId, CANDIDATES_TABLE, "details", sealed)) as Partial<Details>
  return { name: read.name ?? "", phone: read.phone ?? "", email: read.email ?? null, note: read.note ?? "", fileName: read.fileName ?? null }
}

// ── Who may ────────────────────────────────────────────────────────────────────────────────────────────────

export interface HiringAccess { all: boolean; isAdmin: boolean; timezone: string; userId: string }
/** Whether the company uses the page at all; on unless somebody switched it off. */
export async function readHiringSwitch(tx: Tx, organizationId: string): Promise<boolean> {
  return (await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: HIRING_SETTING_KEY } }, select: { value: true } }))?.value !== false
}
async function hiringAccess(tx: Tx, actor: AttendanceReviewer): Promise<HiringAccess> {
  const organizationId = actor.organizationId
  await resolveAttendanceReviewerScope(tx, actor)
  if (!(await readHiringSwitch(tx, organizationId))) refuse("MTM_ATTENDANCE_HIRING_OFF", 404)
  const user = await tx.user.findFirst({ where: { organizationId, id: actor.userId }, select: { role: true, hiddenModules: true, mtmAttendanceAll: true } })
  const zone = (await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: "timezone" } }, select: { value: true } }))?.value
  return { all: isPersonnelManager(user), isAdmin: isCrmAdminRole(user?.role), timezone: typeof zone === "string" && isValidTimezone(zone) ? zone : "Asia/Baku", userId: actor.userId }
}
const managed = (access: HiringAccess) => { if (!access.all) refuse("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403) }
/** The vacancies this person sees: all, or the ones they lead. */
const seen = (organizationId: string, access: HiringAccess): Prisma.MtmVacancyWhereInput => ({ organizationId, ...(access.all ? {} : { leadUserId: access.userId }) })

/** Who may lead a vacancy: whoever runs Personnel, and a manager with a card of their own who opens it. */
export async function hiringLeads(tx: Tx, organizationId: string): Promise<Array<{ id: string; name: string }>> {
  const cards = await tx.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", role: { in: ["ADMIN", "MANAGER", "SUPERVISOR"] }, userId: { not: null } }, select: { userId: true }, take: 1000 })
  const users = await tx.user.findMany({
    where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false, OR: [{ role: { in: ["admin", "superadmin"] } }, { mtmAttendanceAll: true }, { id: { in: cards.flatMap((card) => (card.userId ? [card.userId] : [])) } }] },
    orderBy: [{ name: "asc" }, { id: "asc" }], take: 300, select: { id: true, name: true, role: true, hiddenModules: true },
  })
  return users.filter((user) => checkPermission(user.role as Role, "mtm", "write") && !effectiveHiddenModules(user.role, user.hiddenModules).includes("personnel")).map((user) => ({ id: user.id, name: user.name ?? "" }))
}

// ── What the screens read ───────────────────────────────────────────────────────────────────────────────────

const VACANCY_SELECT = { id: true, title: true, positionId: true, headcount: true, payFromCents: true, payToCents: true, payCurrency: true, wants: true, about: true, place: true, leadUserId: true, createdAt: true, updatedAt: true, closedAt: true, erasedAt: true, erasedCount: true } satisfies Prisma.MtmVacancySelect
type VacancyRecord = Prisma.MtmVacancyGetPayload<{ select: typeof VACANCY_SELECT }>
const CANDIDATE_SELECT = { id: true, vacancyId: true, stage: true, source: true, referredBy: true, stars: true, details: true, fileKey: true, fileMime: true, fileSize: true, consentAt: true, createdAt: true, meetAt: true, nextAt: true, agreedAt: true, rejectedAt: true, rejectReason: true, hiredAt: true, hiredAgentId: true } satisfies Prisma.MtmCandidateSelect
type CandidateRecord = Prisma.MtmCandidateGetPayload<{ select: typeof CANDIDATE_SELECT }>
const stateOf = (row: CandidateRecord): CandidateState & { createdAt: Date } => ({ stage: row.stage as HiringStage, meetAt: row.meetAt, nextAt: row.nextAt, agreedAt: row.agreedAt, rejectedAt: row.rejectedAt, createdAt: row.createdAt })

export interface VacancyRow {
  id: string
  title: string
  headcount: number
  /** How many are still wanted. */
  left: number
  pay: { fromCents: number | null; toCents: number | null; currency: string } | null
  wants: string[]
  about: string | null
  place: string | null
  positionId: string | null
  lead: { id: string; name: string } | null
  openedAt: string
  closedAt: string | null
  updatedAt: string
  stages: Record<HiringStage, number>
  rejected: number
  /** Everybody who applied, the erased ones too. */
  total: number
  erased: boolean
  /** Days from the opening to the closing, or to today. */
  days: number
}
const DAY = 86_400_000
function vacancyRow(row: VacancyRecord, counts: Array<{ stage: string; rejected: boolean; count: number }>, names: Map<string, string>, now: Date): VacancyRow {
  const of = (stage: HiringStage) => counts.filter((one) => one.stage === stage && !one.rejected).reduce((sum, one) => sum + one.count, 0)
  const stages = { new: of("new"), call: of("call"), meet: of("meet"), offer: of("offer"), hired: of("hired") }
  const rejected = counts.filter((one) => one.rejected).reduce((sum, one) => sum + one.count, 0)
  return {
    id: row.id, title: row.title, headcount: row.headcount, left: Math.max(0, row.headcount - stages.hired), pay: row.payCurrency ? { fromCents: row.payFromCents, toCents: row.payToCents, currency: row.payCurrency } : null,
    wants: row.wants, about: row.about, place: row.place, positionId: row.positionId, lead: row.leadUserId && names.has(row.leadUserId) ? { id: row.leadUserId, name: names.get(row.leadUserId)! } : null,
    openedAt: row.createdAt.toISOString(), closedAt: row.closedAt?.toISOString() ?? null, updatedAt: row.updatedAt.toISOString(), stages, rejected, total: row.erasedCount ?? counts.reduce((sum, one) => sum + one.count, 0), erased: row.erasedAt !== null,
    days: Math.max(0, Math.floor(((row.closedAt ?? now).getTime() - row.createdAt.getTime()) / DAY)),
  }
}
async function countsOf(tx: Tx, organizationId: string, ids: string[]): Promise<Map<string, Array<{ stage: string; rejected: boolean; count: number }>>> {
  const found = new Map<string, Array<{ stage: string; rejected: boolean; count: number }>>()
  if (!ids.length) return found
  const rows = await tx.$queryRaw<Array<{ vacancyId: string; stage: string; rejected: boolean; count: number }>>`
    SELECT "vacancyId", stage, ("rejectedAt" IS NOT NULL) AS rejected, count(*)::int AS count FROM mtm_candidates
    WHERE "organizationId" = ${organizationId} AND "vacancyId" = ANY(${ids}::text[]) GROUP BY 1, 2, 3`
  for (const { vacancyId, ...one } of rows) found.set(vacancyId, [...(found.get(vacancyId) ?? []), one])
  return found
}
async function userNames(tx: Tx, organizationId: string, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  return wanted.length ? new Map((await tx.user.findMany({ where: { organizationId, id: { in: wanted } }, select: { id: true, name: true } })).map((user) => [user.id, user.name ?? ""] as const)) : new Map()
}
async function vacancyRows(tx: Tx, organizationId: string, rows: VacancyRecord[], now: Date): Promise<VacancyRow[]> {
  const counts = await countsOf(tx, organizationId, rows.map((row) => row.id)), names = await userNames(tx, organizationId, rows.map((row) => row.leadUserId))
  return rows.map((row) => vacancyRow(row, counts.get(row.id) ?? [], names, now))
}

export interface CandidateRow {
  id: string
  vacancyId: string
  name: string
  stage: HiringStage
  todo: CandidateTodo
  source: HiringSource
  stars: number | null
  meetAt: string | null
  /** When to come back to them. */
  nextAt: string | null
  rejectReason: RejectReason | null
}
const candidateRow = (organizationId: string, row: CandidateRecord, now: Date): CandidateRow => ({
  id: row.id, vacancyId: row.vacancyId, name: open(organizationId, row.details).name, stage: row.stage as HiringStage, todo: candidateTodo(stateOf(row), now), source: row.source as HiringSource, stars: row.stars,
  meetAt: row.meetAt?.toISOString() ?? null, nextAt: row.nextAt?.toISOString() ?? null, rejectReason: row.rejectReason as RejectReason | null,
})

/** The end of today and the hours to come back at, by the company's clock. */
function clockOf(now: Date, timezone: string) {
  const at = (days: number, hour: string) => localDateTimeToUtc(`${currentDateKey(new Date(now.getTime() + days * DAY), timezone)}T${hour}`, timezone)
  return { now, endOfToday: at(0, "23:59"), tomorrow: at(1, "10:00"), later: at(2, "10:00") }
}

export interface HiringPage {
  today: string
  timezone: string
  /** Whether this person opens and closes vacancies; a lead sees only their own. */
  manages: boolean
  waiting: Array<{ kind: WaitingKind; count: number; first: CandidateRow & { vacancy: string } }>
  vacancies: VacancyRow[]
  closed: VacancyRow[]
}
export async function readHiringPage(actor: AttendanceReviewer, now = new Date()): Promise<HiringPage> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor), where = seen(organizationId, access), clock = clockOf(now, access.timezone)
    const live = await tx.mtmVacancy.findMany({ where: { ...where, closedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: VACANCIES_MAX, select: VACANCY_SELECT }) as VacancyRecord[]
    const closed = await tx.mtmVacancy.findMany({ where: { ...where, closedAt: { not: null } }, orderBy: [{ closedAt: "desc" }, { id: "desc" }], take: 20, select: VACANCY_SELECT }) as VacancyRecord[]
    const people = live.length ? await tx.mtmCandidate.findMany({ where: { organizationId, vacancyId: { in: live.map((row) => row.id) }, rejectedAt: null, stage: { not: "hired" } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: CANDIDATES_MAX, select: CANDIDATE_SELECT }) as CandidateRecord[] : []
    const titles = new Map(live.map((row) => [row.id, row.title] as const))
    const waiting = waitingToday(people.map((row) => ({ ...stateOf(row), row })), clock).filter((one) => access.all || one.kind !== "agreed")
    return {
      today: currentDateKey(now, access.timezone), timezone: access.timezone, manages: access.all,
      waiting: waiting.map(({ kind, count, first }) => ({ kind, count, first: { ...candidateRow(organizationId, first.row, now), vacancy: titles.get(first.row.vacancyId) ?? "" } })),
      vacancies: await vacancyRows(tx, organizationId, live, now), closed: await vacancyRows(tx, organizationId, closed, now),
    }
  }, { timeout: 15_000 })
}

export interface VacancyChoices {
  /** The staffing table, places with nobody first. */
  positions: Array<{ id: string; name: string; unit: string; vacant: number; payCents: number | null }>
  leads: Array<{ id: string; name: string }>
  currency: string
  company: string
  me: string
}
/** What a new vacancy is chosen from. */
export async function readVacancyChoices(actor: AttendanceReviewer): Promise<VacancyChoices> {
  const organizationId = actor.organizationId, currency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor)
    managed(access)
    const { seesPay } = await payAccess(tx, organizationId, access), { positions, cards } = await readPositionBook(tx, organizationId)
    const held = new Map<string, number>()
    for (const card of cards) { const own = positionOf(card, positions); if (own) held.set(own.id, (held.get(own.id) ?? 0) + 1) }
    return {
      positions: positions.map((one) => { const pay = seesPay ? openPay(organizationId, one.pay) : null; return { id: one.id, name: one.name, unit: unitName(one), vacant: Math.max(0, one.headcount - (held.get(one.id) ?? 0)), payCents: pay && pay.currency === currency ? pay.cents : null } })
        .sort((a, b) => Number(b.vacant > 0) - Number(a.vacant > 0) || a.name.localeCompare(b.name, "az")),
      leads: await hiringLeads(tx, organizationId), currency, company: (await companyFacts(tx, organizationId)).company, me: actor.userId,
    }
  })
}

export interface VacancyBoard {
  vacancy: VacancyRow
  today: string
  timezone: string
  manages: boolean
  /** Who may have recommended somebody. */
  people: Array<{ id: string; name: string }>
  candidates: CandidateRow[]
  sources: Array<{ source: HiringSource; count: number }>
  /** Links for the places the advertisement is put up in; null — the page for candidates is not open. */
  links: Array<{ source: (typeof HIRING_LINK_SOURCES)[number]; path: string }> | null
  eraseOn: string | null
}
async function vacancyOf(tx: Tx, organizationId: string, access: HiringAccess, id: string, lock = false): Promise<VacancyRecord> {
  if (lock) await tx.$queryRaw`SELECT id FROM mtm_vacancies WHERE "organizationId" = ${organizationId} AND id = ${id} FOR UPDATE`
  const row = await tx.mtmVacancy.findFirst({ where: { ...seen(organizationId, access), id }, select: VACANCY_SELECT }) as VacancyRecord | null
  return row ?? refuse("MTM_ATTENDANCE_VACANCY_NOT_FOUND", 404)
}
export async function readVacancyBoard(actor: AttendanceReviewer, id: string, now = new Date()): Promise<VacancyBoard> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor), row = await vacancyOf(tx, organizationId, access, id)
    const people = await tx.mtmCandidate.findMany({ where: { organizationId, vacancyId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: CANDIDATES_MAX, select: CANDIDATE_SELECT }) as CandidateRecord[]
    const sources = new Map<HiringSource, number>()
    for (const one of people) sources.set(one.source as HiringSource, (sources.get(one.source as HiringSource) ?? 0) + 1)
    const token = hiringPageOpen() && !row.closedAt ? vacancyToken(organizationId, id) : null
    const colleagues = row.closedAt ? [] : await tx.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", ...ATTENDANCE_TRACKED_CARD_WHERE }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000, select: { id: true, name: true } })
    return {
      vacancy: (await vacancyRows(tx, organizationId, [row], now))[0], today: currentDateKey(now, access.timezone), timezone: access.timezone, manages: access.all, people: colleagues, candidates: people.map((one) => candidateRow(organizationId, one, now)),
      sources: [...sources].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
      links: token ? HIRING_LINK_SOURCES.map((source) => ({ source, path: `/is/${token}?m=${source}` })) : null,
      eraseOn: row.closedAt && !row.erasedAt ? eraseOn(row.closedAt).toISOString().slice(0, 10) : null,
    }
  }, { timeout: 15_000 })
}

export interface CandidateCard extends CandidateRow {
  vacancy: { id: string; title: string; place: string | null; pay: VacancyRow["pay"]; closed: boolean; left: number }
  /** The company as its papers name it: the messages a candidate is sent are signed with it. */
  company: string
  /** The company's word at the sign-in of Time. */
  companySlug: string
  phone: string
  email: string | null
  note: string
  referredBy: string | null
  appliedAt: string
  /** They applied themselves. */
  own: boolean
  /** `word` is only saved; the rest is shown beside the questions. */
  file: { name: string; size: number; kind: "pdf" | "image" | "word" } | null
  agreed: boolean
  hiredAgentId: string | null
  history: Array<{ kind: CandidateEventKind; about: string | null; at: string; by: string | null }>
  manages: boolean
  today: string
  timezone: string
}
async function candidateOf(tx: Tx, organizationId: string, access: HiringAccess, id: string, lock = false): Promise<{ row: CandidateRecord; vacancy: VacancyRecord }> {
  if (lock) await tx.$queryRaw`SELECT id FROM mtm_candidates WHERE "organizationId" = ${organizationId} AND id = ${id} FOR UPDATE`
  const row = await tx.mtmCandidate.findFirst({ where: { organizationId, id, vacancy: { is: seen(organizationId, access) } }, select: CANDIDATE_SELECT }) as CandidateRecord | null
  if (!row) return refuse("MTM_ATTENDANCE_CANDIDATE_NOT_FOUND", 404)
  return { row, vacancy: await vacancyOf(tx, organizationId, access, row.vacancyId) }
}
async function candidateCard(tx: Tx, organizationId: string, access: HiringAccess, id: string, now: Date): Promise<CandidateCard> {
  const { row, vacancy } = await candidateOf(tx, organizationId, access, id), details = open(organizationId, row.details)
  const events = await tx.mtmCandidateEvent.findMany({ where: { organizationId, candidateId: id }, orderBy: [{ at: "desc" }, { id: "desc" }], take: 100, select: { kind: true, about: true, at: true, byUserId: true } })
  const names = await userNames(tx, organizationId, events.map((event) => event.byUserId))
  const [vacancyNow] = await vacancyRows(tx, organizationId, [vacancy], now), organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { slug: true } })
  const referred = row.referredBy ? (await tx.mtmAgent.findFirst({ where: { organizationId, id: row.referredBy }, select: { name: true } }))?.name ?? null : null
  return {
    ...candidateRow(organizationId, row, now), vacancy: { id: vacancy.id, title: vacancy.title, place: vacancy.place, pay: vacancyNow.pay, closed: vacancy.closedAt !== null, left: vacancyNow.left },
    company: (await companyFacts(tx, organizationId)).company, companySlug: organization?.slug ?? "",
    phone: details.phone, email: details.email, note: details.note, referredBy: referred, appliedAt: row.createdAt.toISOString(), own: row.consentAt !== null,
    file: row.fileKey ? { name: details.fileName ?? "CV", size: row.fileSize ?? 0, kind: row.fileMime === RESUME_TYPES.pdf ? "pdf" as const : resumeShown(row.fileMime) ? "image" as const : "word" as const } : null, agreed: row.agreedAt !== null, hiredAgentId: row.hiredAgentId,
    history: events.map((event) => ({ kind: event.kind as CandidateEventKind, about: event.about, at: event.at.toISOString(), by: event.byUserId ? names.get(event.byUserId) ?? null : null })), manages: access.all, today: currentDateKey(now, access.timezone), timezone: access.timezone,
  }
}
export async function readCandidateCard(actor: AttendanceReviewer, id: string, now = new Date()): Promise<CandidateCard> {
  return prisma.$transaction(async (tx: Tx) => candidateCard(tx, actor.organizationId, await hiringAccess(tx, actor), id, now))
}

// ── Vacancies ──────────────────────────────────────────────────────────────────────────────────────────────

const vacancyData = (fields: VacancyFields, currency: string) => ({
  title: fields.title, positionId: fields.positionId, headcount: fields.headcount, payFromCents: fields.pay?.fromCents ?? null, payToCents: fields.pay?.toCents ?? null, payCurrency: fields.pay ? currency : null,
  wants: fields.wants, about: fields.about, place: fields.place, leadUserId: fields.leadUserId,
})
export async function saveVacancy(actor: AttendanceReviewer, id: string | null, raw: unknown): Promise<{ id: string }> {
  const read = readVacancy(raw), organizationId = actor.organizationId, currency = await resolveOrgDefaultCurrency(organizationId)
  if (!read.ok) throw vacancyInvalid(read.problem)
  const fields = read.fields
  return prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor)
    managed(access)
    const kept = id ? await vacancyOf(tx, organizationId, access, id, true) : null
    if (kept?.closedAt) refuse("MTM_ATTENDANCE_VACANCY_CLOSED")
    if (fields.leadUserId && fields.leadUserId !== kept?.leadUserId && !(await hiringLeads(tx, organizationId)).some((one) => one.id === fields.leadUserId)) throw vacancyInvalid("lead:unknown")
    if (fields.positionId && fields.positionId !== kept?.positionId && !(await tx.mtmPosition.findFirst({ where: { organizationId, id: fields.positionId, archivedAt: null }, select: { id: true } }))) throw vacancyInvalid("position:unknown")
    // The currency an advertisement was written in stays with it.
    const data = vacancyData(fields, kept?.payCurrency ?? currency)
    const row = kept ? await tx.mtmVacancy.update({ where: { id: kept.id }, data, select: { id: true } }) : await tx.mtmVacancy.create({ data: { organizationId, ...data, createdBy: actor.userId }, select: { id: true } })
    await audit(tx, organizationId, actor.userId, kept ? "MTM_ATTENDANCE_VACANCY_CHANGED" : "MTM_ATTENDANCE_VACANCY_OPENED", "mtm_vacancy", row.id, { title: fields.title, headcount: fields.headcount })
    return row
  })
}
/** Closed — nobody applies any more and in six months its candidates are erased; opened again before that, it goes on. */
export async function closeVacancy(actor: AttendanceReviewer, id: string, closed: boolean, now = new Date()): Promise<{ id: string; closed: boolean }> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor)
    managed(access)
    const row = await vacancyOf(tx, organizationId, access, id, true)
    if ((row.closedAt !== null) === closed) return { id, closed }
    if (!closed && row.erasedAt) refuse("MTM_ATTENDANCE_VACANCY_ERASED")
    await tx.mtmVacancy.update({ where: { id }, data: closed ? { closedAt: now, closedBy: actor.userId } : { closedAt: null, closedBy: null } })
    await audit(tx, organizationId, actor.userId, closed ? "MTM_ATTENDANCE_VACANCY_CLOSED" : "MTM_ATTENDANCE_VACANCY_REOPENED", "mtm_vacancy", id, { title: row.title })
    return { id, closed }
  })
}

// ── Candidates ─────────────────────────────────────────────────────────────────────────────────────────────

/** The number itself is sealed; this is how the same one is found again. */
function phoneIndex(organizationId: string, phone: string): string {
  const index = blindIndexForTenant(organizationId, `hiring-phone:${phone}`)
  if (!index) throw new Error("No key for the candidate's number")
  return index
}
const event = (tx: Tx, organizationId: string, candidateId: string, kind: CandidateEventKind, byUserId: string | null, about: string | null = null, at?: Date) =>
  tx.mtmCandidateEvent.create({ data: { organizationId, candidateId, kind, about, byUserId, ...(at ? { at } : {}) } })
const fileData = (kept: KeptResume | null) => (kept ? { fileKey: kept.fileKey, fileMime: kept.fileMime, fileSize: kept.fileSize } : {})

export async function addCandidate(actor: AttendanceReviewer, vacancyId: string, raw: unknown, file: { bytes: Buffer; fileName: string } | null, now = new Date()): Promise<{ id: string }> {
  const read = readCandidate(raw), organizationId = actor.organizationId
  if (!read.ok) throw candidateInvalid(read.problem)
  const fields = read.fields, kept = file ? await keepResume(organizationId, file) : null
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      const access = await hiringAccess(tx, actor), vacancy = await vacancyOf(tx, organizationId, access, vacancyId, true)
      if (vacancy.closedAt) refuse("MTM_ATTENDANCE_VACANCY_CLOSED")
      if (fields.referredBy && !(await tx.mtmAgent.findFirst({ where: { organizationId, id: fields.referredBy, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true } }))) throw candidateInvalid("referredBy:unknown")
      const index = phoneIndex(organizationId, fields.phone), same = await tx.mtmCandidate.findFirst({ where: { organizationId, vacancyId, phoneIndex: index }, select: { id: true } })
      if (same) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_CANDIDATE_INVALID", "phone:taken", 409, { candidateId: same.id })
      const row = await tx.mtmCandidate.create({ data: { organizationId, vacancyId, source: fields.source, referredBy: fields.referredBy, details: seal(organizationId, { name: fields.name, phone: fields.phone, email: fields.email, note: fields.note, fileName: kept?.fileName ?? null }), phoneIndex: index, ...fileData(kept), createdBy: actor.userId, createdAt: now }, select: { id: true } })
      await event(tx, organizationId, row.id, "added", actor.userId, null, now)
      await audit(tx, organizationId, actor.userId, "MTM_ATTENDANCE_CANDIDATE_ADDED", "mtm_candidate", row.id, { vacancyId, source: fields.source, file: kept !== null })
      return row
    })
  } catch (error) {
    if (kept) await dropResume(organizationId, kept.fileKey)
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw candidateInvalid("phone:taken", 409)
    throw error
  }
}

/** What the card of a candidate is changed by hand: the note, the stars, a mistake in the name or the number. */
export async function changeCandidate(actor: AttendanceReviewer, id: string, raw: unknown, now = new Date()): Promise<CandidateCard> {
  const r = (raw && typeof raw === "object" ? raw : {}) as { stars?: unknown; note?: unknown; name?: unknown; phone?: unknown; email?: unknown }, organizationId = actor.organizationId
  if (r.stars !== undefined && r.stars !== null && (!Number.isInteger(r.stars) || (r.stars as number) < 1 || (r.stars as number) > 5)) throw candidateInvalid("stars:range")
  if (r.note !== undefined && (typeof r.note !== "string" || r.note.length > CANDIDATE_NOTE_MAX)) throw candidateInvalid("note:long")
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      const access = await hiringAccess(tx, actor), { row } = await candidateOf(tx, organizationId, access, id, true), details = open(organizationId, row.details)
      const read = readCandidate({ source: "hand", name: r.name ?? details.name, phone: r.phone ?? details.phone, email: r.email ?? details.email ?? "", note: r.note ?? details.note })
      if (!read.ok) throw candidateInvalid(read.problem)
      const { name, phone, email, note } = read.fields
      await tx.mtmCandidate.update({ where: { id }, data: { details: seal(organizationId, { ...details, name, phone, email, note }), phoneIndex: phoneIndex(organizationId, phone), ...(r.stars === undefined ? {} : { stars: r.stars as number | null }) } })
      return candidateCard(tx, organizationId, access, id, now)
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw candidateInvalid("phone:taken", 409)
    throw error
  }
}

const REFUSED = { done: "MTM_ATTENDANCE_CANDIDATE_DECIDED", stage: "MTM_ATTENDANCE_CANDIDATE_MOVED" } as const
export async function stepCandidate(actor: AttendanceReviewer, id: string, raw: unknown, now = new Date()): Promise<CandidateCard> {
  const r = (raw && typeof raw === "object" ? raw : {}) as { action?: unknown; at?: unknown; reason?: unknown; stage?: unknown; seen?: unknown }, organizationId = actor.organizationId
  const { card, agreed } = await prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor), { row, vacancy } = await candidateOf(tx, organizationId, access, id, true)
    if (vacancy.closedAt && r.action !== "reject") refuse("MTM_ATTENDANCE_VACANCY_CLOSED")
    // What the person saw when they pressed: somebody else has moved the card meanwhile.
    if (typeof r.seen === "string" && r.seen !== row.stage) refuse("MTM_ATTENDANCE_CANDIDATE_MOVED")
    let at: Date | null = null
    if (r.action === "meet" && typeof r.at === "string") try { at = localDateTimeToUtc(r.at, access.timezone) } catch { at = null }
    const step = candidateStep(stateOf(row), { action: r.action, at, reason: r.reason, stage: r.stage } as CandidateStep, clockOf(now, access.timezone))
    if (!step) return refuse("MTM_ATTENDANCE_CANDIDATE_NOT_FOUND", 404)
    if (!step.ok) { if (step.why === "done" || step.why === "stage") return refuse(REFUSED[step.why]); throw candidateInvalid(step.why) }
    await tx.mtmCandidate.update({ where: { id }, data: step.patch })
    await event(tx, organizationId, id, step.event, actor.userId, step.about, now)
    await audit(tx, organizationId, actor.userId, "MTM_ATTENDANCE_CANDIDATE_STEP", "mtm_candidate", id, { vacancyId: vacancy.id, step: step.event, about: step.about })
    return { card: await candidateCard(tx, organizationId, access, id, now), agreed: step.event === "agreed" && !access.all ? vacancy.title : null }
  })
  // The lead has brought them to a «yes»: taking on is HR's.
  if (agreed) await tell(organizationId, await prisma.$transaction((tx: Tx) => personnelManagerIds(tx, organizationId, actor.userId)), "agreed", agreed, id)
  return card
}

export async function putResume(actor: AttendanceReviewer, id: string, file: { bytes: Buffer; fileName: string }, now = new Date()): Promise<CandidateCard> {
  const organizationId = actor.organizationId, kept = await keepResume(organizationId, file)
  try {
    const { card, old } = await prisma.$transaction(async (tx: Tx) => {
      const access = await hiringAccess(tx, actor), { row } = await candidateOf(tx, organizationId, access, id, true)
      await tx.mtmCandidate.update({ where: { id }, data: { ...fileData(kept), details: seal(organizationId, { ...open(organizationId, row.details), fileName: kept.fileName }) } })
      await event(tx, organizationId, id, "file", actor.userId, null, now)
      return { card: await candidateCard(tx, organizationId, access, id, now), old: row.fileKey }
    })
    if (old) await dropResume(organizationId, old)
    return card
  } catch (error) { await dropResume(organizationId, kept.fileKey); throw error }
}
export async function openResume(actor: AttendanceReviewer, id: string): Promise<{ bytes: Buffer; mime: string; fileName: string }> {
  const organizationId = actor.organizationId
  const row = await prisma.$transaction(async (tx: Tx) => {
    const { row: found } = await candidateOf(tx, organizationId, await hiringAccess(tx, actor), id)
    if (!found.fileKey || !found.fileMime) return refuse("MTM_ATTENDANCE_CANDIDATE_NO_FILE", 404)
    await audit(tx, organizationId, actor.userId, "MTM_ATTENDANCE_CANDIDATE_FILE_OPENED", "mtm_candidate", id, { mime: found.fileMime })
    return { key: found.fileKey, mime: found.fileMime, fileName: open(organizationId, found.details).fileName ?? "CV" }
  })
  const bytes = await readResume(organizationId, row.key)
  return bytes ? { bytes, mime: row.mime, fileName: row.fileName } : refuse("MTM_ATTENDANCE_CANDIDATE_NO_FILE", 404)
}
/** Erased at once, with the file: they asked for it, or were written in by mistake. */
export async function removeCandidate(actor: AttendanceReviewer, id: string): Promise<{ id: string }> {
  const organizationId = actor.organizationId
  const key = await prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor)
    managed(access)
    const { row } = await candidateOf(tx, organizationId, access, id, true)
    await tx.mtmCandidate.delete({ where: { id } })
    await audit(tx, organizationId, actor.userId, "MTM_ATTENDANCE_CANDIDATE_ERASED", "mtm_candidate", id, { vacancyId: row.vacancyId })
    return row.fileKey
  })
  if (key) await dropResume(organizationId, key)
  return { id }
}

// ── Taking on ──────────────────────────────────────────────────────────────────────────────────────────────

export interface HireChoices { name: string; phone: string; position: string; departmentId: string | null; teamId: string | null; hireDate: string; departments: Array<{ id: string; name: string }>; teams: Array<{ id: string; name: string; departmentId: string | null }> }
/** The employee's card, filled in from the candidate and the staffing table, to be looked over. */
export async function readHireChoices(actor: AttendanceReviewer, id: string, now = new Date()): Promise<HireChoices> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await hiringAccess(tx, actor)
    managed(access)
    const { row, vacancy } = await candidateOf(tx, organizationId, access, id), details = open(organizationId, row.details)
    const place = vacancy.positionId ? await tx.mtmPosition.findFirst({ where: { organizationId, id: vacancy.positionId }, select: { name: true, departmentId: true, teamId: true } }) : null
    const departments = await tx.mtmDepartment.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 })
    const teams = await tx.mtmTeam.findMany({ where: { organizationId }, select: { id: true, name: true, departmentId: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 })
    return { name: details.name, phone: details.phone, position: (place?.name ?? vacancy.title).slice(0, POSITION_NAME_MAX), departmentId: place?.departmentId ?? null, teamId: place?.teamId ?? null, hireDate: currentDateKey(new Date(now.getTime() + DAY), access.timezone), departments, teams }
  })
}
/**
 * An employee's card from a candidate: the same door as «Əməkdaş əlavə et». `link` — somebody with this number is an employee
 * already (they were added by hand, or the first press made the card and was cut off): the candidate is tied to that card.
 */
export async function hireCandidate(actor: AttendanceReviewer, id: string, raw: unknown, now = new Date()): Promise<{ agentId: string; name: string; left: number; vacancyId: string }> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, organizationId = actor.organizationId
  const ready = async (tx: Tx, lock: boolean) => {
    const access = await hiringAccess(tx, actor)
    managed(access)
    const found = await candidateOf(tx, organizationId, access, id, lock)
    if (found.row.stage === "hired" || found.row.rejectedAt) refuse("MTM_ATTENDANCE_CANDIDATE_DECIDED")
    if (found.vacancy.closedAt) refuse("MTM_ATTENDANCE_VACANCY_CLOSED")
    return found
  }
  const phone = await prisma.$transaction(async (tx: Tx) => open(organizationId, (await ready(tx, false)).row.details).phone)
  let agentId: string
  if (r.link === true) {
    agentId = await prisma.$transaction(async (tx: Tx) => {
      await attendanceEmployeeManager(tx, actor)
      const owner = await findPhoneOwner(tx, organizationId, typeof r.phone === "string" && r.phone ? r.phone : phone)
      const card = owner.kind === "found" ? await tx.mtmAgent.findFirst({ where: { organizationId, id: owner.agentId, status: "ACTIVE", ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true } }) : null
      return card?.id ?? refuse("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    })
  } else {
    const { name, position, departmentId, teamId, hireDate } = r
    agentId = (await createAttendanceEmployee(actor, { name, phone: r.phone ?? phone, position: position ?? null, departmentId: departmentId ?? null, teamId: teamId ?? null, hireDate: hireDate ?? null })).agentId
  }
  return prisma.$transaction(async (tx: Tx) => {
    const { row, vacancy } = await ready(tx, true), card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId }, select: { name: true } })
    await tx.mtmCandidate.update({ where: { id }, data: { stage: "hired", hiredAt: now, hiredAgentId: agentId, agreedAt: row.agreedAt ?? now, nextAt: null, nextToldAt: null } })
    await event(tx, organizationId, id, "hired", actor.userId, null, now)
    await audit(tx, organizationId, actor.userId, "MTM_ATTENDANCE_CANDIDATE_HIRED", "mtm_candidate", id, { vacancyId: vacancy.id, agentId })
    const [after] = await vacancyRows(tx, organizationId, [vacancy], now)
    return { agentId, name: card?.name ?? "", left: after.left, vacancyId: vacancy.id }
  })
}

// ── The candidate's own page ────────────────────────────────────────────────────────────────────────────────

export interface VacancyAdvert { company: string; title: string; pay: VacancyRow["pay"]; wants: string[]; about: string | null; place: string | null }
/** Null — nothing is said of why: a made-up link, a closed vacancy and a page that is not open look the same. */
const namedBy = (token: unknown) => (hiringPageOpen() ? readVacancyToken(token) : null)
export async function readVacancyAdvert(token: unknown): Promise<VacancyAdvert | null> {
  const named = namedBy(token)
  if (!named) return null
  const { organizationId, vacancyId } = named
  return runWithTenant(organizationId, () => prisma.$transaction(async (tx: Tx) => {
    const row = await liveVacancy(tx, organizationId, vacancyId)
    return row ? { company: (await companyFacts(tx, organizationId)).company, title: row.title, pay: row.payCurrency ? { fromCents: row.payFromCents, toCents: row.payToCents, currency: row.payCurrency } : null, wants: row.wants, about: row.about, place: row.place } : null
  }))
}
async function liveVacancy(tx: Tx, organizationId: string, vacancyId: string): Promise<VacancyRecord | null> {
  if (!(await readAttendanceFeature(tx, organizationId)) || !(await readHiringSwitch(tx, organizationId))) return null
  return await tx.mtmVacancy.findFirst({ where: { organizationId, id: vacancyId, closedAt: null }, select: VACANCY_SELECT }) as VacancyRecord | null
}
/** Somebody applies. The answer never says whether this number has applied before: the first letter is renewed. */
export async function applyForVacancy(token: unknown, raw: unknown, file: { bytes: Buffer; fileName: string } | null, now = new Date()): Promise<{ applied: boolean }> {
  const named = namedBy(token)
  if (!named) return { applied: false }
  const { organizationId, vacancyId } = named, r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const source = HIRING_LINK_SOURCES.find((one) => one === r.source) ?? "site", read = readCandidate({ name: r.name, phone: r.phone, email: r.email, source })
  if (!read.ok) throw candidateInvalid(read.problem)
  if (r.consent !== true) throw candidateInvalid("consent:required")
  const fields: CandidateFields = read.fields
  return runWithTenant(organizationId, async () => {
    if (!(await prisma.$transaction((tx: Tx) => liveVacancy(tx, organizationId, vacancyId)))) return { applied: false }
    const kept = file ? await keepResume(organizationId, file) : null, index = phoneIndex(organizationId, fields.phone)
    try {
      const done = await prisma.$transaction(async (tx: Tx) => {
        // Two letters from one number at once wait for each other here.
        await tx.$queryRaw`SELECT id FROM mtm_vacancies WHERE "organizationId" = ${organizationId} AND id = ${vacancyId} FOR UPDATE`
        const vacancy = await liveVacancy(tx, organizationId, vacancyId)
        if (!vacancy) return null
        const same = await tx.mtmCandidate.findFirst({ where: { organizationId, vacancyId, phoneIndex: index }, select: CANDIDATE_SELECT }) as CandidateRecord | null
        if (same) {
          // Their name and stage stay as HR know them; a newer resume takes the place of the old one.
          await tx.mtmCandidate.update({ where: { id: same.id }, data: { ...(kept ? { ...fileData(kept), details: seal(organizationId, { ...open(organizationId, same.details), fileName: kept.fileName }) } : {}), consentAt: now } })
          // `now` was read before the wait for the lock: this letter may have been sent before the one that was written first.
          await event(tx, organizationId, same.id, "again", null, null, new Date(Math.max(now.getTime(), same.createdAt.getTime() + 1)))
          return { vacancy, id: same.id, old: kept ? same.fileKey : null, first: false }
        }
        const row = await tx.mtmCandidate.create({ data: { organizationId, vacancyId, source, details: seal(organizationId, { name: fields.name, phone: fields.phone, email: fields.email, note: "", fileName: kept?.fileName ?? null }), phoneIndex: index, ...fileData(kept), consentAt: now, createdAt: now }, select: { id: true } })
        await event(tx, organizationId, row.id, "applied", null, source, now)
        return { vacancy, id: row.id, old: null, first: true }
      })
      if (!done) { if (kept) await dropResume(organizationId, kept.fileKey); return { applied: false } }
      if (done.old) await dropResume(organizationId, done.old)
      if (done.first) await tellLead(organizationId, done.vacancy.leadUserId, "applied", done.vacancy.title, done.id)
      return { applied: true }
    } catch (error) { if (kept) await dropResume(organizationId, kept.fileKey); throw error }
  })
}

// ── Notices and the clock ───────────────────────────────────────────────────────────────────────────────────

/** Never costs what was done. The vacancy is named, the person is not: a notice outlives the six months. */
async function tell(organizationId: string, userIds: string[], what: HiringNoticeWhat, vacancy: string, candidateId: string) {
  try {
    await notifyPeopleInLanguage({ organizationId, userIds, type: "info", text: hiringNotice(what, vacancy), entityType: PERSONNEL_HIRING_NOTIFICATION_ENTITY, entityId: candidateId, kind: PERSONNEL_HIRING_NOTIFICATION_KIND })
  } catch (error) { console.error("[hiring] notice:", error instanceof Error ? error.name : typeof error) }
}
/** Whoever leads the vacancy; nobody, or somebody who has left, — whoever runs Personnel. */
async function tellLead(organizationId: string, leadUserId: string | null, what: HiringNoticeWhat, vacancy: string, candidateId: string) {
  const people = await prisma.$transaction(async (tx: Tx) => {
    const lead = leadUserId ? await tx.user.findFirst({ where: { organizationId, id: leadUserId, isActive: true, anonymizedAt: null }, select: { id: true } }) : null
    return lead ? [lead.id] : personnelManagerIds(tx, organizationId)
  })
  await tell(organizationId, people, what, vacancy, candidateId)
}

/** The tick, every ten minutes: a meeting in an hour, somebody to call again or to ask about an offer; and what is erased. */
export async function runHiring(now = new Date()): Promise<{ told: number; erased: number }> {
  const soon = new Date(now.getTime() + 65 * 60_000)
  const due = await runWithRlsBypass(() => prisma.$queryRaw<Array<{ id: string; organizationId: string; what: "meeting" | "call" | "answer"; title: string; leadUserId: string | null }>>`
    SELECT c.id, c."organizationId", CASE WHEN c.stage = 'meet' THEN 'meeting' WHEN c.stage = 'offer' THEN 'answer' ELSE 'call' END AS what, v.title, v."leadUserId"
    FROM mtm_candidates c JOIN mtm_vacancies v ON v.id = c."vacancyId" AND v."closedAt" IS NULL
    WHERE c."rejectedAt" IS NULL AND ((c.stage = 'meet' AND c."meetToldAt" IS NULL AND c."meetAt" > ${now} AND c."meetAt" <= ${soon})
      OR (c.stage IN ('call', 'offer') AND c."nextAt" IS NOT NULL AND c."nextAt" <= ${now} AND c."nextToldAt" IS NULL))
    ORDER BY c."organizationId", c.id LIMIT 500`)
  let told = 0
  for (const one of due) {
    try {
      told += await runWithTenant(one.organizationId, async () => {
        // Taken before it is told: two ticks at once tell it once.
        const taken = await prisma.mtmCandidate.updateMany({ where: { organizationId: one.organizationId, id: one.id, rejectedAt: null, ...(one.what === "meeting" ? { stage: "meet", meetToldAt: null, meetAt: { gt: now, lte: soon } } : { stage: one.what === "answer" ? "offer" : "call", nextToldAt: null, nextAt: { lte: now } }) }, data: one.what === "meeting" ? { meetToldAt: now } : { nextToldAt: now } })
        if (!taken.count || !(await readHiringSwitch(prisma, one.organizationId)) || !(await readAttendanceFeature(prisma, one.organizationId))) return 0
        await tellLead(one.organizationId, one.leadUserId, one.what, one.title, one.id)
        return 1
      })
    } catch (error) { console.error("[hiring] reminder skipped:", error instanceof Error ? error.name : typeof error) }
  }
  return { told, erased: await eraseOld(now) }
}
async function eraseOld(now: Date): Promise<number> {
  // Six months are counted exactly below; this only keeps the list short.
  const before = new Date(now.getTime() - 180 * DAY)
  const rows = await runWithRlsBypass(() => prisma.$queryRaw<Array<{ id: string; organizationId: string; closedAt: Date }>>`SELECT id, "organizationId", "closedAt" FROM mtm_vacancies WHERE "closedAt" IS NOT NULL AND "closedAt" <= ${before} AND "erasedAt" IS NULL ORDER BY "closedAt" LIMIT 20`)
  let erased = 0
  for (const row of rows) {
    if (eraseOn(row.closedAt) > now) continue
    try {
      erased += await runWithTenant(row.organizationId, async () => {
        return prisma.$transaction(async (tx: Tx) => {
          // Locked first: a vacancy opened again this minute keeps its people.
          const [locked] = await tx.$queryRaw<Array<{ closedAt: Date | null }>>`SELECT "closedAt" FROM mtm_vacancies WHERE "organizationId" = ${row.organizationId} AND id = ${row.id} AND "erasedAt" IS NULL FOR UPDATE`
          if (!locked?.closedAt || eraseOn(locked.closedAt) > now) return 0
          const files = await tx.mtmCandidate.findMany({ where: { organizationId: row.organizationId, vacancyId: row.id, fileKey: { not: null } }, select: { fileKey: true } })
          // A file that would not go keeps its row: the next tick tries again, and nothing is called erased that is not.
          for (const { fileKey } of files) if (fileKey && !(await dropResume(row.organizationId, fileKey))) throw new Error("resume not erased")
          const { count } = await tx.mtmCandidate.deleteMany({ where: { organizationId: row.organizationId, vacancyId: row.id } })
          await tx.mtmVacancy.update({ where: { id: row.id }, data: { erasedAt: now, erasedCount: count } })
          await audit(tx, row.organizationId, null, "MTM_ATTENDANCE_CANDIDATES_ERASED", "mtm_vacancy", row.id, { count })
          return count
        }, { timeout: 60_000 })
      })
    } catch (error) { console.error("[hiring] erasing skipped:", error instanceof Error ? error.message : typeof error) }
  }
  return erased
}
