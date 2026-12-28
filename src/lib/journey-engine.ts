import { selectWhatsAppAutomationChannel } from "@/lib/channels/whatsapp-settings-channel"
import { prisma } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { sendSms } from "@/lib/sms"
import { requestOutboundWebhook } from "@/lib/integrations/webhook-url-guard"
import { checkGoal } from "@/lib/journey-goals"
import { applyUnsubscribeToEmail } from "@/lib/sequence-unsubscribe"
import { UNSUBSCRIBE_LABEL } from "@/lib/campaigns/content"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { phoneKey } from "@/lib/inbox/contact-link"
import {
  FAIL_PROBLEMS,
  TASK_ASSIGNEE_OWNER,
  nextJourneyStep,
  stepProblemText,
  taskDueDays,
  waitMilliseconds,
  type StepProblem,
} from "@/lib/journeys/journey-steps"
import { randomUUID } from "node:crypto"
import { customerWordHolds } from "@/lib/invoices/answers-store"

// Whitelist of fields that journey steps are allowed to update per entity type
const SAFE_UPDATE_FIELDS: Record<string, Set<string>> = {
  lead: new Set(["status", "priority", "assignedTo", "notes", "source", "tags"]),
  contact: new Set(["status", "notes", "tags"]),
}

interface StepResult {
  stepId: string
  stepType: string
  status: "completed" | "waiting" | "failed" | "skipped"
  message: string
  nextActionAt?: Date
  /** Why the step did not reach the customer (src/lib/journeys/journey-steps.ts). */
  problem?: StepProblem
  /** What the provider said, when it refused. */
  detail?: string
  /** A condition: which way it went. */
  branch?: "yes" | "no"
}

/** The steps that write to the customer. */
const CUSTOMER_LETTERS = new Set(["send_email", "sms", "send_telegram", "send_whatsapp"])
/** Steps run one after another in one pass at most this many times; then the rest waits a minute. */
const MAX_IMMEDIATE_STEPS = 50

/** `deal:<dealId>:<ms>` — the deal whose stage change enrolled the participant (src/lib/journeys/auto-enroll.ts). */
function dealIdOfTriggerKey(triggerKey: string | null | undefined): string | null {
  const match = /^deal:([^:]+):/.exec(triggerKey || "")
  return match ? match[1] : null
}

interface ProcessingClaim {
  token: string
  leaseUntil: Date
}

const PROCESSING_LEASE_MS = 5 * 60_000

function claimedWhere(enrollmentId: string, orgId: string, claim: ProcessingClaim) {
  return {
    id: enrollmentId,
    organizationId: orgId,
    status: "active",
    processingToken: claim.token,
  }
}

async function failClaimedEnrollment(
  enrollment: { id: string; journeyId: string; organizationId: string },
  orgId: string,
  claim: ProcessingClaim,
  reason: string,
  result: StepResult,
  lastError?: string,
): Promise<StepResult> {
  const failed = await prisma.journeyEnrollment.updateMany({
    where: claimedWhere(enrollment.id, orgId, claim),
    data: {
      status: "failed",
      exitReason: reason,
      ...(lastError ? { lastError } : {}),
      completedAt: new Date(),
      currentStepId: null,
      nextActionAt: null,
      processingToken: null,
      processingLeaseUntil: null,
    },
  })
  if (failed.count === 1) {
    await prisma.journey.updateMany({
      where: { id: enrollment.journeyId, organizationId: orgId },
      data: { activeCount: { decrement: 1 } },
    })
  }
  return result
}

/** The participant is done: no step after this one (or a condition stopped the journey). */
async function completeEnrollment(
  enrollment: { id: string; journeyId: string; organizationId: string },
  orgId: string,
  claim: ProcessingClaim,
  result: StepResult,
  exitReason = "completed",
): Promise<StepResult> {
  const completed = await prisma.journeyEnrollment.updateMany({
    where: claimedWhere(enrollment.id, orgId, claim),
    data: {
      status: "completed",
      completedAt: new Date(),
      currentStepId: null,
      nextActionAt: null,
      exitReason,
      processingToken: null,
      processingLeaseUntil: null,
    },
  })
  if (completed.count === 1) {
    await prisma.journey.updateMany({
      where: { id: enrollment.journeyId, organizationId: orgId },
      data: { activeCount: { decrement: 1 }, completedCount: { increment: 1 } },
    })
  }
  return result
}

async function guardExternalSideEffect(
  enrollment: { id: string; journeyId: string; organizationId: string },
  orgId: string,
  claim: ProcessingClaim,
  stepId: string,
  stepType: string,
): Promise<StepResult | null> {
  const leaseUntil = new Date(Date.now() + PROCESSING_LEASE_MS)
  const renewed = await prisma.journeyEnrollment.updateMany({
    where: claimedWhere(enrollment.id, orgId, claim),
    data: { processingLeaseUntil: leaseUntil },
  })
  if (renewed.count !== 1) {
    return {
      stepId,
      stepType,
      status: "skipped",
      message: "Enrollment claim was released or superseded",
    }
  }
  claim.leaseUntil = leaseUntil

  const activeOrganization = await prisma.organization.findFirst({
    where: { id: orgId, isActive: true },
    select: { id: true },
  })
  if (activeOrganization) return null

  return failClaimedEnrollment(enrollment, orgId, claim, "inactive_organization", {
    stepId,
    stepType,
    status: "failed",
    message: "Organization is inactive",
  })
}

/**
 * Process the current step for a journey enrollment.
 * Executes the action (email, telegram, sms, etc.) and advances to next step.
 */
export async function processEnrollmentStep(enrollmentId: string, orgId: string): Promise<StepResult> {
  const now = new Date()
  const candidate = await prisma.journeyEnrollment.findFirst({
    where: {
      id: enrollmentId,
      organizationId: orgId,
      status: "active",
      currentStepId: { not: null },
      nextActionAt: { lte: now },
    },
  })

  if (!candidate?.currentStepId) {
    return { stepId: "", stepType: "", status: "skipped", message: "Enrollment is not active or due" }
  }

  const claim: ProcessingClaim = {
    token: randomUUID(),
    leaseUntil: new Date(now.getTime() + PROCESSING_LEASE_MS),
  }
  const claimed = await prisma.journeyEnrollment.updateMany({
    where: {
      id: enrollmentId,
      organizationId: orgId,
      status: "active",
      currentStepId: candidate.currentStepId,
      nextActionAt: { lte: now },
      OR: [
        { processingLeaseUntil: null },
        { processingLeaseUntil: { lte: now } },
      ],
    },
    data: {
      processingToken: claim.token,
      processingLeaseUntil: claim.leaseUntil,
    },
  })
  if (claimed.count !== 1) {
    return { stepId: candidate.currentStepId, stepType: "", status: "skipped", message: "Enrollment is already claimed" }
  }

  return processClaimedEnrollmentStep(enrollmentId, orgId, claim, 0)
}

async function processClaimedEnrollmentStep(
  enrollmentId: string,
  orgId: string,
  claim: ProcessingClaim,
  immediateSteps: number,
): Promise<StepResult> {
  const enrollment = await prisma.journeyEnrollment.findFirst({
    where: claimedWhere(enrollmentId, orgId, claim),
  })

  if (!enrollment || !enrollment.currentStepId) {
    return { stepId: "", stepType: "", status: "skipped", message: "Enrollment claim is no longer active" }
  }

  const activeOrganization = await prisma.organization.findFirst({
    where: { id: orgId, isActive: true },
    select: { id: true },
  })
  if (!activeOrganization) {
    return failClaimedEnrollment(enrollment, orgId, claim, "inactive_organization", {
      stepId: enrollment.currentStepId,
      stepType: "",
      status: "failed",
      message: "Organization is inactive",
    })
  }

  const journey = await prisma.journey.findFirst({
    where: { id: enrollment.journeyId, organizationId: orgId },
    include: { steps: { orderBy: { stepOrder: "asc" } } },
  })

  if (!journey) {
    return failClaimedEnrollment(enrollment, orgId, claim, "invalid_journey", {
      stepId: enrollment.currentStepId,
      stepType: "",
      status: "failed",
      message: "Journey not found",
    })
  }

  // A paused journey holds everybody where they are (the runner does not pick them up either);
  // switched on again, they go on from the same step.
  if (journey.status === "paused") {
    await prisma.journeyEnrollment.updateMany({
      where: claimedWhere(enrollmentId, orgId, claim),
      data: { processingToken: null, processingLeaseUntil: null },
    })
    return { stepId: enrollment.currentStepId, stepType: "", status: "skipped", message: "Journey is paused" }
  }

  // Steps linked into a circle without a wait would run forever in one pass.
  if (immediateSteps >= MAX_IMMEDIATE_STEPS) {
    const later = new Date(Date.now() + 60_000)
    await prisma.journeyEnrollment.updateMany({
      where: claimedWhere(enrollmentId, orgId, claim),
      data: { nextActionAt: later, processingToken: null, processingLeaseUntil: null },
    })
    return { stepId: enrollment.currentStepId, stepType: "", status: "waiting", message: "Too many steps in one pass", nextActionAt: later }
  }

  const currentStep = journey.steps.find((s: any) => s.id === enrollment.currentStepId)
  if (!currentStep) {
    return failClaimedEnrollment(enrollment, orgId, claim, "invalid_step", {
      stepId: enrollment.currentStepId,
      stepType: "",
      status: "failed",
      message: "Current step not found",
    })
  }

  // Goal/max-age checks live behind the same claim as delivery, so a cron run
  // cannot complete an enrollment while a direct request sends its step.
  if (journey.goalType && journey.exitOnGoal) {
    const goalReached = await checkGoal(enrollment, journey, orgId)
    if (goalReached) {
      const completed = await prisma.journeyEnrollment.updateMany({
        where: claimedWhere(enrollmentId, orgId, claim),
        data: {
          status: "completed",
          exitReason: "goal_reached",
          goalReachedAt: new Date(),
          completedAt: new Date(),
          currentStepId: null,
          nextActionAt: null,
          processingToken: null,
          processingLeaseUntil: null,
        },
      })
      if (completed.count === 1) {
        await prisma.journey.updateMany({
          where: { id: journey.id, organizationId: orgId },
          data: { conversionCount: { increment: 1 }, activeCount: { decrement: 1 } },
        })
      }
      return { stepId: currentStep.id, stepType: currentStep.stepType, status: "completed", message: "Journey goal reached" }
    }
  }

  if (journey.maxEnrollmentDays) {
    const enrolledDays = (Date.now() - enrollment.enrolledAt.getTime()) / 86400000
    if (enrolledDays > journey.maxEnrollmentDays) {
      const completed = await prisma.journeyEnrollment.updateMany({
        where: claimedWhere(enrollmentId, orgId, claim),
        data: {
          status: "completed",
          exitReason: "max_days",
          completedAt: new Date(),
          currentStepId: null,
          nextActionAt: null,
          processingToken: null,
          processingLeaseUntil: null,
        },
      })
      if (completed.count === 1) {
        await prisma.journey.updateMany({
          where: { id: journey.id, organizationId: orgId },
          data: { activeCount: { decrement: 1 }, completedCount: { increment: 1 } },
        })
      }
      return { stepId: currentStep.id, stepType: currentStep.stepType, status: "completed", message: "Maximum enrollment age exceeded" }
    }
  }

  const config = (currentStep.config || {}) as any
  const leadId = enrollment.leadId
  const contactId = enrollment.contactId
  const invoiceId = (enrollment as any).invoiceId as string | null

  if (!leadId && !contactId && !invoiceId) {
    return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
      stepId: currentStep.id,
      stepType: currentStep.stepType,
      status: "failed",
      message: "Enrollment target not found",
    })
  }

  // Get lead/contact info for template variables
  let recipientName = ""
  let recipientEmail = ""
  let recipientPhone = ""
  let recipientWhatsApp = ""
  let companyName = ""
  let lead: any = null
  let contact: any = null

  if (leadId) {
    lead = await prisma.lead.findFirst({ where: { id: leadId, organizationId: orgId } })
    if (!lead) {
      return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
        stepId: currentStep.id,
        stepType: currentStep.stepType,
        status: "failed",
        message: "Enrollment target not found",
      })
    }
    recipientName = lead.contactName || ""
    recipientEmail = lead.email || ""
    recipientPhone = lead.phone || ""
    recipientWhatsApp = lead.phoneWhatsApp || lead.phone || ""
    companyName = lead.companyName || ""
  }
  if (contactId) {
    contact = await prisma.contact.findFirst({ where: { id: contactId, organizationId: orgId } })
    if (!contact) {
      return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
        stepId: currentStep.id,
        stepType: currentStep.stepType,
        status: "failed",
        message: "Enrollment target not found",
      })
    }
    if (!lead) {
      recipientName = contact.fullName || ""
      recipientEmail = contact.email || ""
      recipientPhone = contact.phone || ""
      recipientWhatsApp = contact.phone || ""
    }
  }

  // Invoice context (for invoice communication chains)
  let invoiceNumber = ""
  let invoiceAmount = ""
  let invoiceDueDate = ""
  let invoiceBalanceDue = ""
  let invoicePdfUrl = ""

  let invoice: any = null
  if (invoiceId) {
    invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, organizationId: orgId },
      select: {
        invoiceNumber: true,
        totalAmount: true,
        balanceDue: true,
        dueDate: true,
        currency: true,
        viewToken: true,
        recipientName: true,
        recipientEmail: true,
        status: true,
        companyId: true,
        contactId: true,
      },
    })
    if (!invoice) {
      return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
        stepId: currentStep.id,
        stepType: currentStep.stepType,
        status: "failed",
        message: "Enrollment target not found",
      })
    }

    // The customer answered on the page of the invoice — «we have paid», a day they will pay on, a question: until a person
    // acts on it or the day passes, the chain waits instead of writing over their word.
    if (CUSTOMER_LETTERS.has(currentStep.stepType) && await customerWordHolds(orgId, invoiceId)) {
      const later = new Date(Date.now() + 6 * 3_600_000)
      await prisma.journeyEnrollment.updateMany({
        where: claimedWhere(enrollmentId, orgId, claim),
        data: { nextActionAt: later, processingToken: null, processingLeaseUntil: null },
      })
      return { stepId: currentStep.id, stepType: currentStep.stepType, status: "waiting", message: "The customer answered on the invoice page", nextActionAt: later }
    }

    // An invoice relation can be structurally valid while still pointing at a
    // different tenant. Resolve relation fallbacks with explicit org filters.
    let invoiceContact = contact
    if (invoice.contactId) {
      if (contactId && invoice.contactId !== contactId) {
        return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
          stepId: currentStep.id,
          stepType: currentStep.stepType,
          status: "failed",
          message: "Enrollment target mismatch",
        })
      }
      if (!invoiceContact) {
        invoiceContact = await prisma.contact.findFirst({
          where: { id: invoice.contactId, organizationId: orgId },
        })
      }
      if (!invoiceContact) {
        return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
          stepId: currentStep.id,
          stepType: currentStep.stepType,
          status: "failed",
          message: "Enrollment target not found",
        })
      }
    }

    let invoiceCompany: any = null
    if (invoice.companyId) {
      invoiceCompany = await prisma.company.findFirst({
        where: { id: invoice.companyId, organizationId: orgId },
        select: { name: true },
      })
      if (!invoiceCompany) {
        return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
          stepId: currentStep.id,
          stepType: currentStep.stepType,
          status: "failed",
          message: "Enrollment target not found",
        })
      }
    }

    invoiceNumber     = invoice.invoiceNumber
    invoiceAmount     = `${invoice.totalAmount.toLocaleString()} ${invoice.currency}`
    invoiceBalanceDue = `${invoice.balanceDue.toLocaleString()} ${invoice.currency}`
    invoiceDueDate    = invoice.dueDate ? new Date(invoice.dueDate).toLocaleDateString() : ""
    invoicePdfUrl     = invoice.viewToken
      ? `${process.env.NEXTAUTH_URL}/portal/invoice/${invoice.viewToken}` : ""
    if (!recipientName) recipientName = invoice.recipientName || invoiceContact?.fullName || ""
    if (!recipientEmail) recipientEmail = invoice.recipientEmail || invoiceContact?.email || ""
    if (!recipientPhone) recipientPhone = invoiceContact?.phone || ""
    if (!recipientWhatsApp) recipientWhatsApp = invoiceContact?.phone || ""
    if (!companyName) companyName = invoiceCompany?.name || ""
  }

  // The card the customer refuses channels on, and the deal that started the journey, if any.
  const targetContactId: string | null = contactId ?? invoice?.contactId ?? null
  const triggerDealId = dealIdOfTriggerKey((enrollment as { triggerKey?: string | null }).triggerKey)

  // Escape HTML special characters to prevent injection
  function escHtml(s: unknown): string {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  }

  // Replace template variables (values are HTML-escaped to prevent injection)
  function replaceVars(text: string): string {
    return text
      .replace(/\{\{contact_name\}\}/g, escHtml(recipientName))
      .replace(/\{\{recipient_name\}\}/g, escHtml(recipientName))
      .replace(/\{\{company_name\}\}/g, escHtml(companyName))
      .replace(/\{\{email\}\}/g, escHtml(recipientEmail))
      .replace(/\{\{phone\}\}/g, escHtml(recipientPhone))
      .replace(/\{\{invoice_number\}\}/g, escHtml(invoiceNumber))
      .replace(/\{\{amount\}\}/g, escHtml(invoiceAmount))
      .replace(/\{\{due_date\}\}/g, escHtml(invoiceDueDate))
      .replace(/\{\{balance_due\}\}/g, escHtml(invoiceBalanceDue))
      .replace(/\{\{invoice_url\}\}/g, escHtml(invoicePdfUrl))
  }

  // The same fields for plain-text channels (SMS, WhatsApp, Telegram, a task): no HTML escaping,
  // or «R&D» would reach the customer as «R&amp;D».
  function replaceText(text: string): string {
    return text
      .replace(/\{\{contact_name\}\}/g, recipientName)
      .replace(/\{\{recipient_name\}\}/g, recipientName)
      .replace(/\{\{company_name\}\}/g, companyName)
      .replace(/\{\{email\}\}/g, recipientEmail)
      .replace(/\{\{phone\}\}/g, recipientPhone)
      .replace(/\{\{invoice_number\}\}/g, invoiceNumber)
      .replace(/\{\{amount\}\}/g, invoiceAmount)
      .replace(/\{\{due_date\}\}/g, invoiceDueDate)
      .replace(/\{\{balance_due\}\}/g, invoiceBalanceDue)
      .replace(/\{\{invoice_url\}\}/g, invoicePdfUrl)
  }

  const step = currentStep
  /** A step that did not reach the customer, and why. */
  function notReached(problem: StepProblem, message: string, detail?: string | null): StepResult {
    return {
      stepId: step.id,
      stepType: step.stepType,
      status: (FAIL_PROBLEMS as readonly string[]).includes(problem) ? "failed" : "skipped",
      message: detail ? `${message}: ${detail}` : message,
      problem,
      ...(detail ? { detail } : {}),
    }
  }

  /** The customer turned this channel off on the card. */
  async function refusedOnCard(channel: "sms" | "whatsapp" | "telegram"): Promise<boolean> {
    if (!targetContactId) return false
    const refusal = await prisma.channelPreference.findFirst({
      where: { organizationId: orgId, contactId: targetContactId, channel, isOptedIn: false },
      select: { id: true },
    })
    return Boolean(refusal)
  }

  let result: StepResult

  try {
    switch (currentStep.stepType) {
      case "send_email": {
        if (!recipientEmail) {
          result = notReached("no_email", `No email for ${recipientName || "lead"}`)
          break
        }
        const subject = replaceVars(config.subject || "Без темы")
        const body = replaceVars(config.body || "")
        const guard = await guardExternalSideEffect(enrollment, orgId, claim, currentStep.id, "send_email")
        if (guard) return guard
        let html = `<div style="font-family: Arial, sans-serif; line-height: 1.6;">${body.replace(/\n/g, "<br>")}</div>`
        let headers: Record<string, string> | undefined
        // A marketing journey's letter carries the same «Отписаться» link and one-click headers as a
        // campaign (src/lib/campaigns/email-message.ts); an invoice reminder is about the customer's own
        // bill and does not.
        if (journey.triggerType !== "invoice_chain") {
          const organization = await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } })
          const withUnsubscribe = applyUnsubscribeToEmail({
            organizationId: orgId,
            email: recipientEmail,
            html,
            headers: {},
            label: UNSUBSCRIBE_LABEL[organizationLocale((organization as { settings?: unknown } | null)?.settings)],
          })
          html = withUnsubscribe.html
          headers = withUnsubscribe.headers
        }
        const sent = await sendEmail({
          to: recipientEmail,
          subject,
          html,
          ...(headers ? { headers } : {}),
          organizationId: orgId,
          ...(targetContactId ? { contactId: targetContactId } : {}),
          ...(leadId ? { leadId } : {}),
        }) as { success?: boolean; error?: string } | undefined
        if (sent?.success) {
          result = { stepId: currentStep.id, stepType: "send_email", status: "completed", message: `Email sent to ${recipientEmail}: "${subject}"` }
        } else if (sent?.error === "Recipient unsubscribed") {
          result = notReached("refused", `Email not sent: ${recipientEmail} unsubscribed`)
        } else if (sent?.error === "SMTP not configured") {
          result = notReached("no_channel", "Email not sent: no mail is connected")
        } else {
          result = notReached("send_failed", "Email error", sent?.error || "unknown")
        }
        break
      }

      case "sms": {
        const message = replaceText(config.message || "")
        if (!recipientPhone) {
          result = notReached("no_phone", `SMS skipped (no phone): "${message.slice(0, 50)}..."`)
          break
        }
        if (!message.trim()) {
          result = notReached("nothing_to_send", "SMS skipped (empty text)")
          break
        }
        // STOP to an SMS of this organization (the inbound SMS webhook writes it) and «no SMS» on the card.
        const stopped = await prisma.surveyUnsubscribe.findMany({
          where: { organizationId: orgId, surveyId: null, phone: { not: null } },
          select: { phone: true },
        })
        const ownKey = phoneKey(recipientPhone)
        if ((ownKey && stopped.some((row: { phone: string | null }) => phoneKey(row.phone) === ownKey)) || await refusedOnCard("sms")) {
          result = notReached("refused", `SMS skipped: ${recipientPhone} refused SMS`)
          break
        }
        const guard = await guardExternalSideEffect(enrollment, orgId, claim, currentStep.id, "sms")
        if (guard) return guard
        const smsResult = await sendSms({ to: recipientPhone, message, organizationId: orgId })
        if (smsResult.success) {
          result = { stepId: currentStep.id, stepType: "sms", status: "completed", message: `SMS sent to ${recipientPhone}${smsResult.messageId ? ` (id ${smsResult.messageId})` : ""}` }
        } else if (/not configured/i.test(smsResult.error || "")) {
          result = notReached("no_channel", "SMS error", smsResult.error)
        } else {
          result = notReached("send_failed", "SMS error", smsResult.error || "unknown")
        }
        break
      }

      case "send_telegram": {
        // To the customer's own chat with the company's bot — the one they wrote from. Until
        // 2026-12-06 this step sent the customer's message to the company's own notification chat
        // (ChannelConfig.settings.chatId), never to the customer.
        const message = replaceText(config.message || "")
        if (!message.trim()) {
          result = notReached("nothing_to_send", "Telegram skipped (empty text)")
          break
        }
        if (await refusedOnCard("telegram")) {
          result = notReached("refused", "Telegram skipped: the customer refused Telegram")
          break
        }
        const owners = [
          ...(targetContactId ? [{ contactId: targetContactId }] : []),
          ...(leadId ? [{ leadId }] : []),
        ]
        const recent = owners.length === 0 ? [] : await prisma.channelMessage.findMany({
          where: { organizationId: orgId, channelType: "telegram", OR: owners },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { channelConfigId: true, metadata: true },
        })
        let chat: { chatId: string; channelConfigId: string | null } | null = null
        for (const row of recent as Array<{ channelConfigId: string | null; metadata: unknown }>) {
          const raw = row.metadata && typeof row.metadata === "object" ? (row.metadata as { chatId?: unknown }).chatId : null
          const chatId = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : ""
          if (/^-?\d+$/.test(chatId)) { chat = { chatId, channelConfigId: row.channelConfigId }; break }
        }
        if (!chat) {
          result = notReached("no_chat", "Telegram skipped: the customer has never written to the company's bot")
          break
        }
        const guard = await guardExternalSideEffect(enrollment, orgId, claim, currentStep.id, "send_telegram")
        if (guard) return guard
        const { sendTelegramText } = await import("@/lib/telegram")
        const sent = await sendTelegramText({
          organizationId: orgId,
          to: chat.chatId,
          body: message,
          channelConfigId: chat.channelConfigId,
          preferExplicitTo: true,
        })
        if (sent.success) {
          result = { stepId: currentStep.id, stepType: "send_telegram", status: "completed", message: `Telegram sent to chat ${chat.chatId}` }
        } else if (sent.error === "Telegram бот не настроен") {
          result = notReached("no_channel", "Telegram error: no bot is connected")
        } else {
          result = notReached("send_failed", "Telegram error", sent.error)
        }
        break
      }

      case "send_whatsapp": {
        // The step's own text goes as a plain message while the customer is inside WhatsApp's
        // 24-hour window; outside it only an approved template may go — the step's, or the number's
        // default (ChannelConfig.settings.whatsappJourneyDefaultTemplate). Until 2026-12-06 the text
        // typed into the step was never sent at all: only a template was.
        const phone = recipientWhatsApp || recipientPhone
        if (!phone) {
          result = notReached("no_phone", "WhatsApp skipped (no phone)")
          break
        }
        const { normalizeCampaignPhone, recipientIsSuppressed } = await import("@/lib/campaigns/whatsapp-dispatch")
        const normalized = normalizeCampaignPhone(phone)
        if (!normalized) {
          result = notReached("no_phone", `WhatsApp skipped (not a phone number: ${phone})`)
          break
        }
        if (await recipientIsSuppressed(orgId, normalized, targetContactId)) {
          result = notReached("refused", "WhatsApp skipped: the customer refused WhatsApp")
          break
        }
        const selection = await selectWhatsAppAutomationChannel(orgId, phone,
          typeof config.channelConfigId === "string" ? config.channelConfigId : undefined)
        if (!selection.id) {
          result = notReached("no_channel", "WhatsApp skipped: choose an active business number")
          break
        }
        const waChannel = await prisma.channelConfig.findFirst({
          where: { id: selection.id, organizationId: orgId, channelType: "whatsapp", isActive: true },
        })
        const waSettings = waChannel?.settings as Record<string, unknown> | null
        const configTemplate = typeof config.templateName === "string" ? config.templateName : undefined
        const settingsTemplate = typeof waSettings?.whatsappJourneyDefaultTemplate === "string" ? waSettings.whatsappJourneyDefaultTemplate : undefined
        const templateName = configTemplate || settingsTemplate
        const stepLanguage = typeof config.languageCode === "string" ? config.languageCode : undefined
        const defaultLanguage = typeof waSettings?.whatsappJourneyDefaultTemplateLanguage === "string" ? waSettings.whatsappJourneyDefaultTemplateLanguage : undefined
        const languageCode = stepLanguage || (!configTemplate ? defaultLanguage : undefined)
        const text = replaceText(typeof config.message === "string" ? config.message : "")
        if (!text.trim() && !templateName) {
          result = notReached("nothing_to_send", "WhatsApp skipped (no text and no template configured; set step.config.templateName or ChannelConfig.settings.whatsappJourneyDefaultTemplate)")
          break
        }
        const guard = await guardExternalSideEffect(enrollment, orgId, claim, currentStep.id, "send_whatsapp")
        if (guard) return guard
        const whatsapp = await import("@/lib/whatsapp")
        let outcome: StepResult | null = null
        if (text.trim()) {
          const textResult = await whatsapp.sendWhatsAppText({
            to: phone,
            body: text,
            organizationId: orgId,
            ...(targetContactId ? { contactId: targetContactId } : {}),
            ...(leadId ? { leadId } : {}),
            channelConfigId: selection.id,
          })
          if (textResult.success) {
            outcome = { stepId: currentStep.id, stepType: "send_whatsapp", status: "completed", message: `WhatsApp sent to ${phone}: ${textResult.messageId}` }
          } else if (textResult.error !== "outside_window_no_template") {
            outcome = notReached("send_failed", "WhatsApp error", textResult.error)
          } else if (!templateName) {
            outcome = notReached("outside_window", "WhatsApp skipped: the customer has not written in 24 hours and the step has no template")
          }
        }
        if (!outcome) {
          try {
            const waRes = await whatsapp.sendWhatsAppTemplate({
              to: phone,
              templateName: templateName!,
              languageCode: languageCode || undefined,
              variables: {
                "1": recipientName || phone,
                "2": invoiceNumber || "-",
                "3": invoiceAmount || "-",
                "4": invoiceBalanceDue || "-",
                "5": invoiceDueDate || "-",
                customer_name: recipientName || phone,
                invoice_number: invoiceNumber || "-",
                amount: invoiceAmount || "-",
                balance_due: invoiceBalanceDue || "-",
                due_date: invoiceDueDate || "-",
              },
              organizationId: orgId,
              channelConfigId: selection.id,
            })
            outcome = waRes.success
              ? { stepId: currentStep.id, stepType: "send_whatsapp", status: "completed", message: `WhatsApp sent to ${phone}: ${waRes.messageId}` }
              : notReached("send_failed", "WhatsApp error", waRes.error)
          } catch (waErr: any) {
            outcome = notReached("send_failed", "WhatsApp error", waErr?.message)
          }
        }
        result = outcome
        break
      }

      case "wait": {
        const nextActionAt = new Date(Date.now() + waitMilliseconds(config))
        const nextStep = nextJourneyStep(journey.steps, currentStep)
        if (!nextStep) {
          // A wait at the end holds nothing: the participant is done. Until 2026-12-06 it put them back
          // on the same wait, and they waited again, forever.
          await prisma.journeyStep.update({ where: { id: currentStep.id }, data: { statsCompleted: { increment: 1 } } })
          return completeEnrollment(enrollment, orgId, claim, {
            stepId: currentStep.id, stepType: "wait", status: "completed", message: "Wait at the end → Journey completed!",
          })
        }
        const released = await prisma.journeyEnrollment.updateMany({
          where: claimedWhere(enrollmentId, orgId, claim),
          data: {
            currentStepId: nextStep.id,
            nextActionAt,
            processingToken: null,
            processingLeaseUntil: null,
          },
        })
        if (released.count !== 1) {
          return {
            stepId: currentStep.id,
            stepType: "wait",
            status: "skipped",
            message: "Enrollment claim was released or superseded",
          }
        }

        // Mark step completed only after the claimed state transition wins.
        await prisma.journeyStep.update({
          where: { id: currentStep.id },
          data: { statsCompleted: { increment: 1 } },
        })
        // Move to next step (but don't execute yet — it becomes due at nextActionAt).
        await prisma.journeyStep.update({
          where: { id: nextStep.id },
          data: { statsEntered: { increment: 1 } },
        })

        return {
          stepId: currentStep.id,
          stepType: "wait",
          status: "waiting",
          message: `Waiting ${config.days || 1} ${config.unit || "days"} until ${nextActionAt.toISOString()}`,
          nextActionAt,
        }
      }

      case "condition": {
        const field = config.field || ""
        const operator = config.operator || "equals"
        const value = config.value || ""
        const onFalse = config.onFalse || "continue" // continue | skip_next | skip_2 | stop | restart
        const onTrue = config.onTrue || "continue"
        let fieldValue = ""

        // Get field value — check invoice first, then lead/contact
        if (field.startsWith("invoice_") || field === "balance_due") {
          if (invoice) {
            // «Не оплачен» is kept as «sent»: a day later the same unpaid invoice is «overdue», and the chain that was to
            // remind of it stopped there. Every status with money still owed answers it.
            if (field === "invoice_status") fieldValue = value === "sent" && ["viewed", "overdue", "partially_paid"].includes(invoice.status) ? "sent" : invoice.status || ""
            else if (field === "balance_due") fieldValue = String(invoice.balanceDue || 0)
          }
        } else if (leadId) {
          if (lead) fieldValue = String((lead as any)[field] || "")
        } else if (contactId) {
          if (contact) fieldValue = String((contact as any)[field] || "")
        }

        let match = false
        switch (operator) {
          case "equals": match = fieldValue.toLowerCase() === value.toLowerCase(); break
          case "not_equals": match = fieldValue.toLowerCase() !== value.toLowerCase(); break
          case "contains": match = fieldValue.toLowerCase().includes(value.toLowerCase()); break
          case "not_empty": match = fieldValue.length > 0; break
        }
        const said = `${field} ${operator} ${value || ""} (value: "${fieldValue}")`
        const action = match ? onTrue : onFalse

        if (action === "stop") {
          await prisma.journeyStep.update({ where: { id: currentStep.id }, data: { statsCompleted: { increment: 1 } } })
          return completeEnrollment(enrollment, orgId, claim, {
            stepId: currentStep.id, stepType: "condition", status: "completed",
            message: `Condition ${match ? "TRUE" : "FALSE"} → Journey stopped. ${said}`,
            branch: match ? "yes" : "no",
          }, "condition_exit")
        }

        if (action === "restart") {
          const firstStep = [...journey.steps].sort((a: any, b: any) => a.stepOrder - b.stepOrder)[0]
          if (firstStep) {
            await prisma.journeyStep.update({ where: { id: currentStep.id }, data: { statsCompleted: { increment: 1 } } })
            await prisma.journeyEnrollment.updateMany({
              where: claimedWhere(enrollmentId, orgId, claim),
              data: {
                currentStepId: firstStep.id,
                nextActionAt: new Date(),
                processingToken: null,
                processingLeaseUntil: null,
              },
            })
            await prisma.journeyStep.update({ where: { id: firstStep.id }, data: { statsEntered: { increment: 1 } } })
            return {
              stepId: currentStep.id, stepType: "condition", status: "completed",
              message: `Condition ${match ? "TRUE" : "FALSE"} → Restarting from step 1. ${said}`,
              branch: match ? "yes" : "no",
            }
          }
        }

        const skipCount = !match && onFalse === "skip_2" ? 2 : !match && onFalse === "skip_next" ? 1 : 0
        if (skipCount > 0) {
          let target: any = currentStep
          for (let skipped = 0; target && skipped <= skipCount; skipped++) target = nextJourneyStep(journey.steps, target)
          await prisma.journeyStep.update({ where: { id: currentStep.id }, data: { statsCompleted: { increment: 1 } } })
          if (!target) {
            return completeEnrollment(enrollment, orgId, claim, {
              stepId: currentStep.id, stepType: "condition", status: "completed",
              message: `Condition FALSE → Skipped past end → Journey completed. ${said}`,
              branch: "no",
            })
          }
          await prisma.journeyEnrollment.updateMany({
            where: claimedWhere(enrollmentId, orgId, claim),
            data: {
              currentStepId: target.id,
              nextActionAt: new Date(),
              processingToken: null,
              processingLeaseUntil: null,
            },
          })
          await prisma.journeyStep.update({ where: { id: target.id }, data: { statsEntered: { increment: 1 } } })
          return {
            stepId: currentStep.id, stepType: "condition", status: "completed",
            message: `Condition FALSE → Skipped ${skipCount} step(s). ${said}`,
            branch: "no",
          }
        }

        result = {
          stepId: currentStep.id,
          stepType: "condition",
          status: "completed",
          message: match ? `Condition TRUE: ${said}` : `Condition FALSE (continue): ${said}`,
          branch: match ? "yes" : "no",
        }
        break
      }

      case "create_task": {
        // Given to a person: the one the step names, or the one responsible for this customer — the
        // deal's owner when a deal's stage started the journey, the lead's, the company's manager —
        // and when there is none, whoever made the journey. Until 2026-12-06 the task was given to
        // nobody and tied to nothing, so it sat in a list nobody looked at.
        const named = typeof config.assignee === "string" && config.assignee && config.assignee !== TASK_ASSIGNEE_OWNER
          ? config.assignee : null
        const candidates: Array<string | null | undefined> = [named]
        let dealOwner: string | null = null
        if (triggerDealId) {
          const deal = await prisma.deal.findFirst({ where: { id: triggerDealId, organizationId: orgId }, select: { assignedTo: true } })
          dealOwner = deal?.assignedTo ?? null
        }
        candidates.push(dealOwner, lead?.assignedTo)
        const companyId = contact?.companyId ?? invoice?.companyId ?? null
        if (companyId) {
          const company = await prisma.company.findFirst({ where: { id: companyId, organizationId: orgId }, select: { managerId: true } })
          candidates.push(company?.managerId)
        }
        candidates.push(journey.createdBy)
        let assignee: { id: string; preferredLanguage: string | null } | null = null
        for (const id of candidates) {
          if (!id) continue
          assignee = await prisma.user.findFirst({
            where: { id, organizationId: orgId, isActive: true, role: { not: "reviewer" } },
            select: { id: true, preferredLanguage: true },
          })
          if (assignee) break
        }

        const title = (replaceText(config.title || "").trim() || `${journey.name}${recipientName ? `: ${recipientName}` : ""}`).slice(0, 500)
        const related = triggerDealId
          ? { relatedType: "deal", relatedId: triggerDealId }
          : leadId
            ? { relatedType: "lead", relatedId: leadId }
            : targetContactId
              ? { relatedType: "contact", relatedId: targetContactId }
              : {}
        const task = await prisma.task.create({
          data: {
            organizationId: orgId,
            title,
            description: replaceText(config.description || ""),
            status: "pending",
            priority: config.priority || "medium",
            assignedTo: assignee?.id ?? null,
            dueDate: new Date(Date.now() + taskDueDays(config) * 86_400_000),
            ...related,
          },
        })
        if (assignee) {
          const { createNotification } = await import("@/lib/notifications")
          const { taskNotificationLocale, taskNotificationText } = await import("@/lib/tasks/task-notification-text")
          const text = taskNotificationText("assigned", taskNotificationLocale(assignee.preferredLanguage, null), task)
          await createNotification({
            organizationId: orgId,
            userId: assignee.id,
            type: "info",
            title: text.title,
            message: text.message,
            entityType: "task",
            entityId: task.id,
            push: true,
            kind: "task.created",
            email: true,
          }).catch((error: unknown) => console.error("[Journey task notify]", error))
        }
        result = { stepId: currentStep.id, stepType: "create_task", status: "completed", message: `Task created for ${assignee?.id ?? "nobody"}: "${title}"` }
        break
      }

      case "update_field": {
        const field = config.field || ""
        const newValue = config.value || ""
        const entityType = leadId ? "lead" : contactId ? "contact" : ""
        const allowedFields = entityType ? SAFE_UPDATE_FIELDS[entityType] : undefined
        if (!allowedFields || !allowedFields.has(field)) {
          console.error(`[Journey] Blocked update of restricted field: ${entityType || "unknown"}.${field}`)
          result = notReached("not_supported", `Blocked restricted field: ${field}`)
          break
        }
        if (leadId && field) {
          const updated = await prisma.lead.updateMany({
            where: { id: leadId, organizationId: orgId },
            data: { [field]: newValue },
          })
          if (updated.count !== 1) throw new Error("Enrollment target changed during processing")
        } else if (contactId && field) {
          const updated = await prisma.contact.updateMany({
            where: { id: contactId, organizationId: orgId },
            data: { [field]: newValue },
          })
          if (updated.count !== 1) throw new Error("Enrollment target changed during processing")
        }
        result = { stepId: currentStep.id, stepType: "update_field", status: "completed", message: `Field "${field}" updated to "${newValue}"` }
        break
      }

      case "ab_split": {
        // A/B split: random routing by percentages
        const paths = (currentStep as any).splitPaths as { percentage: number; nextStepId: string }[] | null
        if (!paths || paths.length === 0) {
          result = notReached("not_supported", "No split paths configured")
          break
        }
        const rand = Math.random() * 100
        let cumulative = 0
        let selectedPath = paths[paths.length - 1]
        for (const path of paths) {
          cumulative += path.percentage
          if (rand <= cumulative) { selectedPath = path; break }
        }
        // Navigate directly to the selected path step
        if (selectedPath.nextStepId) {
          const targetStep = journey.steps.find((s: any) => s.id === selectedPath.nextStepId && s.id !== currentStep.id)
          if (targetStep) {
            await prisma.journeyStep.update({ where: { id: currentStep.id }, data: { statsCompleted: { increment: 1 } } })
            const advanced = await prisma.journeyEnrollment.updateMany({
              where: claimedWhere(enrollmentId, orgId, claim),
              data: { currentStepId: targetStep.id, nextActionAt: new Date() },
            })
            if (advanced.count !== 1) {
              return {
                stepId: currentStep.id,
                stepType: "ab_split",
                status: "skipped",
                message: "Enrollment claim was released or superseded",
              }
            }
            await prisma.journeyStep.update({ where: { id: targetStep.id }, data: { statsEntered: { increment: 1 } } })
            return await processClaimedEnrollmentStep(enrollmentId, orgId, claim, immediateSteps + 1)
          }
        }
        result = { stepId: currentStep.id, stepType: "ab_split", status: "completed", message: `A/B split: routed to path` }
        break
      }

      case "goal_check": {
        // Check goal condition — if met, complete enrollment
        const goalField = config.field || ""
        const goalValue = config.value || ""
        let goalMet = false

        if (leadId) {
          if (lead) goalMet = String((lead as any)[goalField] || "") === goalValue
        } else if (contactId) {
          if (contact) goalMet = String((contact as any)[goalField] || "") === goalValue
        }

        if (goalMet) {
          const completed = await prisma.journeyEnrollment.updateMany({
            where: claimedWhere(enrollmentId, orgId, claim),
            data: {
              status: "completed",
              exitReason: "goal_reached",
              goalReachedAt: new Date(),
              completedAt: new Date(),
              currentStepId: null,
              nextActionAt: null,
              processingToken: null,
              processingLeaseUntil: null,
            },
          })
          if (completed.count === 1) {
            await prisma.journey.updateMany({
              where: { id: enrollment.journeyId, organizationId: orgId },
              data: { conversionCount: { increment: 1 }, activeCount: { decrement: 1 } },
            })
          }
          return { stepId: currentStep.id, stepType: "goal_check", status: "completed", message: `Goal reached: ${goalField} = ${goalValue}` }
        }
        result = { stepId: currentStep.id, stepType: "goal_check", status: "completed", message: `Goal not met: ${goalField} ≠ ${goalValue}`, branch: "no" }
        break
      }

      case "webhook": {
        // Outbound POST with DNS/IP validation, pinned lookup, bounded redirects,
        // and a second validation at every redirect hop.
        const url = config.url || ""
        if (!url) {
          result = notReached("nothing_to_send", "No webhook URL configured")
          break
        }
        const guard = await guardExternalSideEffect(enrollment, orgId, claim, currentStep.id, "webhook")
        if (guard) return guard
        try {
          await requestOutboundWebhook(String(url), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              enrollmentId, journeyId: enrollment.journeyId,
              contactId, leadId, stepId: currentStep.id,
              recipientName, recipientEmail,
            }),
            timeoutMs: 10_000,
            maxRedirects: 3,
          })
          result = { stepId: currentStep.id, stepType: "webhook", status: "completed", message: `Webhook sent to ${url}` }
        } catch (webhookErr: any) {
          result = notReached("send_failed", "Webhook error", webhookErr?.message)
        }
        break
      }

      default:
        result = notReached("not_supported", `Unknown step type: ${currentStep.stepType}`)
    }

    // The step counts as passed only when it did what it says; what did not reach the customer is
    // counted as such and named on the participant.
    await prisma.journeyStep.update({
      where: { id: currentStep.id },
      data: result.status === "failed"
        ? { statsFailed: { increment: 1 } }
        : result.status === "skipped"
          ? { statsSkipped: { increment: 1 } }
          : { statsCompleted: { increment: 1 } },
    })
    if (result.problem) {
      await prisma.journeyEnrollment.updateMany({
        where: claimedWhere(enrollmentId, orgId, claim),
        data: { lastError: stepProblemText(result.problem, result.detail) },
      })
    }

    // A step that did not reach the customer does not stop the journey: the next one may (an SMS
    // after an email nobody could get). The participant keeps the reason.
    const nextStep = nextJourneyStep(journey.steps, currentStep, result.branch)

    if (nextStep) {
      const advanced = await prisma.journeyEnrollment.updateMany({
        where: claimedWhere(enrollmentId, orgId, claim),
        data: { currentStepId: nextStep.id, nextActionAt: new Date() },
      })
      if (advanced.count !== 1) {
        return {
          stepId: currentStep.id,
          stepType: currentStep.stepType,
          status: "skipped",
          message: "Enrollment claim was released or superseded",
        }
      }
      await prisma.journeyStep.update({
        where: { id: nextStep.id },
        data: { statsEntered: { increment: 1 } },
      })

      // Process next step immediately (unless it's a wait)
      return processClaimedEnrollmentStep(enrollmentId, orgId, claim, immediateSteps + 1)
    }
    result.message += " → Journey completed!"
    return completeEnrollment(enrollment, orgId, claim, result)
  } catch (err: any) {
    console.error(`[Journey Step Error] Step ${currentStep.id}: ${err.message}`)
    if (err?.message === "Enrollment target changed during processing") {
      return failClaimedEnrollment(enrollment, orgId, claim, "invalid_target", {
        stepId: currentStep.id,
        stepType: currentStep.stepType,
        status: "failed",
        message: err.message,
      })
    }
    // A broken step ends the participant's journey with the reason on it, instead of keeping the
    // claim until the lease runs out and breaking again every five minutes.
    await prisma.journeyStep.update({ where: { id: currentStep.id }, data: { statsFailed: { increment: 1 } } }).catch(() => {})
    return failClaimedEnrollment(enrollment, orgId, claim, "step_error", {
      stepId: currentStep.id,
      stepType: currentStep.stepType,
      status: "failed",
      message: err?.message || "Step error",
      problem: "step_error",
    }, stepProblemText("step_error", err?.message))
  }
}
