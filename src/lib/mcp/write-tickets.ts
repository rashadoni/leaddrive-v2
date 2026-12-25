import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { hasModule } from "@/lib/modules"
import { createTicketCommand } from "@/lib/crm-commands/ticket/create-ticket"
import { addTicketCommentCommand } from "@/lib/crm-commands/ticket/ticket-comment"
import { updateTicketCommand } from "@/lib/crm-commands/ticket/update-ticket"
import { z } from "zod"
import { Refused, assigneeOf, defineTool, line, lines, mayWriteRecord, recordOf, text } from "./write-kit"
import { nameOf, prepareEdit, requireRights } from "./write-records"

/**
 * Support tickets. A solved or closed ticket asks the customer to confirm and to rate, and any new status of a ticket
 * that came by WhatsApp is told to them there (crm-commands/ticket/update-ticket.ts): both stay buttons of the CRM.
 */

const PRIORITY = ["low", "medium", "high", "critical"] as const
const STATUS = ["open", "in_progress", "waiting"] as const
const TICKET_ID = text("The ticket's id, from a list")
const id = line(64)
const page = (ticketId: string) => `/tickets/${ticketId}`

const createTicket = defineTool({
  title: "Create a ticket", needs: { permission: "tickets", section: "support" },
  description: "Open a support ticket about a customer's problem. The customer is told nothing.",
  input: z.strictObject({
    subject: line(300), description: line(5000).optional(), priority: z.enum(PRIORITY).optional(),
    companyId: id.optional(), contactId: id.optional(), assignee: line(200).optional(),
  }),
  properties: {
    subject: text("The problem in one line"), description: text("Details"), priority: { type: "string", enum: [...PRIORITY] },
    companyId: text("The company's id, from a list"), contactId: text("The contact's id, from a list"),
    assignee: text("A colleague's name or e-mail; left out — the CRM gives it out by its own rules"),
  },
  required: ["subject"],
  prepare: async (person, { assignee, ...input }) => {
    const to = assignee ? await assigneeOf(person, assignee, "support") : null
    const company = input.companyId ? await recordOf(person, "company", input.companyId) : undefined
    const contact = input.contactId ? await recordOf(person, "contact", input.contactId) : undefined
    const payload = { ...input, ...(to ? { assignedTo: to.id } : {}) }
    await requireRights(person, "ticket", payload)
    return {
      shown: lines({ ticket: input.subject, details: input.description, priority: input.priority ?? "medium", company, contact, for: to?.name ?? "given out by the CRM's own rules" }),
      warning: "If the company has set something to happen on a new ticket, it will happen, as when it is created by hand.",
      payload,
      make: async (actor) => {
        const { entity } = await createTicketCommand(actor, payload)
        return { type: "ticket", id: entity.id, href: page(entity.id) }
      },
    }
  },
})

const updateTicket = defineTool({
  title: "Change a ticket", needs: { permission: "tickets", section: "support" },
  description: "Change a ticket: subject, details, priority, who works on it, or its status (open, in progress, waiting). Marking it solved or closed is done in the CRM: that writes to the customer.",
  input: z.strictObject({
    id, subject: line(300).optional(), description: line(5000).optional(), priority: z.enum(PRIORITY).optional(),
    status: z.enum(STATUS).optional(), assignee: line(200).optional(),
  }).refine((input) => Object.keys(input).length > 1, "Name at least one thing to change"),
  properties: {
    id: TICKET_ID, subject: text("The problem in one line"), description: text("Details; replaces the old ones"), priority: { type: "string", enum: [...PRIORITY] },
    status: { type: "string", enum: [...STATUS] }, assignee: text("A colleague's name or e-mail"),
  },
  required: ["id"],
  prepare: (person, { id: ticketId, assignee, ...input }) => prepareEdit(person, "ticket", ticketId, async (row) => {
    if (input.status && input.status !== row.status && Array.isArray(row.tags) && row.tags.includes("whatsapp")) {
      throw new Refused("This ticket came by WhatsApp: the customer is told of every new status there, so it is changed in the CRM itself.")
    }
    const to = assignee ? await assigneeOf(person, assignee, "support") : null
    return {
      changes: { ...input, ...(to ? { assignedTo: to.id } : {}) },
      names: to ? { assignedTo: to.name } : {}, was: to ? { assignedTo: await nameOf(person.orgId, row.assignedTo) } : {},
      warning: input.status || input.priority ? "If the company has set something to happen on this change, it will happen, as when it is made by hand." : undefined,
    }
  }, (actor, changes) => updateTicketCommand(actor, ticketId, changes)),
})

const addTicketNote = defineTool({
  title: "Add a note to a ticket", needs: { permission: "tickets", section: "support" },
  offered: (person) => mayWriteRecord(person, "ticket") && hasModule(person.org, "support"),
  description: "Write an internal note into a ticket. Colleagues see it, the customer does not. Answering the customer is done in the CRM.",
  input: z.strictObject({ id, text: line(5000) }),
  properties: { id: TICKET_ID, text: text("The note itself") },
  required: ["id", "text"],
  prepare: async (person, input) => {
    const about = await recordOf(person, "ticket", input.id)
    const row: { status: string } | null = await prisma.ticket.findFirst({ where: { id: input.id, organizationId: person.orgId }, select: { status: true } })
    if (row?.status === "closed") throw new Refused("This ticket is closed: nothing is added to it.")
    return {
      shown: lines({ note: input.text, on: `ticket: ${about}`, seen: "by colleagues only" }),
      payload: { ...input },
      make: async (actor) => {
        const { comment } = await addTicketCommentCommand(actor, input.id, { comment: input.text, isInternal: true, clientRequestId: randomUUID() })
        return { type: "ticket_comment", id: comment.id, href: page(input.id) }
      },
    }
  },
})

export const TICKET_TOOLS = { create_ticket: createTicket, update_ticket: updateTicket, add_ticket_note: addTicketNote }
