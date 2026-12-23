import { prisma } from "@/lib/prisma"
import { applyLeadAssignmentRules } from "@/lib/lead-assignment"
import { scoreLeadNow } from "@/lib/ai/lead-scoring"
import { autoEnrollLeadIntoSequences } from "@/lib/sequences-auto-enroll"

/**
 * Who, in the CRM, signed up for an event.
 *
 * The person is looked for by e-mail among the contacts, then among the leads; somebody nobody knows
 * becomes a lead with the source «event» and the event's name, the way a website form makes one. Until
 * 2026-12-23 a registration stayed on the event's page alone, and the salespeople never heard of it.
 */

export type Registrant = { name: string; email: string; phone?: string | null; company?: string | null }
export type RegistrantLink = { contactId: string | null; companyId: string | null; leadId: string | null }

export async function findRegistrant(orgId: string, email: string): Promise<RegistrantLink> {
  const contact = await prisma.contact.findFirst({
    where: { organizationId: orgId, email: { equals: email, mode: "insensitive" } },
    orderBy: { createdAt: "asc" },
    select: { id: true, companyId: true },
  })
  if (contact) return { contactId: contact.id, companyId: contact.companyId, leadId: null }
  const lead = await prisma.lead.findFirst({
    where: { organizationId: orgId, email: { equals: email, mode: "insensitive" } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  })
  return { contactId: null, companyId: null, leadId: lead?.id ?? null }
}

/**
 * Makes the lead of a registrant nobody knows and puts it on their row of the guest list. The seat is
 * already theirs: whatever fails here is logged and the registration stands.
 */
export async function leadFromRegistrant(orgId: string, participantId: string, eventName: string, person: Registrant): Promise<string | null> {
  try {
    const lead = await prisma.lead.create({
      data: {
        organizationId: orgId,
        contactName: person.name,
        email: person.email,
        phone: person.phone || null,
        companyName: person.company || null,
        source: "event",
        sourceDetail: eventName,
        status: "new",
        priority: "medium",
      },
    })
    await prisma.eventParticipant.updateMany({ where: { id: participantId }, data: { leadId: lead.id } })
    await applyLeadAssignmentRules(orgId, lead)
    await autoEnrollLeadIntoSequences({ organizationId: orgId, userId: null, leadId: lead.id, source: lead.source })
    await scoreLeadNow(orgId, lead.id)
    return lead.id
  } catch (error) {
    console.error("[events] the registrant did not become a lead:", error instanceof Error ? error.message : "unknown")
    return null
  }
}
