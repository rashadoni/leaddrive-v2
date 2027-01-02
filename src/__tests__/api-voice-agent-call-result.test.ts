import { Prisma } from "@prisma/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

// Real Prisma error classes, without generating the complete application DB
// client just to exercise this mocked database/notification boundary.
// The number -> organization lookup is its own suite (voice-line-numbers-postgres);
// here every call belongs to the installation's default organization, as before it.
vi.mock("@/lib/voip/line-numbers", () => ({ callOrganization: vi.fn(async () => null),
  voiceOrganizationFor: async () => process.env.VOICE_AGENT_ORGANIZATION_ID
    ? { organizationId: process.env.VOICE_AGENT_ORGANIZATION_ID, channelConfigId: null } : null,
}))
vi.mock("@prisma/client", async () => ({ Prisma: await import("@prisma/client/runtime/library") }))

const mocks = vi.hoisted(() => ({
  maybePlaceCallback: vi.fn(async () => ({ decision: { callback: false, reason: "no_break_evidence" }, placement: null })),
  recordUnansweredCallback: vi.fn(async () => ({ created: false, reason: "not-a-callback" })),
  findSession: vi.fn(),
  findCallLog: vi.fn(),
  callLogUpdateMany: vi.fn(),
  voiceCallSessionUpdateMany: vi.fn(),
  voiceCallQueueItemUpdateMany: vi.fn(),
  voiceCallQueueItemCount: vi.fn(),
  voiceCallQueueUpdateMany: vi.fn(),
  callEventCreate: vi.fn(),
  callEventCreateMany: vi.fn(),
  callEventFindFirst: vi.fn(),
  callEventUpdateMany: vi.fn(),
  transaction: vi.fn(),
  analyzeVoiceCall: vi.fn(),
  fallbackPostCallAnalysis: vi.fn(),
  recordCallCommitment: vi.fn(async () => ({ created: false, reason: "no-assignee" })),
  journalLineCallSpend: vi.fn(),
  journalAiCallSpend: vi.fn(),
  journalPhoneAgentCallSpend: vi.fn(),
}))
// What a leg is priced at is its own suite, on real token counts: lib-voice-call-spend.test.ts.
vi.mock("@/lib/voice-agent/call-spend", () => ({
  journalLineCallSpend: mocks.journalLineCallSpend,
  journalAiCallSpend: mocks.journalAiCallSpend,
  journalPhoneAgentCallSpend: mocks.journalPhoneAgentCallSpend,
}))
vi.mock("@/lib/commitments/record-call-commitment", () => ({ recordCallCommitment: mocks.recordCallCommitment }))
// Its behaviour is proved on a real database: ai-call-follow-up-postgres.test.ts.
vi.mock("@/lib/voice-agent/inbound-call-follow-up", () => ({
  recordInboundCallFollowUp: async () => ({ status: "skipped", reason: "disabled" }),
  resolveRequestedEmployee: async () => null,
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    voiceCallSession: { findFirst: mocks.findSession },
    voiceCallQueueItem: {
      updateMany: mocks.voiceCallQueueItemUpdateMany,
      count: mocks.voiceCallQueueItemCount,
    },
    voiceCallQueue: { updateMany: mocks.voiceCallQueueUpdateMany },
    callLog: { findFirst: mocks.findCallLog, updateMany: mocks.callLogUpdateMany },
    callEvent: {
      create: mocks.callEventCreate,
      createMany: mocks.callEventCreateMany,
      findFirst: mocks.callEventFindFirst,
      updateMany: mocks.callEventUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}))
// Isolated on purpose. Without this the route's callback trigger would run for
// real inside every route test, and its own try/catch would hide that from the
// results — a test suite must not be one decision away from a dispatch path.
vi.mock("@/lib/voice-agent/callback-trigger", () => ({
  maybePlaceCallback: mocks.maybePlaceCallback,
}))
vi.mock("@/lib/voice-agent/callback-fallback-task", () => ({
  recordUnansweredCallback: mocks.recordUnansweredCallback,
}))
vi.mock("@/lib/rls-context", () => ({
  runWithTenant: vi.fn((_organizationId: string, fn: () => unknown) => fn()),
}))
vi.mock("@/lib/voice-agent/post-call", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/voice-agent/post-call")>()
  return {
    ...actual,
    analyzeVoiceCall: mocks.analyzeVoiceCall,
    fallbackPostCallAnalysis: mocks.fallbackPostCallAnalysis,
  }
})

import { POST } from "@/app/api/internal/voice-agent/call-result/route"

const callId = "9f5fa15c-a6f0-4f6f-af73-c5049e3d9de7"
const originalToken = process.env.FANUM_VOICE_RUNTIME_TOKEN
const originalOrg = process.env.VOICE_AGENT_ORGANIZATION_ID

function request(body: unknown, token = "pbx-test-token") {
  return new NextRequest("http://localhost/api/internal/voice-agent/call-result", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

function matchingSession(overrides: Partial<{
  insightsAt: Date | null
  providerOutcome: string | null
  status: string
  outcome: string | null
  blockReason: string | null
  conversationOutcome: string | null
  queueItem: {
    id: string
    queueId: string
    ownerUserId: string
    status: string
  } | null
}> = {}) {
  return {
    id: "voice-session-1",
    status: overrides.status ?? "waiting_terminal",
    outcome: overrides.outcome ?? null,
    blockReason: overrides.blockReason ?? null,
    queueItem: overrides.queueItem ?? null,
    callLog: {
      id: "call-log-1",
      insightsAt: overrides.insightsAt ?? null,
      providerOutcome: overrides.providerOutcome ?? null,
      transcription: null,
      duration: null,
      conversationOutcome: overrides.conversationOutcome ?? null,
    },
  }
}

function persistedConnectedSession(overrides: Partial<{
  insightsAt: Date | null
  transcription: string | null
  duration: number | null
  conversationOutcome: string | null
}> = {}) {
  return {
    id: "voice-session-1",
    status: "completed",
    outcome: "connected",
    blockReason: null,
    queueItem: null,
    callLog: {
      id: "call-log-1",
      insightsAt: overrides.insightsAt ?? null,
      providerOutcome: "connected",
      transcription: overrides.transcription ?? "AI operator: Salam.\nMüştəri: Sabah danışaq.",
      duration: overrides.duration ?? 37,
      conversationOutcome: overrides.conversationOutcome ?? "customer_spoke",
    },
  }
}

function connectedPayload() {
  return {
    callId,
    durationSeconds: 37,
    turns: [
      { role: "agent", text: "Salam." },
      { role: "customer", text: "Sabah danışaq." },
    ],
  }
}

function uniqueConflict() {
  return new Prisma.PrismaClientKnownRequestError("unique", {
    code: "P2002",
    clientVersion: "6.19.3",
  })
}

describe("POST /api/internal/voice-agent/call-result", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.FANUM_VOICE_RUNTIME_TOKEN = "pbx-test-token"
    process.env.VOICE_AGENT_ORGANIZATION_ID = "org-test"
    mocks.findSession.mockResolvedValue(matchingSession())
    mocks.findCallLog.mockResolvedValue({ insightsAt: null, providerOutcome: "connected" })
    mocks.callLogUpdateMany.mockResolvedValue({ count: 1 })
    mocks.voiceCallSessionUpdateMany.mockResolvedValue({ count: 1 })
    mocks.voiceCallQueueItemUpdateMany.mockResolvedValue({ count: 0 })
    mocks.voiceCallQueueItemCount.mockResolvedValue(1)
    mocks.voiceCallQueueUpdateMany.mockResolvedValue({ count: 1 })
    mocks.callEventCreate.mockResolvedValue({ id: "analysis-event-1" })
    mocks.callEventCreateMany.mockResolvedValue({ count: 1 })
    mocks.callEventFindFirst.mockResolvedValue(null)
    mocks.callEventUpdateMany.mockResolvedValue({ count: 1 })
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback({
      callLog: { updateMany: mocks.callLogUpdateMany },
      voiceCallSession: { updateMany: mocks.voiceCallSessionUpdateMany },
      voiceCallQueueItem: {
        updateMany: mocks.voiceCallQueueItemUpdateMany,
        count: mocks.voiceCallQueueItemCount,
      },
      voiceCallQueue: { updateMany: mocks.voiceCallQueueUpdateMany },
      callEvent: { createMany: mocks.callEventCreateMany },
    }))
    mocks.analyzeVoiceCall.mockResolvedValue({
      model: "post-call-model",
      analysis: {
        summary: "Müştəri təkliflə maraqlandı.",
        sentiment: "positive",
        sentimentScore: 0.8,
        topics: ["qiymət"],
        disposition: "callback",
        nextStep: "Sabah yenidən zəng edin.",
      },
    })
  })

  afterEach(() => {
    if (originalToken === undefined) delete process.env.FANUM_VOICE_RUNTIME_TOKEN
    else process.env.FANUM_VOICE_RUNTIME_TOKEN = originalToken
    if (originalOrg === undefined) delete process.env.VOICE_AGENT_ORGANIZATION_ID
    else process.env.VOICE_AGENT_ORGANIZATION_ID = originalOrg
  })

  it("rejects requests that do not have the PBX bearer", async () => {
    const response = await POST(request({}, "wrong-token"))
    expect(response.status).toBe(401)
    expect(mocks.findSession).not.toHaveBeenCalled()
  })

  it("binds the callback to one AI session and stores transcript plus insights", async () => {
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "complete" })
    expect(mocks.findSession).toHaveBeenCalledWith({
      where: {
        organizationId: "org-test",
        provider: "asterisk",
        providerCallId: callId,
        callLog: {
          is: {
            organizationId: "org-test",
            callMode: "ai",
            provider: "asterisk",
            providerCallId: callId,
          },
        },
      },
      select: {
        id: true,
        status: true,
        outcome: true,
        blockReason: true,
        queueItem: {
          select: {
            id: true,
            queueId: true,
            ownerUserId: true,
            status: true,
          },
        },
        callLog: {
          select: {
            id: true,
            insightsAt: true,
            providerOutcome: true,
            transcription: true,
            duration: true,
            conversationOutcome: true,
            consentAudit: true,
          },
        },
      },
    })
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "call-log-1",
        organizationId: "org-test",
        callMode: "ai",
        provider: "asterisk",
        providerCallId: callId,
        providerOutcome: null,
      },
      data: expect.objectContaining({
        status: "completed",
        providerOutcome: "connected",
        wasAnswered: true,
        conversationOutcome: "customer_spoke",
        duration: 37,
        transcription: "AI operator: Salam.\nMüştəri: Sabah danışaq.",
      }),
    })
    expect(mocks.voiceCallSessionUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "voice-session-1",
        organizationId: "org-test",
        callLogId: "call-log-1",
        providerCallId: callId,
        OR: [
          { outcome: null },
          { outcome: "operator_closed_unknown_no_redial" },
          { outcome: "connected" },
        ],
      },
      data: expect.objectContaining({
        status: "completed",
        outcome: "connected",
        activeOrganizationKey: null,
        activeLeadKey: null,
        activePhoneKey: null,
        leaseUntil: null,
      }),
    })
    expect(mocks.callLogUpdateMany).toHaveBeenLastCalledWith({
      where: {
        id: "call-log-1",
        organizationId: "org-test",
        callMode: "ai",
        provider: "asterisk",
        providerCallId: callId,
        providerOutcome: "connected",
        insightsAt: null,
      },
      data: expect.objectContaining({
        disposition: "callback",
        insights: expect.objectContaining({
          summary: "Müştəri təkliflə maraqlandı.",
          actionItems: [{ text: "Sabah yenidən zəng edin.", owner: "agent", dueDateHint: null }],
        }),
      }),
    })
    expect(mocks.callEventCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        organizationId: "org-test",
        callLogId: "call-log-1",
        providerCallId: callId,
        eventHash: "voice-post-call-analysis-v1",
      }),
    }))
  })

  it("records the station's word that a demo call ran on the demo's script, and nothing for any other call", async () => {
    const promptServed = () => mocks.callEventCreateMany.mock.calls
      .map((call) => call[0].data[0])
      .filter((row: { eventType: string }) => row.eventType === "voice_runtime_prompt_served")
    const demoSession = matchingSession()
    ;(demoSession.callLog as Record<string, unknown>).consentAudit = { via: "demo_center" }
    mocks.findSession.mockResolvedValueOnce(demoSession)
    expect((await POST(request({ ...connectedPayload(), demoPromptApplied: true }))).status).toBe(200)
    expect(promptServed()).toEqual([expect.objectContaining({
      callLogId: "call-log-1",
      providerCallId: callId,
      payload: { variant: "demo", matchedBy: "station" },
    })])

    // The flag on a call the demo did not place, or a demo call without it: no evidence.
    mocks.callEventCreateMany.mockClear()
    mocks.findSession.mockResolvedValueOnce(matchingSession())
    await POST(request({ ...connectedPayload(), demoPromptApplied: true }))
    const demoAgain = matchingSession()
    ;(demoAgain.callLog as Record<string, unknown>).consentAudit = { via: "demo_center" }
    mocks.findSession.mockResolvedValueOnce(demoAgain)
    await POST(request(connectedPayload()))
    expect(promptServed()).toEqual([])
  })

  it("accepts the demo flag only as true", async () => {
    const response = await POST(request({ ...connectedPayload(), demoPromptApplied: false }))
    expect(response.status).toBe(400)
  })

  it("is idempotent after a call already has insights", async () => {
    mocks.findSession.mockResolvedValue(persistedConnectedSession({ insightsAt: new Date() }))
    const response = await POST(request({
      callId,
      durationSeconds: 37,
      turns: [{ role: "customer", text: "Salam." }],
    }))
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "existing" })
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
    expect(mocks.callEventCreate).not.toHaveBeenCalled()
  })

  it("uses an extractive fallback without losing the transcript", async () => {
    mocks.analyzeVoiceCall.mockRejectedValue(new Error("upstream unavailable"))
    mocks.fallbackPostCallAnalysis.mockReturnValue({
      summary: "Müştərinin dedikləri: Sabah danışaq.",
      sentiment: "neutral",
      sentimentScore: 0.5,
      topics: [],
      disposition: "other",
      nextStep: null,
    })
    const response = await POST(request({
      callId,
      durationSeconds: 12,
      turns: [{ role: "customer", text: "Sabah danışaq." }],
    }))
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "fallback" })
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ transcription: "Müştəri: Sabah danışaq." }),
    }))
  })

  it("records a zero-turn no-answer outcome without running analysis", async () => {
    const response = await POST(request({
      callId,
      durationSeconds: 18,
      providerOutcome: "no_answer",
      turns: [],
    }))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "not_applicable" })
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    expect(mocks.callLogUpdateMany).toHaveBeenCalledTimes(1)
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "call-log-1",
        organizationId: "org-test",
        callMode: "ai",
        provider: "asterisk",
        providerCallId: callId,
        providerOutcome: null,
      },
      data: expect.objectContaining({
        status: "no-answer",
        providerOutcome: "no_answer",
        wasAnswered: false,
        conversationOutcome: "no_answer",
        duration: 18,
      }),
    })
    expect(mocks.voiceCallSessionUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "no_answer",
        outcome: "no_answer",
        answeredAt: null,
        activeOrganizationKey: null,
        activeLeadKey: null,
        activePhoneKey: null,
      }),
    }))
    expect(mocks.callEventCreate).not.toHaveBeenCalled()
  })

  it("settles provider-only connected evidence without inventing transcript or customer speech", async () => {
    const response = await POST(request({
      protocol: "fanum-provider-connected-v1",
      callId,
      observedAt: "2026-08-10T09:15:00.000Z",
    }))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      success: true,
      analysisStatus: "provider_connected_pending_result",
    })
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "call-log-1",
        organizationId: "org-test",
        callMode: "ai",
        provider: "asterisk",
        providerCallId: callId,
        providerOutcome: null,
        OR: [
          { conversationOutcome: null },
          {
            conversationOutcome: {
              in: ["provider_unknown_no_redial", "operator_closed_unknown_no_redial"],
            },
          },
        ],
      },
      data: expect.objectContaining({
        status: "completed",
        wasAnswered: true,
        conversationOutcome: "provider_connected_pending_result",
      }),
    })
    expect(mocks.voiceCallSessionUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "completed",
        outcome: "connected",
        activeOrganizationKey: null,
        activeLeadKey: null,
        activePhoneKey: null,
      }),
    }))
    expect(mocks.callEventCreateMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({
        eventType: "voice_provider_connected_evidence",
        eventHash: "fanum-provider-connected-v1",
        payload: { observedAt: "2026-08-10T09:15:00.000Z" },
      })],
      skipDuplicates: true,
    })
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
  })

  it("rejects provider-only connected evidence that contradicts durable terminal truth", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "no_answer",
      outcome: "no_answer",
      providerOutcome: "no_answer",
      conversationOutcome: "no_answer",
    }))

    const response = await POST(request({
      protocol: "fanum-provider-connected-v1",
      callId,
      observedAt: "2026-08-10T09:15:00.000Z",
    }))

    expect(response.status).toBe(409)
    expect(mocks.transaction).not.toHaveBeenCalled()
    expect(mocks.callEventCreateMany).not.toHaveBeenCalled()
  })

  it("rejects provider-only connected evidence with extra or transcript fields", async () => {
    const response = await POST(request({
      protocol: "fanum-provider-connected-v1",
      callId,
      observedAt: "2026-08-10T09:15:00.000Z",
      durationSeconds: 12,
      providerOutcome: "connected",
      turns: [{ role: "customer", text: "Should never be parsed as an ordinary result." }],
    }))

    expect(response.status).toBe(400)
    expect(mocks.findSession).not.toHaveBeenCalled()
  })

  it("treats an exact provider-connected placeholder replay as a mutation-free success", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "completed",
      outcome: "connected",
      conversationOutcome: "provider_connected_pending_result",
    }))

    const response = await POST(request({
      protocol: "fanum-provider-connected-v1",
      callId,
      observedAt: "2026-08-10T09:16:00.000Z",
    }))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      success: true,
      analysisStatus: "provider_connected_pending_result",
    })
    expect(mocks.transaction).not.toHaveBeenCalled()
    expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
    expect(mocks.voiceCallSessionUpdateMany).not.toHaveBeenCalled()
    expect(mocks.callEventCreateMany).not.toHaveBeenCalled()
  })

  it("records AI authorized-but-indeterminate delivery without false cancellation or redial", async () => {
    const response = await POST(request({
      protocol: "fanum-provider-unknown-no-redial-v1",
      callId,
      observedAt: "2026-08-10T09:17:00.000Z",
    }))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      success: true,
      analysisStatus: "provider_unknown_no_redial",
    })
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        providerOutcome: null,
        conversationOutcome: null,
      }),
      data: expect.objectContaining({
        status: "dispatch-uncertain",
        conversationOutcome: "provider_unknown_no_redial",
      }),
    }))
    const sessionUpdate = mocks.voiceCallSessionUpdateMany.mock.calls[0]?.[0]
    expect(sessionUpdate).toEqual(expect.objectContaining({
      where: expect.objectContaining({
        activeOrganizationKey: "org-test",
        outcome: null,
        blockReason: null,
      }),
      data: expect.objectContaining({
        status: "dispatch_uncertain",
        blockReason: "provider_unknown_no_redial",
        activeOrganizationKey: null,
      }),
    }))
    expect(sessionUpdate.data).not.toHaveProperty("activeLeadKey")
    expect(sessionUpdate.data).not.toHaveProperty("activePhoneKey")
    expect(mocks.callEventCreateMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({
        eventType: "voice_provider_unknown_no_redial",
        eventHash: "fanum-provider-unknown-no-redial-v1",
      })],
      skipDuplicates: true,
    })
  })

  it("moves an indeterminate queue attempt to manager attention without advancing", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "dispatching",
      queueItem: {
        id: "queue-item-1",
        queueId: "queue-1",
        ownerUserId: "seller-1",
        status: "waiting_terminal",
      },
    }))
    mocks.voiceCallQueueItemUpdateMany.mockResolvedValue({ count: 1 })

    const response = await POST(request({
      protocol: "fanum-provider-unknown-no-redial-v1",
      callId,
      observedAt: "2026-08-10T09:17:00.000Z",
    }))

    expect(response.status).toBe(200)
    expect(mocks.voiceCallQueueItemUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "dispatch_uncertain",
        outcome: null,
        blockReason: "provider_unknown_no_redial",
        activeOrganizationKey: null,
        activeOwnerKey: null,
      }),
    }))
    expect(mocks.voiceCallQueueUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "queue-1",
        organizationId: "org-test",
        ownerUserId: "seller-1",
        status: { in: ["running", "paused"] },
      },
      data: { status: "attention_required" },
    })
  })

  it("treats the exact AI indeterminate placeholder replay as mutation-free", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "dispatch_uncertain",
      blockReason: "provider_unknown_no_redial",
      conversationOutcome: "provider_unknown_no_redial",
    }))

    const response = await POST(request({
      protocol: "fanum-provider-unknown-no-redial-v1",
      callId,
      observedAt: "2026-08-10T09:18:00.000Z",
    }))

    expect(response.status).toBe(200)
    expect(mocks.transaction).not.toHaveBeenCalled()
    expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
    expect(mocks.voiceCallSessionUpdateMany).not.toHaveBeenCalled()
  })

  it("enriches a matching registry-connected placeholder without reopening eligibility", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "completed",
      outcome: "connected",
      conversationOutcome: "provider_connected_pending_result",
    }))

    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ providerOutcome: null }),
      data: expect.objectContaining({
        providerOutcome: "connected",
        conversationOutcome: "customer_spoke",
      }),
    }))
    expect(mocks.voiceCallSessionUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: [
          { outcome: null },
          { outcome: "operator_closed_unknown_no_redial" },
          { outcome: "connected" },
        ],
      }),
    }))
  })

  it("enriches a matching registry terminal when the delayed callback arrives", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "no_answer",
      outcome: "no_answer",
      providerOutcome: "no_answer",
      conversationOutcome: "no_answer",
    }))

    const response = await POST(request({
      callId,
      durationSeconds: 18,
      providerOutcome: "no_answer",
      turns: [],
    }))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      success: true,
      analysisStatus: "not_applicable",
    })
    expect(mocks.callLogUpdateMany).toHaveBeenCalledTimes(1)
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "call-log-1",
        organizationId: "org-test",
        callMode: "ai",
        provider: "asterisk",
        providerCallId: callId,
        providerOutcome: "no_answer",
        conversationOutcome: "no_answer",
        duration: null,
        transcription: null,
      },
      data: expect.objectContaining({
        status: "no-answer",
        providerOutcome: "no_answer",
        wasAnswered: false,
        conversationOutcome: "no_answer",
        duration: 18,
      }),
    })
    expect(mocks.voiceCallSessionUpdateMany).not.toHaveBeenCalled()
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
  })

  it("rejects a callback that contradicts an already-settled registry outcome", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "no_answer",
      outcome: "no_answer",
    }))

    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({ success: false, analysisStatus: "conflict" })
    expect(mocks.transaction).not.toHaveBeenCalled()
    expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
  })

  it("rolls back callback enrichment when registry finality wins after the initial read", async () => {
    mocks.voiceCallSessionUpdateMany.mockResolvedValueOnce({ count: 0 })

    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({ success: false, analysisStatus: "conflict" })
    expect(mocks.transaction).toHaveBeenCalledTimes(1)
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    expect(mocks.callEventCreate).not.toHaveBeenCalled()
  })

  it("pauses remaining queue work when a late terminal callback resolves provider uncertainty before manager acknowledgement", async () => {
    mocks.findSession.mockResolvedValue(matchingSession({
      status: "dispatch_uncertain",
      outcome: null,
      blockReason: "provider_unknown_no_redial",
      conversationOutcome: "provider_unknown_no_redial",
      queueItem: {
        id: "queue-item-1",
        queueId: "queue-1",
        ownerUserId: "seller-1",
        status: "dispatch_uncertain",
      },
    }))
    mocks.voiceCallQueueItemUpdateMany.mockResolvedValue({ count: 1 })
    mocks.voiceCallQueueItemCount.mockResolvedValue(1)

    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    expect(mocks.voiceCallQueueItemUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "queue-item-1",
        OR: expect.arrayContaining([
          expect.objectContaining({
            status: "dispatch_uncertain",
            blockReason: "provider_unknown_no_redial",
          }),
        ]),
      }),
      data: expect.objectContaining({
        status: "completed",
        outcome: "connected",
        queuedLeadKey: null,
        queuedPhoneKey: null,
      }),
    }))
    expect(mocks.voiceCallQueueUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "queue-1",
        organizationId: "org-test",
        ownerUserId: "seller-1",
        status: "attention_required",
      },
      data: { status: "paused", pausedAt: expect.any(Date) },
    })
  })

  it.each([
    ["connected", "completed", "connected"],
    ["no_answer", "no_answer", "no_answer"],
    ["busy", "busy", "busy"],
    ["failed", "failed", "failed"],
    ["cancelled", "cancelled", "cancelled"],
  ] as const)(
    "corrects a manager-resolved uncertain queue item when PBX later proves %s without restoring any fence",
    async (providerOutcome, expectedStatus, expectedOutcome) => {
      mocks.findSession.mockResolvedValue(matchingSession({
        status: "cancelled",
        outcome: "operator_closed_unknown_no_redial",
        queueItem: {
          id: "queue-item-1",
          queueId: "queue-1",
          ownerUserId: "seller-1",
          status: "skipped",
        },
      }))
      const response = await POST(request({
        callId,
        durationSeconds: providerOutcome === "connected" ? 9 : 0,
        providerOutcome,
        turns: providerOutcome === "connected"
          ? [{ role: "agent", text: "Salam." }]
          : [],
      }))

      expect(response.status).toBe(200)
      expect(mocks.voiceCallQueueItemUpdateMany).toHaveBeenCalledTimes(1)
      expect(mocks.voiceCallQueueItemUpdateMany).toHaveBeenCalledWith({
        where: {
          id: "queue-item-1",
          organizationId: "org-test",
          queueId: "queue-1",
          ownerUserId: "seller-1",
          voiceCallSessionId: "voice-session-1",
          OR: expect.any(Array),
        },
        data: {
          status: expectedStatus,
          outcome: expectedOutcome,
          queuedLeadKey: null,
          queuedPhoneKey: null,
          activeOrganizationKey: null,
          activeOwnerKey: null,
          leaseToken: null,
          leaseUntil: null,
          blockReason: null,
          endedAt: expect.any(Date),
        },
      })
    },
  )

  it("maps provider cancelled to the existing one-l CallLog status", async () => {
    const response = await POST(request({
      callId,
      durationSeconds: 4,
      providerOutcome: "cancelled",
      turns: [],
    }))

    expect(response.status).toBe(200)
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "canceled",
        providerOutcome: "cancelled",
        conversationOutcome: "cancelled",
      }),
    }))
    expect(mocks.voiceCallSessionUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "cancelled", outcome: "cancelled" }),
    }))
  })

  it("does not treat an agent-only connected transcript as customer speech", async () => {
    const response = await POST(request({
      callId,
      durationSeconds: 9,
      providerOutcome: "connected",
      turns: [{ role: "agent", text: "Salam." }],
    }))

    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "not_applicable" })
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    expect(mocks.callLogUpdateMany).toHaveBeenCalledTimes(1)
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "completed",
        providerOutcome: "connected",
        wasAnswered: true,
        conversationOutcome: "no_customer_speech",
      }),
    }))
    expect(mocks.callEventCreate).not.toHaveBeenCalled()
  })

  it("rejects a zero-turn legacy payload without a terminal outcome", async () => {
    const response = await POST(request({
      callId,
      durationSeconds: 9,
      turns: [],
    }))

    expect(response.status).toBe(400)
    expect(mocks.findSession).not.toHaveBeenCalled()
    expect(mocks.transaction).not.toHaveBeenCalled()
  })

  it("recovers analysis when terminal state was committed before a worker crash", async () => {
    mocks.findSession.mockResolvedValue(persistedConnectedSession())
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "complete" })
    expect(mocks.transaction).not.toHaveBeenCalled()
    expect(mocks.analyzeVoiceCall).toHaveBeenCalledTimes(1)
    expect(mocks.callLogUpdateMany).toHaveBeenCalledTimes(1)
    expect(mocks.voiceCallQueueItemUpdateMany).not.toHaveBeenCalled()
  })

  it("continues analysis when a racing callback lost only the terminal claim", async () => {
    mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 })
    mocks.findCallLog.mockResolvedValue({
      providerOutcome: "connected",
      insightsAt: null,
      transcription: "AI operator: Salam.\nMüştəri: Sabah danışaq.",
      duration: 37,
      conversationOutcome: "customer_spoke",
    })
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "complete" })
    expect(mocks.findCallLog).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ callMode: "ai", providerCallId: callId }),
    }))
    expect(mocks.analyzeVoiceCall).toHaveBeenCalledTimes(1)
    expect(mocks.voiceCallSessionUpdateMany).not.toHaveBeenCalled()
  })

  it("returns retryable processing while another callback owns a live analysis lease", async () => {
    mocks.findSession.mockResolvedValue(persistedConnectedSession())
    mocks.callEventCreate.mockRejectedValue(uniqueConflict())
    mocks.callEventFindFirst.mockResolvedValue({
      id: "analysis-event-1",
      eventType: "voice_analysis_claim",
      payload: {
        state: "processing",
        claimId: "claim-live",
        leaseUntil: new Date(Date.now() + 60_000).toISOString(),
      },
    })
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(503)
    expect(response.headers.get("retry-after")).toBe("5")
    await expect(response.json()).resolves.toEqual({ success: false, analysisStatus: "processing" })
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    expect(mocks.callEventUpdateMany).not.toHaveBeenCalled()
  })

  it("steals an expired analysis lease and completes recovery once", async () => {
    mocks.findSession.mockResolvedValue(persistedConnectedSession())
    mocks.callEventCreate.mockRejectedValue(uniqueConflict())
    mocks.callEventFindFirst.mockResolvedValue({
      id: "analysis-event-1",
      eventType: "voice_analysis_claim",
      payload: {
        state: "processing",
        claimId: "claim-dead-worker",
        leaseUntil: new Date(Date.now() - 60_000).toISOString(),
      },
    })
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "complete" })
    expect(mocks.callEventUpdateMany).toHaveBeenCalledTimes(2)
    expect(mocks.analyzeVoiceCall).toHaveBeenCalledTimes(1)
  })

  it("does not analyze retry turns that conflict with the persisted terminal transcript", async () => {
    mocks.findSession.mockResolvedValue(persistedConnectedSession({
      transcription: "Müştəri: Persisted canonical text.",
    }))
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({ success: false, analysisStatus: "conflict" })
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
    expect(mocks.callEventCreate).not.toHaveBeenCalled()
    expect(mocks.voiceCallQueueItemUpdateMany).not.toHaveBeenCalled()
  })

  it("does not let a PBX callback mutate an ordinary Asterisk CallLog", async () => {
    mocks.findSession.mockResolvedValue(null)
    // An ordinary human call is not an inbound call the AI answered either.
    mocks.findCallLog.mockResolvedValue(null)
    const response = await POST(request({
      callId,
      durationSeconds: 5,
      turns: [{ role: "customer", text: "Salam." }],
    }))

    expect(response.status).toBe(404)
    expect(mocks.findCallLog).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: [{ callMode: "ai" }, { handoffState: { not: null } }],
        direction: "inbound",
        providerCallId: callId,
      }),
    }))
    expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
    expect(mocks.transaction).not.toHaveBeenCalled()
    expect(mocks.callEventCreate).not.toHaveBeenCalled()
  })

  describe("an inbound call the AI answered", () => {
    const inboundScope = {
      organizationId: "org-test",
      provider: "asterisk",
      direction: "inbound",
      providerCallId: callId,
      callSid: callId,
      // The AI's part of a call it handed to a salesperson's browser.
      OR: [{ callMode: "ai" }, { handoffState: { not: null } }],
    }

    beforeEach(() => {
      mocks.findSession.mockResolvedValue(null)
      mocks.findCallLog.mockResolvedValue({
        id: "inbound-call-1",
        transcription: null,
        conversationOutcome: null,
        leadId: null,
        userId: null,
        insights: null,
      })
    })

    it("stores the transcript once and leaves telephony state to the station", async () => {
      const response = await POST(request({
        callId,
        durationSeconds: 40,
        providerOutcome: "connected",
        turns: [
          { role: "agent", text: "Salam! Sizə necə kömək edə bilərəm?" },
          { role: "customer", text: "Qiyməti öyrənmək istəyirəm." },
        ],
      }))

      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "complete" })
      const transcriptWrite = mocks.callLogUpdateMany.mock.calls[0]?.[0]
      expect(transcriptWrite.where).toEqual({ ...inboundScope, id: "inbound-call-1", conversationOutcome: null })
      expect(transcriptWrite.data).toEqual({
        conversationOutcome: "customer_spoke",
        transcription: expect.stringContaining("Qiyməti öyrənmək istəyirəm."),
      })
      for (const field of ["status", "providerOutcome", "duration", "wasAnswered", "endedAt"]) {
        expect(transcriptWrite.data).not.toHaveProperty(field)
      }
      expect(mocks.analyzeVoiceCall).toHaveBeenCalledTimes(1)
      expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { ...inboundScope, id: "inbound-call-1", insightsAt: null },
        data: expect.objectContaining({ disposition: "callback" }),
      }))
      expect(mocks.maybePlaceCallback).not.toHaveBeenCalled()
      expect(mocks.voiceCallSessionUpdateMany).not.toHaveBeenCalled()
    })

    it("stores an owner pharmacy rehearsal without sales analysis or callbacks", async () => {
      mocks.findCallLog.mockResolvedValue({
        id: "inbound-call-1", transcription: null, conversationOutcome: null,
        consentAudit: { pharmacyInboundPreview: { version: 1, grantId: "test-grant", providerCallId: callId } },
      })
      const response = await POST(request({ callId, durationSeconds: 40,
        turns: [{ role: "customer", text: "Test medicine, two packs." }] }))
      await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "test_preview" })
      expect(mocks.callLogUpdateMany).toHaveBeenCalledTimes(1)
      expect(mocks.callLogUpdateMany.mock.calls[0][0].data.transcription).toContain("Test medicine")
      expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
      expect(mocks.callEventCreateMany).not.toHaveBeenCalled()
      expect(mocks.recordCallCommitment).not.toHaveBeenCalled()
      expect(mocks.maybePlaceCallback).not.toHaveBeenCalled()
    })

    const lineCall = { id: "inbound-call-1", transcription: null, conversationOutcome: null,
      consentAudit: { pharmacyInboundPreview: { version: 1, grantId: "test-grant", providerCallId: callId } } }
    const usage = {
      live: { model: "gemini-3.8-live", textIn: 48434, audioIn: 9640, textOut: 1140, audioOut: 863, turns: 4 },
      tts: { model: "gemini-3.8-flash-tts", requests: 6, chars: 410, audioSeconds: 31.5 },
    }

    it("journals the line call's AI spend the station counted, once per AI leg", async () => {
      // Owner, 2026-11-11: «почему расходов 0?» — the line's Live and speech never reached the report.
      mocks.findCallLog.mockResolvedValue(lineCall)
      const body = { callId, durationSeconds: 62, usage, turns: [{ role: "customer", text: "Adefa, iki qutu." }] }
      const response = await POST(request(body))
      await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "test_preview" })
      expect(mocks.journalLineCallSpend).toHaveBeenCalledTimes(1)
      expect(mocks.journalLineCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 62, usage })

      // The station retries a result whose answer it lost: the stored one is not spent again.
      mocks.journalLineCallSpend.mockClear()
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 })
      mocks.findCallLog
        .mockResolvedValueOnce(lineCall)
        .mockResolvedValueOnce({ transcription: "Müştəri: Adefa, iki qutu.", conversationOutcome: "customer_spoke", handoffState: null })
      const replay = await POST(request(body))
      expect(replay.status).toBe(200)
      expect(mocks.journalLineCallSpend).not.toHaveBeenCalled()
    })

    it("journals the AI's second leg after an unanswered handoff, and not its replay", async () => {
      const first = "AI operator: Salam!\nMüştəri: Menecerlə danışmaq istəyirəm."
      const second = { callId, durationSeconds: 30, usage, turns: [{ role: "customer", text: "Onda iki qutu Mukorin yazın." }] }
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 })
      mocks.findCallLog
        .mockResolvedValueOnce({ ...lineCall, transcription: first, conversationOutcome: "customer_spoke" })
        .mockResolvedValueOnce({ transcription: first, conversationOutcome: "customer_spoke", handoffState: "returned" })
      expect((await POST(request(second))).status).toBe(200)
      expect(mocks.journalLineCallSpend).toHaveBeenCalledTimes(1)

      const both = `${first}\n\nMüştəri: Onda iki qutu Mukorin yazın.`
      mocks.journalLineCallSpend.mockClear()
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 })
      mocks.findCallLog
        .mockResolvedValueOnce({ ...lineCall, transcription: both, conversationOutcome: "customer_spoke" })
        .mockResolvedValueOnce({ transcription: both, conversationOutcome: "customer_spoke", handoffState: "returned" })
      expect((await POST(request(second))).status).toBe(200)
      expect(mocks.journalLineCallSpend).not.toHaveBeenCalled()
    })

    it("journals an inbound AI call that is not the line's as an AI call, once per AI leg", async () => {
      // Owner, 2026-11-22: until then an organization's AI calls left no Live spend at all.
      const body = { callId, durationSeconds: 40, providerOutcome: "connected",
        turns: [{ role: "customer", text: "Qiyməti öyrənmək istəyirəm." }] }
      expect((await POST(request(body))).status).toBe(200)
      expect(mocks.journalAiCallSpend).toHaveBeenCalledTimes(1)
      expect(mocks.journalAiCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 40, usage: undefined })
      expect(mocks.journalLineCallSpend).not.toHaveBeenCalled()

      // The station retries a result whose answer it lost: the stored one is not spent again.
      mocks.journalAiCallSpend.mockClear()
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 })
      mocks.findCallLog
        .mockResolvedValueOnce({ id: "inbound-call-1", transcription: null, conversationOutcome: null, consentAudit: null })
        .mockResolvedValueOnce({ transcription: "Müştəri: Qiyməti öyrənmək istəyirəm.", conversationOutcome: "customer_spoke", handoffState: null })
      expect((await POST(request(body))).status).toBe(200)
      expect(mocks.journalAiCallSpend).not.toHaveBeenCalled()
    })

    it("journals a call the phone agent served in the agent's row alone — never twice", async () => {
      // The agent's call runs on the station's bridge, which counts its tokens; the same result
      // must not also leave an estimate by its length.
      mocks.findCallLog.mockResolvedValue({ id: "inbound-call-1", transcription: null, conversationOutcome: null,
        consentAudit: { phoneAgent: { version: 1, providerCallId: callId, services: [{ code: "s1", pageId: "page-1" }] } } })
      const response = await POST(request({ callId, durationSeconds: 62, usage,
        turns: [{ role: "customer", text: "Sabah saat on birə yazın." }] }))
      expect(response.status).toBe(200)
      expect(mocks.journalPhoneAgentCallSpend).toHaveBeenCalledTimes(1)
      expect(mocks.journalPhoneAgentCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 62, usage })
      expect(mocks.journalAiCallSpend).not.toHaveBeenCalled()
      expect(mocks.journalLineCallSpend).not.toHaveBeenCalled()

      // Another call's marker on the row is not this call's: it is an ordinary AI call.
      mocks.journalPhoneAgentCallSpend.mockClear()
      mocks.findCallLog.mockResolvedValue({ id: "inbound-call-1", transcription: null, conversationOutcome: null,
        consentAudit: { phoneAgent: { version: 1, providerCallId: "aaaaaaaa-1111-4111-8111-111111111111", services: [] } } })
      expect((await POST(request({ callId, durationSeconds: 62, turns: [{ role: "customer", text: "Salam." }] }))).status).toBe(200)
      expect(mocks.journalPhoneAgentCallSpend).not.toHaveBeenCalled()
      expect(mocks.journalAiCallSpend).toHaveBeenCalledTimes(1)
    })

    it("journals a call in which the caller never spoke: the greeting was paid for", async () => {
      const response = await POST(request({ callId, durationSeconds: 6, providerOutcome: "connected",
        turns: [{ role: "agent", text: "Salam!" }] }))
      await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "not_applicable" })
      expect(mocks.journalAiCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 6, usage: undefined })
    })

    it("passes on the tokens of such a call the day the station counts them, the unmarked ones apart", async () => {
      const counted = { live: { ...usage.live, audioIn: 5156, otherIn: 4484, audioOut: 596, otherOut: 267 } }
      const response = await POST(request({ callId, durationSeconds: 62, usage: counted,
        turns: [{ role: "customer", text: "Qiyməti öyrənmək istəyirəm." }] }))
      expect(response.status).toBe(200)
      expect(mocks.journalAiCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 62, usage: counted })
    })

    it("rejects a usage report outside the agreed shape", async () => {
      mocks.findCallLog.mockResolvedValue(lineCall)
      for (const bad of [
        { live: { ...usage.live, extra: 1 } },
        { live: { ...usage.live, textIn: -1 } },
        { tts: { ...usage.tts, audioSeconds: "31" } },
        { live: { ...usage.live, model: "Gemini Live!" } },
        { other: {} },
      ]) {
        const response = await POST(request({ callId, durationSeconds: 62, usage: bad, turns: [{ role: "customer", text: "x" }] }))
        expect(response.status).toBe(400)
      }
      expect(mocks.journalLineCallSpend).not.toHaveBeenCalled()
    })

    it("does not analyse a call in which the customer never spoke", async () => {
      const response = await POST(request({
        callId,
        durationSeconds: 6,
        providerOutcome: "connected",
        turns: [{ role: "agent", text: "Salam!" }],
      }))

      await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "not_applicable" })
      expect(mocks.callLogUpdateMany.mock.calls[0]?.[0]?.data).toMatchObject({
        conversationOutcome: "no_customer_speech",
      })
      expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    })

    it("rejects a second, different result for the same call", async () => {
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 })
      mocks.findCallLog
        .mockResolvedValueOnce({ id: "inbound-call-1", transcription: null, conversationOutcome: null })
        .mockResolvedValueOnce({ transcription: "Müştəri: başqa söhbət", conversationOutcome: "customer_spoke" })

      const response = await POST(request({
        callId,
        durationSeconds: 40,
        providerOutcome: "connected",
        turns: [{ role: "customer", text: "Qiyməti öyrənmək istəyirəm." }],
      }))

      expect(response.status).toBe(409)
      expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    })

    it("adds the AI's second part after a handoff nobody answered, once", async () => {
      const first = "Agent: Salam!\nMüştəri: Menecerlə danışmaq istəyirəm."
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 })
      mocks.findCallLog
        .mockResolvedValueOnce({ id: "inbound-call-1", transcription: first, conversationOutcome: "customer_spoke", consentAudit: null })
        .mockResolvedValueOnce({ transcription: first, conversationOutcome: "customer_spoke", handoffState: "returned" })

      const response = await POST(request({ callId, durationSeconds: 70,
        turns: [{ role: "customer", text: "Onda iki qutu Mukorin yazın." }] }))

      expect(response.status).toBe(200)
      const append = mocks.callLogUpdateMany.mock.calls[1]?.[0]
      expect(append.where).toEqual({ ...inboundScope, id: "inbound-call-1", transcription: first, conversationOutcome: "customer_spoke" })
      expect(append.data.transcription.startsWith(`${first}\n\n`)).toBe(true)
      expect(append.data.transcription).toContain("Onda iki qutu Mukorin yazın.")
      expect(append.data.conversationOutcome).toBe("customer_spoke")

      // The same second result again changes nothing.
      mocks.callLogUpdateMany.mockClear()
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 })
      mocks.findCallLog
        .mockResolvedValueOnce({ id: "inbound-call-1", transcription: append.data.transcription, conversationOutcome: "customer_spoke", consentAudit: null })
        .mockResolvedValueOnce({ transcription: append.data.transcription, conversationOutcome: "customer_spoke", handoffState: "returned" })
      const replay = await POST(request({ callId, durationSeconds: 70,
        turns: [{ role: "customer", text: "Onda iki qutu Mukorin yazın." }] }))
      expect(replay.status).toBe(200)
      expect(mocks.callLogUpdateMany.mock.calls.filter(([args]) => "transcription" in (args.data ?? {}))).toHaveLength(1)
    })
  })

  describe("what an outbound AI call spent", () => {
    it("is journaled once, when the answered call is closed", async () => {
      // Owner, 2026-11-22: no outbound AI call reached the spend report before.
      expect((await POST(request(connectedPayload()))).status).toBe(200)
      expect(mocks.journalAiCallSpend).toHaveBeenCalledTimes(1)
      expect(mocks.journalAiCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 37, usage: undefined })
      expect(mocks.journalLineCallSpend).not.toHaveBeenCalled()
    })

    it("is not journaled again by a callback that lost the terminal claim to an earlier one", async () => {
      mocks.callLogUpdateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 })
      mocks.findCallLog.mockResolvedValue({ providerOutcome: "connected", insightsAt: null,
        transcription: "AI operator: Salam.\nMüştəri: Sabah danışaq.", duration: 37, conversationOutcome: "customer_spoke" })
      expect((await POST(request(connectedPayload()))).status).toBe(200)
      expect(mocks.journalAiCallSpend).not.toHaveBeenCalled()
    })

    it("is not journaled by a retry of a result already stored", async () => {
      mocks.findSession.mockResolvedValue(persistedConnectedSession())
      expect((await POST(request(connectedPayload()))).status).toBe(200)
      expect(mocks.journalAiCallSpend).not.toHaveBeenCalled()
    })

    it("is nothing for a call nobody answered: no conversation was opened", async () => {
      for (const providerOutcome of ["no_answer", "busy", "failed", "cancelled"]) {
        mocks.journalAiCallSpend.mockClear()
        expect((await POST(request({ callId, durationSeconds: 18, providerOutcome, turns: [] }))).status).toBe(200)
        expect(mocks.journalAiCallSpend, providerOutcome).not.toHaveBeenCalled()
      }
      expect(mocks.journalLineCallSpend).not.toHaveBeenCalled()
    })

    it("goes to the order line's own row for the line's call back to a pharmacy", async () => {
      const session = matchingSession()
      mocks.findSession.mockResolvedValue({ ...session, callLog: { ...session.callLog,
        consentAudit: { pharmacyWaitlistCallback: { version: 1, providerCallId: callId, grantId: "test-grant",
          orderOrganizationId: "org-orders", pharmacyName: null, items: [{ externalId: "item-1", name: "Adefa" }] } } } })
      const usage = { live: { textIn: 48434, audioIn: 5156, otherIn: 4484, textOut: 1140, audioOut: 596, otherOut: 267, turns: 4 },
        tts: { requests: 6, chars: 410, audioSeconds: 31.5 } }
      const response = await POST(request({ ...connectedPayload(), usage }))
      await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "test_preview" })
      expect(mocks.journalLineCallSpend).toHaveBeenCalledTimes(1)
      expect(mocks.journalLineCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 37, usage })
      expect(mocks.journalAiCallSpend).not.toHaveBeenCalled()
    })

    it("goes to the order line's own row for the line's rehearsal on a dispatcher session", async () => {
      const session = matchingSession()
      mocks.findSession.mockResolvedValue({ ...session, callLog: { ...session.callLog,
        consentAudit: { pharmacyInboundPreview: { version: 1, grantId: "test-grant", providerCallId: callId } } } })
      const usage = { live: { textIn: 48434, audioIn: 9640, textOut: 1140, audioOut: 863, turns: 4 } }
      const response = await POST(request({ ...connectedPayload(), usage }))
      await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "test_preview" })
      expect(mocks.journalLineCallSpend).toHaveBeenCalledTimes(1)
      expect(mocks.journalLineCallSpend).toHaveBeenCalledWith("org-test", { durationSeconds: 37, usage })
      expect(mocks.journalAiCallSpend).not.toHaveBeenCalled()
    })
  })

  it("also excludes a durably marked rehearsal if a dispatcher session is present", async () => {
    const session = matchingSession()
    mocks.findSession.mockResolvedValue({ ...session, callLog: { ...session.callLog,
      consentAudit: { pharmacyInboundPreview: { version: 1, grantId: "test-grant", providerCallId: callId } },
    } })
    const response = await POST(request(connectedPayload()))
    await expect(response.json()).resolves.toEqual({ success: true, analysisStatus: "test_preview" })
    expect(mocks.analyzeVoiceCall).not.toHaveBeenCalled()
    expect(mocks.recordCallCommitment).not.toHaveBeenCalled()
    expect(mocks.maybePlaceCallback).not.toHaveBeenCalled()
  })

  it("stores the media-level end evidence the PBX reports", async () => {
    const response = await POST(request({
      ...connectedPayload(),
      agentMidUtterance: true,
      recoveryAttempts: 2,
    }))

    expect(response.status).toBe(200)
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ agentMidUtterance: true, recoveryAttempts: 2 }),
    }))
  })

  it("leaves stored end evidence alone when an older PBX omits it", async () => {
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    // The fields must be absent from the update, not written as null: this is
    // the deploy window where the CRM already accepts them and the PBX does not
    // yet send them, and a null write would erase evidence from a retry.
    const [call] = mocks.callLogUpdateMany.mock.calls
    expect(call[0].data).not.toHaveProperty("agentMidUtterance")
    expect(call[0].data).not.toHaveProperty("recoveryAttempts")
    expect(call[0].data).not.toHaveProperty("providerDialStatus")
    expect(call[0].data).not.toHaveProperty("providerHangupCause")
  })

  it("stores the raw dial evidence behind a failed outcome", async () => {
    const response = await POST(request({
      callId,
      durationSeconds: 0,
      providerOutcome: "failed",
      dialStatus: "CHANUNAVAIL",
      hangupCause: "1",
      turns: [],
    }))

    expect(response.status).toBe(200)
    // The whole point of the fields: the operator reads "CHANUNAVAIL / Q.850 1"
    // from the call card instead of capturing trunk traffic.
    expect(mocks.callLogUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        providerOutcome: "failed",
        providerDialStatus: "CHANUNAVAIL",
        providerHangupCause: "1",
      }),
    }))
  })

  it("rejects dial evidence that does not look like the PBX contract", async () => {
    for (const invalid of [
      { dialStatus: "chanunavail" },
      { dialStatus: "X".repeat(33) },
      { hangupCause: "1a" },
      { hangupCause: "" },
    ]) {
      mocks.callLogUpdateMany.mockClear()
      const response = await POST(request({
        callId,
        durationSeconds: 0,
        providerOutcome: "failed",
        turns: [],
        ...invalid,
      }))
      expect(response.status).toBe(400)
      expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
    }
  })

  it("considers a callback only after the result is fully stored", async () => {
    const response = await POST(request(connectedPayload()))

    expect(response.status).toBe(200)
    // Placed last on purpose: a callback must never be the reason a transcript
    // was lost, and the trigger is handed the turns it needs to read a goodbye.
    expect(mocks.maybePlaceCallback).toHaveBeenCalledWith(expect.objectContaining({
      callLogId: "call-log-1",
      turns: connectedPayload().turns,
    }))
  })

  it("hands an unanswered call to the fallback so a spent callback reaches a person", async () => {
    mocks.findSession.mockResolvedValue(matchingSession())
    const response = await POST(request({
      callId,
      durationSeconds: 18,
      providerOutcome: "no_answer",
      turns: [],
    }))

    expect(response.status).toBe(200)
    // The fallback itself decides whether this call was a callback; the route's
    // job is only to give it the chance on every unanswered result.
    expect(mocks.recordUnansweredCallback).toHaveBeenCalledWith(expect.objectContaining({
      callLogId: "call-log-1",
    }))
  })

  it("keeps rejecting fields outside the agreed contract", async () => {
    const response = await POST(request({
      ...connectedPayload(),
      agentMidUtterance: true,
      callbackRequested: true,
    }))

    // Strictness is the reason the deploy order matters at all; a typo in a
    // future PBX build must fail loudly here rather than be silently dropped.
    expect(response.status).toBe(400)
    expect(mocks.callLogUpdateMany).not.toHaveBeenCalled()
  })
})
