/**
 * Upserts ContractRenewalAlert rows for a given contract after it is
 * created or its endDate changes.
 *
 * Logic:
 *   • Calls the pure scheduleRenewalAlerts helper to compute which
 *     alert windows are still in the future relative to `asOf`.
 *   • Upserts future-window records (create if missing, update dueAt
 *     and reset to "pending" if the endDate shifted).
 *   • Marks remaining RENEWAL_ALERT_WINDOWS that are now past-due (or
 *     absent because endDate was cleared) as "superseded" — prevents
 *     ghost alerts from a previous endDate from firing.
 *
 * Fire-and-forget safe: callers may `.catch(console.error)` and still
 * return the contract response. The upsert is idempotent — safe to
 * re-run on the same (contractId, endDate) pair.
 */
import { prisma } from "@/lib/prisma"
import { scheduleRenewalAlerts } from "./renewal-alert-scheduler"
import { RENEWAL_ALERT_WINDOWS } from "./types"
import { AUTO_RENEW_ALERT_WINDOWS, noticeDeadline } from "@/lib/clm/contract-auto-renewal"
import { LIVE_CONTRACT_STATUSES } from "@/lib/contract-lifecycle/expire-ended"

export async function upsertRenewalAlerts(
  orgId: string,
  contractId: string,
  endDate: Date | null | undefined,
  asOf: Date = new Date(),
): Promise<{ upserted: number; superseded: number; skippedPastDue: number }> {
  // A contract that renews by itself is reminded of the last day to object,
  // not of its end (owner 2026-12-01, src/lib/clm/contract-auto-renewal.ts):
  // 30, 14 and 7 days before that day. Read here, so every caller — create,
  // edit, signing, paper, a withdrawn termination, the renewal itself — gets
  // the right dates without knowing about it. A read that fails falls back to
  // the plain schedule: a reminder too many is better than none.
  const auto = endDate
    ? await prisma.contract
        .findFirst({
          where: { id: contractId, organizationId: orgId },
          select: { autoRenew: true, autoRenewNoticeDays: true, status: true, terminationDate: true },
        })
        .catch(() => null)
    : null
  // Nobody is reminded to renew a contract that is being terminated or is not in force (a draft, a closed
  // one): whatever is pending is withdrawn, as when the end date is cleared. Every path that puts a contract
  // in force, or takes a termination back, calls this again. Asked here because the callers are many and one
  // of them — the form, which always sends the end date — used to bring the reminders back after a termination.
  const silent = auto != null && (auto.terminationDate != null || !(LIVE_CONTRACT_STATUSES as readonly string[]).includes(auto.status))
  const renewsByItself = !silent && Boolean(auto?.autoRenew)
  const { alerts, skippedPastDue } = scheduleRenewalAlerts({
    contractId,
    endDate: silent ? null : renewsByItself ? noticeDeadline(endDate, auto?.autoRenewNoticeDays) : endDate,
    asOf,
    ...(renewsByItself ? { windows: [...AUTO_RENEW_ALERT_WINDOWS] } : {}),
  })

  const futureWindows = new Set(alerts.map((a) => a.daysBeforeExpiry))
  // Windows not in the future set need their pending records superseded.
  const toSupersede = RENEWAL_ALERT_WINDOWS.filter((w) => !futureWindows.has(w))

  const [upserted, supersededResult] = await Promise.all([
    // Upsert each future-window alert. The unique index on
    // (contractId, daysBeforeExpiry) makes this safe to call repeatedly.
    Promise.all(
      alerts.map((alert) =>
        prisma.contractRenewalAlert.upsert({
          where: {
            contractId_daysBeforeExpiry: {
              contractId,
              daysBeforeExpiry: alert.daysBeforeExpiry,
            },
          },
          create: {
            organizationId: orgId,
            contractId,
            dueAt: alert.dueAt,
            daysBeforeExpiry: alert.daysBeforeExpiry,
            status: "pending",
          },
          update: {
            dueAt: alert.dueAt,
            status: "pending",
          },
        }),
      ),
    ),
    // Supersede pending alerts for windows no longer in the future
    // (endDate cleared, pushed back beyond the window, or contract
    // created so close to expiry that early windows are moot).
    // organizationId is included in the WHERE even though contractId is
    // globally unique — upholds the project-wide tenant-scoping convention.
    toSupersede.length > 0
      ? prisma.contractRenewalAlert.updateMany({
          where: {
            organizationId: orgId,
            contractId,
            daysBeforeExpiry: { in: toSupersede },
            status: "pending",
          },
          data: { status: "superseded" },
        })
      : Promise.resolve({ count: 0 }),
  ])

  return {
    upserted: upserted.length,
    superseded: supersededResult.count,
    skippedPastDue: skippedPastDue.length,
  }
}
