/**
 * What step 2 of «Söhbət analitikası» reads and writes: the company's checklist, a supervisor's word on an
 * answer, an operator's disagreement, the calls kept as examples, and the «Operatorlar» table.
 *
 * Who may do what is decided here, once, for the routes and for what the screen is told it may draw:
 *  - the LIST is written by a manager or an administrator — the people who review calls by it;
 *  - an ANSWER is changed by a supervisor; a change back to what the AI said is not a change;
 *  - the OPERATOR of a call (a person, never the AI operator) may disagree with an answer once, in their own
 *    words; a supervisor accepts — and the answer changes — or declines. While a disagreement waits, the answer
 *    is changed only by deciding it; afterwards its status always says the same as the answer does
 *    (`disputedAnswer`): «accepted» — the disputed answer no longer stands, «declined» — it does;
 *  - «I went through the list» is said by a supervisor, in so many words: changing one answer is not it, or
 *    the answers nobody looked at would count as agreed with;
 *  - an EXAMPLE is kept by a supervisor and can be opened by everyone who opens the section;
 *  - the table shows a supervisor everybody, and anyone else their own line next to the team's — and the
 *    team's line only when it is a team: with fewer than two others it would be a colleague's line.
 *
 * Every read and write names the organization: the tables are under the tenant policy, and this is the second lock.
 */
import { randomBytes } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { tellSupervisorsOfDispute } from "@/lib/call-quality/dispute-notice"
import {
  AGREEMENT_MIN_ANSWERS,
  CHECKLIST_MAX_QUESTIONS,
  checklistFromInput,
  isReadyKey,
  readChecklist,
  type AnswerValue,
  type ChecklistProblem,
  type ChecklistQuestion,
  type DecidedAnswer,
  type ReadyKey,
} from "./checklist"
import { AI_OPERATOR, UNKNOWN_OPERATOR, peopleTable, type ExampleCall, type PersonCall, type PersonCard, type PersonRow, type QuestionStat } from "./people"
import { notDemoCall } from "./run"
import { BOARD_DEFAULT_DAYS, BOARD_MAX_DAYS, callsOf, mayReviewSignals, type Reader } from "./store"
import { isSignalKind, type SignalKind } from "./types"

/** Who writes the checklist and rules on its answers: the people who review calls. */
export const mayManageChecklist = mayReviewSignals

const AGREEMENT_WINDOW_DAYS = 180
/** Analysed calls read for one table. Past it the page says so instead of showing a part as the whole. */
export const PEOPLE_CALLS_CAP = 3000
const DISPUTES_SHOWN = 20
const EXAMPLES_READ = 12
const EXAMPLES_SHOWN = 3
/**
 * Other operators a non-supervisor's team line needs. With one colleague the «team» is that colleague: the
 * line would tell their numbers to somebody who may not see them.
 */
export const TEAM_MIN_OTHERS = 2

export interface ChecklistAgreement {
  /** Calls a supervisor went through. */
  calls: number
  /** Answers of those calls the AI gave from the words. */
  answers: number
  /** Of them, left as the AI gave them. */
  same: number
  /** 0–100; null until enough answers were looked at. */
  share: number | null
}

export interface ChecklistPage {
  questions: ChecklistQuestion[]
  /** The company saved a list of its own; false — the ready list is in force. */
  own: boolean
  max: number
  mayEdit: boolean
  /** How often supervisors left the AI's answer as it was; null for a reader who does not review. */
  agreement: ChecklistAgreement | null
}

async function storedChecklist(db: Pick<Prisma.TransactionClient, "organization">, organizationId: string) {
  const organization: { settings: unknown } | null = await db.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
  return readChecklist(organization?.settings)
}

export async function readChecklistPage(input: Reader & { now?: Date }): Promise<ChecklistPage> {
  const now = input.now ?? new Date()
  const mayEdit = mayManageChecklist(input.role)
  const { questions, own } = await storedChecklist(prisma, input.organizationId)
  if (!mayEdit) return { questions, own, max: CHECKLIST_MAX_QUESTIONS, mayEdit, agreement: null }
  const reviewed: Prisma.CallQualityWhereInput = { organizationId: input.organizationId, checklistReviewedAt: { gte: new Date(now.getTime() - AGREEMENT_WINDOW_DAYS * 86_400_000) } }
  // Only what the AI itself answered from the words: a measured answer and an «unknown» are not its opinion.
  const judged: Prisma.CallQualityAnswerWhereInput = { organizationId: input.organizationId, from: "said", aiAnswer: { not: "unknown" }, quality: { is: reviewed } }
  const [calls, answers, same]: [number, number, number] = await Promise.all([
    prisma.callQuality.count({ where: reviewed }),
    prisma.callQualityAnswer.count({ where: judged }),
    prisma.callQualityAnswer.count({ where: { ...judged, changedAt: null } }),
  ])
  return {
    questions, own, max: CHECKLIST_MAX_QUESTIONS, mayEdit,
    agreement: { calls, answers, same, share: answers >= AGREEMENT_MIN_ANSWERS ? Math.round((same / answers) * 100) : null },
  }
}

const newQuestionId = () => `q_${randomBytes(6).toString("hex")}`

/**
 * Saves the company's list. One key of the organization's settings, merged in the database: a save of another
 * part of the settings at the same moment is not undone by this one. `null` returns the ready list.
 */
export async function saveChecklist(input: Reader & { questions: unknown | null }): Promise<
  | { ok: true; questions: ChecklistQuestion[]; own: boolean }
  | { ok: false; problem: ChecklistProblem | "FORBIDDEN"; index: number }
> {
  if (!mayManageChecklist(input.role)) return { ok: false, problem: "FORBIDDEN", index: 0 }
  const checked = input.questions === null ? null : checklistFromInput(input.questions, newQuestionId)
  if (checked && !checked.ok) return checked
  const before = await storedChecklist(prisma, input.organizationId)
  if (checked) {
    const stored = { questions: checked.questions.map((question) => (question.readyKey ? { readyKey: question.readyKey } : { id: question.id, text: question.text })) }
    await prisma.$executeRaw`
      UPDATE "organizations"
         SET "settings" = jsonb_set(
               COALESCE("settings", '{}'::jsonb),
               '{callQuality}',
               COALESCE("settings"->'callQuality', '{}'::jsonb) || jsonb_build_object('checklist', ${JSON.stringify(stored)}::jsonb),
               true)
       WHERE "id" = ${input.organizationId}`
  } else {
    await prisma.$executeRaw`
      UPDATE "organizations"
         SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{callQuality}', COALESCE("settings"->'callQuality', '{}'::jsonb) - 'checklist', true)
       WHERE "id" = ${input.organizationId}`
  }
  const after = await storedChecklist(prisma, input.organizationId)
  logAudit(input.organizationId, "update", "organization", input.organizationId, "call quality: checklist", {
    oldValue: { own: before.own, questions: before.questions },
    newValue: { own: after.own, questions: after.questions },
    ...(input.userId ? { userId: input.userId } : {}),
  })
  return { ok: true, ...after }
}

interface AnswerRow {
  id: string
  callLogId: string
  aiAnswer: string
  answer: string
  disputeStatus: string | null
  disputedAnswer: string | null
  call: { userId: string | null; callMode: string }
}
const ANSWER_ROW = { id: true, callLogId: true, aiAnswer: true, answer: true, disputeStatus: true, disputedAnswer: true, call: { select: { userId: true, callMode: true } } } as const

/**
 * Who changed what stays on record even after the answer is put back: the row itself keeps only what stands.
 * Written in the change's own transaction — a change that did not happen leaves no line, and one that did, does.
 */
async function auditAnswer(tx: Prisma.TransactionClient, organizationId: string, userId: string, row: AnswerRow, what: string, after: { answer: string; disputeStatus: string | null }) {
  await logAudit(organizationId, "update", "call_quality_answer", row.id, `call quality: ${what}`, {
    oldValue: { callId: row.callLogId, answer: row.answer, disputeStatus: row.disputeStatus },
    newValue: { callId: row.callLogId, ...after },
    userId,
  }, tx)
}

export type AnswerOutcome = "ok" | "not_found" | "forbidden" | "dispute_open" | "moved" | "invalid"

/**
 * A supervisor's answer. Back to what the AI said — the change is gone, it is the AI's answer again («no
 * answer» can only be given back this way: a person who answers knows which of the three it is). An answer
 * with a disagreement waiting is not changed here: it is decided. One that was decided keeps saying the truth:
 * its status follows the answer.
 */
export async function changeAnswer(input: Reader & { answerId: string; answer: AnswerValue; now?: Date }): Promise<AnswerOutcome> {
  if (!mayManageChecklist(input.role)) return "forbidden"
  const at = input.now ?? new Date()
  return prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<AnswerOutcome> => {
    const row: AnswerRow | null = await tx.callQualityAnswer.findFirst({ where: { id: input.answerId, organizationId: input.organizationId, call: callsOf(input) }, select: ANSWER_ROW })
    if (!row) return "not_found"
    if (input.answer === "unknown" && row.aiAnswer !== "unknown") return "invalid"
    if (row.disputeStatus === "open") return "dispute_open"
    if (row.answer === input.answer) return "ok"
    const asAi = input.answer === row.aiAnswer
    const decided = row.disputeStatus === "accepted" || row.disputeStatus === "declined"
    const status = decided ? (input.answer === row.disputedAnswer ? "declined" : "accepted") : row.disputeStatus
    const turned = decided && status !== row.disputeStatus
    // Only the answer that was read: somebody else's change or decision in between is not written over.
    const changed: { count: number } = await tx.callQualityAnswer.updateMany({
      where: { id: row.id, organizationId: input.organizationId, answer: row.answer, disputeStatus: row.disputeStatus },
      data: {
        answer: input.answer,
        changedAt: asAi ? null : at,
        changedById: asAi ? null : input.userId,
        // The earlier reply was written for the other outcome.
        ...(turned ? { disputeStatus: status, disputeDecidedAt: at, disputeDecidedById: input.userId, disputeReply: null } : {}),
      },
    })
    if (changed.count !== 1) return "moved"
    await auditAnswer(tx, input.organizationId, input.userId, row, "answer changed", { answer: input.answer, disputeStatus: status })
    return "ok"
  })
}

export type DisputeOutcome = "ok" | "not_found" | "not_yours" | "already"

/** The operator of the call says an answer is wrong, once, in their own words. */
export async function disputeAnswer(input: Reader & { answerId: string; note: string; now?: Date }): Promise<DisputeOutcome> {
  const at = input.now ?? new Date()
  let callId: string | null = null
  const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<DisputeOutcome> => {
    // Looked up among the calls this person may see, so somebody else's answer reads as one that does not exist.
    const row: AnswerRow | null = await tx.callQualityAnswer.findFirst({ where: { id: input.answerId, organizationId: input.organizationId, call: callsOf(input) }, select: ANSWER_ROW })
    if (!row) return "not_found"
    if (row.call.callMode === "ai" || !input.userId || row.call.userId !== input.userId) return "not_yours"
    if (row.disputeStatus) return "already"
    // The answer they read: a supervisor's change a moment earlier is another answer, to be read first.
    const changed: { count: number } = await tx.callQualityAnswer.updateMany({
      where: { id: row.id, organizationId: input.organizationId, disputeStatus: null, answer: row.answer },
      data: { disputeStatus: "open", disputedAnswer: row.answer, disputeNote: input.note, disputedById: input.userId, disputedAt: at },
    })
    if (changed.count !== 1) return "already"
    callId = row.callLogId
    return "ok"
  })
  // The people who decide it hear of it — once it is written, and whatever becomes of the notice.
  if (outcome === "ok" && callId && input.userId) {
    await tellSupervisorsOfDispute({ organizationId: input.organizationId, callId, operatorId: input.userId })
  }
  return outcome
}

export type DecisionOutcome = "ok" | "not_found" | "forbidden" | "not_open" | "answer_required"

/**
 * A supervisor's decision on a disagreement. Accepted — the answer becomes the one the supervisor names, and it
 * has to differ from what stood; declined — the answer stays. A few words of reply either way, if any.
 */
export async function decideDispute(input: Reader & { answerId: string; accept: boolean; answer?: DecidedAnswer; reply?: string | null; now?: Date }): Promise<DecisionOutcome> {
  if (!mayManageChecklist(input.role)) return "forbidden"
  const at = input.now ?? new Date()
  return prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<DecisionOutcome> => {
    const row: AnswerRow | null = await tx.callQualityAnswer.findFirst({ where: { id: input.answerId, organizationId: input.organizationId, call: callsOf(input) }, select: ANSWER_ROW })
    if (!row) return "not_found"
    if (row.disputeStatus !== "open") return "not_open"
    if (input.accept && (!input.answer || input.answer === row.answer)) return "answer_required"
    const asAi = input.accept && input.answer === row.aiAnswer
    const status = input.accept ? "accepted" : "declined"
    const changed: { count: number } = await tx.callQualityAnswer.updateMany({
      where: { id: row.id, organizationId: input.organizationId, disputeStatus: "open", answer: row.answer },
      data: {
        disputeStatus: status,
        disputeDecidedAt: at,
        disputeDecidedById: input.userId,
        disputeReply: input.reply?.trim() || null,
        ...(input.accept ? { answer: input.answer, changedAt: asAi ? null : at, changedById: asAi ? null : input.userId } : {}),
      },
    })
    if (changed.count !== 1) return "not_open"
    await auditAnswer(tx, input.organizationId, input.userId, row, `disagreement ${status}`, { answer: input.accept && input.answer ? input.answer : row.answer, disputeStatus: status })
    return "ok"
  })
}

/** «I went through this list» — or not after all. False: no such analysed call for this person. */
export async function reviewChecklist(input: Reader & { callId: string; reviewed: boolean; now?: Date }): Promise<"ok" | "not_found" | "forbidden"> {
  if (!mayManageChecklist(input.role)) return "forbidden"
  const changed: { count: number } = await prisma.callQuality.updateMany({
    where: { callLogId: input.callId, organizationId: input.organizationId, status: "analysed", call: callsOf(input) },
    data: input.reviewed ? { checklistReviewedAt: input.now ?? new Date(), checklistReviewedById: input.userId } : { checklistReviewedAt: null, checklistReviewedById: null },
  })
  return changed.count === 1 ? "ok" : "not_found"
}

/** Keeps a call as an example for the team, or takes it back. */
export async function keepExample(input: Reader & { callId: string; example: boolean; now?: Date }): Promise<"ok" | "not_found" | "forbidden"> {
  if (!mayManageChecklist(input.role)) return "forbidden"
  const changed: { count: number } = await prisma.callQuality.updateMany({
    where: { callLogId: input.callId, organizationId: input.organizationId, status: "analysed", call: callsOf(input) },
    data: input.example ? { exampleAt: input.now ?? new Date(), exampleById: input.userId } : { exampleAt: null, exampleById: null },
  })
  return changed.count === 1 ? "ok" : "not_found"
}

export interface PeopleDispute {
  answerId: string
  callId: string
  operator: string | null
  readyKey: ReadyKey | null
  text: string
  note: string
  status: "open" | "accepted" | "declined"
  reply: string | null
  at: string
}

export interface PeopleExample {
  callId: string
  /** The operator's name; null for the AI operator or nobody named. */
  operator: string | null
  ai: boolean
  at: string
}

/** The team's line: what the table shows of it and nothing more — no counts a colleague's line could be worked out from. */
export type TeamLine = Pick<PersonRow, "calls" | "share" | "enough" | "difficultShare" | "leftUpsetShare" | "saved" | "interruptionsPerCall">

export type PeopleCard = Omit<PersonCard, "examples" | "interruptions"> & {
  /** `team` null — the reader is shown no team to compare with. */
  interruptions: { own: number; team: number | null } | null
  examples: PeopleExample[]
}

export interface PeoplePage {
  days: number
  /** The reader sees the whole team; false — their own line and the team's. */
  whole: boolean
  /** The reader's own key in `rows`, when they took calls in the period. */
  mine: string | null
  rows: Array<PersonRow & { name: string | null }>
  /** Null — the reader is not a supervisor and the team is too small to be a team (`TEAM_MIN_OTHERS`). */
  team: TeamLine | null
  cards: Record<string, PeopleCard>
  /** The latest calls kept as examples: for a reader who has no line of their own to hang them on. */
  examples: PeopleExample[]
  /** For a supervisor: disagreements waiting for a decision. For anyone else: their own, with what was decided. */
  disputes: PeopleDispute[]
  /** For a supervisor: how many wait in all — the list shows the oldest of them. */
  disputesOpen: number
  /** More analysed calls in the period than one table reads. */
  capped: boolean
}

interface QualityRow {
  callLogId: string
  moodStart: number | null
  operatorInterruptions: number | null
  call: { userId: string | null; callMode: string; createdAt: Date }
}
interface DisputeRow {
  id: string
  callLogId: string
  readyKey: string | null
  text: string
  disputeNote: string | null
  disputeStatus: string | null
  disputeReply: string | null
  disputedAt: Date | null
  call: { userId: string | null }
}

const operatorOf = (call: { userId: string | null; callMode: string }) => (call.callMode === "ai" ? AI_OPERATOR : call.userId ?? UNKNOWN_OPERATOR)

/**
 * The analysed calls of a period as the operators' table needs them, everybody's. One reader for the screen and for
 * the weekly report: the two can never count differently.
 */
export async function readPersonCalls(organizationId: string, inPeriod: Prisma.CallLogWhereInput): Promise<{ calls: PersonCall[]; capped: boolean }> {
  const qualities: QualityRow[] = await prisma.callQuality.findMany({
    where: { organizationId, status: "analysed", call: inPeriod },
    select: { callLogId: true, moodStart: true, operatorInterruptions: true, call: { select: { userId: true, callMode: true, createdAt: true } } },
    orderBy: { analysedAt: "desc" },
    take: PEOPLE_CALLS_CAP + 1,
  })
  // Signals and answers of the calls that are counted, and of no others: the cap on calls is the cap on these too.
  const counted = qualities.slice(0, PEOPLE_CALLS_CAP).map((row) => row.callLogId)
  const [signalRows, answerRows]: [
    Array<{ callLogId: string; kind: string }>,
    Array<{ callLogId: string; questionId: string; readyKey: string | null; text: string; answer: string; disputeStatus: string | null }>,
  ] = await Promise.all([
    counted.length === 0 ? [] : prisma.callQualitySignal.findMany({
      where: { organizationId, status: { not: "dismissed" }, callLogId: { in: counted } },
      select: { callLogId: true, kind: true },
    }),
    counted.length === 0 ? [] : prisma.callQualityAnswer.findMany({
      where: { organizationId, callLogId: { in: counted } },
      select: { callLogId: true, questionId: true, readyKey: true, text: true, answer: true, disputeStatus: true },
    }),
  ])
  const capped = qualities.length > PEOPLE_CALLS_CAP
  const read = qualities.slice(0, PEOPLE_CALLS_CAP)
  const signalsOf = new Map<string, SignalKind[]>()
  for (const row of signalRows) {
    if (!isSignalKind(row.kind)) continue
    const list = signalsOf.get(row.callLogId) ?? []
    list.push(row.kind)
    signalsOf.set(row.callLogId, list)
  }
  const answersOf = new Map<string, typeof answerRows>()
  for (const row of answerRows) {
    const list = answersOf.get(row.callLogId) ?? []
    list.push(row)
    answersOf.set(row.callLogId, list)
  }
  const calls: PersonCall[] = read.map((row) => {
    const answers = answersOf.get(row.callLogId) ?? []
    const count = (status: string) => answers.filter((answer) => answer.disputeStatus === status).length
    return {
      callId: row.callLogId,
      operator: operatorOf(row.call),
      at: row.call.createdAt.getTime(),
      difficult: row.moodStart !== null && row.moodStart <= -1,
      signals: signalsOf.get(row.callLogId) ?? [],
      interruptions: row.operatorInterruptions,
      answers: answers.map((answer) => ({ questionId: answer.questionId, readyKey: isReadyKey(answer.readyKey) ? answer.readyKey : null, text: answer.text, answer: answer.answer })),
      disputes: { open: count("open"), accepted: count("accepted"), declined: count("declined") },
    }
  })
  return { calls, capped }
}

export async function readPeople(input: Reader & { days: number; now?: Date }): Promise<PeoplePage> {
  const now = input.now ?? new Date()
  const days = Math.min(Math.max(Math.trunc(input.days) || BOARD_DEFAULT_DAYS, 1), BOARD_MAX_DAYS)
  const whole = mayManageChecklist(input.role)
  const inPeriod: Prisma.CallLogWhereInput = { organizationId: input.organizationId, createdAt: { gte: new Date(now.getTime() - days * 86_400_000) }, AND: [notDemoCall] }
  // The team's line is counted from everybody's calls for every reader; whose LINES they see is decided below.
  const { calls, capped } = await readPersonCalls(input.organizationId, inPeriod)
  const ownDisputes: Prisma.CallQualityAnswerWhereInput = { organizationId: input.organizationId, disputeStatus: { not: null }, disputedById: input.userId || "__no_user__" }
  const openDisputes: Prisma.CallQualityAnswerWhereInput = { organizationId: input.organizationId, disputeStatus: "open" }
  const [exampleRows, disputeRows, disputesOpen]: [
    Array<{ callLogId: string; call: { userId: string | null; callMode: string; createdAt: Date } }>,
    DisputeRow[],
    number,
  ] = await Promise.all([
    prisma.callQuality.findMany({
      where: { organizationId: input.organizationId, exampleAt: { not: null } },
      select: { callLogId: true, call: { select: { userId: true, callMode: true, createdAt: true } } },
      orderBy: { exampleAt: "desc" },
      take: EXAMPLES_READ,
    }),
    prisma.callQualityAnswer.findMany({
      where: whole ? openDisputes : ownDisputes,
      select: { id: true, callLogId: true, readyKey: true, text: true, disputeNote: true, disputeStatus: true, disputeReply: true, disputedAt: true, call: { select: { userId: true } } },
      orderBy: { disputedAt: whole ? "asc" : "desc" },
      take: DISPUTES_SHOWN,
    }),
    whole ? prisma.callQualityAnswer.count({ where: openDisputes }) : 0,
  ])

  const examples: ExampleCall[] = exampleRows.map((row) => ({ callId: row.callLogId, operator: operatorOf(row.call), at: row.call.createdAt.getTime() }))
  const table = peopleTable(calls, examples)

  const userIds = new Set<string>()
  for (const row of table.rows) if (row.key !== AI_OPERATOR && row.key !== UNKNOWN_OPERATOR) userIds.add(row.key)
  for (const example of examples) if (example.operator !== AI_OPERATOR && example.operator !== UNKNOWN_OPERATOR) userIds.add(example.operator)
  for (const dispute of disputeRows) if (dispute.call.userId) userIds.add(dispute.call.userId)
  const users: Array<{ id: string; name: string | null }> = userIds.size === 0 ? [] : await prisma.user.findMany({
    where: { organizationId: input.organizationId, id: { in: [...userIds] } },
    select: { id: true, name: true },
  })
  const nameOf = new Map(users.map((user) => [user.id, user.name]))

  const shown = whole ? table.rows : table.rows.filter((row) => row.key === input.userId)
  // A team of the reader and one colleague is that colleague: their numbers are not this reader's to see.
  const others = table.rows.filter((row) => row.key !== input.userId).length
  const teamShown = whole || others >= TEAM_MIN_OTHERS
  const exampleOf = (example: ExampleCall): PeopleExample => ({
    callId: example.callId,
    operator: nameOf.get(example.operator) ?? null,
    ai: example.operator === AI_OPERATOR,
    at: new Date(example.at).toISOString(),
  })
  const apart = (stat: QuestionStat): QuestionStat => (teamShown ? stat : { ...stat, teamShare: null })
  const cards: PeoplePage["cards"] = {}
  for (const row of shown) {
    const card = table.cards[row.key]
    cards[row.key] = {
      ...card,
      strengths: card.strengths.map(apart),
      workOn: card.workOn.map(apart),
      interruptions: card.interruptions ? { own: card.interruptions.own, team: teamShown ? card.interruptions.team : null } : null,
      examples: card.examples.map(exampleOf),
    }
  }
  const { calls: teamCalls, share, enough, difficultShare, leftUpsetShare, saved, interruptionsPerCall } = table.team
  return {
    days,
    whole,
    mine: table.rows.some((row) => row.key === input.userId) ? input.userId : null,
    rows: shown.map((row) => ({ ...row, name: nameOf.get(row.key) ?? null })),
    team: teamShown ? { calls: teamCalls, share, enough, difficultShare, leftUpsetShare, saved, interruptionsPerCall } : null,
    cards,
    examples: [...examples].sort((a, b) => b.at - a.at).slice(0, EXAMPLES_SHOWN).map(exampleOf),
    disputesOpen,
    disputes: disputeRows.flatMap((row) => {
      const status = row.disputeStatus
      if ((status !== "open" && status !== "accepted" && status !== "declined") || !row.disputedAt) return []
      return [{
        answerId: row.id,
        callId: row.callLogId,
        operator: row.call.userId ? nameOf.get(row.call.userId) ?? null : null,
        readyKey: isReadyKey(row.readyKey) ? row.readyKey : null,
        text: row.text,
        note: row.disputeNote ?? "",
        status,
        reply: row.disputeReply,
        at: row.disputedAt.toISOString(),
      }]
    }),
    capped,
  }
}
