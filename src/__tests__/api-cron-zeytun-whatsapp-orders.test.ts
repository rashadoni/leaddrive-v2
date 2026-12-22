/**
 * The order agent's schedule answers every line's organization. Found 2026-12-14 on the demo organization: the
 * webhook hands a pharmacy's answer to a call's order over on any number (whatsapp-orders/review.ts), and only
 * the first line's chats were read — the second organization's pharmacy wrote a correction into silence.
 */
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const runs = vi.hoisted(() => ({ seen: [] as unknown[], waiting: {} as Record<string, number>, fails: "", retry: 0 }))
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: vi.fn() }))
vi.mock("@/lib/cron-auth", () => ({ requireCronAuth: () => null }))
vi.mock("@/lib/prisma", () => ({ prisma: { organization: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ settings:
  where.id === "org-demo" ? { pharmacyPhoneOrders: { lineSpeech: { company: "Avromed", greeting: "", closing: "", manner: "", knowledge: "", rules: "" } } } : {} })) } } }))
vi.mock("@/lib/rls-context", () => ({ runWithTenant: (_org: string, work: () => unknown) => work() }))
vi.mock("@/lib/ai/gateway", () => ({ aiKeyOrRefusal: vi.fn(), isAiUnavailable: vi.fn() }))
vi.mock("@/lib/inbox/escalation", () => ({ notifyConversationNeedsPerson: vi.fn() }))
vi.mock("@/lib/inbox/send-conversation-reply", () => ({ sendConversationReply: vi.fn() }))
vi.mock("@/lib/pharmacy-orders/manager-notice", () => ({ announceCallOrder: vi.fn() }))
vi.mock("@/lib/voice-agent/pharmacy/line-order-organizations", () => ({ lineHosts: async () => [{ line: "org-first" }, { line: "org-demo" }] }))
vi.mock("@/lib/pharmacy-orders/whatsapp-orders/agent", () => ({ CHAT_ORDER_QUIET_MS: 0, CHAT_ORDER_RETRY_MS: 60_000, runChatOrders: vi.fn(async (deps: {
  host: { line: string }; company: (organizationId: string) => Promise<string> }) => {
  runs.seen.push([deps.host.line, await deps.company(deps.host.line)])
  if (runs.fails === deps.host.line) throw new Error("down")
  return { status: "ran", turns: [{ conversationId: deps.host.line, status: deps.host.line === "org-demo" && runs.retry-- > 0 ? "retrying" : "answered" }], waiting: runs.waiting[deps.host.line] ?? 0 }
}) }))

import { after } from "next/server"
import { POST } from "@/app/api/cron/zeytun-whatsapp-orders/route"

const tick = async () => (await POST(new NextRequest("http://localhost/api/cron/zeytun-whatsapp-orders", { method: "POST" }))).json()
beforeEach(() => { runs.seen = []; runs.waiting = {}; runs.fails = ""; runs.retry = 0; vi.mocked(after).mockClear() })

describe("orders written in WhatsApp, on schedule", () => {
  it("answers the chats of every line's organization, each in its company's name", async () => {
    expect(await tick()).toEqual({ status: "ran", turns: ["answered", "answered"] })
    expect(runs.seen).toEqual([["org-first", ""], ["org-demo", "Avromed"]])
    expect(after).not.toHaveBeenCalled()
  })

  it("comes back for a chat of the second organization that waits, and one line's failure does not stop the other", async () => {
    runs.waiting = { "org-demo": 1 }
    runs.fails = "org-first"
    expect(await tick()).toEqual({ status: "failed", turns: ["answered"] })
    expect(after).toHaveBeenCalledTimes(1)
  })

  it("comes back a minute later for a chat the model gave no answer to, and only then", async () => {
    vi.useFakeTimers()
    try {
      runs.retry = 1
      expect(await tick()).toEqual({ status: "ran", turns: ["answered", "retrying"] })
      const rest = (vi.mocked(after).mock.calls[0][0] as () => Promise<void>)()
      await vi.advanceTimersByTimeAsync(59_000)
      expect(runs.seen).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(2_000)
      await rest
      expect(runs.seen).toHaveLength(4)
    } finally { vi.useRealTimers() }
  })
})
