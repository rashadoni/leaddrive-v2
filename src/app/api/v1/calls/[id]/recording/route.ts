import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { canReadCall, mayHearStaffCall, STAFF_CALL_MARK } from "@/lib/calls/access"
import { checkPermission, type Role } from "@/lib/permissions"
import { isStationRecording, readStationRecording } from "@/lib/calls/station-recordings"
import { recordingResponse } from "@/lib/calls/recording-response"

/**
 * A call a supervisor kept as an example for the team («Söhbət analitikası») is there to be heard by everyone
 * who opens that section — whoever took it, the AI operator included (src/lib/call-quality/store.ts,
 * `openableCallsOf`: the same people may open its card).
 */
async function keptAsExample(orgId: string, callId: string, role: Role): Promise<boolean> {
  if (!checkPermission(role, "voip", "read")) return false
  const kept: { id: string } | null = await prisma.callQuality.findFirst({
    where: { callLogId: callId, organizationId: orgId, exampleAt: { not: null } },
    select: { id: true },
  })
  return kept !== null
}

export const GET = withRls(async (req: NextRequest, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const { id } = await params

  const call = await prisma.callLog.findFirst({
    where: { id, organizationId: orgId },
    select: {
      id: true,
      recordingUrl: true,
      conversationId: true,
      ticketId: true,
      dealId: true,
      leadId: true,
      companyId: true,
      contactId: true,
      callMode: true,
      userId: true,
      ...STAFF_CALL_MARK,
    },
  })

  if (!call) return NextResponse.json({ error: "Not found" }, { status: 404 })
  // Two rules, and one way past both: the person may see this call at all, and — when it is an employee's
  // recorded call — is the team's lead or that employee (lib/calls/access). A call kept as an example is
  // heard by everyone who has the section.
  const allowed = canReadCall(session.role, call, session.userId)
    && mayHearStaffCall({ role: session.role, userId: session.userId }, call)
  if (!allowed && !(await keptAsExample(orgId, call.id, session.role))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  if (!call.recordingUrl) {
    return NextResponse.json({ error: "Recording is not available for this call" }, { status: 404 })
  }

  if (isStationRecording(call.recordingUrl)) {
    // The line's own recording, kept sealed on disk: streamed here, never a
    // link. A reviewer under NDA reads the order, not the voices on it.
    if (session.role === "reviewer") return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    const wave = await readStationRecording(orgId, call.id).catch(() => null)
    if (!wave) return NextResponse.json({ error: "Recording is not available for this call" }, { status: 404 })
    return recordingResponse(wave, req.headers.get("range"), call.id)
  }

  return NextResponse.redirect(call.recordingUrl)
})

