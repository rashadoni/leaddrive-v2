import type { Prisma } from "@prisma/client"
import { isManagerOrAbove } from "@/lib/constants"
import { checkPermission, type Role } from "@/lib/permissions"

export type CallAccessScope = "voip" | "inbox" | "tickets" | "deals" | "leads" | "companies" | "contacts"

export type CallAccessRow = {
  conversationId?: string | null
  ticketId?: string | null
  dealId?: string | null
  leadId?: string | null
  companyId?: string | null
  contactId?: string | null
  callMode?: string | null
  userId?: string | null
}

export function callAccessScope(call: CallAccessRow): CallAccessScope {
  if (call.ticketId) return "tickets"
  if (call.conversationId) return "inbox"
  if (call.dealId) return "deals"
  if (call.leadId) return "leads"
  if (call.companyId) return "companies"
  if (call.contactId) return "contacts"
  return "voip"
}

export function canReadCall(role: Role, call: CallAccessRow, actorUserId?: string | null): boolean {
  if (role === "admin" || role === "superadmin") return true
  const scope = callAccessScope(call)
  if (!checkPermission(role, scope, "read")) return false
  if (call.callMode === "ai" && !isManagerOrAbove(role)) {
    return Boolean(actorUserId && call.userId === actorUserId)
  }
  return true
}

export function aiCallOwnershipWhere(
  role: Role,
  actorUserId?: string | null,
): Prisma.CallLogWhereInput {
  if (isManagerOrAbove(role)) return {}
  return {
    OR: [
      { callMode: { not: "ai" } },
      { callMode: "ai", userId: actorUserId || "__no_user__" },
    ],
  }
}

export function accessibleCallWhere(role: Role, actorUserId?: string | null): Prisma.CallLogWhereInput {
  if (role === "admin" || role === "superadmin") return {}

  const OR: Prisma.CallLogWhereInput[] = []
  if (checkPermission(role, "tickets", "read")) OR.push({ ticketId: { not: null } })
  if (checkPermission(role, "inbox", "read")) OR.push({ conversationId: { not: null }, ticketId: null })
  if (checkPermission(role, "deals", "read")) OR.push({ dealId: { not: null }, ticketId: null, conversationId: null })
  if (checkPermission(role, "leads", "read")) OR.push({ leadId: { not: null }, ticketId: null, conversationId: null, dealId: null })
  if (checkPermission(role, "companies", "read")) OR.push({ companyId: { not: null }, ticketId: null, conversationId: null, dealId: null, leadId: null })
  if (checkPermission(role, "contacts", "read")) OR.push({ contactId: { not: null }, ticketId: null, conversationId: null, dealId: null, leadId: null, companyId: null })
  if (checkPermission(role, "voip", "read")) {
    OR.push({
      ticketId: null,
      conversationId: null,
      dealId: null,
      leadId: null,
      companyId: null,
      contactId: null,
    })
  }

  if (OR.length === 0) return { id: "__no_access__" }
  const scopeWhere: Prisma.CallLogWhereInput = { OR }
  if (isManagerOrAbove(role)) return scopeWhere
  return {
    AND: [
      scopeWhere,
      aiCallOwnershipWhere(role, actorUserId),
    ],
  }
}

export function callPlaybackPath(callId: string): string {
  return `/api/v1/calls/${encodeURIComponent(callId)}/recording`
}

/** Who is looking at a call. */
export type CallViewer = { role: Role; userId?: string | null }

/**
 * What a read of a call must bring for the rule below: put it in the `select` or `include` of every query
 * whose rows carry a call's words or its recording to a screen.
 */
export const STAFF_CALL_MARK = { trackRecording: { select: { id: true, call: { select: { handoffState: true } } } } } as const

/**
 * The part of a call row the rule reads. `trackRecording` is not optional on purpose: a query that forgets
 * `STAFF_CALL_MARK` then fails to compile instead of handing every call out as an open one.
 */
export type StaffCallRow = { userId?: string | null; trackRecording: { id: string; call?: { handoffState: string | null } | null } | null }

/**
 * A call an employee took or made in the browser and that was recorded for «Söhbət analitikası» — the two
 * tracks the softphone relay sends (src/lib/calls/track-recordings.ts). What was said on it is for whoever
 * leads the team and for the employee on the call: a colleague who sees the call in the journal or in a
 * customer's card sees that it happened, not its recording and not its words (owner, 2026-12-21).
 *
 * Calls the AI operator took are not these calls and stay under `canReadCall`. Nor, for now, is a call the AI
 * handed to a person: its tracks are the person's part, kept for the section, but the call — the station's
 * recording of all of it, the person's voice included — was heard under `canReadCall` before the person's
 * part was recorded, and the phone order card plays it to whoever checks the order. A call a supervisor kept as
 * an example is opened to the team by the section itself (src/lib/call-quality/store.ts, `openableCallsOf`,
 * and `keptAsExample` in the recording route), not here.
 */
export function mayHearStaffCall(viewer: CallViewer, call: StaffCallRow): boolean {
  if (!call.trackRecording || call.trackRecording.call?.handoffState) return true
  if (isManagerOrAbove(viewer.role)) return true
  return Boolean(viewer.userId && call.userId === viewer.userId)
}

export function exposeCallForClient<T extends StaffCallRow & {
  id: string
  recordingUrl?: string | null
  transcription?: string | null
  insights?: unknown
  insightsAt?: Date | string | null
  leadCallClaimToken?: string | null
  browserAnswerClaimToken?: string | null
}>(
  call: T,
  viewer: CallViewer,
): Omit<T, "recordingUrl" | "leadCallClaimToken" | "browserAnswerClaimToken" | "trackRecording"> & {
  hasRecording: boolean
  recordingPlaybackUrl: string | null
  /** The recording and the words are kept for the team's lead and the employee on the call. */
  keptForLeadAndOperator: boolean
} {
  const open = mayHearStaffCall(viewer, call)
  const recordingUrl = open ? call.recordingUrl : null
  const rest = { ...call }
  delete rest.recordingUrl
  delete rest.leadCallClaimToken
  delete rest.browserAnswerClaimToken
  delete (rest as { trackRecording?: unknown }).trackRecording
  if (!open) {
    // What was said, and anything written from it.
    if ("transcription" in rest) rest.transcription = null
    if ("insights" in rest) rest.insights = null
    if ("insightsAt" in rest) rest.insightsAt = null
  }
  return {
    ...rest,
    hasRecording: Boolean(recordingUrl),
    recordingPlaybackUrl: recordingUrl ? callPlaybackPath(call.id) : null,
    keptForLeadAndOperator: !open,
  }
}
