/**
 * What is done on «Ayrılmış pul» (owner 2026-12-28, docs/mockups/funds — «Давай, строй»). Nothing here moves a manat in the
 * bank: an envelope is what the CRM remembers. A movement goes through fund-movement.ts under a key of its own, so one
 * press, one line of the bank and one payment move an envelope once; what was moved by mistake is moved back by a second
 * row — the ledger is never rewritten — and the screen shows neither.
 */
import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { z } from "zod"
import { logAudit, prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { isUniqueConstraintError } from "@/lib/event-platform"
import { FundArchivedError, FundNotFoundError, InsufficientFundBalanceError, moveFundOnce, recordFundMovementInTx, type FundMovementType } from "@/lib/finance/fund-movement"
import { MONTHLY_RULE, PERCENT_RULE } from "@/lib/finance/fund-rules"
import { archiveFundInTx, openFundInTx, updateFundInTx } from "@/lib/finance/fund-write"
import { cents } from "@/lib/finance/open-items"
import { runWithTenant } from "@/lib/rls-context"
import { ENVELOPE_KINDS, isPaid } from "./plan"
import { BY_HAND, envelopeScene, freeMoney, loadAsksNow, OF_BANK_LINE, OF_PAYMENT, openEnvelopes, TAKEN_BACK } from "./store"
import type { EnvelopeRefusal } from "./types"

const STATUS: Partial<Record<EnvelopeRefusal, number>> = { NOT_FOUND: 404, CLOSED: 409, NOT_ENOUGH_FREE: 409, NOT_ENOUGH: 409, MOVED: 409, UNDO_LATE: 409 }
export class EnvelopeError extends Error {
  constructor(readonly code: EnvelopeRefusal, readonly details: Record<string, unknown> = {}) { super(code) }
}
export function envelopeRefused(error: unknown): NextResponse {
  const said = error instanceof FundNotFoundError ? new EnvelopeError("NOT_FOUND") : error instanceof FundArchivedError ? new EnvelopeError("CLOSED")
    : error instanceof InsufficientFundBalanceError ? new EnvelopeError("NOT_ENOUGH", { left: Number(error.balance), currency: error.currency }) : error
  if (!(said instanceof EnvelopeError)) throw error
  return NextResponse.json({ error: said.code, code: said.code, details: said.details }, { status: STATUS[said.code] ?? 400 })
}

export interface EnvelopeActor { orgId: string; userId: string | null; admin: boolean }

const MAX_SUM = 999_999_999
const whole = (value: number) => Math.round(value * 100) / 100

// ─── Writing one ─────────────────────────────────────────────────────────────

export const envelopeSchema = z.object({
  name: z.string().trim().max(200),
  kind: z.enum(ENVELOPE_KINDS),
  goal: z.number(),
  dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  repeats: z.boolean(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  /** How it fills: `share` — per cent of every customer payment, `monthly` — a sum on every 1st, `hand` — only by a person. */
  how: z.enum(["share", "monthly", "hand"]),
  percent: z.number().nullable(),
  monthly: z.number().nullable(),
  /** The id the screen gave the new one: the same press twice is one envelope. */
  requestKey: z.string().uuid().optional(),
}).strict()
export type EnvelopeInput = z.infer<typeof envelopeSchema>

function checked(input: EnvelopeInput): EnvelopeInput {
  if (!input.name) throw new EnvelopeError("NAME_REQUIRED")
  if (!(input.goal >= 0.01 && input.goal <= MAX_SUM)) throw new EnvelopeError("GOAL_INVALID")
  const day = input.dueOn ? new Date(`${input.dueOn}T00:00:00.000Z`) : null
  if (day && (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== input.dueOn || day.getUTCFullYear() > 2100)) throw new EnvelopeError("DAY_INVALID")
  if (input.how === "share" && !(input.percent !== null && input.percent >= 0.1 && input.percent <= 100)) throw new EnvelopeError("SHARE_INVALID")
  if (input.how === "monthly" && !(input.monthly !== null && input.monthly >= 0.01 && input.monthly <= MAX_SUM)) throw new EnvelopeError("MONTHLY_INVALID")
  return { ...input, goal: whole(input.goal), repeats: input.repeats && !!input.dueOn }
}
const dayOf = (text: string | null) => (text ? new Date(`${text}T00:00:00.000Z`) : null)
/** 12.5% is kept as 0.125: a share, as the rules read it. */
const shareOf = (percent: number) => Math.round(percent * 100) / 10_000

export async function createEnvelope(actor: EnvelopeActor, raw: EnvelopeInput, now = new Date()): Promise<{ id: string }> {
  const input = checked(raw)
  const { own } = await envelopeScene(actor.orgId, now)
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const { fund } = await openFundInTx(tx, {
        orgId: actor.orgId, id: input.requestKey, name: input.name, description: null, targetAmount: new Prisma.Decimal(input.goal), currency: input.currency ?? own, color: null, createdBy: actor.userId,
      })
      await tx.fundPlan.create({ data: { fundId: fund.id, organizationId: actor.orgId, kind: input.kind, dueOn: dayOf(input.dueOn), repeats: input.repeats } })
      await writeRule(tx, actor.orgId, fund.id, input)
      await logAudit(actor.orgId, "create", "fund", fund.id, input.name, { newValue: told(input), userId: actor.userId ?? undefined }, tx)
      return { id: fund.id }
    })
  } catch (error) {
    if (!isUniqueConstraintError(error) || !input.requestKey) throw error
    const there = await prisma.fund.findFirst({ where: { id: input.requestKey, organizationId: actor.orgId }, select: { id: true } })
    // Another company's fund: neither named nor answered as one's own.
    if (!there) throw new EnvelopeError("MOVED")
    return { id: there.id }
  }
}

const told = (input: EnvelopeInput) => ({ kind: input.kind, goal: input.goal, dueOn: input.dueOn, repeats: input.repeats, how: input.how, ...(input.how === "share" ? { percent: input.percent } : input.how === "monthly" ? { monthly: input.monthly } : {}) })

/** One way at a time: the rule chosen works, the others are turned off and stay to be turned on again. */
async function writeRule(tx: Prisma.TransactionClient, orgId: string, fundId: string, input: Pick<EnvelopeInput, "how" | "percent" | "monthly" | "name">): Promise<void> {
  const rules = await tx.fundRule.findMany({ where: { organizationId: orgId, fundId }, orderBy: [{ isActive: "desc" }, { createdAt: "asc" }] })
  const type = input.how === "share" ? PERCENT_RULE : input.how === "monthly" ? MONTHLY_RULE : null
  const kept = type ? rules.find((rule) => rule.triggerType === type) : undefined
  const others = rules.filter((rule) => rule.isActive && rule.id !== kept?.id).map((rule) => rule.id)
  if (others.length > 0) await tx.fundRule.updateMany({ where: { organizationId: orgId, id: { in: others } }, data: { isActive: false } })
  if (!type) return
  const amounts = { percentage: type === PERCENT_RULE ? shareOf(input.percent!) : null, fixedAmount: type === MONTHLY_RULE ? whole(input.monthly!) : null }
  if (!kept) { await tx.fundRule.create({ data: { organizationId: orgId, fundId, name: input.name, triggerType: type, ...amounts } }); return }
  // What came while it was off is not counted.
  await tx.fundRule.update({ where: { id: kept.id }, data: { ...amounts, ...(kept.isActive ? {} : { isActive: true, activeSince: new Date() }) } })
}

export async function updateEnvelope(actor: EnvelopeActor, id: string, raw: EnvelopeInput, now = new Date()): Promise<void> {
  const input = checked(raw)
  const was = (await openEnvelopes(actor.orgId, await envelopeScene(actor.orgId, now))).find((one) => one.id === id)
  // A new aim begins from nothing paid; one half paid stays the same purchase, however its sum was corrected.
  const sameAim = !!was && ((was.goal === input.goal && was.dueOn === input.dueOn && was.repeats === input.repeats) || (was.paid > 0 && !isPaid(was)))
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT 1 FROM "funds" WHERE "id" = ${id} AND "organizationId" = ${actor.orgId} FOR NO KEY UPDATE`
    const before = await tx.fund.findFirst({ where: { id, organizationId: actor.orgId }, select: { isActive: true, targetAmount: true, plan: true } })
    if (!before) throw new EnvelopeError("NOT_FOUND")
    if (!before.isActive) throw new EnvelopeError("CLOSED")
    await updateFundInTx(tx, actor.orgId, id, { name: input.name, targetAmount: new Prisma.Decimal(input.goal) })
    const plan = { kind: input.kind, dueOn: dayOf(input.dueOn), repeats: input.repeats, ...(sameAim ? {} : { paidFrom: now }) }
    await tx.fundPlan.upsert({ where: { fundId: id }, create: { fundId: id, organizationId: actor.orgId, ...plan }, update: plan })
    await writeRule(tx, actor.orgId, id, input)
    await logAudit(actor.orgId, "update", "fund", id, input.name, {
      oldValue: { goal: before.targetAmount === null ? null : decimalToNumber(before.targetAmount), kind: before.plan?.kind ?? null, dueOn: before.plan?.dueOn?.toISOString().slice(0, 10) ?? null, repeats: before.plan?.repeats ?? false },
      newValue: told(input), userId: actor.userId ?? undefined,
    }, tx)
  })
}

/** The switch «Özü dolur». */
export async function switchRule(actor: EnvelopeActor, id: string, ruleId: string, active: boolean): Promise<void> {
  const rule = await prisma.fundRule.findFirst({ where: { id: ruleId, fundId: id, organizationId: actor.orgId, fund: { isActive: true } }, select: { isActive: true, name: true } })
  if (!rule) throw new EnvelopeError("NOT_FOUND")
  if (rule.isActive === active) return
  await prisma.fundRule.updateMany({ where: { id: ruleId, organizationId: actor.orgId }, data: { isActive: active, ...(active ? { activeSince: new Date() } : {}) } })
  await logAudit(actor.orgId, "update", "fund", id, rule.name, { oldValue: { rule: ruleId, active: !active }, newValue: { rule: ruleId, active }, userId: actor.userId ?? undefined })
}

/** Closed: what was in it is free again, its history stays. */
export async function closeEnvelope(actor: EnvelopeActor, id: string): Promise<void> {
  const closed = await prisma.$transaction((tx: Prisma.TransactionClient) => archiveFundInTx(tx, actor.orgId, id)) as boolean
  if (closed) await logAudit(actor.orgId, "delete", "fund", id, "", { userId: actor.userId ?? undefined })
}

// ─── The money ───────────────────────────────────────────────────────────────

export interface EnvelopeMoveInput { direction: "in" | "out"; amount: number; requestKey: string }

/** «Ayır» and «Götür». The answer names the movement, so that it can be taken back at once. */
export async function moveEnvelope(actor: EnvelopeActor, id: string, input: EnvelopeMoveInput, now = new Date()): Promise<{ moveId: string }> {
  const amount = whole(input.amount)
  if (!(amount >= 0.01 && amount <= MAX_SUM)) throw new EnvelopeError("AMOUNT_INVALID")
  if (input.direction === "in") {
    const scene = await envelopeScene(actor.orgId, now)
    const envelopes = await openEnvelopes(actor.orgId, scene)
    const currency = envelopes.find((one) => one.id === id)?.currency
    const money = (await freeMoney(actor.orgId, scene, envelopes)).find((one) => one.currency === currency)
    // Only where every account is known: with one the CRM cannot see, the person knows better how much there is.
    if (money && money.free !== null && money.unknown === 0 && amount > money.free + 0.004) {
      // The same press a moment earlier may be what took it all: it is answered as that one.
      const moveId = await movedAs(actor.orgId, BY_HAND, input.requestKey)
      if (moveId) return { moveId }
      throw new EnvelopeError("NOT_ENOUGH_FREE", { left: Math.max(0, money.free), currency })
    }
  }
  return { moveId: await move(actor.orgId, { fundId: id, type: input.direction === "in" ? "deposit" : "withdrawal", amount, relatedType: BY_HAND, relatedId: input.requestKey, createdBy: actor.userId }) }
}

interface Move { fundId: string; type: FundMovementType; amount: number; relatedType: string; relatedId: string; createdBy: string | null }
const movedAs = async (orgId: string, relatedType: string, relatedId: string): Promise<string | null> =>
  ((await prisma.fundTransaction.findFirst({ where: { organizationId: orgId, relatedType, relatedId }, select: { id: true } })) as { id: string } | null)?.id ?? null
/** The movement's id; the same key again is the same movement. */
async function move(orgId: string, one: Move): Promise<string> {
  let made: string | null = null
  try {
    const done = await moveFundOnce(orgId, async (tx) => {
      made = (await recordFundMovementInTx(tx, { orgId, ...one, amount: one.amount.toFixed(4), description: null, producer: "finance-envelopes" })).transaction.id
      return true
    })
    if (done && made) return made
  } catch (error) {
    // The same press a moment earlier left nothing to take: it is answered as that one, not refused.
    const before = await movedAs(orgId, one.relatedType, one.relatedId)
    if (before) return before
    throw error
  }
  const there = await movedAs(orgId, one.relatedType, one.relatedId)
  // Another writer kept moving the same envelope through all the tries.
  if (!there) throw new EnvelopeError("MOVED")
  return there
}

const UNDO_MS = 10 * 60 * 1000
/** «Qaytar»: within ten minutes, by whoever moved it; an administrator's hand is not bound by either. */
export async function undoMove(actor: EnvelopeActor, id: string, moveId: string, now = new Date()): Promise<void> {
  const row = await prisma.fundTransaction.findFirst({ where: { id: moveId, fundId: id, organizationId: actor.orgId, relatedType: { in: [BY_HAND, OF_BANK_LINE] } }, select: { type: true, amount: true, createdBy: true, createdAt: true } })
  if (!row) throw new EnvelopeError("NOT_FOUND")
  if (!actor.admin && (row.createdBy !== actor.userId || now.getTime() - row.createdAt.getTime() > UNDO_MS)) throw new EnvelopeError("UNDO_LATE")
  await move(actor.orgId, { fundId: id, type: row.type === "deposit" ? "withdrawal" : "deposit", amount: cents(decimalToNumber(row.amount)), relatedType: TAKEN_BACK, relatedId: moveId, createdBy: actor.userId })
}

/** The next key of what was taken before and taken back: `<head>:<how many times>`. */
async function nextKey(orgId: string, type: string, head: string): Promise<string> {
  const before: { id: string }[] = await prisma.fundTransaction.findMany({ where: { organizationId: orgId, relatedType: type, relatedId: { startsWith: `${head}:` } }, select: { id: true } })
  if (before.length > 0 && await prisma.fundTransaction.count({ where: { organizationId: orgId, relatedType: TAKEN_BACK, relatedId: { in: before.map((row) => row.id) } } }) < before.length) throw new EnvelopeError("MOVED")
  return `${head}:${before.length}`
}

export type AskAnswer = "take" | "keep" | "again"
/** The bank sent the money: «Hə, götür», «Yox, qalsın», and «Qaytar» after the second. */
export async function answerAsk(actor: EnvelopeActor, lineId: string, answer: AskAnswer, now = new Date()): Promise<{ moveId: string; envelopeId: string } | null> {
  if (answer !== "take") {
    const kept = await prisma.bankStatementLine.updateMany({ where: { id: lineId, organizationId: actor.orgId, direction: "out" }, data: { fundKeptAt: answer === "keep" ? now : null } })
    if (kept.count === 0) throw new EnvelopeError("NOT_FOUND")
    return null
  }
  const [ask] = await loadAsksNow(actor.orgId, lineId, now)
  if (!ask) throw new EnvelopeError("MOVED")
  const moveId = await move(actor.orgId, { fundId: ask.envelopeId, type: "withdrawal", amount: ask.take, relatedType: OF_BANK_LINE, relatedId: await nextKey(actor.orgId, OF_BANK_LINE, lineId), createdBy: actor.userId })
  return { moveId, envelopeId: ask.envelopeId }
}

/** What the payment is, for the ledger: `bill:<its payment>`, `order:<it>:<the moment it was carried out>`. */
export const ofBillPayment = (paymentId: string) => `bill:${paymentId}`
export const ofOrder = (orderId: string, executedAt: Date) => `order:${orderId}:${executedAt.getTime()}`

/**
 * A payment written on «Biz ödəyirik» was kept for: what the envelope holds of it is taken. After the payment and never in
 * its way — the money has left whatever happens here. The answer — how much was taken.
 */
export async function takeForPayment(actor: EnvelopeActor, fundId: string, head: string, amount: number): Promise<{ name: string; amount: number; left: number } | null> {
  try {
    const fund = await prisma.fund.findFirst({ where: { id: fundId, organizationId: actor.orgId, isActive: true }, select: { name: true, currentBalance: true } })
    const take = fund ? Math.min(whole(amount), cents(decimalToNumber(fund.currentBalance))) : 0
    if (!fund || take < 0.01) return null
    await move(actor.orgId, { fundId, type: "withdrawal", amount: take, relatedType: OF_PAYMENT, relatedId: await nextKey(actor.orgId, OF_PAYMENT, head), createdBy: actor.userId })
    return { name: fund.name, amount: take, left: cents(decimalToNumber(fund.currentBalance) - take) }
  } catch (error) {
    console.error(`[envelopes] ${actor.orgId}: ${head} was not taken from ${fundId}:`, error)
    return null
  }
}

const GIVE_BACK_DAYS = 366
/**
 * A payment that was taken back — here, on its card, with its bill or its line of the bank: what was taken for it returns
 * to its envelope. Asked by the finance job and right after a payment is taken back. The answer — how many returned.
 */
export async function giveBackUndone(orgId: string, now = new Date()): Promise<number> {
  const rows: { id: string; fundId: string; amount: unknown; relatedId: string | null }[] = await prisma.fundTransaction.findMany({
    where: { organizationId: orgId, relatedType: OF_PAYMENT, createdAt: { gte: new Date(now.getTime() - GIVE_BACK_DAYS * 86_400_000) }, fund: { isActive: true } }, select: { id: true, fundId: true, amount: true, relatedId: true },
  })
  if (rows.length === 0) return 0
  const parts = (key: string | null) => (key ?? "").split(":")
  const ids = (kind: string) => rows.map((row) => parts(row.relatedId)).filter(([one]) => one === kind).map(([, id]) => id)
  const [bills, orders, back] = await Promise.all([
    prisma.billPayment.findMany({ where: { organizationId: orgId, id: { in: ids("bill") } }, select: { id: true } }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, id: { in: ids("order") }, status: "executed" }, select: { id: true, executedAt: true } }),
    prisma.fundTransaction.findMany({ where: { organizationId: orgId, relatedType: TAKEN_BACK, relatedId: { in: rows.map((row) => row.id) } }, select: { relatedId: true } }),
  ]) as [{ id: string }[], { id: string; executedAt: Date | null }[], { relatedId: string | null }[]]
  const stands = (key: string | null) => {
    const [kind, id, at] = parts(key)
    return kind === "bill" ? bills.some((one) => one.id === id) : orders.some((one) => one.id === id && String(one.executedAt?.getTime()) === at)
  }
  const returned = new Set(back.map((row) => row.relatedId))
  let count = 0
  for (const row of rows) {
    if (returned.has(row.id) || stands(row.relatedId)) continue
    await move(orgId, { fundId: row.fundId, type: "deposit", amount: cents(decimalToNumber(row.amount)), relatedType: TAKEN_BACK, relatedId: row.id, createdBy: null })
    count++
  }
  return count
}
/** Without waiting for the finance job, and never in the way of what was pressed. */
export function giveBackSoon(orgId: string): void {
  void runWithTenant(orgId, () => giveBackUndone(orgId)).catch((error) => console.error(`[envelopes] ${orgId}:`, error))
}
