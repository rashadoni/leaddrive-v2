import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    callLog: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  },
}))

vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: (value: unknown) => value instanceof Response,
}))

import { POST } from "@/app/api/v1/calls/[id]/analyze/route"
import { requireAuth } from "@/lib/api-auth"
import { prisma } from "@/lib/prisma"

const PARAMS = { params: Promise.resolve({ id: "call-ai" }) }

describe("POST /api/v1/calls/[id]/analyze AI guard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({
      orgId: "org-1",
      userId: "sales-1",
      role: "admin",
      email: "admin@example.test",
      name: "Admin",
    } as never)
  })

  it("does not let the generic analyzer overwrite correlated AI-call insights", async () => {
    vi.mocked(prisma.callLog.findFirst).mockResolvedValue({
      id: "call-ai",
      transcription: "voice-agent transcript",
      duration: 30,
      callMode: "ai",
      userId: "sales-1",
      conversationId: null,
      ticketId: null,
      dealId: null,
      leadId: "lead-1",
      companyId: null,
      contactId: null,
    } as never)
    const request = new NextRequest("http://localhost:3000/api/v1/calls/call-ai/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transcript: "tampered transcript" }),
    })

    const response = await POST(request, PARAMS)

    expect(response.status).toBe(409)
    expect(prisma.callLog.update).not.toHaveBeenCalled()
  })
})

// Owner 2026-12-21: the recording and the words of an employee's call are for the team's lead and that
// employee. The analysis is written from those words and handed back by this route.
describe("POST /api/v1/calls/[id]/analyze — an employee's recorded call", () => {
  const STAFF = { params: Promise.resolve({ id: "call-staff" }) }
  const staffCall = {
    id: "call-staff", transcription: "Müştəri: Salam\nOperator: Salam", duration: 30, callMode: "human", userId: "sales-1",
    conversationId: null, ticketId: null, dealId: null, leadId: null, companyId: null, contactId: "contact-1",
    trackRecording: { id: "tracks-1" },
  }
  const post = () => POST(new NextRequest("http://localhost:3000/api/v1/calls/call-staff/analyze", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}),
  }), STAFF)
  const as = (role: string, userId: string) => vi.mocked(requireAuth).mockResolvedValue({
    orgId: "org-1", userId, role, email: `${userId}@example.test`, name: userId,
  } as never)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.callLog.update).mockResolvedValue({} as never)
  })

  it("is not summarised for a colleague, and nothing is written", async () => {
    as("sales", "sales-2")
    vi.mocked(prisma.callLog.findFirst).mockResolvedValue(staffCall as never)

    const response = await post()

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: "STAFF_CALL_CLOSED" })
    expect(prisma.callLog.update).not.toHaveBeenCalled()
  })

  it("is analysed for the employee who was on it and for the team's lead", async () => {
    for (const [role, userId] of [["sales", "sales-1"], ["manager", "lead-1"]] as const) {
      as(role, userId)
      vi.mocked(prisma.callLog.findFirst).mockResolvedValue(staffCall as never)
      expect((await post()).status).toBe(200)
    }
  })

  it("leaves a call that was not recorded this way open as before", async () => {
    as("sales", "sales-2")
    vi.mocked(prisma.callLog.findFirst).mockResolvedValue({ ...staffCall, trackRecording: null } as never)
    expect((await post()).status).toBe(200)
  })
})
