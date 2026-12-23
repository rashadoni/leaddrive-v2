import type { EventInvitation } from "@/components/events/invite-dialog"

/** One guest as GET /api/v1/events/<id> gives them. */
export type EventGuest = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string
  status: string
  inviteStatus: string
  invitedAt: string | null
  registeredAt: string
  contactId: string | null
  leadId: string | null
}

/** An event as the list and the form know it. */
export type EventRecord = {
  id: string
  name: string
  description: string | null
  type: string
  status: string
  startDate: string
  endDate: string | null
  location: string | null
  isOnline: boolean
  meetingUrl: string | null
  budget: number
  expectedRevenue: number
  actualCost: number
  actualRevenue: number
  maxParticipants: number | null
  registeredCount: number
  attendedCount: number
  tags: string[]
  createdAt: string
}

/** The event's own page. */
export type EventCard = EventRecord & {
  participants: EventGuest[]
  takesRegistrations: boolean
  invitation: EventInvitation
}
