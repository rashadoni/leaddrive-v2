/**
 * Opening a fund, changing what it is called and how much it aims at, and closing it — the only way each is written. The
 * fund is event-sourced (migration 20260901100000_fund_event_source_pilot): the row, its canonical event and the active
 * projection have to agree at COMMIT, or the database refuses the transaction. The API of the funds and «Ayrılmış pul»
 * (src/lib/finance/envelopes) both go through here; the money itself moves in fund-movement.ts.
 */
import { randomUUID } from "node:crypto"
import { Prisma, type Fund } from "@prisma/client"
import { appendDomainEvent, eventProducerVersion } from "@/lib/event-platform"
import { FundChangedConcurrentlyError, FundNotFoundError } from "@/lib/finance/fund-movement"

export class FundCurrencyImmutableError extends Error {}

/** Suppress the rollback-compatibility triggers: the caller writes state, event and projection in this same transaction. */
async function asEventSource(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRawUnsafe("SET LOCAL app.event_source_write = 'on'")
  await tx.$executeRawUnsafe("SET LOCAL app.event_projection_write = 'on'")
}

/** The projection follows the event just written; the balance does not move here. */
async function followEvent(tx: Prisma.TransactionClient, orgId: string, fundId: string, appended: { aggregateVersion: bigint; eventId: string }): Promise<void> {
  const projection = await tx.fundBalanceProjection.updateMany({
    where: { organizationId: orgId, fundId, projectionVersion: 1, status: "active" },
    data: { aggregateVersion: appended.aggregateVersion, lastEventId: appended.eventId, evidence: { source: "live-command", eventId: appended.eventId } },
  })
  if (projection.count !== 1) throw new Error(`Fund projection invariant failed: expected one active row, found ${projection.count}`)
}

export interface NewFund {
  orgId: string
  /** The id the screen made: the same press twice is one fund. */
  id?: string
  name: string
  description: string | null
  targetAmount: Prisma.Decimal | null
  currency: string
  color: string | null
  createdBy: string | null
  commandId?: string
  correlationId?: string
}

export async function openFundInTx(tx: Prisma.TransactionClient, input: NewFund): Promise<{ fund: Fund; eventId: string; aggregateVersion: bigint }> {
  const { orgId, name, description, targetAmount, currency, color } = input
  const commandId = input.commandId ?? randomUUID()
  await asEventSource(tx)
  const created = await tx.fund.create({
    data: { ...(input.id ? { id: input.id } : {}), organizationId: orgId, name, description, targetAmount, currency, color, createdBy: input.createdBy },
  })
  const appended = await appendDomainEvent(tx, {
    organizationId: orgId,
    domain: "finance",
    aggregateType: "fund",
    aggregateId: created.id,
    expectedVersion: 0,
    eventType: "finance.fund-opened.v1",
    source: "urn:leaddrive:finance",
    dataSchema: "urn:leaddrive:schema:finance.fund-opened:v1",
    classification: "confidential",
    subjectRef: `fund/${created.id}`,
    correlationId: input.correlationId ?? randomUUID(),
    causationId: commandId,
    commandId,
    producer: "finance-api",
    producerVersion: eventProducerVersion(),
    data: {
      fundId: created.id, currency, openingBalance: "0.0000", targetAmount: targetAmount?.toFixed(4) ?? null, name, description, color,
      isActive: true, legacyBootstrap: false,
    },
    occurredAt: created.createdAt,
  })
  await tx.fundBalanceProjection.create({
    data: {
      organizationId: orgId, fundId: created.id, projectionVersion: 1, buildKey: `live-${created.id}`, status: "active", balance: 0, currency,
      aggregateVersion: appended.aggregateVersion, lastEventId: appended.eventId, evidence: { source: "live-command", eventId: appended.eventId }, promotedAt: new Date(),
    },
  })
  return { fund: created, eventId: appended.eventId, aggregateVersion: appended.aggregateVersion }
}

export interface FundChanges { name?: string; description?: string | null; targetAmount?: Prisma.Decimal | null; currency?: string; color?: string | null }

const sameMoney = (left: unknown, right: Prisma.Decimal | null): boolean =>
  left == null || right == null ? left == null && right == null : new Prisma.Decimal(String(left)).eq(right)

/** What the fund is called and aims at. Nothing changed — nothing is written, and no event says it was. */
export async function updateFundInTx(tx: Prisma.TransactionClient, orgId: string, id: string, changes: FundChanges): Promise<Fund> {
  const existing = await tx.fund.findFirst({ where: { id, organizationId: orgId } })
  if (!existing) throw new FundNotFoundError()
  if (changes.currency !== undefined && changes.currency !== existing.currency) throw new FundCurrencyImmutableError()

  const changedFields: string[] = []
  if (changes.name !== undefined && changes.name !== existing.name) changedFields.push("name")
  if (changes.description !== undefined && changes.description !== existing.description) changedFields.push("description")
  if (changes.targetAmount !== undefined && !sameMoney(existing.targetAmount, changes.targetAmount)) changedFields.push("targetAmount")
  if (changes.color !== undefined && changes.color !== existing.color) changedFields.push("color")
  if (changedFields.length === 0) return existing

  await asEventSource(tx)
  const updated = await tx.fund.update({
    where: { id },
    data: {
      ...(changes.name !== undefined && { name: changes.name }),
      ...(changes.description !== undefined && { description: changes.description }),
      ...(changes.targetAmount !== undefined && { targetAmount: changes.targetAmount }),
      ...(changes.color !== undefined && { color: changes.color }),
    },
  })
  const appended = await appendDomainEvent(tx, {
    organizationId: orgId,
    domain: "finance",
    aggregateType: "fund",
    aggregateId: id,
    eventType: "finance.fund-metadata-updated.v1",
    source: "urn:leaddrive:finance",
    dataSchema: "urn:leaddrive:schema:finance.fund-metadata-updated:v1",
    classification: "confidential",
    subjectRef: `fund/${id}`,
    producer: "finance-api",
    producerVersion: eventProducerVersion(),
    data: {
      fundId: id, changedFields, name: updated.name, description: updated.description,
      targetAmount: updated.targetAmount == null ? null : new Prisma.Decimal(String(updated.targetAmount)).toFixed(4),
      currency: updated.currency, color: updated.color, isActive: updated.isActive,
    },
  })
  await followEvent(tx, orgId, id, appended)
  return updated
}

/** Closes it: its history stays. False — it was closed before. */
export async function archiveFundInTx(tx: Prisma.TransactionClient, orgId: string, id: string): Promise<boolean> {
  const existing = await tx.fund.findFirst({ where: { id, organizationId: orgId }, select: { id: true, isActive: true } })
  if (!existing) throw new FundNotFoundError()
  if (!existing.isActive) return false

  await asEventSource(tx)
  const changed = await tx.fund.updateMany({ where: { id, organizationId: orgId, isActive: true }, data: { isActive: false } })
  if (changed.count !== 1) throw new FundChangedConcurrentlyError()
  const appended = await appendDomainEvent(tx, {
    organizationId: orgId,
    domain: "finance",
    aggregateType: "fund",
    aggregateId: id,
    eventType: "finance.fund-archived.v1",
    source: "urn:leaddrive:finance",
    dataSchema: "urn:leaddrive:schema:finance.fund-archived:v1",
    classification: "confidential",
    subjectRef: `fund/${id}`,
    producer: "finance-api",
    producerVersion: eventProducerVersion(),
    data: { fundId: id, reason: "user-requested" },
  })
  await followEvent(tx, orgId, id, appended)
  return true
}
