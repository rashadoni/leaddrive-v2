import { describe, expect, it } from "vitest"

import { accessibleCallWhere, aiCallOwnershipWhere, callAccessScope, canReadCall, exposeCallForClient, mayHearStaffCall } from "@/lib/calls/access"

const LEAD = { role: "manager", userId: "lead-1" } as const

describe("call access helpers", () => {
  it("classifies calls by the most specific customer module scope", () => {
    expect(callAccessScope({ ticketId: "ticket-1", conversationId: "conversation-1" })).toBe("tickets")
    expect(callAccessScope({ conversationId: "conversation-1" })).toBe("inbox")
    expect(callAccessScope({ dealId: "deal-1", contactId: "contact-1" })).toBe("deals")
    expect(callAccessScope({ contactId: "contact-1" })).toBe("contacts")
    expect(callAccessScope({})).toBe("voip")
  })

  it("does not expose provider recording URLs to the client", () => {
    const exposed = exposeCallForClient({
      id: "call-1",
      status: "completed",
      recordingUrl: "https://provider.example/recording.mp3",
      leadCallClaimToken: "lead-claim-secret",
      browserAnswerClaimToken: "browser-answer-secret",
      trackRecording: null,
    }, LEAD)

    expect("recordingUrl" in exposed).toBe(false)
    expect("leadCallClaimToken" in exposed).toBe(false)
    expect("browserAnswerClaimToken" in exposed).toBe(false)
    expect(exposed.hasRecording).toBe(true)
    expect(exposed.recordingPlaybackUrl).toBe("/api/v1/calls/call-1/recording")
  })

  it("keeps the protected playback path stable for ids that need encoding", () => {
    const exposed = exposeCallForClient({
      id: "call/with space",
      recordingUrl: "https://provider.example/recording.mp3",
      trackRecording: null,
    }, LEAD)

    expect(exposed.recordingPlaybackUrl).toBe("/api/v1/calls/call%2Fwith%20space/recording")
  })

  it("lets ticketing-only users play ticket calls without opening inbox or global VoIP recordings", () => {
    expect(canReadCall("ticketing", { ticketId: "ticket-1" })).toBe(true)
    expect(canReadCall("ticketing", { conversationId: "conversation-1" })).toBe(false)
    expect(canReadCall("ticketing", {})).toBe(false)
  })

  it("keeps AI calls private to the initiating salesperson", () => {
    const ownAiCall = { leadId: "lead-1", callMode: "ai", userId: "sales-1" }
    expect(canReadCall("sales", ownAiCall, "sales-1")).toBe(true)
    expect(canReadCall("sales", ownAiCall, "sales-2")).toBe(false)
    expect(canReadCall("manager", ownAiCall, "manager-1")).toBe(true)

    expect(accessibleCallWhere("sales", "sales-1")).toEqual(expect.objectContaining({
      AND: expect.arrayContaining([
        expect.objectContaining({
          OR: expect.arrayContaining([{ callMode: "ai", userId: "sales-1" }]),
        }),
      ]),
    }))
    expect(aiCallOwnershipWhere("manager", "manager-1")).toEqual({})
  })

  // Owner 2026-12-21: «Руководитель и сам сотрудник» — the recording and the words of an employee's call
  // that CRM recorded as two tracks are closed to colleagues.
  describe("an employee's recorded call", () => {
    const recorded = { userId: "sales-1", trackRecording: { id: "tracks-1" } }

    it("is heard by the team's lead and by the employee who was on it, and by no colleague", () => {
      expect(mayHearStaffCall({ role: "manager", userId: "lead-1" }, recorded)).toBe(true)
      expect(mayHearStaffCall({ role: "admin", userId: "admin-1" }, recorded)).toBe(true)
      expect(mayHearStaffCall({ role: "superadmin", userId: "root-1" }, recorded)).toBe(true)
      expect(mayHearStaffCall({ role: "sales", userId: "sales-1" }, recorded)).toBe(true)
      expect(mayHearStaffCall({ role: "sales", userId: "sales-2" }, recorded)).toBe(false)
      expect(mayHearStaffCall({ role: "support", userId: "support-1" }, recorded)).toBe(false)
      expect(mayHearStaffCall({ role: "viewer", userId: "viewer-1" }, recorded)).toBe(false)
    })

    it("is nobody's when nobody is named: a call with no employee, a reader with no id", () => {
      expect(mayHearStaffCall({ role: "sales", userId: null }, { userId: null, trackRecording: { id: "tracks-1" } })).toBe(false)
      expect(mayHearStaffCall({ role: "sales" }, { trackRecording: { id: "tracks-1" } })).toBe(false)
      expect(mayHearStaffCall({ role: "manager" }, { userId: null, trackRecording: { id: "tracks-1" } })).toBe(true)
    })

    it("leaves every other call as it was: the rule is about the recordings CRM makes of its own people", () => {
      expect(mayHearStaffCall({ role: "sales", userId: "sales-2" }, { userId: "sales-1", trackRecording: null })).toBe(true)
      expect(mayHearStaffCall({ role: "viewer" }, { userId: null, trackRecording: null })).toBe(true)
    })

    it("reaches a colleague's screen without the recording, the words and what was written from them", () => {
      const row = {
        id: "call-7", status: "completed", notes: "Müştəri sabah zəng edəcək", disposition: "callback",
        recordingUrl: "station-recording:v1", transcription: "Müştəri: Salam\nOperator: Salam",
        insights: { version: 1, summary: "Sifariş gecikir" }, insightsAt: new Date("2026-12-21T08:00:00Z"),
        ...recorded,
      }
      const colleague = exposeCallForClient(row, { role: "sales", userId: "sales-2" })
      expect(colleague).toMatchObject({
        id: "call-7", hasRecording: false, recordingPlaybackUrl: null, transcription: null, insights: null, insightsAt: null,
        keptForLeadAndOperator: true,
        // What a person noted about the call is not the call's words.
        notes: "Müştəri sabah zəng edəcək", disposition: "callback",
      })
      expect("trackRecording" in colleague).toBe(false)
      expect("recordingUrl" in colleague).toBe(false)

      for (const viewer of [{ role: "manager", userId: "lead-1" }, { role: "sales", userId: "sales-1" }] as const) {
        expect(exposeCallForClient(row, viewer)).toMatchObject({
          hasRecording: true, recordingPlaybackUrl: "/api/v1/calls/call-7/recording",
          transcription: row.transcription, insights: row.insights, keptForLeadAndOperator: false,
        })
      }
      // The row a query returned is not changed under the caller.
      expect(row.transcription).toContain("Salam")
    })
  })
})
