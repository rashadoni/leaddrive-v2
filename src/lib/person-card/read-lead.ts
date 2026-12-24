/**
 * What the card of a lead shows, read in one request with the same readers and the same rights as the contact's card
 * (read.ts). The lead's own fields are not here: the lead's route gives them with this reader's field rights, and the
 * screen takes what the customer asked for and the score from there.
 */
import { prisma } from "@/lib/prisma"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { readConvertedDeal } from "@/lib/leads/converted-deal"
import { leadSteps, type LeadStep } from "./lead-model"
import { lastTouch, type CardConversation, type CardMeeting, type CardTask, type CardTicket, type CardTouch } from "./model"
import { readConversation, readMeetings, readTasks, readTickets, readTouches } from "./read"
import type { CardViewer } from "./viewer"

export interface LeadCard {
  lead: { id: string; status: string; contactId: string | null }
  lastTouch: CardTouch | null
  steps: LeadStep[]
  conversation: CardConversation | null
  tasks: CardTask[] | null
  meetings: CardMeeting[] | null
  tickets: CardTicket[] | null
  can: { reply: boolean; edit: boolean; convert: boolean; tasks: boolean; meetings: boolean; notes: boolean; remove: boolean }
}

interface LeadRow { id: string; status: string; phone: string | null; phoneWhatsApp: string | null; createdAt: Date; convertedAt: Date | null; contactId: string | null }

export async function readLeadCard(viewer: CardViewer, leadId: string, options: { now?: Date } = {}): Promise<LeadCard | null> {
  const now = options.now ?? new Date()
  const { orgId } = viewer
  const where = await applyRecordFilter(orgId, viewer.userId, viewer.role, "lead", { id: leadId, organizationId: orgId })
  const lead = (await prisma.lead.findFirst({ where, select: { id: true, status: true, phone: true, phoneWhatsApp: true, createdAt: true, convertedAt: true, contactId: true } })) as LeadRow | null
  if (!lead) return null
  const ids = [lead.id]
  const [talk, tasks, meetings, tickets, touched, deal] = await Promise.all([
    readConversation(viewer, null, ids, now), readTasks(viewer, null, ids, now), readMeetings(viewer, null, ids, now), readTickets(viewer, null, ids, now), readTouches(viewer, null, ids, now),
    lead.status === "converted" ? readConvertedDeal({ organizationId: orgId, userId: viewer.userId, role: viewer.role }, lead) : null,
  ])
  const touches: CardTouch[] = [...talk.touches, ...touched.touches]
  if (meetings?.held) touches.push({ kind: "meeting", at: meetings.held.startsAt, by: meetings.held.host })
  const spoken = [talk.spokeAt, touched.spokeAt, meetings?.held ? new Date(meetings.held.startsAt) : null].filter((value): value is Date => value !== null)
  const edit = viewer.can("leads", "write")
  const can: LeadCard["can"] = {
    reply: viewer.can("inbox", "write"), edit, convert: edit && viewer.can("deals", "write"), tasks: viewer.can("tasks", "write"), meetings: viewer.can("bookings", "write"), notes: edit, remove: viewer.can("leads", "delete"),
  }
  return {
    lead: { id: lead.id, status: lead.status, contactId: lead.contactId },
    lastTouch: lastTouch(touches, now),
    steps: leadSteps({
      now, status: lead.status, createdAt: lead.createdAt.toISOString(), hasPhone: Boolean(lead.phone || lead.phoneWhatsApp), spokeAt: spoken.length ? new Date(Math.max(...spoken.map((value) => value.getTime()))).toISOString() : null,
      conversation: talk.conversation, tasks: tasks ?? [], tickets: tickets ?? [], meetingAhead: (meetings?.meetings.length ?? 0) > 0, meetingHeld: Boolean(meetings?.held), deal,
      can: { reply: can.reply, meet: can.meetings, convert: can.convert, edit },
    }),
    conversation: talk.conversation, tasks, meetings: meetings?.meetings ?? null, tickets, can,
  }
}
