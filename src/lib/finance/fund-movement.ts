/**
 * One movement of a fund's money, the only way it is written (owner 2026-12-15, «Да, начни» to the fund rules).
 *
 * A fund's balance is event-sourced (migration 20260901100000_fund_event_source_pilot): the ledger row, the canonical
 * event with the resulting balance, and the active projection have to agree at COMMIT, or the database refuses the
 * transaction. «Deposit» on the fund screen and the fund's own rules (src/lib/finance/fund-rules.ts) both go through
 * here, so neither can write one of the three without the others.
 *
 * One movement of a fund per transaction: the event names the balance it left, and the commit check compares it with
 * the fund's balance at COMMIT — a second movement of the same fund in the same transaction would make the first
 * event wrong.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { AggregateVersionConflictError, appendDomainEvent, eventProducerVersion, isUniqueConstraintError } from "@/lib/event-platform"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"

export type FundMovementType = "deposit" | "withdrawal" | "transfer_in" | "transfer_out" | "auto_allocation"

const CREDITS = new Set<FundMovementType>(["deposit", "transfer_in", "auto_allocation"])

export class FundNotFoundError extends Error {}
export class FundArchivedError extends Error {}
export class FundChangedConcurrentlyError extends Error {}
export class InsufficientFundBalanceError extends Error {
  constructor(
    readonly balance: string,
    readonly requested: string,
    readonly currency: string,
  ) {
    super("Insufficient fund balance")
  }
}

export interface FundMovementInput {
  orgId: string
  fundId: string
  type: FundMovementType
  /** Positive, at most four decimal places, as text: «12.5000». */
  amount: string
  description: string | null
  /**
   * What moved it: «rule_payment», «rule_month», «rule_reversal» — a fund rule; «hand», «bank_line», «payment»,
   * «taken_back» — «Ayrılmış pul» (src/lib/finance/envelopes); «manual» — the API of the funds.
   */
  relatedType: string
  relatedId?: string | null
  createdBy?: string | null
  /** Who did it, for the event: the screen's command, or the rule run. */
  producer?: string
  commandId?: string
  correlationId?: string
}

export interface FundMovementResult {
  transaction: Prisma.FundTransactionGetPayload<object>
  balance: Prisma.Decimal
  currency: string
  eventId: string
  aggregateVersion: bigint
}

/** «12.5» → «12.5000»; nothing that is not a positive amount of at most four decimals. */
export function exactPositiveMoney(value: string | number): string {
  let amount: Prisma.Decimal
  try {
    amount = new Prisma.Decimal(String(value))
  } catch {
    throw new TypeError("amount must be a decimal number")
  }
  if (!amount.isFinite() || !amount.gt(0) || amount.gt("999999999")) {
    throw new RangeError("amount must be greater than zero and at most 999999999")
  }
  if (amount.decimalPlaces() > 4) throw new RangeError("amount supports at most 4 decimal places")
  return amount.toFixed(4)
}

/** The movement, in the caller's transaction: the fund row, the ledger row, the event and the projection together. */
export async function recordFundMovementInTx(tx: Prisma.TransactionClient, input: FundMovementInput): Promise<FundMovementResult> {
  const { orgId, fundId, type, amount } = input
  const fund = await tx.fund.findFirst({
    where: { id: fundId, organizationId: orgId },
    select: { id: true, currency: true, currentBalance: true, isActive: true },
  })
  if (!fund) throw new FundNotFoundError()
  if (!fund.isActive) throw new FundArchivedError()

  const isCredit = CREDITS.has(type)
  const signedDelta = isCredit ? amount : new Prisma.Decimal(amount).negated().toFixed(4)
  if (!isCredit && new Prisma.Decimal(String(fund.currentBalance)).lt(amount)) {
    throw new InsufficientFundBalanceError(new Prisma.Decimal(String(fund.currentBalance)).toFixed(4), amount, fund.currency)
  }

  // These DB guards turn an accidental legacy write into a failed transaction. SET LOCAL cannot leak beyond it.
  await tx.$executeRawUnsafe("SET LOCAL app.event_source_write = 'on'")
  await tx.$executeRawUnsafe("SET LOCAL app.event_projection_write = 'on'")

  const updatedFunds = await tx.$queryRawUnsafe<Array<{ id: string; currency: string; currentBalance: Prisma.Decimal }>>(
    `UPDATE "funds"
        SET "currentBalance" = "currentBalance" + $3::numeric,
            "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = $1
        AND "organizationId" = $2
        AND "isActive" = true
        AND ($3::numeric >= 0 OR "currentBalance" >= -$3::numeric)
    RETURNING "id", "currency", "currentBalance"`,
    fundId,
    orgId,
    signedDelta,
  )
  const updatedFund = updatedFunds[0]
  if (!updatedFund) throw new FundChangedConcurrentlyError()

  const transaction = await tx.fundTransaction.create({
    data: {
      organizationId: orgId,
      fundId,
      type,
      amount: new Prisma.Decimal(amount),
      description: input.description,
      relatedType: input.relatedType,
      relatedId: input.relatedId ?? null,
      createdBy: input.createdBy ?? null,
    },
  })

  const commandId = input.commandId ?? randomUUID()
  const appended = await appendDomainEvent(tx, {
    organizationId: orgId,
    domain: "finance",
    aggregateType: "fund",
    aggregateId: fundId,
    eventType: "finance.fund-transaction-recorded.v1",
    source: "urn:leaddrive:finance",
    dataSchema: "urn:leaddrive:schema:finance.fund-transaction-recorded:v1",
    classification: "confidential",
    subjectRef: `fund/${fundId}`,
    correlationId: input.correlationId ?? randomUUID(),
    causationId: commandId,
    commandId,
    producer: input.producer ?? "finance-api",
    producerVersion: eventProducerVersion(),
    data: {
      fundId,
      transactionId: transaction.id,
      transactionType: type,
      amount,
      signedDelta,
      resultingBalance: new Prisma.Decimal(updatedFund.currentBalance).toFixed(4),
      currency: updatedFund.currency,
      relatedType: input.relatedType,
    },
    occurredAt: transaction.createdAt,
  })

  const projection = await tx.fundBalanceProjection.updateMany({
    where: { organizationId: orgId, fundId, projectionVersion: 1, status: "active" },
    data: {
      balance: updatedFund.currentBalance,
      aggregateVersion: appended.aggregateVersion,
      lastEventId: appended.eventId,
      evidence: { source: "live-command", eventId: appended.eventId },
    },
  })
  if (projection.count !== 1) {
    throw new Error(`Fund projection invariant failed: expected one active row, found ${projection.count}`)
  }

  return {
    transaction,
    balance: new Prisma.Decimal(updatedFund.currentBalance),
    currency: updatedFund.currency,
    eventId: appended.eventId,
    aggregateVersion: appended.aggregateVersion,
  }
}

/**
 * One movement in its own transaction (one movement of a fund per transaction, see above). A key already
 * written means another run counted it: nothing to do. A fund another writer moved at the same instant is asked again.
 * A new writer of a fund's money does the same: `runWithTenant`, not the bypass.
 */
export async function moveFundOnce(orgId: string, work: (tx: Prisma.TransactionClient) => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Always as the organization itself, never under the all-organizations bypass the finance job runs in: the
      // projection's policy knows only `app.org_id` (migration 20260901100000_fund_event_source_pilot), and the
      // commit check, reading it as the application, would not find the row and refuse the movement.
      return await runWithTenant(orgId, () => prisma.$transaction(work)) as boolean
    } catch (error) {
      if (isUniqueConstraintError(error)) return false
      if (error instanceof AggregateVersionConflictError || error instanceof FundChangedConcurrentlyError) continue
      throw error
    }
  }
  return false
}
