/**
 * Where a questionnaire lives (rules: src/lib/mtm/file-questions.ts): HR ask, the person answers in «Kabinetim» or Time, HR let
 * the answers in. One row of `mtm_file_requests` for a person at a time.
 *
 * Until HR let an answer in, nothing of the personal file changes; then it goes there and the row forgets it — the answers and
 * the photographs of a closed request are gone from it (the database says the same). A photograph becomes a file of the card.
 * An account goes to the person's standing in the payroll, and only from a reader who sees the payroll.
 *
 * Who: an administrator or HR; HR do not let in their own. The person — only their own, by the same check as the rest of
 * «Kabinetim». Called inside the tenant's context: FORCE RLS.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { isValidTimezone } from "@/lib/timezone"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { fileAnswersNotice } from "@/lib/notifications/crm-notice-text"
import { mtmAppLanguage } from "@/lib/mtm/agent-language"
import { ATTENDANCE_FEATURE_SETTING_KEY } from "@/lib/mtm/attendance-feature"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { mayUseAttendanceSelf } from "@/lib/mtm/attendance-employee-contract"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { changeEmployeeDossier, readEmployeeDossierFile, readEmployeeDossierFiles } from "@/lib/mtm/employee-dossier-store"
import { emptyDossier, type EmployeeDossier } from "@/lib/mtm/employee-dossier"
import { EMPLOYEE_FILES_PER_CARD, employeeFileType } from "@/lib/mtm/employee-documents"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { isOwnEmployeeCard } from "@/lib/mtm/employee-documents-store"
import { dropEmployeeFileBytes, keepEmployeeFileBytes, readEmployeeFileBytes } from "@/lib/mtm/employee-file-bytes"
import {
  answerChanges, answersForPerson, answersFromFile, docKindOf, FILE_CHANGE_TOPICS, FILE_DAYS_MAX, FILE_PHOTO_SIDES, FILE_QUESTIONS, FILE_RETURN_NOTE_MAX, FILE_RETURN_REASONS, FILE_TOPICS,
  fileLacksEssentials, fileWithAnswers, isAnswered, linesInFile, linesOf, missingTopics, photoSides, questionsOfTopics, readFileAnswer, readKeptAnswers,
  type FileAnswers, type FileLine, type FilePhotoSide, type FileQuestion, type FileReturnReason, type FileTopic, type KeptPhotos,
} from "@/lib/mtm/file-questions"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import { keepPayAccount, readStandings } from "@/lib/mtm/payroll-facts"
import { payAccess, requirePayAccess } from "@/lib/mtm/pay-store"
import { personnelManagerIds } from "@/lib/mtm/personnel-managers"
import { PERSONNEL_FILE_NOTIFICATION_ENTITY, PERSONNEL_FILE_NOTIFICATION_KIND } from "@/lib/mtm/personnel-notices"
import { MTM_TEAM_MESSAGES_PUSH_CHANNEL, notifyAgents, pushBody } from "@/lib/mtm/push-notify"

type Tx = Prisma.TransactionClient
type Notify = typeof notifyAgents
export const FILE_REQUESTS_TABLE = "mtm_file_requests"
const AUDIT_KIND = "mtm_attendance_file_requests"
const DAY = 86_400_000
/** Asked without a day to answer by: a week later they are reminded once. */
const REMIND_AFTER_DAYS = 7
const REMIND_AGAIN_HOURS = 20

const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }
const invalid = (what: string, status = 400) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_REQUEST_INVALID", what, status)
const NOT_FOUND = "MTM_ATTENDANCE_FILE_REQUEST_NOT_FOUND"
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const body = (raw: unknown) => (raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {})

/** What the row holds sealed: the answers and why HR sent some of them back. */
interface Inside { answers: unknown; reasons: Partial<Record<FileQuestion, { reason: FileReturnReason; note: string | null }>> }
const seal = (organizationId: string, inside: Inside) => encryptForTenantBound(organizationId, FILE_REQUESTS_TABLE, "answers", JSON.stringify(inside))
function open(organizationId: string, sealed: string | null): Inside {
  if (!sealed) return { answers: {}, reasons: {} }
  try {
    const value = body(JSON.parse(decryptForTenantBound(organizationId, FILE_REQUESTS_TABLE, "answers", sealed)))
    return { answers: value.answers, reasons: body(value.reasons) as Inside["reasons"] }
  } catch { return refuse("MTM_ATTENDANCE_FILE_REQUEST_UNREADABLE") }
}

const SELECT = {
  id: true, agentId: true, origin: true, createdAt: true, dueOn: true, asked: true, questions: true, returned: true, answers: true, answered: true, frontKey: true, backKey: true, frontMime: true, backMime: true, frontSize: true, backSize: true,
  openedAt: true, submittedAt: true, returnedAt: true, remindedAt: true, closedAt: true,
} satisfies Prisma.MtmFileRequestSelect
type Row = Prisma.MtmFileRequestGetPayload<{ select: typeof SELECT }>
const known = (list: readonly string[]) => FILE_QUESTIONS.filter((question) => list.includes(question))
const photosOf = (row: Pick<Row, "frontKey" | "backKey">): KeptPhotos => ({ front: row.frontKey !== null, back: row.backKey !== null })
const NO_PHOTOS = { frontKey: null, frontMime: null, frontSize: null, backKey: null, backMime: null, backSize: null } as const
const keysOf = (row: Pick<Row, "frontKey" | "backKey">) => [row.frontKey, row.backKey].filter((key): key is string => key !== null)
/** The answers as they are kept, with what each is judged by. A question sent back is not answered until it is answered again. */
function read(organizationId: string, row: Row, today: string, dossier: EmployeeDossier) {
  const inside = open(organizationId, row.answers), photos = photosOf(row), answers = readKeptAnswers(inside.answers, { today, photos })
  const context = { today, photos, docKind: docKindOf(answers, dossier) }, returned = known(row.returned)
  const answered = known(row.questions).filter((question) => !returned.includes(question) && isAnswered(question, answers, context))
  return { inside, answers, context, returned, answered }
}
const audit = (tx: Tx, organizationId: string, actorUserId: string | null, agentId: string, action: string, id: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId, actorUserId, agentId, entity: "mtm_file_request", entityId: id, action, metadataKind: AUDIT_KIND, newData } })
/** Nobody else writes the row meanwhile: two devices of one person, or the person and HR. */
async function lock(tx: Tx, where: { organizationId: string; id?: string; agentId?: string }): Promise<Row | null> {
  const found = await tx.mtmFileRequest.findFirst({ where: { ...where, closedAt: null }, select: { id: true } })
  if (!found) return null
  await tx.$queryRaw`SELECT id FROM mtm_file_requests WHERE "organizationId" = ${where.organizationId} AND id = ${found.id} FOR UPDATE`
  return tx.mtmFileRequest.findFirst({ where: { organizationId: where.organizationId, id: found.id, closedAt: null }, select: SELECT })
}
/** Files nobody names any more, after the row was written. */
async function forget(organizationId: string, keys: readonly string[]) {
  for (const key of keys) if (!(await dropEmployeeFileBytes(organizationId, key))) console.error("[file requests] a photograph stayed on the disk")
}

// ── What HR see ────────────────────────────────────────────────────────────────────────────────────────────

/** How the question gets to them: a push to Time, a link HR send themselves, or no way — no number to sign in with. */
export type FileReach = "time" | "link" | "none"
export interface FilePerson {
  id: string
  name: string
  position: string | null
  unit: string | null
  missing: FileTopic[]
  /** The card itself says the file is not full. */
  incomplete: boolean
  reach: FileReach
  phone: string | null
  /** HR on their own card only look. */
  own: boolean
  /** An open request, theirs or HR's. */
  requestId: string | null
}
export interface FileRequestRow {
  id: string
  employee: { id: string; name: string; position: string | null }
  origin: "hr" | "self"
  state: "asked" | "returned" | "sent"
  questions: FileQuestion[]
  answered: number
  askedAt: string
  sentAt: string | null
  dueOn: string | null
  opened: boolean
  /** HR reminded them, or the program did, in the last day: not again yet. */
  reminded: boolean
  reach: FileReach
  own: boolean
}
export interface FileRequestsPage {
  today: string
  seesPay: boolean
  companySlug: string
  people: FilePerson[]
  requests: FileRequestRow[]
  /** Documents that run out within a month, of people nobody has asked yet. */
  expiring: Array<{ id: string; name: string; dueOn: string }>
}

const CARD = { id: true, name: true, position: true, userId: true, phone: true, role: true, attendanceParticipant: true, attendanceExcluded: true, department: { select: { name: true } }, team: { select: { name: true } } } satisfies Prisma.MtmAgentSelect
type Card = Prisma.MtmAgentGetPayload<{ select: typeof CARD }>
/** Who can answer at all: «Kabinetim» lets in those Personnel keeps the day of. */
const mayAnswer = (card: Card) => mayUseAttendanceSelf(card.role, true, card.attendanceParticipant === true, card.attendanceExcluded === true)
async function reachOf(tx: Tx, organizationId: string, ids: readonly string[]): Promise<Set<string>> {
  const rows = await tx.mtmDeviceToken.findMany({ where: { organizationId, agentId: { in: [...ids] }, disabledAt: null }, distinct: ["agentId"], select: { agentId: true } })
  return new Set(rows.map((row) => row.agentId))
}
const stateOf = (row: Pick<Row, "submittedAt" | "returned">): FileRequestRow["state"] => (row.submittedAt ? "sent" : row.returned.length ? "returned" : "asked")

export async function readFileRequestsPage(actor: AttendanceReviewer, now = new Date()): Promise<FileRequestsPage> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone), { seesPay } = await payAccess(tx, organizationId, access)
    const cards = await tx.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", ...ATTENDANCE_TRACKED_CARD_WHERE }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 5000, select: CARD }), ids = cards.map((card) => card.id)
    const files = await readEmployeeDossierFiles(tx, organizationId, ids), standings = seesPay ? await readStandings(tx, organizationId, ids) : null, app = await reachOf(tx, organizationId, ids)
    const rows = await tx.mtmFileRequest.findMany({ where: { organizationId, closedAt: null, agentId: { in: ids } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: SELECT }), openOf = new Map(rows.map((row) => [row.agentId, row]))
    const slug = (await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { slug: true } })).slug
    const reach = (card: Card): FileReach => (!mayAnswer(card) ? "none" : app.has(card.id) ? "time" : card.phone ? "link" : "none")
    const people = cards.map((card): FilePerson => {
      const missing = missingTopics(files.get(card.id) ?? emptyDossier(), standings ? standings.get(card.id)?.account ?? null : undefined)
      return { id: card.id, name: card.name, position: card.position?.trim() || null, unit: card.department?.name ?? card.team?.name ?? null, missing, incomplete: fileLacksEssentials(missing), reach: reach(card), phone: card.phone, own: isOwnEmployeeCard(access, card, actor), requestId: openOf.get(card.id)?.id ?? null }
    })
    const byId = new Map(cards.map((card) => [card.id, card])), limit = addDateKeyDays(today, 31)
    return {
      today, seesPay, companySlug: slug, people,
      requests: rows.flatMap((row): FileRequestRow[] => {
        const card = byId.get(row.agentId)
        return card ? [{ id: row.id, employee: { id: card.id, name: card.name, position: card.position?.trim() || null }, origin: row.origin === "self" ? "self" : "hr", state: stateOf(row), questions: known(row.questions), answered: row.answered, askedAt: row.createdAt.toISOString(), sentAt: row.submittedAt?.toISOString() ?? null, dueOn: row.dueOn ? dayOf(row.dueOn) : null, opened: row.openedAt !== null, reminded: row.remindedAt !== null && now.getTime() - row.remindedAt.getTime() < REMIND_AGAIN_HOURS * 3_600_000, reach: reach(card), own: isOwnEmployeeCard(access, card, actor) }] : []
      }),
      expiring: people.flatMap((person) => { const dueOn = files.get(person.id)?.person.docExpiresOn; return dueOn && dueOn <= limit && !person.requestId ? [{ id: person.id, name: person.name, dueOn }] : [] }).sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
    }
  }, { timeout: 30_000 })
}

/** Ask. A topic the file has already is left out, unless HR ask for it `again`: another document, or one person asked on purpose. */
export async function askForFiles(actor: AttendanceReviewer, raw: unknown, now = new Date(), deps: { notify?: Notify } = {}): Promise<{ asked: Array<Pick<FilePerson, "id" | "name" | "phone" | "reach">>; skipped: Array<{ id: string; name: string; why: "open" | "nothing" | "own" | "unreachable" }> }> {
  const r = body(raw), organizationId = actor.organizationId, again = r.again === true
  const ids = [...new Set(Array.isArray(r.agentIds) ? r.agentIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 191) : [])], topics = FILE_TOPICS.filter((topic) => Array.isArray(r.topics) && r.topics.includes(topic))
  if (!ids.length) throw invalid("people:required")
  if (ids.length > 500) throw invalid("people:many")
  if (!topics.length) throw invalid("topics:required")
  const days = r.days === null || r.days === undefined ? null : Number(r.days)
  if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= FILE_DAYS_MAX)) throw invalid("days:range")
  const made = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone)
    if (topics.includes("account")) await requirePayAccess(tx, organizationId, access)
    const cards = await tx.mtmAgent.findMany({ where: { organizationId, id: { in: ids }, status: "ACTIVE", ...ATTENDANCE_TRACKED_CARD_WHERE }, orderBy: [{ name: "asc" }, { id: "asc" }], select: CARD })
    if (!cards.length) return refuse("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    const found = cards.map((card) => card.id), files = await readEmployeeDossierFiles(tx, organizationId, found), standings = topics.includes("account") ? await readStandings(tx, organizationId, found) : null, app = await reachOf(tx, organizationId, found)
    const skipped: Array<{ id: string; name: string; why: "open" | "nothing" | "own" | "unreachable" }> = [], wanted: Array<{ id: string; card: Card; questions: FileQuestion[] }> = []
    for (const card of cards) {
      const file = files.get(card.id) ?? emptyDossier(), lacks = missingTopics(file, standings ? standings.get(card.id)?.account ?? null : undefined)
      const theirs = again ? topics : topics.filter((topic) => lacks.includes(topic) || (topic === "military" && !file.military.status))
      const why = isOwnEmployeeCard(access, card, actor) ? "own" as const : !mayAnswer(card) || (!app.has(card.id) && !card.phone) ? "unreachable" as const : theirs.length ? null : "nothing" as const
      if (why) skipped.push({ id: card.id, name: card.name, why }); else wanted.push({ id: randomUUID(), card, questions: questionsOfTopics(theirs) })
    }
    // Somebody asked already, or reporting a change this minute, keeps the request they have.
    if (wanted.length) await tx.mtmFileRequest.createMany({ skipDuplicates: true, data: wanted.map((one) => ({ id: one.id, organizationId, agentId: one.card.id, origin: "hr", createdBy: actor.userId, dueOn: days === null ? null : dateOf(addDateKeyDays(today, days)), asked: one.questions, questions: one.questions })) })
    const written = new Set((await tx.mtmFileRequest.findMany({ where: { organizationId, id: { in: wanted.map((one) => one.id) } }, select: { id: true } })).map((row) => row.id))
    for (const one of wanted) {
      if (!written.has(one.id)) { skipped.push({ id: one.card.id, name: one.card.name, why: "open" }); continue }
      await audit(tx, organizationId, actor.userId, one.card.id, "MTM_ATTENDANCE_FILE_REQUEST_ASKED", one.id, { questions: one.questions, days })
    }
    return { asked: wanted.filter((one) => written.has(one.id)).map(({ card }) => ({ id: card.id, name: card.name, phone: card.phone, reach: (app.has(card.id) ? "time" : "link") as FileReach })), skipped }
  }, { timeout: 30_000 })
  await tell(organizationId, made.asked.map((one: { id: string }) => one.id), "asked", deps.notify)
  return made
}

export interface FileRequestDetail {
  id: string
  employee: { id: string; name: string; position: string | null; phone: string | null }
  origin: "hr" | "self"
  state: FileRequestRow["state"]
  askedAt: string
  /** What the decision names: the answers as they stood when they were shown. */
  sentAt: string | null
  own: boolean
  /** Its account is checked by somebody who sees the payroll. */
  needsPay: boolean
  photos: Array<{ side: FilePhotoSide; mime: string }>
  answers: Array<{ question: FileQuestion; lines: FileLine[]; before: FileLine[]; changes: boolean }>
}
const accountOf = async (tx: Tx, organizationId: string, agentId: string) => { const standing = (await readStandings(tx, organizationId, [agentId])).get(agentId); return standing ? { iban: standing.account, bank: standing.bank } : null }
/** The answers, whole, for HR to compare with the document; the journal says who looked. Before they are sent there is nothing to look at. */
export async function readFileRequest(actor: AttendanceReviewer, id: string, now = new Date()): Promise<FileRequestDetail> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), row = await tx.mtmFileRequest.findFirst({ where: { organizationId, id, closedAt: null }, select: SELECT })
    if (!row) return refuse(NOT_FOUND, 404)
    const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: row.agentId }, select: CARD })
    if (!card) return refuse(NOT_FOUND, 404)
    const questions = known(row.questions), { seesPay } = await payAccess(tx, organizationId, access), needsPay = questions.includes("account") && !seesPay
    const detail: FileRequestDetail = { id: row.id, employee: { id: card.id, name: card.name, position: card.position?.trim() || null, phone: card.phone }, origin: row.origin === "self" ? "self" : "hr", state: stateOf(row), askedAt: row.createdAt.toISOString(), sentAt: row.submittedAt?.toISOString() ?? null, own: isOwnEmployeeCard(access, card, actor), needsPay, photos: [], answers: [] }
    if (!row.submittedAt) return detail
    const dossier = await readEmployeeDossierFile(tx, organizationId, row.agentId), { answers } = read(organizationId, row, currentDateKey(now, access.timezone), dossier), account = questions.includes("account") && seesPay ? await accountOf(tx, organizationId, row.agentId) : null
    await audit(tx, organizationId, actor.userId, row.agentId, "MTM_ATTENDANCE_FILE_REQUEST_OPENED", row.id, { questions })
    detail.photos = FILE_PHOTO_SIDES.flatMap((side) => { const mime = side === "front" ? row.frontMime : row.backMime; return mime && questions.includes("photos") ? [{ side, mime }] : [] })
    detail.answers = questions.map((question) => {
      const hidden = question === "account" && needsPay, before = hidden ? [] : linesInFile(question, dossier, account)
      return { question, lines: hidden ? [] : linesOf(question, answers), before, changes: hidden || answerChanges(question, answers, dossier, account) }
    })
    return detail
  })
}
export async function openFileRequestPhoto(actor: AttendanceReviewer, id: string, side: FilePhotoSide): Promise<{ bytes: Buffer; mimeType: string; fileName: string }> {
  const organizationId = actor.organizationId
  const file = await prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const row = await tx.mtmFileRequest.findFirst({ where: { organizationId, id, closedAt: null, submittedAt: { not: null } }, select: SELECT }), key = side === "front" ? row?.frontKey : row?.backKey, mime = side === "front" ? row?.frontMime : row?.backMime
    if (!row || !key || !mime) return refuse("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
    await audit(tx, organizationId, actor.userId, row.agentId, "MTM_ATTENDANCE_FILE_REQUEST_PHOTO_OPENED", row.id, { side })
    return { key, mime }
  })
  return { bytes: await readEmployeeFileBytes(organizationId, file.key), mimeType: file.mime, fileName: `${side}.${file.key.split(".").pop()}` }
}

/** What the photographs are called among the card's files: papers of Personnel are in Azerbaijani. */
const PHOTO_TITLE: Record<string, Record<FilePhotoSide, string>> = {
  id_card: { front: "Şəxsiyyət vəsiqəsi (üz tərəfi)", back: "Şəxsiyyət vəsiqəsi (arxa tərəfi)" },
  residence_permit: { front: "Yaşamaq icazəsi vəsiqəsi (üz tərəfi)", back: "Yaşamaq icazəsi vəsiqəsi (arxa tərəfi)" },
  passport: { front: "Pasport", back: "Pasport (arxa tərəfi)" },
}
/**
 * HR looked: what is right goes to the file, what is not goes back to the person with the reason. `sentAt` names what was
 * shown; an answer changed meanwhile is shown again before it is let in.
 */
export async function decideFileRequest(actor: AttendanceReviewer, id: string, raw: unknown, now = new Date(), deps: { notify?: Notify } = {}): Promise<{ accepted: number; returned: number }> {
  const organizationId = actor.organizationId, r = body(raw), sent = Array.isArray(r.returned) ? r.returned.map(body) : []
  const back = new Map<FileQuestion, { reason: FileReturnReason; note: string | null }>()
  for (const one of sent) {
    const question = FILE_QUESTIONS.find((name) => name === one.question), reason = FILE_RETURN_REASONS.find((name) => name === one.reason), note = typeof one.note === "string" ? one.note.replace(/\s+/g, " ").trim() : ""
    if (!question) throw invalid("returned:question")
    if (!reason) throw invalid(`${question}:reason`)
    if (reason === "other" && !note) throw invalid(`${question}:note`)
    if (note.length > FILE_RETURN_NOTE_MAX) throw invalid(`${question}:long`)
    back.set(question, { reason, note: reason === "other" ? note : null })
  }
  const done = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), row = await lock(tx, { organizationId, id })
    if (!row) return refuse(NOT_FOUND, 404)
    const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: row.agentId }, select: { userId: true } })
    if (!card || isOwnEmployeeCard(access, card, actor)) return refuse("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
    if (!row.submittedAt || row.submittedAt.toISOString() !== r.sentAt) return refuse("MTM_ATTENDANCE_FILE_REQUEST_CHANGED")
    const questions = known(row.questions), accepted = questions.filter((question) => !back.has(question)), returned = questions.filter((question) => back.has(question))
    // The account is somebody's who sees the payroll to look at, whether they let it in or send it back.
    if (questions.includes("account")) await requirePayAccess(tx, organizationId, access)
    const today = currentDateKey(now, access.timezone), dossier = await readEmployeeDossierFile(tx, organizationId, row.agentId), { inside, answers } = read(organizationId, row, today, dossier)
    const let_in: FileAnswers = Object.fromEntries(accepted.map((question) => [question, answers[question]]))
    await changeEmployeeDossier(tx, organizationId, row.agentId, actor.userId, "questionnaire", (file) => fileWithAnswers(file, let_in))
    if (let_in.account && await keepPayAccount(tx, organizationId, row.agentId, actor.userId, let_in.account)) {
      await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: row.agentId, entity: "mtm_payroll", entityId: row.agentId, action: "MTM_ATTENDANCE_PAYROLL_PERSON_SAVED", metadataKind: "mtm_attendance_payroll", newData: { account: true, from: "questionnaire" } } })
    }
    const photosIn = accepted.includes("photos")
    if (photosIn && let_in.photos) {
      const sides = photoSides(let_in.photos.docKind).filter((side) => (side === "front" ? row.frontKey : row.backKey))
      await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${row.agentId} FOR UPDATE`
      if (await tx.mtmEmployeeFile.count({ where: { organizationId, agentId: row.agentId } }) + sides.length > EMPLOYEE_FILES_PER_CARD) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TOO_MANY", 409)
      for (const side of sides) {
        const [fileKey, mimeType, fileSize] = side === "front" ? [row.frontKey!, row.frontMime!, row.frontSize!] : [row.backKey!, row.backMime!, row.backSize!], title = PHOTO_TITLE[let_in.photos.docKind][side]
        await tx.mtmEmployeeFile.create({ data: { organizationId, agentId: row.agentId, title, fileName: `${title}.${fileKey.split(".").pop()}`, fileKey, mimeType, fileSize, uploadedBy: null } })
      }
    }
    // A photograph no side of the document needs any more (a passport has one) goes with the request.
    const left = photosIn ? keysOf(row).filter((key) => !(let_in.photos && photoSides(let_in.photos.docKind).some((side) => (side === "front" ? row.frontKey : row.backKey) === key))) : []
    if (returned.length) {
      const reasons = Object.fromEntries(returned.map((question) => [question, back.get(question)!]))
      const kept = Object.fromEntries(returned.map((question) => [question, body(inside.answers)[question]]))
      await tx.mtmFileRequest.update({ where: { id: row.id }, data: { questions: returned, returned, answered: 0, submittedAt: null, returnedAt: now, remindedAt: null, answers: seal(organizationId, { answers: kept, reasons }), ...(photosIn ? NO_PHOTOS : {}) } })
    } else {
      await tx.mtmFileRequest.update({ where: { id: row.id }, data: { questions: [], returned: [], answers: null, ...NO_PHOTOS, closedAt: now, closedBy: actor.userId, outcome: "accepted" } })
    }
    await audit(tx, organizationId, actor.userId, row.agentId, "MTM_ATTENDANCE_FILE_REQUEST_DECIDED", row.id, { accepted, returned: returned.map((question) => ({ question, reason: back.get(question)!.reason })) })
    return { agentId: row.agentId, accepted: accepted.length, returned: returned.length, left }
  }, { timeout: 20_000 })
  await forget(organizationId, done.left)
  await tell(organizationId, [done.agentId], done.returned ? "returned" : "accepted", deps.notify)
  return { accepted: done.accepted, returned: done.returned }
}

/** Closed with nothing written: HR took it back, the person withdrew their own, or they no longer work here. */
async function close(tx: Tx, organizationId: string, row: Row, outcome: "cancelled" | "withdrawn" | "left", by: string | null, now: Date): Promise<string[]> {
  await tx.mtmFileRequest.update({ where: { id: row.id }, data: { answers: null, ...NO_PHOTOS, closedAt: now, closedBy: by, outcome } })
  await audit(tx, organizationId, by, row.agentId, "MTM_ATTENDANCE_FILE_REQUEST_CLOSED", row.id, { outcome })
  return keysOf(row)
}
export async function cancelFileRequest(actor: AttendanceReviewer, id: string, now = new Date()): Promise<{ id: string }> {
  const organizationId = actor.organizationId
  const keys = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), row = await lock(tx, { organizationId, id })
    if (!row) return refuse(NOT_FOUND, 404)
    const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: row.agentId }, select: { userId: true } })
    if (!card || isOwnEmployeeCard(access, card, actor)) return refuse("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
    return close(tx, organizationId, row, "cancelled", actor.userId, now)
  })
  await forget(organizationId, keys)
  return { id }
}
export async function remindFileRequest(actor: AttendanceReviewer, id: string, now = new Date(), deps: { notify?: Notify } = {}): Promise<{ id: string }> {
  const organizationId = actor.organizationId
  const agentId = await prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const row = await lock(tx, { organizationId, id })
    if (!row) return refuse(NOT_FOUND, 404)
    if (row.submittedAt) return refuse("MTM_ATTENDANCE_FILE_REQUEST_CHANGED")
    if (row.remindedAt && now.getTime() - row.remindedAt.getTime() < REMIND_AGAIN_HOURS * 3_600_000) return refuse("MTM_ATTENDANCE_FILE_REQUEST_REMINDED")
    await tx.mtmFileRequest.update({ where: { id: row.id }, data: { remindedAt: now } })
    await audit(tx, organizationId, actor.userId, row.agentId, "MTM_ATTENDANCE_FILE_REQUEST_REMINDED", row.id, {})
    return row.agentId
  })
  await tell(organizationId, [agentId], "again", deps.notify)
  return { id }
}

// ── The person: «Kabinetim» and Time ───────────────────────────────────────────────────────────────────────

export interface OwnFileRequest {
  id: string
  origin: "hr" | "self"
  state: FileRequestRow["state"]
  dueOn: string | null
  questions: FileQuestion[]
  /** Answered as they stand; a question sent back is not, until it is answered again. */
  answered: FileQuestion[]
  returned: Partial<Record<FileQuestion, { reason: FileReturnReason; note: string | null }>>
  /** What each question opens with: the answer given, or what the file has. Never a secret. */
  values: Record<string, unknown>
  masked: { fin: string | null; docNumber: string | null; iban: string | null }
  photos: KeptPhotos
  docKind: "id_card" | "residence_permit" | "passport"
}
export interface OwnFileQuestions { today: string; request: OwnFileRequest | null; /** What they may report themselves now. */ changeable: FileTopic[] }

function ownView(organizationId: string, row: Row, today: string, dossier: EmployeeDossier): OwnFileRequest {
  const { inside, answers, context, returned, answered } = read(organizationId, row, today, dossier), questions = known(row.questions), given = answersForPerson(answers), start = answersFromFile(dossier, questions)
  return {
    id: row.id, origin: row.origin === "self" ? "self" : "hr", state: stateOf(row), dueOn: row.dueOn ? dayOf(row.dueOn) : null, questions, answered,
    returned: Object.fromEntries(returned.flatMap((question) => { const why = inside.reasons[question]; return why ? [[question, why]] : [[question, { reason: "incomplete", note: null }]] })),
    values: Object.fromEntries(questions.map((question) => [question, given.values[question] ?? start[question]])), masked: given.masked, photos: context.photos, docKind: context.docKind,
  }
}
async function own(tx: Tx, self: AttendanceSelf, now: Date) {
  const timezone = await requireAttendanceSelf(tx, self)
  return { today: currentDateKey(now, timezone), dossier: await readEmployeeDossierFile(tx, self.organizationId, self.agentId) }
}
export async function readOwnFileQuestions(self: AttendanceSelf, now = new Date()): Promise<OwnFileQuestions> {
  const { organizationId, agentId } = self
  return prisma.$transaction(async (tx: Tx) => {
    const { today, dossier } = await own(tx, self, now), row = await tx.mtmFileRequest.findFirst({ where: { organizationId, agentId, closedAt: null }, select: SELECT })
    if (row && !row.openedAt) await tx.mtmFileRequest.updateMany({ where: { id: row.id, organizationId, openedAt: null }, data: { openedAt: now } })
    return { today, request: row ? ownView(organizationId, row, today, dossier) : null, changeable: row ? [] : [...FILE_CHANGE_TOPICS] }
  })
}
/** For the panel: what waits for them, without a word of what is in it. */
export async function ownFileRequestFigure(tx: Tx, self: AttendanceSelf): Promise<{ state: FileRequestRow["state"]; origin: "hr" | "self"; questions: number; answered: number; dueOn: string | null } | null> {
  const row = await tx.mtmFileRequest.findFirst({ where: { organizationId: self.organizationId, agentId: self.agentId, closedAt: null }, select: { submittedAt: true, returned: true, origin: true, questions: true, answered: true, dueOn: true } })
  return row ? { state: stateOf(row), origin: row.origin === "self" ? "self" : "hr", questions: row.questions.length, answered: row.answered, dueOn: row.dueOn ? dayOf(row.dueOn) : null } : null
}

async function ownRow(tx: Tx, self: AttendanceSelf): Promise<Row> { return (await lock(tx, { organizationId: self.organizationId, agentId: self.agentId })) ?? refuse(NOT_FOUND, 404) }
/** One answer, checked and kept. Answering again after it was sent takes the whole back from HR until it is sent once more. */
export async function saveOwnFileAnswer(self: AttendanceSelf, raw: unknown, now = new Date()): Promise<OwnFileRequest> {
  const { organizationId } = self, r = body(raw), question = FILE_QUESTIONS.find((name) => name === r.question)
  if (!question) throw invalid("question:unknown")
  return prisma.$transaction(async (tx: Tx) => {
    const { today, dossier } = await own(tx, self, now), row = await ownRow(tx, self)
    if (!known(row.questions).includes(question)) throw invalid("question:unknown", 409)
    const { inside, answers, context } = read(organizationId, row, today, dossier), answer = readFileAnswer(question, r.value, { ...context, before: answers })
    if (!answer.ok) throw invalid(`${question}.${answer.problem.field}:${answer.problem.code}`)
    return write(tx, organizationId, row, today, dossier, { answers: { ...answers, [question]: answer.value }, reasons: inside.reasons }, { returned: row.returned.filter((name) => name !== question), submittedAt: null })
  })
}
/** The row with new answers in it, and how many of its questions they answer. */
async function write(tx: Tx, organizationId: string, row: Row, today: string, dossier: EmployeeDossier, inside: Inside, data: Prisma.MtmFileRequestUncheckedUpdateInput): Promise<OwnFileRequest> {
  const written = await tx.mtmFileRequest.update({ where: { id: row.id }, data: { ...data, answers: seal(organizationId, inside) }, select: SELECT }), view = ownView(organizationId, written, today, dossier)
  if (view.answered.length !== written.answered) await tx.mtmFileRequest.update({ where: { id: row.id }, data: { answered: view.answered.length } })
  return view
}
export async function keepOwnFilePhoto(self: AttendanceSelf, side: FilePhotoSide, bytes: Buffer, now = new Date()): Promise<OwnFileRequest> {
  // A photograph, not a scan: HR compare it with the answers on one screen, side by side.
  if (bytes.length > 0 && employeeFileType(bytes)?.ext === "pdf") throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TYPE")
  const { organizationId } = self, kept = await keepEmployeeFileBytes(organizationId, bytes)
  let done: { view: OwnFileRequest; old: string | null }
  try {
    done = await prisma.$transaction(async (tx: Tx) => {
      const { today, dossier } = await own(tx, self, now), row = await ownRow(tx, self)
      if (!known(row.questions).includes("photos")) throw invalid("question:unknown", 409)
      const data = side === "front" ? { frontKey: kept.key, frontMime: kept.mime, frontSize: kept.size } : { backKey: kept.key, backMime: kept.mime, backSize: kept.size }
      const { inside, answers } = read(organizationId, row, today, dossier)
      // A new photograph is the answer to «the picture is not clear» once the question is saved, not before.
      return { view: await write(tx, organizationId, row, today, dossier, { answers, reasons: inside.reasons }, { ...data, submittedAt: null }), old: side === "front" ? row.frontKey : row.backKey }
    })
  } catch (error) {
    await dropEmployeeFileBytes(organizationId, kept.key)
    throw error
  }
  if (done.old) await forget(organizationId, [done.old])
  return done.view
}
export async function openOwnFilePhoto(self: AttendanceSelf, side: FilePhotoSide): Promise<{ bytes: Buffer; mimeType: string }> {
  const { organizationId, agentId } = self
  const file = await prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    const row = await tx.mtmFileRequest.findFirst({ where: { organizationId, agentId, closedAt: null }, select: SELECT }), key = side === "front" ? row?.frontKey : row?.backKey, mime = side === "front" ? row?.frontMime : row?.backMime
    return key && mime ? { key, mime } : refuse("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
  })
  return { bytes: await readEmployeeFileBytes(organizationId, file.key), mimeType: file.mime }
}
/** All of it to HR; the first question that is not answered is named instead. `quiet` — the invented people of the demonstration company: HR are not told. */
export async function sendOwnFileAnswers(self: AttendanceSelf, now = new Date(), { quiet = false }: { quiet?: boolean } = {}): Promise<OwnFileRequest> {
  const { organizationId, agentId } = self
  const sent = await prisma.$transaction(async (tx: Tx) => {
    const { today, dossier } = await own(tx, self, now), row = await ownRow(tx, self), { inside, answered } = read(organizationId, row, today, dossier), left = known(row.questions).find((question) => !answered.includes(question))
    if (left) throw invalid(`${left}:unanswered`, 409)
    if (row.submittedAt) return { view: ownView(organizationId, row, today, dossier), managers: [] as string[], name: "", id: row.id, change: false }
    const written = await tx.mtmFileRequest.update({ where: { id: row.id }, data: { submittedAt: now, answered: answered.length, answers: seal(organizationId, { answers: inside.answers, reasons: {} }) }, select: SELECT })
    await audit(tx, organizationId, null, agentId, "MTM_ATTENDANCE_FILE_REQUEST_SENT", row.id, { questions: row.questions })
    const card = await tx.mtmAgent.findFirstOrThrow({ where: { organizationId, id: agentId }, select: { name: true, userId: true } })
    return { view: ownView(organizationId, written, today, dossier), managers: await personnelManagerIds(tx, organizationId, card.userId), name: card.name, id: row.id, change: row.origin === "self" }
  })
  if (sent.managers.length && !quiet) await tellManagers(organizationId, sent).catch((error: unknown) => console.error("[file requests] notice:", error instanceof Error ? error.name : typeof error))
  return sent.view
}
/** «Nəsə dəyişib?» — a request the person opens themselves, about one thing. */
export async function startOwnFileChange(self: AttendanceSelf, raw: unknown, now = new Date()): Promise<OwnFileRequest> {
  const { organizationId, agentId } = self, topic = FILE_CHANGE_TOPICS.find((name) => name === body(raw).topic)
  if (!topic) throw invalid("topic:unknown")
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      const { today, dossier } = await own(tx, self, now)
      // A new document is another photograph and another number; the name on it did not change with it.
      const questions = questionsOfTopics([topic]).filter((question) => question !== "name" || !dossier.person.legalName || !dossier.person.birthDate)
      if (await tx.mtmFileRequest.findFirst({ where: { organizationId, agentId, closedAt: null }, select: { id: true } })) refuse("MTM_ATTENDANCE_FILE_REQUEST_OPEN")
      const row = await tx.mtmFileRequest.create({ data: { organizationId, agentId, origin: "self", asked: questions, questions, openedAt: now }, select: SELECT })
      await audit(tx, organizationId, null, agentId, "MTM_ATTENDANCE_FILE_REQUEST_STARTED", row.id, { questions })
      return ownView(organizationId, row, today, dossier)
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return refuse("MTM_ATTENDANCE_FILE_REQUEST_OPEN")
    throw error
  }
}
/** Their own change, taken back; what HR asked stays until it is answered or HR take it back. */
export async function withdrawOwnFileChange(self: AttendanceSelf, now = new Date()): Promise<{ withdrawn: true }> {
  const { organizationId } = self
  const keys = await prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    const row = await ownRow(tx, self)
    if (row.origin !== "self") return refuse("MTM_ATTENDANCE_FILE_REQUEST_ASKED", 403)
    return close(tx, organizationId, row, "withdrawn", null, now)
  })
  await forget(organizationId, keys)
  return { withdrawn: true }
}

// ── Words sent outside ─────────────────────────────────────────────────────────────────────────────────────

const PUSH = {
  az: { asked: ["Kadrlar şöbəsi məlumatlarınızı soruşur", "Kabinetdə cavablandırın, bir neçə dəqiqə çəkir"], again: ["Məlumatlarınız hələ gözlənilir", "Kabinetdə qaldığınız yerdən davam edin"], returned: ["Bir cavabı düzəltmək lazımdır", "Səbəbi Kabinetdə yazılıb"], accepted: ["Məlumatlarınız qəbul edildi", "Kadrlar şöbəsi yoxlayıb təsdiq etdi"] },
  ru: { asked: ["Кадры просят ваши данные", "Ответьте в Kabinet, это несколько минут"], again: ["Ваши данные ещё ждут", "Продолжите в Kabinet с того же места"], returned: ["Один ответ надо поправить", "Причина написана в Kabinet"], accepted: ["Ваши данные приняты", "Кадры проверили и подтвердили их"] },
  en: { asked: ["HR ask for your details", "Answer in Kabinet, it takes a few minutes"], again: ["Your details are still awaited", "Go on in Kabinet from where you stopped"], returned: ["One answer needs correcting", "The reason is in Kabinet"], accepted: ["Your details were accepted", "HR checked and confirmed them"] },
} as const
/** To their Time, each in their own language; a push that did not go never costs what was written. */
async function tell(organizationId: string, agentIds: readonly string[], what: keyof (typeof PUSH)["az"], notify: Notify = notifyAgents) {
  if (!agentIds.length) return
  try {
    const cards = await prisma.mtmAgent.findMany({ where: { organizationId, id: { in: [...agentIds] } }, select: { id: true, appLanguage: true } }) as Array<{ id: string; appLanguage: string | null }>
    for (const language of ["az", "ru", "en"] as const) {
      const ids = cards.filter((card) => (mtmAppLanguage(card.appLanguage) ?? "az") === language).map((card) => card.id)
      if (!ids.length) continue
      const [title, text] = PUSH[language][what]
      await notify({ client: prisma, organizationId, agentIds: ids, title, body: pushBody(text), data: { target: "OwnKabinet", section: "me", channel: MTM_TEAM_MESSAGES_PUSH_CHANNEL }, channelId: MTM_TEAM_MESSAGES_PUSH_CHANNEL })
    }
  } catch (error) { console.error("[file requests] push:", error instanceof Error ? error.name : typeof error) }
}
/** Thirty people asked at once answer in one evening: whoever has not read the first notice is not sent the other twenty-nine. */
async function tellManagers(organizationId: string, sent: { managers: string[]; name: string; id: string; change: boolean }) {
  const unread = new Set((await prisma.notification.findMany({ where: { organizationId, userId: { in: sent.managers }, entityType: PERSONNEL_FILE_NOTIFICATION_ENTITY, isRead: false }, select: { userId: true } }) as Array<{ userId: string | null }>).map((row) => row.userId))
  const userIds = sent.managers.filter((id) => !unread.has(id))
  if (userIds.length) await notifyPeopleInLanguage({ organizationId, userIds, type: "info", text: fileAnswersNotice({ name: sent.name, change: sent.change }), entityType: PERSONNEL_FILE_NOTIFICATION_ENTITY, entityId: sent.id, kind: PERSONNEL_FILE_NOTIFICATION_KIND })
}

/**
 * The tick, from nine to twelve by the company's clock: who has not answered is reminded once — the day before the last day, or a
 * week after they were asked when no day was named, or two days after an answer went back; whoever left is asked no more.
 */
export async function runFileRequests(now = new Date(), deps: { notify?: Notify } = {}): Promise<{ reminded: number; closed: number }> {
  const rows = await runWithRlsBypass(() => prisma.$queryRaw<Array<{ organizationId: string }>>`
    SELECT DISTINCT r."organizationId" FROM mtm_file_requests r JOIN mtm_agents a ON a."organizationId" = r."organizationId" AND a.id = r."agentId"
    WHERE r."closedAt" IS NULL AND (a.status <> 'ACTIVE' OR (r."submittedAt" IS NULL AND r."remindedAt" IS NULL AND r."createdAt" < ${new Date(now.getTime() - DAY / 2)})) ORDER BY 1 LIMIT 500`)
  let reminded = 0, closed = 0
  for (const { organizationId } of rows) {
    try {
      const done = await runWithTenant(organizationId, () => tendOrganization(organizationId, now, deps.notify))
      reminded += done.reminded; closed += done.closed
    } catch (error) { console.error("[file requests] organization skipped:", error instanceof Error ? error.name : typeof error) }
  }
  return { reminded, closed }
}
async function tendOrganization(organizationId: string, now: Date, notify?: Notify): Promise<{ reminded: number; closed: number }> {
  await ensureTenantDataKeys(organizationId)
  const gone = await prisma.mtmFileRequest.findMany({ where: { organizationId, closedAt: null, agent: { status: { not: "ACTIVE" } } }, take: 100, select: { id: true } })
  let closed = 0
  for (const { id } of gone) {
    const keys = await prisma.$transaction(async (tx: Tx) => { const row = await lock(tx, { organizationId, id }); return row ? close(tx, organizationId, row, "left", null, now) : null })
    if (keys) { closed += 1; await forget(organizationId, keys) }
  }
  const settings = new Map((await prisma.mtmSetting.findMany({ where: { organizationId, key: { in: ["timezone", ATTENDANCE_FEATURE_SETTING_KEY] } }, select: { key: true, value: true } }) as Array<{ key: string; value: unknown }>).map((one) => [one.key, one.value]))
  const zone = settings.get("timezone"), timezone = typeof zone === "string" && isValidTimezone(zone) ? zone : "Asia/Baku", hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(now))
  if (settings.get(ATTENDANCE_FEATURE_SETTING_KEY) !== true || hour < 9 || hour >= 12) return { reminded: 0, closed }
  const tomorrow = dateOf(addDateKeyDays(currentDateKey(now, timezone), 1))
  // Marked before it is sent: two ticks at once remind once.
  const taken = await prisma.$queryRaw<Array<{ agentId: string }>>`
    UPDATE mtm_file_requests SET "remindedAt" = ${now}, "updatedAt" = ${now} WHERE "organizationId" = ${organizationId} AND "closedAt" IS NULL AND "submittedAt" IS NULL AND "remindedAt" IS NULL AND origin = 'hr'
      AND ((cardinality(returned) > 0 AND "returnedAt" <= ${new Date(now.getTime() - 2 * DAY)}) OR (cardinality(returned) = 0 AND (("dueOn" IS NOT NULL AND "dueOn" <= ${tomorrow}) OR ("dueOn" IS NULL AND "createdAt" <= ${new Date(now.getTime() - REMIND_AFTER_DAYS * DAY)}))))
    RETURNING "agentId"`
  await tell(organizationId, taken.map((row: { agentId: string }) => row.agentId), "again", notify)
  return { reminded: taken.length, closed }
}
