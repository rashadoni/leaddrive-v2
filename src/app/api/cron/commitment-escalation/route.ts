import { NextRequest, NextResponse, after } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCronAuth } from "@/lib/cron-auth"
import { withJobLease } from "@/lib/cron/job-lease"
import { runWithRlsBypass } from "@/lib/rls-context"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { promiseLateNotice } from "@/lib/notifications/crm-notice-text"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { COMMITMENT_CALL_FIELD } from "@/lib/commitments/record-call-commitment"
import { nextEscalationStep } from "@/lib/commitments/escalation"
import { runTaskReminders } from "@/lib/tasks/task-reminders"
import { runUnansweredAlerts } from "@/lib/inbox/unanswered-alert-run"
import { runQuoteSilenceReminders } from "@/lib/cpq/client-link"
import { runSupplierInquiries } from "@/lib/procurement/inquiry/job"
import { runRequestReminders } from "@/lib/requests/reminders"
import { runPendingOutcomes } from "@/lib/requests/outcome"
import { runTrialUpkeep } from "@/lib/trial/owner-trials"
import { runEmploymentChanges } from "@/lib/mtm/employment-changes-store"
import { runEmploymentExits } from "@/lib/mtm/employment-exits-store"
import { runSignedContracts } from "@/lib/mtm/labour-contract-store"
import { runPersonnelDeadlines } from "@/lib/mtm/personnel-deadlines-store"
import { runHiring } from "@/lib/mtm/hiring-store"
import { runFileRequests } from "@/lib/mtm/file-requests-store"
import { remindWaitingDoctorRequests } from "@/lib/mtm/doctor-request-reminders"
import { docuSignTick } from "@/lib/esign/docusign/sync"
import { callQualityTick, isCallQualityMinute } from "@/lib/call-quality/tick"
import { inboxMemoryTick, isInboxMemoryMinute } from "@/lib/inbox/ai-memory-summary-tick"
import { followUpsTick, isFollowUpsMinute } from "@/lib/inbox/follow-ups-tick"
import { invoiceRemindersTick, isInvoiceReminderMinute } from "@/lib/invoices/reminders-tick"
import { isSocialReportMinute, socialReportTick } from "@/lib/social/report/mail-tick"
import { moneyLetterTick } from "@/lib/finance/forecast/letter-run"
import { runEQaimeAuto } from "@/lib/finance/e-qaime-auto/store"
import { expressNightTick } from "@/lib/erp/express-check-night"
import { supplyNoticeTick } from "@/lib/erp/supply-notice"
import { reserveTick } from "@/lib/erp/reserve-notice"
import { pricesTick } from "@/lib/erp/prices-tick"
import { isWeeklyReportMinute, weeklyReportTick } from "@/lib/call-quality/weekly-report-run"
import { callTracksTick, isCallTracksMinute } from "@/lib/calls/track-transcription-tick"
import { isReportMailingMinute, reportMailingTick } from "@/lib/reports/mailing"
import { isWhatsAppUpkeepMinute, whatsAppUpkeepTick } from "@/lib/whatsapp-upkeep-tick"

/**
 * Missed-promise escalation.
 *
 * Every few minutes, look at the commitments captured from calls and tell
 * somebody when one has come and gone. In-app and push only: the emails this
 * used to send landed in spam folders naming nobody, and the owner replaced
 * them with the late-callback analytics panel — then asked for the emails to
 * stop. Do not add email back here without that decision being revisited. The ladder — assignee first, management
 * after a grace period, marketing never — is explained in
 * `src/lib/commitments/escalation.ts`; it exists so that recording a promise
 * stays safe to do.
 *
 * The notification stamps live on the task itself rather than in a side table,
 * so re-running this endpoint cannot notify the same person twice about the
 * same slip, whatever the cron schedule does.
 */

const MANAGER_ROLES = ["admin", "manager", "superadmin"]
const BATCH = 200
const LOOKBACK_HOURS = 72

export async function POST(req: NextRequest) {
  // Authentication must happen outside the bypass. An unauthenticated request
  // must never enter a context that can see every tenant, even if later code
  // happens to return before issuing a query.
  const cronError = requireCronAuth(req)
  if (cronError) return cronError

  if (new URL(req.url).searchParams.get("smoke") === "1") {
    return NextResponse.json({
      success: true,
      data: { notified: 0, escalated: 0, scanned: 0, smoke: true },
    })
  }

  analyseCallsAfterTheAnswer(new Date())
  // Contracts out for signature at DocuSign (lib/esign/docusign/sync): withdrawals, a look, signed files.
  try {
    after(() => docuSignTick(new Date()))
  } catch (error) {
    console.warn("[commitment-escalation] docusign not scheduled", error instanceof Error ? error.name : typeof error)
  }

  return runWithRlsBypass(async () => {
    try {
      // The same minute also rings tasks' own «Напомнить» (lib/tasks/task-reminders, the inbox
      // panel): a reminder set for 11:00 rings at 11:00, and a minute of the crontab already starts
      // fifteen schedules, so it rides this one under the same lease.
      const run = await withJobLease(
        { name: "commitment-escalation", ttlMs: 180_000 },
        async () => {
          const now = new Date()
          const escalation = await runEscalationTick(now)
          const reminders = await runTaskReminders(now)
          // «Клиент без ответа N минут» (lib/inbox/unanswered-alert-run) rides the same minute, for the
          // organizations that switched it on: a customer who has waited ten minutes is told about in the
          // eleventh. Its failure costs the tick nothing — what it did not claim, the next minute finds.
          const unanswered = await runUnansweredAlerts(now).catch((error) => {
            console.error("[commitment-escalation] unanswered alerts failed", error instanceof Error ? error.name : typeof error)
            return null
          })
          // «The customer has been silent for three days» (lib/cpq/client-link) rides the same tick for
          // the same reason, once in ten minutes: a day's precision is all it needs. Its failure costs
          // the tick nothing.
          const quotes = now.getUTCMinutes() % 10 === 3
            ? await runQuoteSilenceReminders(now).catch((error) => {
                console.error("[commitment-escalation] quote reminders failed", error instanceof Error ? error.name : typeof error)
                return { reminded: 0 }
              })
            : null
          // «Sorğular»: a request nobody has answered for a day asks again (lib/requests/reminders).
          const requests = now.getUTCMinutes() % 10 === 7
            ? await runRequestReminders(now).catch((error) => {
                console.error("[commitment-escalation] request reminders failed", error instanceof Error ? error.name : typeof error)
                return { reminded: 0 }
              })
            : null
          // An approved request whose payment order or purchase could not be prepared at once (lib/requests/outcome).
          if (requests) {
            await runPendingOutcomes(now).catch((error) => {
              console.error("[commitment-escalation] request outcomes failed", error instanceof Error ? error.name : typeof error)
            })
          }
          // Suppliers asked for prices: the silent are reminded, an asking whose day is over is closed (lib/procurement/inquiry/job).
          if (now.getUTCMinutes() % 10 === 1) {
            await runSupplierInquiries(now).catch((error) => {
              console.error("[commitment-escalation] supplier inquiries failed", error instanceof Error ? error.name : typeof error)
            })
          }
          // «Qaimələr özü yenilənir»: nothing has been read from the tax portal in its hours — somebody has to sign in (lib/finance/e-qaime-auto).
          if (now.getUTCMinutes() % 10 === 4) {
            await runEQaimeAuto(now).catch((error) => {
              console.error("[commitment-escalation] e-qaime readings failed", error instanceof Error ? error.name : typeof error)
            })
          }
          // Personnel: a transfer or a new salary both have signed is written to the card on its day
          // (lib/mtm/employment-changes-store).
          const employmentChanges = now.getUTCMinutes() % 10 === 9
            ? await runEmploymentChanges(now).catch((error) => {
                console.error("[commitment-escalation] employment changes failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          // And whose last working day is over leaves: the card and the sign-in close (lib/mtm/employment-exits-store).
          const employmentExits = now.getUTCMinutes() % 10 === 9
            ? await runEmploymentExits(now).catch((error) => {
                console.error("[commitment-escalation] employment exits failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          // A labour contract both have signed goes to the personal file (lib/mtm/labour-contract-store); once a morning HR
          // hear which trials, contracts and documents end soon (lib/mtm/personnel-deadlines-store).
          const signedContracts = now.getUTCMinutes() % 10 === 9
            ? await runSignedContracts(now).catch((error) => {
                console.error("[commitment-escalation] signed contracts failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          const personnelDeadlines = now.getUTCMinutes() % 10 === 9
            ? await runPersonnelDeadlines(now).catch((error) => {
                console.error("[commitment-escalation] personnel deadlines failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          // A candidate met in an hour, to be called again or asked about the offer; and six months after a vacancy was closed
          // its candidates are erased (lib/mtm/hiring-store).
          const hiring = now.getUTCMinutes() % 10 === 9
            ? await runHiring(now).catch((error) => {
                console.error("[commitment-escalation] hiring failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          // Who has not answered about their own file is reminded once; who left is asked no more (lib/mtm/file-requests-store).
          const fileRequests = now.getUTCMinutes() % 10 === 9
            ? await runFileRequests(now).catch((error) => {
                console.error("[commitment-escalation] file requests failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          // A new-doctor request that waited over two days asks again, once a morning (lib/mtm/doctor-request-reminders):
          // the doctor works meanwhile, so nothing else reminds anyone of it.
          const doctorRequests = now.getUTCMinutes() % 10 === 2
            ? await remindWaitingDoctorRequests(now).catch((error) => {
                console.error("[commitment-escalation] doctor request reminders failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          // Trials companies registered for themselves (lib/trial): once an hour, the nudges to whoever
          // sells and the mark for deletion thirty days after a trial's end.
          const trials = now.getUTCMinutes() === 17
            ? await runTrialUpkeep(now).catch((error) => {
                console.error("[commitment-escalation] trial upkeep failed", error instanceof Error ? error.name : typeof error)
                return null
              })
            : null
          return {
            ...escalation, reminders,
            ...(quotes ? { quotes } : {}), ...(requests ? { requests } : {}),
            ...(unanswered && unanswered.organizations > 0 ? { unanswered } : {}),
            ...(trials ? { trials } : {}),
            ...(employmentChanges && employmentChanges.organizations > 0 ? { employmentChanges } : {}),
            ...(employmentExits && employmentExits.organizations > 0 ? { employmentExits } : {}),
            ...(signedContracts && signedContracts.organizations > 0 ? { signedContracts } : {}),
            ...(personnelDeadlines && personnelDeadlines.told > 0 ? { personnelDeadlines } : {}),
            ...(hiring && hiring.told + hiring.erased > 0 ? { hiring } : {}),
            ...(fileRequests && fileRequests.reminded + fileRequests.closed > 0 ? { fileRequests } : {}),
            ...(doctorRequests && doctorRequests.told > 0 ? { doctorRequests } : {}),
          }
        },
      )
      if (run.status === "skipped") {
        return NextResponse.json({ success: true, data: { skipped: run.reason } })
      }
      return NextResponse.json({ success: true, data: run.value })
    } catch (e) {
      console.error("[commitment-escalation] failed", e)
      return NextResponse.json({ error: "Escalation run failed" }, { status: 500 })
    }
  })
}

/** Monday's two letters and the night's check of the books share a minute: the tick has no free one, and each does nothing at any other hour. */
async function quietHourTick(now: Date) {
  await weeklyReportTick(now)
  // «Həftəlik pul hesabatı» (lib/finance/forecast/letter-run).
  await moneyLetterTick(now)
  // «Ekspress-yoxlama» every night, for the companies that asked for it (lib/erp/express-check-night).
  await expressNightTick(now)
  // «Пора заказать»: what runs out sooner than new goods come, in the morning (lib/erp/supply-notice).
  await supplyNoticeTick(now)
  // Goods kept for customers: what ends tomorrow, and an invoice paid a moment ago (lib/erp/reserve-notice).
  await reserveTick(now)
  // Prices written for today become the products' own (lib/erp/prices-tick).
  await pricesTick(now)
}

/**
 * Conversation analysis of calls (lib/call-quality) rides this tick as well, every fifth minute — but after
 * the answer and under a lease of its own: a model reads each call for seconds, and a task's reminder must
 * not wait for that. `after` needs a request to outlive; a handler called with none has nothing to schedule.
 */
function analyseCallsAfterTheAnswer(now: Date) {
  // Two minutes of every five, each with its own lease: a recorded call of a person is first made readable
  // (lib/calls/track-transcription), and the analysis takes it on its next minute.
  // Once an hour, on a minute of its own: does Meta still accept every WhatsApp number's key, and does the
  // number LeadDrive writes from hold its signing templates (lib/whatsapp-upkeep-tick).
  const tick = isCallQualityMinute(now) ? callQualityTick : isCallTracksMinute(now) ? callTracksTick
    // Invoices whose customers the CRM itself reminds (lib/invoices/remind): minutes 25 and 55, two of the report's six.
    : isInvoiceReminderMinute(now) ? invoiceRemindersTick
    // Monday morning: the weekly report on calls to the people who lead (lib/call-quality/weekly-report-run).
    : isWhatsAppUpkeepMinute(now) ? whatsAppUpkeepTick : isWeeklyReportMinute(now) ? quietHourTick
    // Monday morning: the weekly report on the brands (lib/social/report/mail).
    : isSocialReportMinute(now) ? socialReportTick
    // The inbox AI's memory of quiet conversations (lib/inbox/ai-memory-summary-run); minute 43 is the upkeep's.
    : isInboxMemoryMinute(now) ? inboxMemoryTick
    // «Susan müştərilər»: reminders to customers who went silent after our answer (lib/inbox/follow-ups-run).
    : isFollowUpsMinute(now) ? followUpsTick
    // Saved reports of the builder, by mail in the morning (lib/reports/mailing).
    : isReportMailingMinute(now) ? reportMailingTick : null
  if (!tick) return
  try {
    after(() => runWithRlsBypass(() => tick(now)))
  } catch (error) {
    console.warn("[commitment-escalation] call analysis not scheduled", error instanceof Error ? error.name : typeof error)
  }
}

async function runEscalationTick(now: Date) {
  let notified = 0
  let escalated = 0

  // Only commitments, and only recent ones. Scanning every overdue task in the
  // database would let an old backlog fill the batch and starve the promises
  // this exists for — and a first run that shouted about last month's leftovers
  // is how a new alert channel gets muted on day one.
  const floor = new Date(now.getTime() - LOOKBACK_HOURS * 3600_000)
  const due = await prisma.task.findMany({
    where: {
      deletedAt: null,
      dueDate: { gte: floor, lte: now },
      status: { notIn: ["done", "completed", "cancelled"] },
      customFields: { path: [COMMITMENT_CALL_FIELD], not: Prisma.DbNull },
    },
    select: {
      id: true,
      organizationId: true,
      title: true,
      dueDate: true,
      assignedTo: true,
      relatedType: true,
      relatedId: true,
      completedAt: true,
      customFields: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { dueDate: "asc" },
    take: BATCH,
  })

  for (const task of due) {
    const fields = (task.customFields ?? {}) as Record<string, unknown>
    // Only commitments made to a customer on a call. An ordinary overdue task
    // is somebody's own planning and is not escalated to their boss.
    if (typeof fields[COMMITMENT_CALL_FIELD] !== "string") continue
    if (!task.dueDate) continue

    const step = nextEscalationStep({
      dueDate: task.dueDate,
      overdueNotifiedAt: parseStamp(fields.overdueNotifiedAt),
      escalatedAt: parseStamp(fields.escalatedAt),
      completedAt: task.completedAt,
    }, now)
    if (step === "none") continue

    if (step === "notify-assignee") {
      // The languages are read before the transaction that writes the rows.
      const languageOf = await readersLanguages(task.organizationId, task.assignedTo ? [task.assignedTo] : [])
      const reminders: CommitmentReminder[] = task.assignedTo
        ? [{
          organizationId: task.organizationId,
          userId: task.assignedTo,
          type: "warning",
          ...promiseLateNotice({ task: task.title, tell: "assignee" })(languageOf(task.assignedTo)),
          entityType: "task",
          entityId: task.id,
          idempotencyKey: commitmentNotificationKey(task, "assignee", task.assignedTo),
        }]
        : []
      const committed = await commitReminder(
        task,
        fields,
        { overdueNotifiedAt: now.toISOString() },
        reminders,
      )
      if (committed && task.assignedTo) notified += 1
      continue
    }

    const managers = await prisma.user.findMany({
      where: {
        organizationId: task.organizationId,
        isActive: true,
        role: { in: MANAGER_ROLES },
        ...(task.assignedTo ? { id: { not: task.assignedTo } } : {}),
      },
      select: { id: true },
      take: 10,
    })
    // No recipient means there is nothing durable to prove. Leave the stamp
    // empty so adding a manager later makes the next tick deliver the alert.
    if (managers.length === 0) continue
    const languageOf = await readersLanguages(task.organizationId, managers.map((manager: { id: string }) => manager.id))
    const reminders: CommitmentReminder[] = managers.map((manager) => ({
      organizationId: task.organizationId,
      userId: manager.id,
      type: "error",
      ...promiseLateNotice({ task: task.title, tell: "manager" })(languageOf(manager.id)),
      entityType: "task",
      entityId: task.id,
      idempotencyKey: commitmentNotificationKey(task, "manager", manager.id),
    }))
    const committed = await commitReminder(
      task,
      fields,
      { escalatedAt: now.toISOString() },
      reminders,
    )
    if (committed) escalated += 1
  }

  return { notified, escalated, scanned: due.length }
}

function commitmentNotificationKey(
  task: {
    id: string
    createdAt: Date
    dueDate: Date | null
  },
  phase: "assignee" | "manager",
  recipientId: string,
): string {
  return [
    "commitment-escalation:v1",
    task.id,
    task.createdAt.toISOString(),
    task.dueDate?.toISOString() ?? "no-due-date",
    phase,
    recipientId,
  ].join(":")
}

function parseStamp(value: unknown): Date | null {
  if (typeof value !== "string") return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

type CommitmentReminder = {
  organizationId: string
  userId: string
  type: "warning" | "error"
  title: string
  message: string
  entityType: "task"
  entityId: string
  idempotencyKey: string
}

async function commitReminder(
  task: {
    id: string
    organizationId: string
    updatedAt: Date
    dueDate: Date | null
  },
  fields: Record<string, unknown>,
  patch: Record<string, string>,
  reminders: CommitmentReminder[],
): Promise<boolean> {
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const changed = await tx.task.updateMany({
        where: {
          id: task.id,
          organizationId: task.organizationId,
          // The CAS belongs in the same transaction as the durable rows. If a
          // browser reschedules/completes/cancels between the scan and here,
          // count=0 and no recipient is falsely told the old promise is late.
          updatedAt: task.updatedAt,
          dueDate: task.dueDate,
          deletedAt: null,
          completedAt: null,
          status: { notIn: ["done", "completed", "cancelled"] },
        },
        data: { customFields: { ...fields, ...patch } as Prisma.InputJsonValue },
      })
      if (changed.count !== 1) return { committed: false, pushes: [] as CommitmentReminder[] }

      const pushes: CommitmentReminder[] = []
      for (const reminder of reminders) {
        const notification = await createNotification({
          ...reminder,
          push: false,
          client: tx,
        })
        // Throwing rolls back both the stamp and every earlier notification in
        // this batch. The next tick can retry without losing or duplicating it.
        if (!notification) throw new Error("commitment_notification_not_persisted")
        // Transactional persistence reports whether this tick inserted the
        // deterministic row. Test doubles and older overlapping code have no
        // marker and are conservatively treated as a new delivery.
        if (!("createdNow" in notification) || notification.createdNow === true) {
          pushes.push(reminder)
        }
      }
      return { committed: true, pushes }
    })
    if (!outcome.committed) return false

    // Browser push is external and cannot participate in the database commit.
    // The in-app row is durable; this courtesy delivery is best-effort after it.
    for (const reminder of outcome.pushes) {
      await deliverNotificationPush(reminder)
    }
    return true
  } catch {
    return false
  }
}
