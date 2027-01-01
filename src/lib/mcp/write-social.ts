import { workingAs } from "@/lib/role-ids"
import { prisma } from "@/lib/prisma"
import { hasModule } from "@/lib/modules"
import { checkPermission, type Module } from "@/lib/permissions"
import { findDuplicateCandidates } from "@/lib/crm-commands/lead/create-lead"
import { extractPhoneNumber } from "@/lib/inbox/customer-phone"
import { effectiveMonitoringPlatform } from "@/lib/social/effective-platform"
import { z } from "zod"
import type { McpPerson } from "./person"
import { Refused, assigneeOf, changesOf, defineTool, line, lines, pickNamed, sendAsPerson, text, type Made } from "./write-kit"

/** What is decided about a finding, and what is made of it. An answer in public is never written from here. */

const mayDecide = (person: McpPerson) => hasModule(person.org, "social") && checkPermission(person.role, "social", "write")
/** As on the screen: whoever decides about findings and may write the record itself. */
const mayMake = (permission: Module, section: "crm" | "sales" | "support") => (person: McpPerson) =>
  mayDecide(person) && hasModule(person.org, section) && checkPermission(person.role, permission, "write")

const id = line(64)
const ID = text("The finding's id, from social/findings or social/mentions")
const WORDS: Record<string, string> = { MOVED: "Something was already made of this finding, or somebody decided about it.", phone_required: "Ask the person for the phone number: a lead from a finding needs one." }

type Mention = {
  id: string; platform: string; url: string | null; canonicalUrl: string | null; parentPostUrl: string | null; text: string; authorName: string | null; authorHandle: string | null
  sentiment: string | null; status: string; leadId: string | null; taskId: string | null; ticketId: string | null
}
async function mentionOf(person: McpPerson, wanted: string): Promise<Mention> {
  const row: (Mention & { legalCases: unknown[] }) | null = await prisma.socialMention.findFirst({
    where: { organizationId: person.orgId, id: wanted, purgedAt: null },
    select: {
      id: true, platform: true, url: true, canonicalUrl: true, parentPostUrl: true, text: true, authorName: true, authorHandle: true, sentiment: true, status: true, leadId: true, taskId: true, ticketId: true,
      legalCases: { where: { status: { in: ["open", "included"] } }, select: { id: true }, take: 1 },
    },
  })
  if (!row) throw new Refused("RECORD_NOT_FOUND")
  const { legalCases, ...mention } = row
  // Whoever may not see the legal desk is told no more than the screen tells them: somebody has it.
  if (legalCases.length) throw new Refused("Somebody is already working on this finding.")
  return mention
}
const shownOf = (row: Mention) => ({
  finding: row.text.length > 300 ? `${row.text.slice(0, 299)}…` : row.text, "written by": row.authorName ?? row.authorHandle ?? "unknown", where: effectiveMonitoringPlatform(row),
})
const versionOf = (row: Mention) => JSON.stringify([row.text, row.status, row.sentiment, row.leadId, row.taskId, row.ticketId])
const urgency = (row: Mention) => row.sentiment === "negative" ? "high" : "medium"

const DECISIONS = { seen: "looked at", replied: "answered by us", not_ours: "not about us", undo: "to be decided again" } as const
const STATE: Record<string, string> = { new: "to be decided", reviewed: "looked at", replied: "answered by us", ignored: "not about us" }
const TONES = ["positive", "neutral", "negative"] as const

const updateFinding = defineTool({
  title: "Decide about a finding", needs: { permission: "social", section: "social" }, offered: mayDecide,
  description: "Say what is decided about something written about the company — looked at, answered, not about us, or take the decision back — or correct its tone. Nothing is published.",
  input: z.strictObject({ id, decision: z.enum(["seen", "replied", "not_ours", "undo"]).optional(), tone: z.enum(TONES).optional() })
    .refine((input) => Boolean(input.decision) !== Boolean(input.tone), "Name either decision or tone"),
  properties: {
    id: ID, decision: { type: "string", enum: Object.keys(DECISIONS), description: "replied only notes that somebody has answered there: it sends nothing" }, tone: { type: "string", enum: [...TONES] },
  },
  required: ["id"],
  prepare: async (person, input) => {
    const row = await mentionOf(person, input.id)
    const given = Boolean(row.leadId || row.taskId || row.ticketId)
    if (input.decision && (given || (input.decision === "undo") === (row.status === "new"))) {
      throw new Refused(given ? WORDS.MOVED : input.decision === "undo" ? "Nothing is decided about it yet." : "It is already decided about: take that back first with undo.")
    }
    const shown = changesOf({ decision: [STATE[row.status] ?? row.status, input.decision && DECISIONS[input.decision]], tone: [row.sentiment, input.tone] })
    const body = input.decision ? { action: input.decision } : { id: row.id, sentiment: input.tone }
    return {
      shown: { ...shownOf(row), ...shown }, version: versionOf(row), payload: { finding: row.id, ...body },
      make: async () => {
        if (input.decision) await sendAsPerson(person, "POST", `/api/v1/social/findings/${row.id}`, async () => (await import("@/app/api/v1/social/findings/[id]/route")).POST, { params: { id: row.id }, body, words: WORDS })
        else await sendAsPerson(person, "PATCH", "/api/v1/social/mentions", async () => (await import("@/app/api/v1/social/mentions/route")).PATCH, { body, words: WORDS })
        return { type: "social_mention", id: row.id, href: "/social-monitoring" }
      },
    }
  },
})

const already = (what: string, there: string | null) => { if (there) throw new Refused(`A ${what} was already made of this finding: ${there}.`) }

const taskFromFinding = defineTool({
  title: "Make a task of a finding", needs: { permission: "tasks", section: "crm" }, offered: mayMake("tasks", "crm"),
  description: "Give a colleague a task about something written about the company; its text and link go into the task, due tomorrow.",
  input: z.strictObject({ id, assignee: line(200).optional() }),
  properties: { id: ID, assignee: text("A colleague's name or e-mail; left out — the person themselves") },
  required: ["id"],
  prepare: async (person, input) => {
    const row = await mentionOf(person, input.id)
    already("task", row.taskId)
    const to = await assigneeOf(person, input.assignee)
    return {
      shown: { ...shownOf(row), "task for": to.name, priority: urgency(row), due: "tomorrow" }, version: versionOf(row), payload: { finding: row.id, assignedTo: to.id },
      warning: to.id === person.userId ? undefined : `${to.name} will be notified.`,
      make: async (): Promise<Made> => {
        const { data } = await sendAsPerson(person, "POST", `/api/v1/social/mentions/${row.id}/convert-to-task`, async () => (await import("@/app/api/v1/social/mentions/[id]/convert-to-task/route")).POST, { params: { id: row.id }, body: { assignedTo: to.id }, words: WORDS }) as { data: { taskId: string } }
        return { type: "task", id: data.taskId, href: `/tasks/${data.taskId}` }
      },
    }
  },
})

const ticketFromFinding = defineTool({
  title: "Open a ticket from a finding", needs: { permission: "tickets", section: "support" }, offered: mayMake("tickets", "support"),
  description: "Open a support ticket about something written about the company. Its author is not written to.",
  input: z.strictObject({ id }), properties: { id: ID }, required: ["id"],
  prepare: async (person, input) => {
    const row = await mentionOf(person, input.id)
    already("ticket", row.ticketId)
    return {
      shown: { ...shownOf(row), ticket: "a new one in support", priority: urgency(row) }, version: versionOf(row), payload: { finding: row.id, make: "ticket" },
      warning: "Support takes it by its usual rules; whoever gets it is notified.",
      make: async (): Promise<Made> => {
        const { data } = await sendAsPerson(person, "POST", `/api/v1/social/mentions/${row.id}/convert-to-ticket`, async () => (await import("@/app/api/v1/social/mentions/[id]/convert-to-ticket/route")).POST, { params: { id: row.id }, body: {}, words: WORDS }) as { data: { ticketId: string } }
        return { type: "ticket", id: data.ticketId, href: `/tickets/${data.ticketId}` }
      },
    }
  },
})

const leadFromFinding = defineTool({
  title: "Create a lead from a finding", needs: { permission: "leads", section: "sales" }, offered: mayMake("leads", "sales"),
  description: "Create a lead from somebody who wrote about the company and may buy. A phone number is needed: ask the person for it, never invent one.",
  input: z.strictObject({ id, phone: line(50), contactName: line(200).optional(), companyName: line(200).optional(), email: z.email().optional(), seller: line(200).optional() }),
  properties: {
    id: ID, phone: text("With the country code"), contactName: text("Left out — the author's name"), companyName: text("Company"), email: text("E-mail"), seller: text("The salesperson's name; left out — the person themselves"),
  },
  required: ["id", "phone"],
  prepare: async (person, input) => {
    const row = await mentionOf(person, input.id)
    already("lead", row.leadId)
    if (!extractPhoneNumber(input.phone)) throw new Refused("This is not a phone number. Ask the person for it, with the country code.")
    const sellers: Array<{ id: string; name: string | null; email: string }> = input.seller
      ? await prisma.user.findMany({ where: { organizationId: person.orgId, ...workingAs("sales"), isActive: true }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }) : []
    const seller = input.seller ? pickNamed(sellers, input.seller, (one) => [one.name, one.email], "salesperson", (one) => one.name || one.email) : null
    const contactName = input.contactName ?? row.authorName ?? (row.authorHandle ? `@${row.authorHandle.replace(/^@/, "")}` : undefined)
    if (!contactName) throw new Refused("The author's name is not known. Ask the person for it and pass contactName.")
    // Whoever may not see customers' phones must not learn from a warning whose number this is.
    const same = person.phonesHidden ? [] : await findDuplicateCandidates(prisma, person.orgId, { contactName, companyName: input.companyName, phone: input.phone, email: input.email })
    const body = {
      contactName: contactName.slice(0, 200), phone: input.phone, ...(input.companyName ? { companyName: input.companyName } : {}), ...(input.email ? { email: input.email } : {}), ...(seller ? { assignedTo: seller.id } : {}),
    }
    return {
      shown: lines({ ...shownOf(row), lead: body.contactName, phone: input.phone, company: input.companyName, email: input.email, for: seller ? seller.name || seller.email : person.name, priority: urgency(row) }),
      warning: same.length ? "A lead with this phone or e-mail is already in the CRM. Ask whether a second one is really wanted." : undefined,
      version: versionOf(row), payload: { finding: row.id, ...body },
      make: async (): Promise<Made> => {
        const { data } = await sendAsPerson(person, "POST", `/api/v1/social/mentions/${row.id}/convert-to-lead`, async () => (await import("@/app/api/v1/social/mentions/[id]/convert-to-lead/route")).POST, { params: { id: row.id }, body, words: WORDS }) as { data: { leadId: string } }
        return { type: "lead", id: data.leadId, href: `/leads/${data.leadId}` }
      },
    }
  },
})

export const SOCIAL_TOOLS = { update_finding: updateFinding, create_task_from_finding: taskFromFinding, create_ticket_from_finding: ticketFromFinding, create_lead_from_finding: leadFromFinding }
