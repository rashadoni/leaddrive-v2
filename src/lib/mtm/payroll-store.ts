/**
 * Where a month of pay lives (rules: src/lib/mtm/payroll.ts, what is known: payroll-facts.ts). Until it is approved a month
 * is counted each time it is read, from the timesheet and the salaries of that moment; kept are only the answers and the
 * lines written by hand. Approved, every slip is frozen as it is — the database refuses to rewrite it — and the people see
 * theirs in «Kabinetim» and Time.
 *
 * Who: an administrator or HR who sees salaries (pay-store.ts). HR do not answer about themselves: an administrator does.
 * An approved month is opened again by an administrator, with a reason that stays. The journal names what was done and
 * never a sum.
 *
 * Called inside the tenant's context: the tables are under FORCE RLS.
 */
import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { ibanValid } from "@/lib/clm/requisites-read"
import { mtmAppLanguage } from "@/lib/mtm/agent-language"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { PayMonth } from "@/lib/mtm/people-analytics"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { writeFirstPay } from "@/lib/mtm/employment-changes-store"
import { companyFacts } from "@/lib/mtm/leave-orders"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { requirePayAccess } from "@/lib/mtm/pay-store"
import { readPay } from "@/lib/mtm/positions"
import { typedNumber } from "@/lib/clm/contract-documents"
import { MTM_TEAM_MESSAGES_PUSH_CHANNEL, notifyAgents, pushBody } from "@/lib/mtm/push-notify"
import { NO_STANDING, PAYROLL_SLIPS_TABLE, readPayrollPeople, readStandings, sealStanding, type PayrollLeaving, type PayrollPerson, type PayrollStanding } from "@/lib/mtm/payroll-facts"
import { STATUS_RELIEFS } from "@/lib/mtm/payroll-rules"
import {
  addAdjustments, adjustmentOf, advanceOf, calculatePayroll, commonAnswer, HELD_KINDS, isPayMonth, mergeAnswers, ownRates, PAYROLL_HELD_MAX, PAYROLL_NAME_MAX, payDayOf, payMonthAfter, payMonthEnd, payrollTotals, QUESTION_KINDS, questionsOf,
  readPayrollAnswer, readPayrollLines, readPayrollRules,
  type Adjustment, type PayrollAnswers, type PayrollFacts, type PayrollLine, type PayrollQuestion, type PayrollResult, type PayrollRules, type PayrollTotals, type QuestionKind,
} from "@/lib/mtm/payroll"

type Tx = Prisma.TransactionClient
export const PAYROLL_RULES_SETTING_KEY = "personnelPayroll"
const AUDIT_KIND = "mtm_attendance_payroll"
export const REOPEN_REASON_MAX = 300
/** How far back and ahead a month may be opened: pay is counted for what was worked. */
const MONTHS_BACK = 24

const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(`MTM_ATTENDANCE_PAYROLL_${code}`, status) }
const invalid = (what: string, status = 400, detail?: Record<string, unknown>) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_PAYROLL_INVALID", what, status, detail)
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && dayOf(dateOf(value)) === value
const text = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")
const audit = (tx: Tx, actor: AttendanceReviewer, agentId: string | null, action: string, entityId: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId, agentId, entity: "mtm_payroll", entityId, action: `MTM_ATTENDANCE_PAYROLL_${action}`, metadataKind: AUDIT_KIND, newData } })

/** A slip as it was approved: everything that is printed and shown from it later. */
export interface FrozenSlip { v: 1; currency: string; person: { name: string; position: string | null; unit: string | null }; account: string | null; bank: string | null; facts: PayrollFacts | null; answers: PayrollAnswers; result: PayrollResult }
const seal = (organizationId: string, column: "answers" | "slip", value: unknown) => encryptForTenantBound(organizationId, PAYROLL_SLIPS_TABLE, column, JSON.stringify(value))
/** A row that does not open is refused, never read as a person nobody answered about. */
function open<T>(organizationId: string, column: "answers" | "slip", sealed: string): T {
  try {
    const value = JSON.parse(decryptForTenantBound(organizationId, PAYROLL_SLIPS_TABLE, column, sealed)) as unknown
    if (!value || typeof value !== "object") throw new Error("not a slip")
    return value as T
  } catch { return refuse("UNREADABLE") }
}

const RUN = { id: true, month: true, kind: true, paidOn: true, approvedAt: true, approvedBy: true, reopenReason: true, paymentOrderIds: true, slips: { select: { agentId: true, answers: true, slip: true } } } satisfies Prisma.MtmPayrollRunSelect
type Run = Prisma.MtmPayrollRunGetPayload<{ select: typeof RUN }>
const readRun = async (tx: Tx, organizationId: string, month: string, kind: "month" | "advance") => await tx.mtmPayrollRun.findUnique({ where: { organizationId_month_kind: { organizationId, month: dateOf(`${month}-01`), kind } }, select: RUN }) as Run | null
async function readRules(tx: Tx, organizationId: string): Promise<PayrollRules> {
  const row = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: PAYROLL_RULES_SETTING_KEY } }, select: { value: true } })
  return readPayrollRules(row?.value)
}
const keepRules = (tx: Tx, organizationId: string, value: PayrollRules) => tx.mtmSetting.upsert({ where: { organizationId_key: { organizationId, key: PAYROLL_RULES_SETTING_KEY } }, create: { organizationId, key: PAYROLL_RULES_SETTING_KEY, value: { ...value } }, update: { value: { ...value } } })

type Access = Awaited<ReturnType<typeof attendanceEmployeeManager>>
const isOwn = (access: Access, person: { userId: string | null }, actor: AttendanceReviewer) => !access.isAdmin && person.userId === actor.userId
async function enter(tx: Tx, actor: AttendanceReviewer, now: Date): Promise<Access & { today: string }> {
  const access = await attendanceEmployeeManager(tx, actor)
  await requirePayAccess(tx, actor.organizationId, access)
  return { ...access, today: currentDateKey(now, access.timezone) }
}
function monthOf(value: unknown, today: string): string {
  if (!isPayMonth(value)) throw invalid("month:date")
  const current = today.slice(0, 7)
  if (value > current || value < payMonthAfter(current, -MONTHS_BACK)) throw invalid("month:range")
  return value
}

/** The month in hand: the one before today's until it is approved — while its pay day is near —, then today's. */
const PAID_LATE_DAYS = 10
async function monthInHand(tx: Tx, organizationId: string, today: string): Promise<string> {
  const current = today.slice(0, 7), before = payMonthAfter(current, -1), paid = dateOf(payDayOf(before, await readRules(tx, organizationId)))
  paid.setUTCDate(paid.getUTCDate() + PAID_LATE_DAYS)
  const run = await tx.mtmPayrollRun.findUnique({ where: { organizationId_month_kind: { organizationId, month: dateOf(`${before}-01`), kind: "month" } }, select: { approvedAt: true } })
  return today <= dayOf(paid) && !run?.approvedAt ? before : current
}

// ── The page ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface PayrollPersonView {
  id: string; name: string; position: string | null; unit: string | null; currency: string
  /** HR on their own line: only an administrator answers. */
  own: boolean
  facts: PayrollFacts | null
  answers: PayrollAnswers
  standing: PayrollStanding
  questions: PayrollQuestion[]
  result: PayrollResult
  /** Of an approved month: what is known about the person now, for an answer that comes late. */
  now?: { facts: PayrollFacts; answers: PayrollAnswers; questions: PayrollQuestion[] }
}
export interface PayrollPage {
  month: string; today: string; currency: string
  state: "open" | "approved"
  paidOn: string
  /** Nothing in the month is withheld by the CRM until the company has said what it is. */
  rules: PayrollRules
  approved: { on: string; by: string | null } | null
  reopenReason: string | null
  timesheet: { finished: boolean; closed: number; people: number }
  people: PayrollPersonView[]
  leaving: PayrollLeaving[]
  totals: Array<PayrollTotals & { currency: string }>
  /** What the figures were when they were shown: approving something else is refused. */
  seal: string
  advance: { state: "none" | "due" | "given"; on: string | null; rows: Array<{ id: string; name: string; cents: number | null; currency: string }> }
  /** Approved, and since then the timesheet or a salary has changed: the difference of this month, not paid yet. */
  changed: Array<{ id: string; name: string; currency: string; difference: Adjustment }>
  /** The open month the differences would be paid in; null — there is none yet. */
  payChangesIn: string | null
  isAdmin: boolean
  paymentOrders: number
}

interface Loaded { access: Access & { today: string }; month: string; orgCurrency: string; rules: PayrollRules; run: Run | null; advance: Run | null; people: PayrollPerson[]; leaving: PayrollLeaving[]; paidOn: string }
const advancePaid = (organizationId: string, run: Run | null) => new Map<string, { cents: number; on: string }>(run?.approvedAt ? run.slips.flatMap((row): Array<[string, { cents: number; on: string }]> => { const slip = row.slip ? open<FrozenSlip>(organizationId, "slip", row.slip) : null; return slip ? [[row.agentId, { cents: slip.result.pay, on: dayOf(run.paidOn) }]] : [] }) : [])
async function load(tx: Tx, actor: AttendanceReviewer, access: Access & { today: string }, month: string, orgCurrency: string, now: Date): Promise<Loaded> {
  const organizationId = actor.organizationId, rules = await readRules(tx, organizationId), run = await readRun(tx, organizationId, month, "month"), advance = await readRun(tx, organizationId, month, "advance")
  const { people, leaving } = await readPayrollPeople(tx, organizationId, month, { now, timezone: access.timezone, orgCurrency, advances: advancePaid(organizationId, advance) })
  return { access, month, orgCurrency, rules, run, advance, people, leaving, paidOn: run ? dayOf(run.paidOn) : payDayOf(month, rules) }
}
const answersOf = (organizationId: string, run: Run | null) => new Map<string, PayrollAnswers>((run?.slips ?? []).flatMap((row): Array<[string, PayrollAnswers]> => (row.answers ? [[row.agentId, open<PayrollAnswers>(organizationId, "answers", row.answers)]] : [])))
/** `later` — what was answered about an approved month after it: it does not touch the slip, it makes the difference. */
function viewsOf(actor: AttendanceReviewer, loaded: Loaded, later?: ReadonlyMap<string, PayrollAnswers>): PayrollPersonView[] {
  const answers = answersOf(actor.organizationId, loaded.run)
  return loaded.people.map((person) => {
    const rates = ownRates(loaded.rules, person.currency, loaded.month), given = mergeAnswers(answers.get(person.id) ?? {}, later?.get(person.id) ?? {})
    return { id: person.id, name: person.name, position: person.position, unit: person.unit, currency: person.currency, own: isOwn(loaded.access, person, actor), facts: person.facts, answers: given, standing: person.standing, questions: questionsOf(person.facts, given, rates !== null), result: calculatePayroll(person.facts, given, rates) }
  })
}
const sealOf = (loaded: Pick<Loaded, "month" | "paidOn">, views: readonly PayrollPersonView[]) =>
  createHash("sha256").update(JSON.stringify([loaded.month, loaded.paidOn, views.map((one) => [one.id, one.currency, one.result.lines.map((line) => [line.key, line.name, line.cents])])])).digest("hex")
const totalsOf = (views: readonly PayrollPersonView[]) => [...new Set(views.map((one) => one.currency))].sort().map((currency) => ({ currency, ...payrollTotals(views.filter((one) => one.currency === currency).map((one) => one.result)) }))

/** What has come to an approved month since: the differences paid for it and the late answers about it. Both stand in the months after. */
async function sinceApproved(tx: Tx, organizationId: string, month: string): Promise<{ paid: Map<string, Adjustment[]>; later: Map<string, PayrollAnswers> }> {
  const rows = await tx.mtmPayrollSlip.findMany({ where: { organizationId, answers: { not: null }, run: { is: { kind: "month", month: { gt: dateOf(`${month}-01`) } } } }, orderBy: [{ run: { month: "asc" } }], select: { agentId: true, answers: true } }) as Array<{ agentId: string; answers: string }>
  const paid = new Map<string, Adjustment[]>(), later = new Map<string, PayrollAnswers>()
  for (const row of rows) {
    const answers = open<PayrollAnswers>(organizationId, "answers", row.answers)
    for (const one of answers.adjust ?? []) if (one.month === month) paid.set(row.agentId, [...(paid.get(row.agentId) ?? []), one])
    if (answers.later?.[month]) later.set(row.agentId, mergeAnswers(later.get(row.agentId) ?? {}, answers.later[month]))
  }
  return { paid, later }
}
/** The first month after this one that is not approved, up to today's. */
async function openMonthAfter(tx: Tx, organizationId: string, month: string, today: string): Promise<string | null> {
  const approved = new Set((await tx.mtmPayrollRun.findMany({ where: { organizationId, kind: "month", month: { gt: dateOf(`${month}-01`) }, approvedAt: { not: null } }, select: { month: true } })).map((row: { month: Date }) => dayOf(row.month).slice(0, 7)))
  for (let next = payMonthAfter(month, 1); next <= today.slice(0, 7); next = payMonthAfter(next, 1)) if (!approved.has(next)) return next
  return null
}
const differences = (month: string, frozen: readonly PayrollPersonView[], live: ReadonlyMap<string, PayrollPersonView>, paid: ReadonlyMap<string, Adjustment[]>) => frozen.flatMap((one) => {
  // While something about them is not answered, what the month should have been is not known either.
  const other = live.get(one.id), difference = other && other.currency === one.currency && !other.questions.length ? adjustmentOf(month, one.result, other.result, paid.get(one.id) ?? []) : null
  return difference ? [{ id: one.id, name: one.name, currency: one.currency, difference }] : []
})
/** Where the money goes is what is written today, not on the day of the approval: an account put in afterwards reaches the bank's list. */
const addressed = (slip: FrozenSlip, standing: PayrollStanding | undefined): FrozenSlip => (standing ? { ...slip, account: standing.account, bank: standing.bank } : slip)
function frozenViews(organizationId: string, run: Run, live: ReadonlyMap<string, PayrollPersonView>): PayrollPersonView[] {
  return run.slips.flatMap((row): PayrollPersonView[] => {
    const slip = row.slip ? open<FrozenSlip>(organizationId, "slip", row.slip) : null
    const now = live.get(row.agentId)
    return slip ? [{ id: row.agentId, ...slip.person, currency: slip.currency, own: now?.own ?? false, ...(now?.facts && now.currency === slip.currency ? { now: { facts: now.facts, answers: now.answers, questions: now.questions } } : {}), facts: slip.facts, answers: slip.answers, standing: now?.standing ?? { ...NO_STANDING, account: slip.account, bank: slip.bank }, questions: [], result: slip.result }] : []
  }).sort((a, b) => a.name.localeCompare(b.name, "az") || a.id.localeCompare(b.id))
}

export async function readPayrollPage(actor: AttendanceReviewer, rawMonth: unknown, now = new Date()): Promise<PayrollPage> {
  const organizationId = actor.organizationId, orgCurrency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), month = monthOf(rawMonth ?? await monthInHand(tx, organizationId, access.today), access.today), loaded = await load(tx, actor, access, month, orgCurrency, now)
    const { run, rules, advance } = loaded, approved = run?.approvedAt ?? null, since = approved ? await sinceApproved(tx, organizationId, month) : null
    const live = viewsOf(actor, loaded, since?.later)
    const today = new Map(live.map((one) => [one.id, one])), frozen = approved ? frozenViews(organizationId, run!, today) : null, views = frozen ?? live
    const writer = run?.approvedBy ? await tx.user.findFirst({ where: { organizationId, id: run.approvedBy }, select: { name: true, email: true } }) : null
    const closed = await tx.mtmAttendanceMonthMember.count({ where: { organizationId, month: dateOf(`${month}-01`), agentId: { in: loaded.people.map((one) => one.id) } } })
    const advanceOn = rules.advanceDay ? `${month}-${String(rules.advanceDay).padStart(2, "0")}` : null
    return {
      month, today: access.today, currency: orgCurrency, state: approved ? "approved" : "open", paidOn: loaded.paidOn, rules, approved: approved ? { on: approved.toISOString(), by: writer?.name ?? writer?.email ?? null } : null, reopenReason: run?.reopenReason ?? null,
      timesheet: { finished: access.today > payMonthEnd(month), closed, people: loaded.people.length },
      people: views, leaving: loaded.leaving, totals: totalsOf(views), seal: sealOf(loaded, views),
      advance: {
        state: advance?.approvedAt ? "given" : advanceOn && !approved && access.today <= payMonthEnd(month) ? "due" : "none", on: advance?.approvedAt ? dayOf(advance.paidOn) : advanceOn,
        rows: advance?.approvedAt ? [...advancePaid(organizationId, advance)].map(([id, paid]) => ({ id, name: today.get(id)?.name ?? "", cents: paid.cents, currency: today.get(id)?.currency ?? orgCurrency }))
          : live.map((one) => ({ id: one.id, name: one.name, cents: advanceOf(one.facts!.salary, rules.advancePercent), currency: one.currency })),
      },
      changed: frozen ? differences(month, frozen, today, since!.paid) : [], payChangesIn: frozen ? await openMonthAfter(tx, organizationId, month, access.today) : null,
      isAdmin: access.isAdmin, paymentOrders: run?.paymentOrderIds.length ?? 0,
    }
  }, { timeout: 30_000 }) as Promise<PayrollPage>
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The month's row, locked: two people writing into it wait for each other here. */
async function openRun(tx: Tx, actor: AttendanceReviewer, month: string, rules: PayrollRules): Promise<{ id: string }> {
  const { organizationId } = actor, key = dateOf(`${month}-01`)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-payroll:${organizationId}:${month}`}, 0))`
  const run = await tx.mtmPayrollRun.upsert({ where: { organizationId_month_kind: { organizationId, month: key, kind: "month" } }, create: { organizationId, month: key, kind: "month", paidOn: dateOf(payDayOf(month, rules)), createdBy: actor.userId }, update: {}, select: { id: true, approvedAt: true } })
  if (run.approvedAt) refuse("APPROVED")
  return run
}
async function keepAnswers(tx: Tx, actor: AttendanceReviewer, runId: string, agentId: string, answers: PayrollAnswers) {
  const { organizationId } = actor, value = seal(organizationId, "answers", answers)
  await tx.mtmPayrollSlip.upsert({ where: { organizationId_runId_agentId: { organizationId, runId, agentId } }, create: { organizationId, runId, agentId, answers: value, updatedBy: actor.userId }, update: { answers: value, updatedBy: actor.userId } })
}
const sameQuestion = (a: PayrollQuestion, kind: QuestionKind, heldId?: string) => a.kind === kind && (kind !== "held" || a.heldId === heldId)

/**
 * The answer to one question about one person — or, with `common`, the answer that needs no sum for everybody named. The
 * salary itself is written where salaries live, from the first day of the month (or of the job).
 */
export async function answerPayroll(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ answered: number }> {
  const organizationId = actor.organizationId, r = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; kind?: unknown; heldId?: unknown; ids?: unknown; answer?: unknown; common?: unknown; clear?: unknown }
  const kind = QUESTION_KINDS.find((one) => one === r.kind), ids = Array.isArray(r.ids) ? [...new Set(r.ids.filter((one): one is string => typeof one === "string" && one.length > 0 && one.length <= 191))] : [], heldId = typeof r.heldId === "string" ? r.heldId : undefined
  if (!kind || !ids.length || ids.length > 5000 || (ids.length > 1 && r.common !== true)) throw invalid("kind:required")
  const orgCurrency = await resolveOrgDefaultCurrency(organizationId)
  if (kind === "salary") {
    const from = await prisma.$transaction(async (tx: Tx) => {
      const access = await enter(tx, actor, now), month = monthOf(r.month, access.today), first = `${month}-01`
      const hired = (await tx.$queryRaw<Array<{ day: Date | null }>>`SELECT max("effectiveAt")::date AS day FROM workforce_employment_events WHERE "organizationId" = ${organizationId} AND "agentId" = ${ids[0]} AND kind <> 'TERMINATION'`)[0]?.day
      return hired && dayOf(hired) > first && dayOf(hired) <= payMonthEnd(month) ? dayOf(hired) : first
    }) as string
    const { written } = await writeFirstPay(actor, { from, people: [{ agentId: ids[0], pay: (r.answer as { pay?: unknown } | undefined)?.pay }] }, now)
    return { answered: written }
  }
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), month = monthOf(r.month, access.today)
    if ((await readRun(tx, organizationId, month, "month"))?.approvedAt) {
      if (ids.length > 1 || r.common === true || r.clear === true) refuse("APPROVED")
      return answerLate(tx, actor, access, { month, id: ids[0], kind, heldId, answer: r.answer, orgCurrency }, now)
    }
    const run = await openRun(tx, actor, month, await readRules(tx, organizationId)), loaded = await load(tx, actor, access, month, orgCurrency, now), kept = answersOf(organizationId, loaded.run), known = new Map(loaded.people.map((one) => [one.id, one]))
    let answered = 0
    for (const id of ids) {
      const person = known.get(id)
      if (!person) return refuse("PERSON_NOT_FOUND", 404)
      if (isOwn(access, person, actor)) { if (ids.length > 1) continue; return refuse("OWN", 403) }
      const given = kept.get(id) ?? {}, rates = ownRates(loaded.rules, person.currency, loaded.month)
      if (r.clear === true) {
        const { held, ...rest } = given, left: PayrollAnswers = { ...rest, held: held && { ...held } }
        if (kind === "held") { if (heldId) delete left.held?.[heldId] } else if (kind === "taxes") delete left.hand
        else delete left[kind]
        await keepAnswers(tx, actor, run.id, id, left); answered += 1
        continue
      }
      // Answered by somebody else a moment ago, or no longer true: many at once skip it, one is told.
      const question = questionsOf(person.facts, given, rates !== null).find((one) => sameQuestion(one, kind, heldId))
      if (!question) { if (ids.length > 1) continue; return refuse("ANSWERED") }
      let value: Partial<PayrollAnswers> | null
      if (r.common === true) value = commonAnswer(kind, person.facts)
      else {
        const read = readPayrollAnswer(question, r.answer, person.facts)
        if (!read.ok) throw invalid(read.problem, read.problem.endsWith(":stale") ? 409 : 400)
        value = read.value
      }
      if (!value) continue
      await keepAnswers(tx, actor, run.id, id, mergeAnswers(given, value))
      answered += 1
    }
    await audit(tx, actor, ids.length === 1 ? ids[0] : null, r.clear === true ? "ANSWER_CLEARED" : "ANSWERED", run.id, { month, kind, people: answered })
    return { answered }
  }, { timeout: 30_000 }) as Promise<{ answered: number }>
}

/**
 * An answer about a month that is approved already: its slip stays as it is, the answer is kept in the first open month
 * after it, and what it changes stands on the page as the difference to pay.
 */
async function answerLate(tx: Tx, actor: AttendanceReviewer, access: Access & { today: string }, asked: { month: string; id: string; kind: QuestionKind; heldId?: string; answer: unknown; orgCurrency: string }, now: Date): Promise<{ answered: number }> {
  const { organizationId } = actor, { month, id, kind } = asked, target = await openMonthAfter(tx, organizationId, month, access.today)
  if (!target) return refuse("NO_OPEN_MONTH")
  const to = await openRun(tx, actor, target, await readRules(tx, organizationId)), loaded = await load(tx, actor, access, month, asked.orgCurrency, now), person = loaded.people.find((one) => one.id === id)
  if (!person || !loaded.run?.slips.some((row) => row.agentId === id && row.slip)) return refuse("PERSON_NOT_FOUND", 404)
  if (isOwn(access, person, actor)) refuse("OWN", 403)
  // Everything the month could ask about this person, answered before or not.
  const question = questionsOf(person.facts, {}, ownRates(loaded.rules, person.currency, month) !== null).find((one) => sameQuestion(one, kind, asked.heldId))
  if (!question) return refuse("ANSWERED")
  const read = readPayrollAnswer(question, asked.answer, person.facts)
  if (!read.ok) throw invalid(read.problem, read.problem.endsWith(":stale") ? 409 : 400)
  const given = answersOf(organizationId, await readRun(tx, organizationId, target, "month")).get(id) ?? {}
  await keepAnswers(tx, actor, to.id, id, { ...given, later: { ...given.later, [month]: mergeAnswers(given.later?.[month] ?? {}, read.value) } })
  await audit(tx, actor, id, "ANSWERED_LATE", to.id, { month, keptIn: target, kind })
  return { answered: 1 }
}

/** What the company says once — the sector, the days, the advance — and the pay day of this month. */
export async function setPayrollMonth(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ ok: true }> {
  const organizationId = actor.organizationId, r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), month = monthOf(r.month, access.today), was = await readRules(tx, organizationId)
    if (r.rules !== undefined) {
      const sent = (r.rules && typeof r.rules === "object" ? r.rules : {}) as Record<string, unknown>
      for (const [field, from, to] of [["payDay", 1, 28], ["advanceDay", 1, 28], ["advancePercent", 1, 90]] as const) {
        const value = sent[field]
        if (value !== undefined && !(field === "advanceDay" && value === null) && !(typeof value === "number" && Number.isInteger(value) && value >= from && value <= to)) throw invalid(`${field}:range`)
      }
      const rules = readPayrollRules(sent, was)
      await keepRules(tx, organizationId, rules)
      await audit(tx, actor, null, "RULES", month, { ...rules })
      // A month nobody has touched follows the new days; one already open keeps its own.
      return { ok: true as const }
    }
    const run = await openRun(tx, actor, month, was)
    if (!isDay(r.paidOn)) throw invalid("paidOn:date")
    if (r.paidOn < `${month}-01` || r.paidOn > payMonthEnd(payMonthAfter(month, 2))) throw invalid("paidOn:range")
    await tx.mtmPayrollRun.update({ where: { id: run.id }, data: { paidOn: dateOf(r.paidOn) } })
    await audit(tx, actor, null, "MONTH_SET", run.id, { month, paidOn: r.paidOn })
    return { ok: true as const }
  }) as Promise<{ ok: true }>
}

/** One person: the lines written by hand in this month, or what stands from month to month. */
export async function savePayrollPerson(actor: AttendanceReviewer, agentId: string, raw: unknown, now = new Date()): Promise<{ ok: true }> {
  const organizationId = actor.organizationId, orgCurrency = await resolveOrgDefaultCurrency(organizationId), r = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; lines?: unknown; standing?: unknown }
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true, userId: true } })
    if (!card) return refuse("PERSON_NOT_FOUND", 404)
    if (isOwn(access, card, actor)) refuse("OWN", 403)
    if (r.standing !== undefined) {
      const sent = (r.standing && typeof r.standing === "object" ? r.standing : {}) as Record<string, unknown>, account = text(sent.account).replace(/\s+/g, "").toUpperCase(), bank = text(sent.bank)
      if (account && !ibanValid(account)) throw invalid("account:number")
      if (bank.length > PAYROLL_NAME_MAX) throw invalid("bank:long")
      const list = Array.isArray(sent.held) ? sent.held : []
      if (list.length > PAYROLL_HELD_MAX) throw invalid("held:many")
      const held = list.map((one: unknown, index: number) => {
        const item = (one && typeof one === "object" ? one : {}) as Record<string, unknown>, name = text(item.name), kind = HELD_KINDS.find((value) => value === item.kind) ?? "other", percent = item.percent === null || item.percent === undefined || item.percent === "" ? null : typedNumber(String(item.percent)), cents = readPay(item.cents)
        if (!name) throw invalid(`held.${index}.name:required`)
        if (name.length > PAYROLL_NAME_MAX) throw invalid(`held.${index}.name:long`)
        if (percent !== null && !(percent > 0 && percent <= 70)) throw invalid(`held.${index}.percent:range`)
        if (!cents.ok) throw invalid(`held.${index}.cents:${cents.problem}`)
        // The id stays with the line, so that this month's answer stays with it too.
        return { id: typeof item.id === "string" && /^[a-z0-9-]{8,40}$/.test(item.id) ? item.id : randomUUID(), kind, name, cents: percent === null ? cents.cents || null : null, percent: percent === null ? null : Math.round(percent * 100) / 100 }
      })
      const relief = (sent.relief && typeof sent.relief === "object" ? sent.relief : {}) as Record<string, unknown>, until = text(relief.until)
      if (until && !isDay(until)) throw invalid("until:date")
      const details = sealStanding(organizationId, { mainJob: sent.mainJob !== false, relief: { status: STATUS_RELIEFS.find((one) => one === relief.status) ?? null, dependents: relief.dependents === true, until: until || null }, account: account || null, bank: bank || null, held })
      await tx.mtmPayrollPerson.upsert({ where: { organizationId_agentId: { organizationId, agentId } }, create: { organizationId, agentId, details, updatedBy: actor.userId }, update: { details, updatedBy: actor.userId } })
      await audit(tx, actor, agentId, "PERSON_SAVED", agentId, { held: held.length, account: Boolean(account) })
      return { ok: true as const }
    }
    const month = monthOf(r.month, access.today), run = await openRun(tx, actor, month, await readRules(tx, organizationId)), loaded = await load(tx, actor, access, month, orgCurrency, now), person = loaded.people.find((one) => one.id === agentId)
    if (!person) return refuse("PERSON_NOT_FOUND", 404)
    const given = answersOf(organizationId, loaded.run).get(agentId) ?? {}, rates = ownRates(loaded.rules, person.currency, month), read = readPayrollLines(r.lines, person.facts, rates !== null || given.hand === undefined)
    if (!read.ok) throw invalid(read.problem)
    await keepAnswers(tx, actor, run.id, agentId, { ...given, ...read.value })
    await audit(tx, actor, agentId, "LINES_SAVED", run.id, { month, extra: read.value.extra?.length ?? 0, off: read.value.off?.length ?? 0, given: read.value.given?.length ?? 0, hand: Object.keys(read.value.hand ?? {}).length })
    return { ok: true as const }
  }, { timeout: 30_000 }) as Promise<{ ok: true }>
}

// ── Approving ────────────────────────────────────────────────────────────────────────────────────────────────

const freeze = (view: PayrollPersonView): FrozenSlip => ({ v: 1, currency: view.currency, person: { name: view.name, position: view.position, unit: view.unit }, account: view.standing.account, bank: view.standing.bank, facts: view.facts, answers: view.answers, result: view.result })
/** The month as it was shown (`seal`), and nothing else: every slip is frozen, and the people are told theirs is ready. */
export async function approvePayroll(actor: AttendanceReviewer, raw: unknown, now = new Date(), deps: { notify?: typeof notifyAgents } = {}): Promise<{ people: number }> {
  const organizationId = actor.organizationId, orgCurrency = await resolveOrgDefaultCurrency(organizationId), r = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; seal?: unknown }
  const { month, ids } = await prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), month = monthOf(r.month, access.today), run = await openRun(tx, actor, month, await readRules(tx, organizationId)), loaded = await load(tx, actor, access, month, orgCurrency, now), views = viewsOf(actor, loaded)
    if (!views.length) refuse("EMPTY")
    if (loaded.rules.sector === null || views.some((one) => one.questions.length)) refuse("QUESTIONS")
    if (r.seal !== sealOf(loaded, views)) refuse("CHANGED")
    const below = views.find((one) => one.result.pay < 0)
    if (below) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_PAYROLL_NEGATIVE", null, 409, { id: below.id, name: below.name })
    // Somebody who has left the month since keeps no answers in it.
    await tx.mtmPayrollSlip.deleteMany({ where: { organizationId, runId: run.id, agentId: { notIn: views.map((one) => one.id) } } })
    for (const view of views) {
      const slip = seal(organizationId, "slip", freeze(view))
      await tx.mtmPayrollSlip.upsert({ where: { organizationId_runId_agentId: { organizationId, runId: run.id, agentId: view.id } }, create: { organizationId, runId: run.id, agentId: view.id, slip, updatedBy: actor.userId }, update: { slip, updatedBy: actor.userId } })
    }
    await tx.mtmPayrollRun.update({ where: { id: run.id }, data: { approvedAt: now, approvedBy: actor.userId, paidOn: dateOf(loaded.paidOn) } })
    await audit(tx, actor, null, "APPROVED", run.id, { month, people: views.length, paidOn: loaded.paidOn })
    return { month, ids: views.map((one) => one.id) }
  }, { timeout: 60_000 }) as { month: string; ids: string[] }
  await tellPeople(organizationId, month, ids, deps.notify)
  return { people: ids.length }
}

const MONTHS = {
  az: ["Yanvar", "Fevral", "Mart", "Aprel", "May", "İyun", "İyul", "Avqust", "Sentyabr", "Oktyabr", "Noyabr", "Dekabr"],
  ru: ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
} as const
export const payMonthName = (month: string, locale: "az" | "ru" | "en") => MONTHS[locale][Number(month.slice(5)) - 1]
const PUSH = { az: (month: string) => [`${month}: maaş vərəqəniz hazırdır`, "Kabinetdə açın"], ru: (month: string) => [`${month}: расчётный лист готов`, "Откройте его в Kabinet"], en: (month: string) => [`${month}: your payslip is ready`, "Open it in Kabinet"] } as const
/** To each person's Time, in their language, without the sum: a phone shows it to whoever is near. */
async function tellPeople(organizationId: string, month: string, ids: readonly string[], notify = notifyAgents) {
  try {
    const cards = await prisma.mtmAgent.findMany({ where: { organizationId, id: { in: [...ids] }, status: "ACTIVE" }, select: { id: true, appLanguage: true } }) as Array<{ id: string; appLanguage: string | null }>
    for (const locale of ["az", "ru", "en"] as const) {
      const agentIds = cards.filter((card) => (mtmAppLanguage(card.appLanguage) ?? "az") === locale).map((card) => card.id), [title, body] = PUSH[locale](payMonthName(month, locale))
      if (agentIds.length) await notify({ client: prisma, organizationId, agentIds, title, body: pushBody(body), data: { target: "OwnKabinet", section: "pay", channel: MTM_TEAM_MESSAGES_PUSH_CHANNEL }, channelId: MTM_TEAM_MESSAGES_PUSH_CHANNEL })
    }
  } catch (error) { console.error("[payroll] push:", error instanceof Error ? error.name : typeof error) }
}

/** An approved month, or an advance, opened again by an administrator. A payment order somebody has already sent on keeps it closed. */
export async function reopenPayroll(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ ok: true }> {
  const organizationId = actor.organizationId, r = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; kind?: unknown; reason?: unknown }, reason = text(r.reason), kind = r.kind === "advance" ? "advance" as const : "month" as const
  if (!reason) throw invalid("reason:required")
  if (reason.length > REOPEN_REASON_MAX) throw invalid("reason:long")
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), month = monthOf(r.month, access.today)
    if (!access.isAdmin) refuse("ADMIN_ONLY", 403)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-payroll:${organizationId}:${month}`}, 0))`
    const run = await readRun(tx, organizationId, month, kind)
    if (!run?.approvedAt) return refuse("NOT_APPROVED")
    // The advance stands inside the approved slips of its month.
    if (kind === "advance" && (await readRun(tx, organizationId, month, "month"))?.approvedAt) refuse("APPROVED")
    if (kind === "month") {
      // A difference paid for this month since would be paid again by the month itself; a late answer about it would be lost.
      const since = await sinceApproved(tx, organizationId, month)
      if (since.paid.size || since.later.size) refuse("ADJUSTED")
      const orders = run.paymentOrderIds.length ? await tx.$queryRaw<Array<{ id: string; status: string }>>`SELECT id, status FROM payment_orders WHERE "organizationId" = ${organizationId} AND id = ANY(${run.paymentOrderIds}::text[]) ORDER BY id FOR UPDATE` : []
      if (orders.some((order) => !["draft", "rejected", "cancelled"].includes(order.status))) refuse("ORDER_SENT")
      await tx.paymentOrder.deleteMany({ where: { organizationId, id: { in: orders.filter((order) => order.status === "draft").map((order) => order.id) } } })
    }
    await tx.mtmPayrollRun.update({ where: { id: run.id }, data: { approvedAt: null, approvedBy: null, reopenReason: reason, paymentOrderIds: [] } })
    if (kind === "advance") await tx.mtmPayrollRun.delete({ where: { id: run.id } })
    else await tx.mtmPayrollSlip.updateMany({ where: { organizationId, runId: run.id }, data: { slip: null } })
    await audit(tx, actor, null, kind === "advance" ? "ADVANCE_REOPENED" : "REOPENED", run.id, { month, reason })
    return { ok: true as const }
  }, { timeout: 30_000 }) as Promise<{ ok: true }>
}

/**
 * The difference of an approved month goes to the first open month after it, as a line of its own: counted by the rates of
 * the month it belongs to, and paid once. Money paid too much is not held back here: that is the accountant's word, not a rule.
 */
export async function payDifferences(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ people: number; month: string }> {
  const organizationId = actor.organizationId, orgCurrency = await resolveOrgDefaultCurrency(organizationId), r = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; ids?: unknown }, ids = new Set(Array.isArray(r.ids) ? r.ids.filter((one): one is string => typeof one === "string") : [])
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), month = monthOf(r.month, access.today), target = await openMonthAfter(tx, organizationId, month, access.today)
    if (!target) return refuse("NO_OPEN_MONTH")
    const to = await openRun(tx, actor, target, await readRules(tx, organizationId)), loaded = await load(tx, actor, access, month, orgCurrency, now)
    if (!loaded.run?.approvedAt) return refuse("NOT_APPROVED")
    const since = await sinceApproved(tx, organizationId, month), live = new Map(viewsOf(actor, loaded, since.later).map((one) => [one.id, one])), found = differences(month, frozenViews(organizationId, loaded.run, live), live, since.paid).filter((one) => ids.has(one.id) && one.difference.net > 0)
    const there = await load(tx, actor, access, target, orgCurrency, now), kept = answersOf(organizationId, there.run), working = new Map(there.people.map((one) => [one.id, one]))
    let people = 0
    for (const { id, difference } of found) {
      const person = working.get(id)
      if (!person || isOwn(access, person, actor)) continue
      const given = kept.get(id) ?? {}, was = given.adjust?.find((one) => one.month === month)
      await keepAnswers(tx, actor, to.id, id, { ...given, adjust: [...(given.adjust ?? []).filter((one) => one.month !== month), was ? addAdjustments(was, difference) : difference] })
      people += 1
    }
    if (!people) refuse("NOTHING_TO_PAY")
    await audit(tx, actor, null, "DIFFERENCES_PAID", to.id, { month, paidIn: target, people })
    return { people, month: target }
  }, { timeout: 60_000 }) as Promise<{ people: number; month: string }>
}

/** The advance of a month: the sums as they were looked through, once. A person left empty gets none. */
export async function giveAdvance(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ people: number }> {
  const organizationId = actor.organizationId, orgCurrency = await resolveOrgDefaultCurrency(organizationId), r = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; paidOn?: unknown; rows?: unknown }
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), month = monthOf(r.month, access.today), sent = Array.isArray(r.rows) ? r.rows : []
    if (!isDay(r.paidOn) || r.paidOn.slice(0, 7) !== month) throw invalid("paidOn:date")
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-payroll:${organizationId}:${month}`}, 0))`
    if ((await readRun(tx, organizationId, month, "month"))?.approvedAt) refuse("APPROVED")
    if (await readRun(tx, organizationId, month, "advance")) refuse("ADVANCE_GIVEN")
    const { people } = await readPayrollPeople(tx, organizationId, month, { now, timezone: access.timezone, orgCurrency }), known = new Map(people.map((one) => [one.id, one])), slips: Array<{ agentId: string; slip: string }> = [], seen = new Set<string>()
    for (const one of sent) {
      const { id, cents } = (one && typeof one === "object" ? one : {}) as { id?: unknown; cents?: unknown }, person = typeof id === "string" ? known.get(id) : undefined, read = readPay(cents)
      if (!person || seen.has(person.id)) return refuse("PERSON_NOT_FOUND", 404)
      if (!read.ok) throw invalid(`${person.id}:${read.problem}`)
      seen.add(person.id)
      if (!read.cents) continue
      const line: PayrollLine = { key: "advance", section: "paid", name: null, cents: read.cents, how: { kind: "on", day: r.paidOn }, hand: true }
      slips.push({ agentId: person.id, slip: seal(organizationId, "slip", { v: 1, currency: person.currency, person: { name: person.name, position: person.position, unit: person.unit }, account: person.standing.account, bank: person.standing.bank, facts: null, answers: {}, result: { lines: [line], gross: read.cents, withheld: 0, held: 0, given: 0, adjust: 0, pay: read.cents, employer: null, complete: true, notes: [] } } satisfies FrozenSlip) })
    }
    if (!slips.length) refuse("EMPTY")
    const run = await tx.mtmPayrollRun.create({ data: { organizationId, month: dateOf(`${month}-01`), kind: "advance", paidOn: dateOf(r.paidOn), createdBy: actor.userId }, select: { id: true } })
    await tx.mtmPayrollSlip.createMany({ data: slips.map((one) => ({ organizationId, runId: run.id, ...one, updatedBy: actor.userId })) })
    await tx.mtmPayrollRun.update({ where: { id: run.id }, data: { approvedAt: now, approvedBy: actor.userId } })
    await audit(tx, actor, null, "ADVANCE_GIVEN", run.id, { month, people: slips.length, paidOn: r.paidOn })
    return { people: slips.length }
  }, { timeout: 60_000 }) as Promise<{ people: number }>
}

// ── What was approved, for the files ─────────────────────────────────────────────────────────────────────────

export interface ApprovedRun { id: string; month: string; kind: "month" | "advance"; paidOn: string; paymentOrderIds: string[]; company: Awaited<ReturnType<typeof companyFacts>>; slips: Array<{ agentId: string; slip: FrozenSlip }> }
async function approvedRun(tx: Tx, organizationId: string, month: string, kind: "month" | "advance"): Promise<ApprovedRun> {
  const run = await readRun(tx, organizationId, month, kind)
  if (!run?.approvedAt) return refuse("NOT_APPROVED")
  const standings = await readStandings(tx, organizationId, run.slips.map((row) => row.agentId))
  const slips = run.slips.flatMap((row) => (row.slip ? [{ agentId: row.agentId, slip: addressed(open<FrozenSlip>(organizationId, "slip", row.slip), standings.get(row.agentId)) }] : [])).sort((a, b) => a.slip.person.name.localeCompare(b.slip.person.name, "az") || a.agentId.localeCompare(b.agentId))
  return { id: run.id, month, kind, paidOn: dayOf(run.paidOn), paymentOrderIds: run.paymentOrderIds, company: await companyFacts(tx, organizationId), slips }
}
/** An approved month or advance for whoever takes a file of it; the journal says which file and by whom. */
export async function openApprovedRun(actor: AttendanceReviewer, input: { month: unknown; kind: "month" | "advance"; file: string; agentId?: string }, now = new Date()): Promise<ApprovedRun> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await enter(tx, actor, now), run = await approvedRun(tx, actor.organizationId, monthOf(input.month, access.today), input.kind)
    if (input.agentId && !run.slips.some((one) => one.agentId === input.agentId)) refuse("PERSON_NOT_FOUND", 404)
    await audit(tx, actor, input.agentId ?? null, "FILE", run.id, { month: run.month, kind: input.kind, file: input.file })
    return run
  }) as Promise<ApprovedRun>
}
/**
 * What approved months cost before the taxes, for the figures of the company's people (people-analytics-store.ts): sums by
 * month and unit, nobody's own. A month against the one before it: who appeared, who is gone, whose salary was raised.
 */
export async function readApprovedPay(actor: AttendanceReviewer, months: readonly string[], now = new Date()): Promise<{ currency: string; months: PayMonth[]; other: boolean }> {
  const organizationId = actor.organizationId, currency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    await enter(tx, actor, now)
    const runs = await tx.mtmPayrollRun.findMany({ where: { organizationId, kind: "month", approvedAt: { not: null }, month: { in: months.map((month) => dateOf(`${month}-01`)) } }, select: RUN, orderBy: { month: "asc" } }) as Run[]
    let other = false, before: { month: string; slips: Map<string, FrozenSlip> } | null = null
    const found = runs.map((run): PayMonth => {
      const month = dayOf(run.month).slice(0, 7), all = run.slips.flatMap((row) => (row.slip ? [[row.agentId, open<FrozenSlip>(organizationId, "slip", row.slip)] as const] : []))
      const slips = new Map(all.filter(([, slip]) => slip.currency === currency))
      if (slips.size < all.length) other = true
      const units = new Map<string | null, number>(), last = before?.month === payMonthAfter(month, -1) ? before.slips : null
      for (const slip of slips.values()) units.set(slip.person.unit, (units.get(slip.person.unit) ?? 0) + slip.result.gross)
      before = { month, slips }
      const raised = last ? [...slips].filter(([id, slip]) => (slip.facts?.salary ?? 0) > (last.get(id)?.facts?.salary ?? Infinity)).length : 0
      return {
        month, people: slips.size, gross: [...slips.values()].reduce((sum, slip) => sum + slip.result.gross, 0) / 100,
        units: [...units].map(([unit, gross]) => ({ unit, gross: gross / 100 })).sort((a, b) => b.gross - a.gross),
        joined: last ? [...slips.keys()].filter((id) => !last.has(id)).length : 0, left: last ? [...last.keys()].filter((id) => !slips.has(id)).length : 0, raised,
      }
    })
    return { currency, months: found, other }
  }, { timeout: 20_000 }) as Promise<{ currency: string; months: PayMonth[]; other: boolean }>
}
/** The run's lock and row, for the draft payment order (payroll-finance.ts). */
export async function lockApprovedRun(tx: Tx, actor: AttendanceReviewer, rawMonth: unknown, now: Date): Promise<ApprovedRun> {
  const access = await enter(tx, actor, now), month = monthOf(rawMonth, access.today)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-payroll:${actor.organizationId}:${month}`}, 0))`
  return approvedRun(tx, actor.organizationId, month, "month")
}

// ── The person's own ─────────────────────────────────────────────────────────────────────────────────────────

export interface OwnPayslip { month: string; paidOn: string; currency: string; result: PayrollResult }
const OWN_SHOWN = 24
/** «Maaşım»: the approved slips of the person, the newest first. Theirs alone — no id is taken from the request. */
export async function readOwnPayslips(self: AttendanceSelf): Promise<{ slips: OwnPayslip[] }> {
  return prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    const rows = await tx.mtmPayrollSlip.findMany({ where: { organizationId: self.organizationId, agentId: self.agentId, slip: { not: null }, run: { is: { kind: "month", approvedAt: { not: null } } } }, orderBy: [{ run: { month: "desc" } }], take: OWN_SHOWN, select: { slip: true, run: { select: { month: true, paidOn: true } } } }) as Array<{ slip: string; run: { month: Date; paidOn: Date } }>
    return { slips: rows.map((row) => { const slip = open<FrozenSlip>(self.organizationId, "slip", row.slip); return { month: dayOf(row.run.month).slice(0, 7), paidOn: dayOf(row.run.paidOn), currency: slip.currency, result: slip.result } }) }
  }) as Promise<{ slips: OwnPayslip[] }>
}
export async function openOwnPayslip(self: AttendanceSelf, month: unknown): Promise<{ run: Pick<ApprovedRun, "month" | "paidOn" | "company">; slip: FrozenSlip }> {
  if (!isPayMonth(month)) throw invalid("month:date")
  return prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    const row = await tx.mtmPayrollSlip.findFirst({ where: { organizationId: self.organizationId, agentId: self.agentId, slip: { not: null }, run: { is: { kind: "month", month: dateOf(`${month}-01`), approvedAt: { not: null } } } }, select: { slip: true, run: { select: { paidOn: true } } } }) as { slip: string; run: { paidOn: Date } } | null
    if (!row) return refuse("NOT_FOUND", 404)
    return { run: { month, paidOn: dayOf(row.run.paidOn), company: await companyFacts(tx, self.organizationId) }, slip: open<FrozenSlip>(self.organizationId, "slip", row.slip) }
  }) as Promise<{ run: Pick<ApprovedRun, "month" | "paidOn" | "company">; slip: FrozenSlip }>
}
/** For the panel: the newest month that is ready, and no sum. */
export async function newestOwnPayslip(tx: Tx, self: AttendanceSelf): Promise<string | null> {
  const row = await tx.mtmPayrollSlip.findFirst({ where: { organizationId: self.organizationId, agentId: self.agentId, slip: { not: null }, run: { is: { kind: "month", approvedAt: { not: null } } } }, orderBy: [{ run: { month: "desc" } }], select: { run: { select: { month: true } } } }) as { run: { month: Date } } | null
  return row ? dayOf(row.run.month).slice(0, 7) : null
}
