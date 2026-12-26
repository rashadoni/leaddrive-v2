import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { inDemoSalesOrganization } from "@/lib/demo-center/sales-org"
import { createLeadCommand } from "@/lib/crm-commands/lead/create-lead"
import { isPlausibleLeadPhone } from "@/lib/inbox/customer-phone"
import type { CrmCommandActorContext } from "@/lib/crm-commands/actor-context"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { trialPlanAskedNotice } from "@/lib/notifications/crm-notice-text"
import type { TrialWant } from "./trial"

/**
 * How LeadDrive hears of a trial: the registration becomes a lead in LeadDrive's own CRM — the same
 * door a demo request uses (demo-center/sales-org), so the new-lead notice, its push and the staff
 * bot carry it to whoever sells. A trial company asking for a plan is a note on that lead and a
 * notice to the sales organisation's administrators.
 *
 * Nothing here may cost the person their CRM: every caller treats a failure as «the owner was not told».
 */

export const TRIAL_LEAD_SOURCE = "trial"

const WANT_WORDS: Record<TrialWant, string> = {
  sales: "satış", chat: "yazışmalar", docs: "müqavilələr", fin: "maliyyə", hr: "kadr uçotu", meet: "görüşlər", tasks: "tapşırıqlar",
}

export async function tellOwnerOfTrial(input: {
  signupId: string
  organizationId: string
  companyName: string
  personName: string
  phone: string
  email: string
  wants: readonly TrialWant[]
}): Promise<void> {
  const chosen = input.wants.map((want) => WANT_WORDS[want]).join(", ")
  // The lead's own rule knows Azerbaijani mobile numbers; a number WhatsApp has just confirmed may be
  // a landline or a foreign one it refuses. The owner hears either way: the number is in the note.
  const phone = isPlausibleLeadPhone(input.phone) ? input.phone : undefined
  const entered = await inDemoSalesOrganization(async (organizationId) => {
    const actor: CrmCommandActorContext = {
      organizationId,
      userId: null,
      role: "admin",
      // The same door a demo request's lead comes through: a public form of LeadDrive's own.
      source: "demo",
      requestId: `trial-signup:${input.signupId}`,
    }
    const created = await createLeadCommand(actor, {
      contactName: input.personName,
      companyName: input.companyName,
      email: input.email,
      ...(phone ? { phone } : {}),
      source: TRIAL_LEAD_SOURCE,
      sourceDetail: "trial:self-signup",
      interest: chosen.slice(0, 2000),
      notes: `Özü qeydiyyatdan keçdi — 14 günlük sınaq. WhatsApp: ${input.phone}. Seçdi: ${chosen}.`,
    })
    return created.entity.id as string
  })
  if (!entered) return
  await runWithRlsBypass(() => prisma.trialSignup.updateMany({ where: { id: input.signupId }, data: { ownerLeadId: entered.value } }))
}

/** A trial company asked for a plan: a note on its lead and a notice to the sales organisation's administrators. */
export async function tellOwnerOfPlanAsk(input: { organizationId: string; companyName: string; plan: string; askedBy: string }): Promise<void> {
  const signup = await runWithRlsBypass(() => prisma.trialSignup.findFirst({
    where: { madeOrganizationId: input.organizationId },
    select: { ownerLeadId: true },
  }))
  await inDemoSalesOrganization(async (organizationId) => {
    const leadId = signup?.ownerLeadId
      ? (await prisma.lead.findFirst({ where: { id: signup.ownerLeadId, organizationId }, select: { id: true } }))?.id ?? null
      : null
    if (leadId) {
      await prisma.activity.create({
        data: {
          organizationId,
          type: "note",
          subject: `Sınaq: tarif istəyir — ${input.plan}`,
          description: `${input.companyName}: ${input.askedBy} «${input.plan}» tarifini istədi.`,
          relatedType: "lead",
          relatedId: leadId,
          completedAt: new Date(),
        },
      })
    }
    const admins: Array<{ id: string }> = await prisma.user.findMany({
      where: { organizationId, isActive: true, role: { in: ["admin", "superadmin"] } },
      select: { id: true },
    })
    await notifyPeopleInLanguage({
      organizationId,
      userIds: admins.map((admin) => admin.id),
      type: "info",
      entityType: "lead",
      ...(leadId ? { entityId: leadId } : {}),
      push: true,
      text: trialPlanAskedNotice({ company: input.companyName, plan: input.plan }),
    })
  })
}
