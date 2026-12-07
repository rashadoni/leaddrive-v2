/**
 * A contract that renews by itself gets its next term the day after its last
 * day (owner 2026-12-01, «Автопродление»; rules in src/lib/clm/contract-auto-renewal.ts).
 *
 * Runs in the finance deadline job, after scheduled terminations and BEFORE
 * the expiry pass — which leaves such a contract alone. The contract stays in
 * force: the same row, number, text and signatures; only the end date moves,
 * by the months its own clause names. One term's amount is added to the total
 * (taken as the whole amount at the first renewal), so the money block has
 * something left to invoice for the new term.
 *
 * `endDate` is the last valid day, so the term is over once that whole day has
 * passed — the same boundary as expiry (expire-ended.ts), UTC.
 *
 * Each move happens only if the row is still what was read (status, end date,
 * the flag, no termination): «Не продлевать» pressed a moment earlier wins.
 * A contract found several terms behind — recorded late, or the job was down —
 * is brought to today one term at a time, each written to the audit log as
 * the system's change. Runs inside the caller's RLS bypass.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { AUTO_RENEW_DEFAULT_MONTHS, nextEndDate } from "@/lib/clm/contract-auto-renewal"
import { moveProtocolsWithContractEnd } from "@/lib/clm/protocol-term"
import { LIVE_CONTRACT_STATUSES, startOfUtcDay } from "@/lib/contract-lifecycle/expire-ended"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"

/** A guard, not a rule: twenty years of monthly terms. */
const MAX_TERMS_AT_ONCE = 240

const dayText = (d: Date) => d.toISOString().slice(0, 10)

interface Row {
  id: string
  title: string
  status: string
  endDate: Date
  valueAmount: Prisma.Decimal | null
  autoRenewMonths: number | null
  autoRenewTermAmount: Prisma.Decimal | null
  autoRenewCount: number
}

export async function autoRenewEndedContracts(orgId: string, now: Date): Promise<number> {
  const cutoff = startOfUtcDay(now)
  const ended = (await prisma.contract.findMany({
    where: {
      organizationId: orgId,
      autoRenew: true,
      terminationDate: null,
      endDate: { lt: cutoff },
      status: { in: [...LIVE_CONTRACT_STATUSES] },
    },
    select: { id: true, title: true, status: true, endDate: true, valueAmount: true, autoRenewMonths: true, autoRenewTermAmount: true, autoRenewCount: true },
  })) as Row[]

  let renewed = 0
  for (const contract of ended) {
    let current = contract
    let moved = false
    for (let i = 0; i < MAX_TERMS_AT_ONCE && current.endDate.getTime() < cutoff.getTime(); i++) {
      const months = current.autoRenewMonths ?? AUTO_RENEW_DEFAULT_MONTHS
      const endDate = nextEndDate(current.endDate, months)
      // One term's amount: the whole amount the first time, the same amount ever after.
      const termAmount = current.autoRenewTermAmount ?? current.valueAmount
      const valueAmount = current.valueAmount !== null && termAmount !== null ? new Prisma.Decimal(current.valueAmount).plus(termAmount) : current.valueAmount
      const from = current
      const step = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const term = await tx.contract.updateMany({
          where: { id: from.id, organizationId: orgId, status: from.status, endDate: from.endDate, autoRenew: true, terminationDate: null },
          data: {
            endDate,
            valueAmount,
            autoRenewTermAmount: termAmount,
            autoRenewCount: { increment: 1 },
            autoRenewedAt: now,
            // «Пусть продлевается» was about the term that has just ended.
            autoRenewKeptFor: null,
          },
        })
        // The prices that ran until the old last day run on with the contract (protocol-term.ts).
        if (term.count === 1) await moveProtocolsWithContractEnd(tx, { orgId, contractId: from.id, oldEnd: from.endDate, newEnd: endDate })
        return term
      })
      if (step.count !== 1) break
      moved = true
      renewed++
      await prisma.auditLog
        .create({
          data: {
            organizationId: orgId,
            action: "update",
            entityType: "contract",
            entityId: current.id,
            entityName: current.title,
            oldValue: {
              endDate: { old: dayText(current.endDate), new: dayText(endDate) },
              ...(valueAmount !== null && current.valueAmount !== null && !new Prisma.Decimal(valueAmount).equals(current.valueAmount)
                ? { valueAmount: { old: Number(current.valueAmount), new: Number(valueAmount) } }
                : {}),
            },
            newValue: { reason: "auto_renewed", endDate: dayText(endDate), months, renewal: current.autoRenewCount + 1 },
          },
        })
        .catch((e: unknown) => console.error(`[contract-auto-renew] audit for ${current.id} failed:`, e))
      current = { ...current, endDate, valueAmount, autoRenewTermAmount: termAmount, autoRenewCount: current.autoRenewCount + 1 }
    }
    // The reminders of the new term: they count from its own last day to object.
    if (moved) {
      await upsertRenewalAlerts(orgId, current.id, current.endDate, now).catch((e: unknown) =>
        console.error(`[contract-auto-renew] reminders for ${current.id} not scheduled:`, e),
      )
    }
  }
  return renewed
}
