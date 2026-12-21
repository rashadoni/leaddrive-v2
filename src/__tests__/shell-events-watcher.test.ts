/**
 * The shell event watcher: one look at the database every two seconds for all
 * connected organisations, and an event only for what a tab would see change.
 *
 * Prisma is a stub that answers like the real tables do for its queries;
 * the test moves rows in and out of it and reads which events come out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type CallRow = { id: string; organizationId: string; status: string; claimedByUserId: string | null; browserAnswerClaimExpiresAt: Date | null }
type Recent = { organizationId: string; userId?: string; count: number; newest: Date }

const db = vi.hoisted(() => ({
  calls: [] as CallRow[],
  notifications: [] as Recent[],
  tickets: [] as Recent[],
  chats: [] as Recent[],
  purchaseOrders: [] as Recent[],
  purchaseRequests: [] as Recent[],
  conversations: [] as Recent[],
  discussions: [] as Recent[],
  fail: false,
  queries: 0,
}))

vi.mock("@/lib/prisma", () => {
  const inOrgs = (where: { organizationId: { in: string[] } }, row: { organizationId: string }) => where.organizationId.in.includes(row.organizationId)
  const guard = () => {
    db.queries += 1
    if (db.fail) throw new Error("database unavailable")
  }
  return {
    prisma: {
      callLog: {
        findMany: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.calls.filter((row) => inOrgs(where, row))
        }),
      },
      notification: {
        groupBy: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.notifications.filter((row) => inOrgs(where, row)).map((row) => ({
            organizationId: row.organizationId, userId: row.userId, _count: { _all: row.count }, _max: { createdAt: row.newest },
          }))
        }),
      },
      ticket: {
        groupBy: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.tickets.filter((row) => inOrgs(where, row)).map((row) => ({
            organizationId: row.organizationId, _count: { _all: row.count }, _max: { createdAt: row.newest },
          }))
        }),
      },
      webChatSession: {
        groupBy: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.chats.filter((row) => inOrgs(where, row)).map((row) => ({
            organizationId: row.organizationId, _count: { _all: row.count }, _max: { lastMessageAt: row.newest },
          }))
        }),
      },
      purchaseOrder: {
        groupBy: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.purchaseOrders.filter((row) => inOrgs(where, row)).map((row) => ({
            organizationId: row.organizationId, _count: { _all: row.count }, _max: { updatedAt: row.newest },
          }))
        }),
      },
      teamThread: {
        groupBy: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.discussions.filter((row) => inOrgs(where, row)).map((row) => ({
            organizationId: row.organizationId, _count: { _all: row.count }, _max: { changedAt: row.newest },
          }))
        }),
      },
      socialConversation: {
        groupBy: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.conversations.filter((row) => inOrgs(where, row)).map((row) => ({
            organizationId: row.organizationId, _count: { _all: row.count }, _max: { lastMessageAt: row.newest },
          }))
        }),
      },
      purchaseRequest: {
        groupBy: vi.fn(async ({ where }: { where: { organizationId: { in: string[] } } }) => {
          guard()
          return db.purchaseRequests.filter((row) => inOrgs(where, row)).map((row) => ({
            organizationId: row.organizationId, _count: { _all: row.count }, _max: { updatedAt: row.newest },
          }))
        }),
      },
    },
  }
})

import { resetShellEventWatcherForTests, subscribeShellEvents, SHELL_WATCH_TICK_MS, type ShellEvent } from "@/lib/shell-events/watcher"

const ORG = "synthetic-org-a"
const OTHER_ORG = "synthetic-org-b"
const at = (iso: string) => new Date(iso)

async function tick(times = 1) {
  for (let turn = 0; turn < times; turn += 1) await vi.advanceTimersByTimeAsync(SHELL_WATCH_TICK_MS)
}

function listen(orgId = ORG) {
  const heard: ShellEvent[] = []
  const subscription = subscribeShellEvents(orgId, (event) => heard.push(event))
  return { heard, ...subscription }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(at("2026-10-27T09:00:00.000Z"))
  db.calls = []
  db.notifications = []
  db.tickets = []
  db.chats = []
  db.purchaseOrders = []
  db.purchaseRequests = []
  db.conversations = []
  db.discussions = []
  db.fail = false
  db.queries = 0
  vi.clearAllMocks()
  resetShellEventWatcherForTests()
})

afterEach(() => {
  resetShellEventWatcherForTests()
  vi.useRealTimers()
})

describe("shell event watcher", () => {
  it("records what is there on connect without announcing it, and is ready after that look", async () => {
    db.calls = [{ id: "call-1", organizationId: ORG, status: "ringing", claimedByUserId: null, browserAnswerClaimExpiresAt: null }]
    db.tickets = [{ organizationId: ORG, count: 2, newest: at("2026-10-27T08:58:00.000Z") }]
    const tab = listen()
    let ready = false
    void tab.ready.then(() => { ready = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(ready).toBe(true)
    await tick(3)
    expect(tab.heard).toEqual([])
  })

  it("announces a call that starts ringing, a claim that lapses, and a call that ends", async () => {
    const tab = listen()
    await vi.advanceTimersByTimeAsync(0)

    db.calls = [{ id: "call-1", organizationId: ORG, status: "ringing", claimedByUserId: null, browserAnswerClaimExpiresAt: null }]
    await tick()
    expect(tab.heard).toEqual([{ kind: "calls" }])

    // A seller claims it for 30 s. Nothing is written when the claim lapses —
    // the watcher still sees the call become free again.
    db.calls = [{ ...db.calls[0], claimedByUserId: "synthetic-user-b", browserAnswerClaimExpiresAt: at("2026-10-27T09:00:30.000Z") }]
    await tick()
    expect(tab.heard).toHaveLength(2)
    await tick(15)
    expect(tab.heard).toHaveLength(3)

    db.calls = []
    await tick()
    expect(tab.heard).toEqual([{ kind: "calls" }, { kind: "calls" }, { kind: "calls" }, { kind: "calls" }])
    await tick(5)
    expect(tab.heard).toHaveLength(4)
  })

  it("announces a new ticket or chat message, and stays quiet when the window only empties", async () => {
    db.tickets = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T08:55:00.000Z") }]
    const tab = listen()
    await vi.advanceTimersByTimeAsync(0)

    db.tickets = [{ organizationId: ORG, count: 2, newest: at("2026-10-27T09:00:01.000Z") }]
    await tick()
    expect(tab.heard).toEqual([{ kind: "tickets" }])

    // A row stamped in the server's local clock sorts an hour ahead; the next
    // ticket is still news, by the count.
    db.tickets = [{ organizationId: ORG, count: 3, newest: at("2026-10-27T10:00:05.000Z") }]
    await tick()
    db.tickets = [{ organizationId: ORG, count: 4, newest: at("2026-10-27T10:00:05.000Z") }]
    await tick()
    expect(tab.heard.filter((event) => event.kind === "tickets")).toHaveLength(3)

    db.tickets = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T10:00:05.000Z") }]
    await tick()
    db.tickets = []
    await tick()
    expect(tab.heard.filter((event) => event.kind === "tickets")).toHaveLength(3)

    db.chats = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T09:00:20.000Z") }]
    await tick()
    expect(tab.heard.at(-1)).toEqual({ kind: "webchat" })
  })

  it("announces a colleague's message in a record's «Müzakirə», and a change of one already there", async () => {
    db.discussions = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T08:59:00.000Z") }]
    const tab = listen()
    await vi.advanceTimersByTimeAsync(0)
    await tick()
    expect(tab.heard).toEqual([])
    db.discussions = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T09:00:03.000Z") }]
    await tick()
    expect(tab.heard).toEqual([{ kind: "teamchat" }])
  })

  it("names the recipients of new notifications", async () => {
    db.notifications = [{ organizationId: ORG, userId: "synthetic-user-a", count: 1, newest: at("2026-10-27T08:59:00.000Z") }]
    const tab = listen()
    await vi.advanceTimersByTimeAsync(0)

    db.notifications = [
      { organizationId: ORG, userId: "synthetic-user-a", count: 1, newest: at("2026-10-27T08:59:00.000Z") },
      { organizationId: ORG, userId: "synthetic-user-b", count: 1, newest: at("2026-10-27T09:00:01.000Z") },
      { organizationId: ORG, userId: "", count: 1, newest: at("2026-10-27T09:00:01.000Z") },
    ]
    await tick()
    expect(tab.heard).toEqual([{ kind: "notifications", userIds: ["synthetic-user-b", ""] }])
  })

  it("keeps organisations apart", async () => {
    const mine = listen(ORG)
    const theirs = listen(OTHER_ORG)
    await vi.advanceTimersByTimeAsync(0)
    db.calls = [{ id: "call-b", organizationId: OTHER_ORG, status: "ringing", claimedByUserId: null, browserAnswerClaimExpiresAt: null }]
    await tick()
    expect(mine.heard).toEqual([])
    expect(theirs.heard).toEqual([{ kind: "calls" }])
  })

  it("looks once per tick for everyone, and not at all with nobody connected", async () => {
    const tabs = Array.from({ length: 50 }, () => listen())
    await vi.advanceTimersByTimeAsync(0)
    db.queries = 0
    await tick(5)
    // Eight queries a look: calls, notifications, tickets, chats, purchase orders and requests, conversations, discussions.
    expect(db.queries).toBe(5 * 8)

    for (const tab of tabs) tab.unsubscribe()
    db.queries = 0
    await tick(10)
    expect(db.queries).toBe(0)
  })

  it("says ready only after a look that worked, and keeps watching through a failing database", async () => {
    db.fail = true
    const tab = listen()
    let ready = false
    void tab.ready.then(() => { ready = true })
    await vi.advanceTimersByTimeAsync(0)
    await tick(2)
    expect(ready).toBe(false) // the tab polls meanwhile (its own 4 s fallback)

    db.fail = false
    await tick() // the first good look is the baseline
    expect(ready).toBe(true)
    db.calls = [{ id: "call-1", organizationId: ORG, status: "ringing", claimedByUserId: null, browserAnswerClaimExpiresAt: null }]
    await tick()
    expect(tab.heard).toEqual([{ kind: "calls" }])
  })

  it("gives up on a look that hangs and goes on with the next", async () => {
    const tab = listen()
    await vi.advanceTimersByTimeAsync(0)
    const { prisma } = await import("@/lib/prisma")
    vi.mocked(prisma.callLog.findMany).mockImplementationOnce(() => new Promise(() => {}) as never)
    await tick()
    await vi.advanceTimersByTimeAsync(15_000)
    db.calls = [{ id: "call-1", organizationId: ORG, status: "ringing", claimedByUserId: null, browserAnswerClaimExpiresAt: null }]
    await tick(2)
    expect(tab.heard).toEqual([{ kind: "calls" }])
  })

  it("asks only for what is recent: the popup's own call window, rows of the last 10 minutes", async () => {
    listen()
    await vi.advanceTimersByTimeAsync(0)
    const { prisma } = await import("@/lib/prisma")
    const callsWhere = vi.mocked(prisma.callLog.findMany).mock.calls[0][0] as { where: { status: { in: string[] }; OR: Array<Record<string, { gte: Date }>> }; take: number }
    expect(callsWhere.where.status.in).toEqual(["ringing", "answering", "in-progress", "initiated"])
    // Started in the last five minutes — or handed by the AI to a person in them.
    expect(callsWhere.where.OR.map((clause) => Object.fromEntries(Object.entries(clause).map(([field, range]) => [field, range.gte.toISOString()])))).toEqual([
      { startedAt: "2026-10-27T08:55:00.000Z" },
      { handoffRequestedAt: "2026-10-27T08:55:00.000Z" },
    ])
    expect(callsWhere.take).toBe(500)
    for (const [model, field] of [["notification", "createdAt"], ["ticket", "createdAt"], ["webChatSession", "lastMessageAt"], ["socialConversation", "lastMessageAt"]] as const) {
      const where = (vi.mocked(prisma[model].groupBy).mock.calls[0][0] as { where: Record<string, { gt: Date }> }).where
      expect({ model, since: where[field].gt.toISOString() }).toEqual({ model, since: "2026-10-27T08:50:00.000Z" })
    }
  })

  it("announces a purchase request or order that moved, so both departments read the deal again", async () => {
    const { heard } = listen()
    await tick()
    expect(heard).toEqual([])
    db.purchaseOrders = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T09:00:03.000Z") }]
    await tick()
    expect(heard).toEqual([{ kind: "procurement" }])
    db.purchaseRequests = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T09:00:05.000Z") }]
    await tick()
    expect(heard).toEqual([{ kind: "procurement" }, { kind: "procurement" }])
    await tick()
    expect(heard).toHaveLength(2)
  })

  it("announces a customer message in a social conversation, so the menu's inbox badge reads again", async () => {
    const { heard } = listen()
    await tick()
    db.conversations = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T09:00:03.000Z") }]
    await tick()
    expect(heard).toEqual([{ kind: "inbox" }])
    await tick()
    expect(heard).toHaveLength(1)
    // Another message in the same conversation: one row, its time moved.
    db.conversations = [{ organizationId: ORG, count: 1, newest: at("2026-10-27T09:00:07.000Z") }]
    await tick()
    expect(heard).toEqual([{ kind: "inbox" }, { kind: "inbox" }])
  })
})
