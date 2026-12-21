// @vitest-environment jsdom

/**
 * A call's card in the journal, read by a colleague and by the people the words are for (owner 2026-12-21:
 * «Руководитель и сам сотрудник»). The real component in the real Azerbaijani catalogue; the server is stood
 * in at `fetch` with the two rows `/api/v1/calls` answers with (src/lib/calls/access.ts, exposeCallForClient).
 * Which reader gets which row is checked on a real Postgres in call-track-recordings-postgres.test.ts.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => "/support/voip",
}))

import { CallJournalDetail } from "@/components/voip/call-journal-detail"
import az from "../../messages/az.json"

const NOTE_FOR_COLLEAGUE = "Bu zəngin yazısı və mətni komanda rəhbəri və zəngi aparan əməkdaş üçündür."
const base = { id: "c-staff", direction: "outbound", status: "completed", duration: 80, notes: "Sabah yenidən zəng etməli" }
const CLOSED = { ...base, transcription: null, insights: null, insightsAt: null, hasRecording: false, recordingPlaybackUrl: null, keptForLeadAndOperator: true }
const OPEN = { ...base, transcription: "Müştəri: Salam, sifarişim gəlməyib.\nOperator: Salam, yoxlayıram.", insights: null, hasRecording: true, recordingPlaybackUrl: "/api/v1/calls/c-staff/recording", keptForLeadAndOperator: false }
// A call nobody transcribed: the old words stay for it.
const PLAIN = { ...base, transcription: null, insights: null, hasRecording: false, recordingPlaybackUrl: null, keptForLeadAndOperator: false }

let root: Root
let host: HTMLElement

async function show(row: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: [row] }), { status: 200, headers: { "content-type": "application/json" } })))
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" }, createElement(CallJournalDetail)))
  })
  await vi.waitFor(() => expect(host.textContent).not.toContain(az.voip.journal.loading))
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.history.replaceState(null, "", "/support/voip?call=c-staff")
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe("a recorded call of an employee, opened from the journal", () => {
  it("tells a colleague who the recording and the text are for — not that there are none", async () => {
    await show(CLOSED)
    expect(host.querySelector('[data-testid="call-for-lead-and-operator"]')?.textContent).toBe(NOTE_FOR_COLLEAGUE)
    expect(host.textContent).not.toContain(az.voip.journal.transcriptUnavailable)
    expect(host.querySelector("audio")).toBeNull()
    expect(host.querySelector("pre")).toBeNull()
  })

  it("shows the team's lead and the employee the words and the recording", async () => {
    await show(OPEN)
    expect(host.querySelector('[data-testid="call-for-lead-and-operator"]')).toBeNull()
    expect(host.querySelector("pre")?.textContent).toContain("sifarişim gəlməyib")
    expect(host.textContent).not.toContain(NOTE_FOR_COLLEAGUE)
  })

  it("still says «no transcript» about a call that has none", async () => {
    await show(PLAIN)
    expect(host.querySelector('[data-testid="call-for-lead-and-operator"]')).toBeNull()
    expect(host.textContent).toContain(az.voip.journal.transcriptUnavailable)
  })
})
