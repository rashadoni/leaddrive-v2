import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCronAuth } from "@/lib/cron-auth"
import { Prisma } from "@prisma/client"
import { computeNextStepAt } from "@/lib/sequences"
import { runWithRlsBypass } from "@/lib/rls-context"
import type { Locale } from "@/i18n/routing"
import { loadOrganizationLocale, loadOrganizationZone } from "@/lib/ticketing/customer-locale"
import { sequenceWords, stepKindWord } from "@/lib/sequence-text"
import { sendSequenceTouchDigests } from "@/lib/sequence-touch-digest"
import { withEntry } from "@/lib/sequence-step-log"

/**
 * S3 Sales Sequences runner cron — the touches that have NOBODY to do them.
 *
 * A touch with an owner (ownerId) is that person's to do: it waits in their «Касания на сегодня» queue
 * and turns «просрочено» there when its day passes. The runner never marks it done. Until 2026-12-08 it
 * did, after 72 hours: the step counted as made, an email step wrote «письмо» into the person's timeline
 * though nothing was sent, and the queue lost the overdue touch — the one thing the manager needed to see.
 *
 * An ownerless enrollment (a web-form lead nobody was assigned to, an API enrollment) has no queue. When
 * its touch falls due the runner first gives it to the lead's assignee if the lead has one by now — the
 * touch then waits in that person's queue like any other. Otherwise it hands the touch over as a TASK in
 * the organization's language (for an email step as well: a task to write it, never a record that it was
 * sent) and moves the enrollment on.
 *
 * Each enrollment is processed in a $transaction with a GUARDED claim
 * (updateMany conditioned on status+currentStep+ownerId null): if complete-step, an enrollment's new
 * owner or a concurrent run got there first, the claim count is 0 and the side-effect is skipped — no
 * duplicate task. If the task create fails, the transaction rolls back the claim.
 *
 * Each tick also says the 9 o'clock line «Сегодня касаний: N» to the people with touches due
 * (src/lib/sequence-touch-digest.ts).
 *
 * Scheduled by scripts/install-resilience-crons.sh (`/api/cron/sequences`, every 15 minutes).
 */

const BATCH_SIZE = 200

export async function POST(req: NextRequest) {
  return runWithRlsBypass(async () => {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError

  const now = new Date()

  // Filter sequence.isActive: true so that toggling a sequence inactive stops the runner without
  // stopping each enrollment row.
  const ready = await prisma.sequenceEnrollment.findMany({
    where: {
      status: "active",
      sequence: { isActive: true },
      ownerId: null,
      nextStepAt: { lte: now },
    },
    include: {
      sequence: {
        include: {
          steps: { where: { isActive: true }, orderBy: { stepOrder: "asc" } },
        },
      },
    },
    take: BATCH_SIZE,
    orderBy: { nextStepAt: "asc" },
  })

  let advanced = 0
  let completed = 0
  let adopted = 0
  let skipped = 0
  let errors = 0
  const locales = new Map<string, Locale>()
  const localeOf = async (organizationId: string) => {
    if (!locales.has(organizationId)) locales.set(organizationId, await loadOrganizationLocale(organizationId))
    return locales.get(organizationId)!
  }
  const zones = new Map<string, string>()
  const zoneOf = async (organizationId: string) => {
    if (!zones.has(organizationId)) zones.set(organizationId, await loadOrganizationZone(organizationId))
    return zones.get(organizationId)!
  }

  for (const enrollment of ready) {
    const steps = enrollment.sequence.steps

    if (steps.length === 0 || enrollment.currentStep >= steps.length) {
      // Sequence has no active steps, or all done already. Guarded: another
      // writer (complete-step) may have already completed/stopped it.
      const res = await prisma.sequenceEnrollment.updateMany({
        where: { id: enrollment.id, status: "active" },
        data: { status: "completed", completedAt: now, nextStepAt: null },
      })
      if (res.count > 0) completed++
      else skipped++
      continue
    }

    try {
      // A lead assigned since it was enrolled: the touch goes to that person's queue, not to a task.
      if (enrollment.entityType === "lead") {
        const lead = await prisma.lead.findFirst({
          where: { id: enrollment.entityId, organizationId: enrollment.organizationId },
          select: { assignedTo: true },
        })
        if (lead?.assignedTo) {
          const res = await prisma.sequenceEnrollment.updateMany({
            where: { id: enrollment.id, status: "active", ownerId: null, currentStep: enrollment.currentStep },
            data: { ownerId: lead.assignedTo },
          })
          if (res.count > 0) adopted++
          else skipped++
          continue
        }
      }

      const step = steps[enrollment.currentStep] // 0-based: currentStep = # already executed
      const newCurrentStep = enrollment.currentStep + 1
      const nextStep = steps[newCurrentStep] ?? null
      const locale = await localeOf(enrollment.organizationId)
      const words = sequenceWords(locale)
      const timeZone = await zoneOf(enrollment.organizationId)
      const kind = stepKindWord(locale, step.type)
      const stepLog = withEntry(enrollment.stepLog, {
        step: enrollment.currentStep, what: "task", at: now.toISOString(), by: null, dueAt: enrollment.nextStepAt?.toISOString() ?? null,
      }) as unknown as Prisma.InputJsonValue

      // Atomic: guarded claim + side-effect in one transaction. Claim FIRST so
      // a lost race skips the side-effect; a failed side-effect rolls back the claim.
      const claimed = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const claim = await tx.sequenceEnrollment.updateMany({
          where: {
            id: enrollment.id,
            status: "active",
            ownerId: null,
            currentStep: enrollment.currentStep,
          },
          data: nextStep
            ? {
                currentStep: newCurrentStep,
                nextStepAt: computeNextStepAt(now, nextStep.delayDays, { workdaysOnly: enrollment.sequence.workdaysOnly, timeZone }),
                stepLog,
              }
            : {
                status: "completed",
                completedAt: now,
                nextStepAt: null,
                currentStep: newCurrentStep,
                stepLog,
              },
        })
        if (claim.count === 0) return false

        await tx.task.create({
          data: {
            organizationId: enrollment.organizationId,
            title: step.subject ? `${kind}: ${step.subject}` : words.stepTask(kind, enrollment.sequence.name),
            description: [words.stepTask(kind, enrollment.sequence.name), step.body].filter(Boolean).join("\n\n"),
            relatedType: enrollment.entityType,
            relatedId: enrollment.entityId,
            status: "pending",
            priority: "medium",
            dueDate: now,
            assignedTo: enrollment.enrolledBy ?? undefined,
          },
        })
        return true
      })

      if (!claimed) {
        skipped++
      } else if (nextStep) {
        advanced++
      } else {
        completed++
      }
    } catch (err) {
      console.error(
        `[cron/sequences] Error processing enrollment ${enrollment.id}:`,
        err
      )
      errors++
    }
  }

  // The 9 o'clock line to every person with touches today (once a day, 09:00–12:00 of the organization).
  const digest = await sendSequenceTouchDigests(now).catch((err) => {
    console.error("[cron/sequences] touch digest failed:", err)
    return { told: 0 }
  })

  return NextResponse.json({
    success: true,
    processed: ready.length,
    advanced,
    completed,
    adopted,
    skipped,
    errors,
    digest: digest.told,
  })
  })
}
