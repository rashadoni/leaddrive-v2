/**
 * The number on «Gələn qutusu» in the menu (GET /api/v1/inbox/unread-count,
 * lib/inbox/unread-conversations) on a real Postgres, connected as an application role without
 * BYPASSRLS, the tables under the standard tenant policy — the real routes, only the browser session
 * stubbed.
 *
 * Owner 2026-12-02: the list showed an unread conversation and the menu showed nothing. The badge
 * counted inbox notifications, and those go to the assignee and participants only — an unassigned
 * conversation notified nobody. Now it counts conversations with an unread customer message that are
 * this person's to answer:
 *  - unassigned ones, their own and ones they take part in — not a colleague's;
 *  - one customer writing on two channels is one conversation, as in the list;
 *  - an e-mail with no stored conversation counts, nobody being assigned to it;
 *  - not a read one, a closed one, one snoozed into the future, one in the trash, a message the
 *    WhatsApp history import wrote, a page hidden from this person, another organization's;
 *  - not a message older than the list's window: the list could not show it, so nobody could clear it;
 *  - opening the conversation (the list's own mark-read) takes it off the number.
 *
 * Set INBOX_UNREAD_BADGE_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55497:5432 postgres:16
 *   INBOX_UNREAD_BADGE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55497/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Inbox unread
 * badge database gate»), where `INBOX_UNREAD_BADGE_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.INBOX_UNREAD_BADGE_TEST_DATABASE_URL
if (!adminUrl && process.env.INBOX_UNREAD_BADGE_DB_GATE === "required") {
  throw new Error("INBOX_UNREAD_BADGE_TEST_DATABASE_URL is required by the inbox unread badge database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.INBOX_UNREAD_BADGE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `inbox_unread_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "inbox-unread-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

/** The browser session the routes see. */
const browser = vi.hoisted(() => ({
  current: null as null | {
    orgId: string; userId: string; role: string; email: string; name: string
    principalType: "session"; hiddenChannelConfigIds?: string[]
  },
}))
vi.mock("@/lib/api-auth", () => {
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async () => browser.current ?? unauthorized()),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["social_conversations", "channel_messages", "conversation_participants"]

const ORG = "org-unread"
const OTHER = "org-unread-other"
const ME = "user-ur-me"
const COLLEAGUE = "user-ur-colleague"
const SELLER = "user-ur-seller" // an admin hid the Instagram page from this one
const OTHER_ADMIN = "user-ur-other-admin"
const WA = "cfg-ur-wa"
const IG = "cfg-ur-ig"
const CONTACT = "contact-ur-two-channels"

const C_NOBODY = "conv-ur-nobody" // unassigned
const C_MINE = "conv-ur-mine"
const C_COLLEAGUE = "conv-ur-colleague"
const C_PART = "conv-ur-part" // a colleague's, ME takes part in it
const C_READ = "conv-ur-read" // unassigned, already read
const C_RESOLVED = "conv-ur-resolved"
const C_SNOOZED = "conv-ur-snoozed"
const C_TRASH = "conv-ur-trash"
const C_HISTORY = "conv-ur-history" // only what the WhatsApp history import wrote
const C_IG = "conv-ur-ig" // the customer's Instagram, tied to CONTACT
const C_WA_SAME = "conv-ur-wa-same" // the same customer's WhatsApp
const C_OLD = "conv-ur-old" // unread, but 510 newer messages push it out of the list's window
const C_OTHER = "conv-ur-other-org"

const NOW = new Date(Math.floor(Date.now() / 60_000) * 60_000)
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)
const NEXT_WEEK = new Date(NOW.getTime() + 7 * 24 * 3_600_000)

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "inbox-unread-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

function tenantPolicy(table: string): string {
  return `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
}

type Row = { socialConversationId?: string | null; unreadCount?: number; messages: Array<{ id: string; direction: string; status?: string }> }

;(scratch ? describe : describe.skip)("the menu's inbox number — on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let badge!: typeof import("@/app/api/v1/inbox/unread-count/route")
  let inbox!: typeof import("@/app/api/v1/inbox/route")
  let createdDb = false
  let createdRole = false

  const as = (orgId: string, userId: string, role = "sales", hiddenChannelConfigIds?: string[]) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session", hiddenChannelConfigIds }
  }
  const bypass = <T,>(fn: () => Promise<T>): Promise<T> => rls.runWithRlsBypass(fn) as Promise<T>
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  })
  async function count(): Promise<number> {
    const res = await badge.GET(request("/api/v1/inbox/unread-count"), undefined as never)
    expect(res.status).toBe(200)
    return (await res.json()).data.count as number
  }
  async function list(): Promise<Row[]> {
    const res = await inbox.GET(request("/api/v1/inbox"), undefined as never)
    expect(res.status).toBe(200)
    return (await res.json()).data.conversations as Row[]
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'inbox-unread-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    badge = await import("@/app/api/v1/inbox/unread-count/route")
    inbox = await import("@/app/api/v1/inbox/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) await prisma.organization.create({ data: { id, name: id, slug: id } })
      const people: Array<[string, string, string]> = [
        [ME, ORG, "sales"], [COLLEAGUE, ORG, "sales"], [SELLER, ORG, "sales"], [OTHER_ADMIN, OTHER, "admin"],
      ]
      for (const [id, organizationId, role] of people) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name: id, role, passwordHash: "x" } })
      }
      await prisma.channelConfig.createMany({
        data: [
          { id: WA, organizationId: ORG, channelType: "whatsapp", configName: "Mağaza WhatsApp", phoneNumber: "+994121234567" },
          { id: IG, organizationId: ORG, channelType: "instagram", configName: "magaza.baku", pageId: "ig-page" },
        ],
      })
      await prisma.contact.create({ data: { id: CONTACT, organizationId: ORG, fullName: "Tural Əliyev" } })

      const conv = (id: string, platform: string, channelConfigId: string, assignedTo: string | null, extra: Record<string, unknown> = {}) => ({
        id, organizationId: ORG, platform, externalId: id, channelConfigId, assignedTo, contactName: id, lastMessageAt: hoursAgo(1), ...extra,
      })
      await prisma.socialConversation.createMany({
        data: [
          conv(C_NOBODY, "whatsapp", WA, null),
          conv(C_MINE, "whatsapp", WA, ME),
          conv(C_COLLEAGUE, "whatsapp", WA, COLLEAGUE),
          conv(C_PART, "whatsapp", WA, COLLEAGUE),
          conv(C_READ, "whatsapp", WA, null),
          conv(C_RESOLVED, "whatsapp", WA, null, { status: "resolved", closedAt: hoursAgo(1) }),
          conv(C_SNOOZED, "whatsapp", WA, null, { snoozedUntil: NEXT_WEEK }),
          conv(C_TRASH, "whatsapp", WA, null, { deletedAt: hoursAgo(1), deletedBy: COLLEAGUE }),
          conv(C_HISTORY, "whatsapp", WA, null),
          conv(C_IG, "instagram", IG, null, { contactId: CONTACT }),
          conv(C_WA_SAME, "whatsapp", WA, null, { contactId: CONTACT }),
          conv(C_OLD, "whatsapp", WA, null),
          { ...conv(C_OTHER, "whatsapp", WA, null), organizationId: OTHER, channelConfigId: null },
        ],
      })
      await prisma.conversationParticipant.create({ data: { organizationId: ORG, socialConversationId: C_PART, userId: ME, addedBy: COLLEAGUE } })

      const message = (id: string, conversationId: string | null, channelType: string, channelConfigId: string | null, createdAt: Date, extra: Record<string, unknown> = {}) => ({
        id, organizationId: ORG, conversationId, channelType, channelConfigId, direction: "inbound", body: id, createdAt,
        from: `customer-${conversationId ?? id}`, to: "business", status: "delivered", metadata: {}, ...extra,
      })
      await prisma.channelMessage.createMany({
        data: [
          // Twice from the same customer: still one conversation.
          message("m-ur-nobody-1", C_NOBODY, "whatsapp", WA, hoursAgo(1.2)),
          message("m-ur-nobody-2", C_NOBODY, "whatsapp", WA, hoursAgo(1.1)),
          message("m-ur-mine", C_MINE, "whatsapp", WA, hoursAgo(1)),
          message("m-ur-colleague", C_COLLEAGUE, "whatsapp", WA, hoursAgo(1)),
          message("m-ur-part", C_PART, "whatsapp", WA, hoursAgo(1)),
          message("m-ur-read", C_READ, "whatsapp", WA, hoursAgo(1), { status: "read" }),
          message("m-ur-resolved", C_RESOLVED, "whatsapp", WA, hoursAgo(1)),
          message("m-ur-snoozed", C_SNOOZED, "whatsapp", WA, hoursAgo(1)),
          message("m-ur-trash", C_TRASH, "whatsapp", WA, hoursAgo(1)),
          message("m-ur-history", C_HISTORY, "whatsapp", WA, hoursAgo(1), { historyImportedAt: hoursAgo(0.5) }),
          message("m-ur-ig", C_IG, "instagram", IG, hoursAgo(1), { from: "ig-sender" }),
          message("m-ur-wa-same", C_WA_SAME, "whatsapp", WA, hoursAgo(1), { contactId: CONTACT, from: "994500000099" }),
          // An e-mail: no stored conversation, nobody assigned.
          message("m-ur-mail", null, "email", null, hoursAgo(1), { from: "client@example.test" }),
          message("m-ur-old", C_OLD, "whatsapp", WA, hoursAgo(48)),
          // The organization kept writing: 510 newer replies push the old one out of the list's window.
          ...Array.from({ length: 510 }, (_, index) =>
            message(`m-ur-busy-${index}`, C_READ, "whatsapp", WA, new Date(hoursAgo(2).getTime() - index * 60_000), {
              direction: "outbound", from: "business", to: `customer-${C_READ}`,
            })),
          { ...message("m-ur-other", C_OTHER, "whatsapp", null, hoursAgo(1)), organizationId: OTHER },
        ],
      })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  }, 60_000)

  it("keeps the tables under FORCE RLS with the standard tenant policy", async () => {
    const tables = await bypass(() => prisma.$queryRaw<Array<{ relname: string; forced: boolean }>>`
      SELECT relname, relforcerowsecurity AS forced FROM pg_class WHERE relname = ANY(${RLS_TABLES}) ORDER BY relname`)
    expect(tables).toEqual([...RLS_TABLES].sort().map((relname) => ({ relname, forced: true })))
  })

  it("counts the unassigned, one's own and the ones one takes part in — not a colleague's", async () => {
    // nobody, mine, part, the two-channel customer once, the e-mail.
    as(ORG, ME)
    expect(await count()).toBe(5)
    // nobody, colleague's, part (hers), the customer, the e-mail.
    as(ORG, COLLEAGUE)
    expect(await count()).toBe(5)
  })

  it("counts only what the list itself shows as unread", async () => {
    as(ORG, ME)
    const unreadRows = (await list()).filter((row) => (row.unreadCount ?? 0) > 0)
    const shown = new Set(unreadRows.map((row) => row.socialConversationId ?? null))
    // The old message is outside the list's window; the trash and the read one are not unread there.
    // (The history import writes its messages read; the one here is not, and the number still leaves it.)
    for (const absent of [C_OLD, C_TRASH, C_READ]) expect(shown.has(absent), absent).toBe(false)
    for (const present of [C_NOBODY, C_MINE, C_PART]) expect(shown.has(present), present).toBe(true)
  })

  it("leaves out a page hidden from the person, but not the same customer's other channel", async () => {
    // nobody, the customer through WhatsApp, the e-mail.
    as(ORG, SELLER, "sales", [IG])
    expect(await count()).toBe(3)
    // Both of the customer's channels hidden: the customer is gone from the number.
    as(ORG, SELLER, "sales", [IG, WA])
    expect(await count()).toBe(1)
  })

  it("does not count another organization's conversations, nor let them in", async () => {
    as(OTHER, OTHER_ADMIN, "admin")
    expect(await count()).toBe(1)
  })

  it("opening a conversation in the list takes it off the number — for everyone it counted for", async () => {
    as(ORG, ME)
    const res = await inbox.PATCH(request("/api/v1/inbox", "PATCH", { messageIds: ["m-ur-nobody-1", "m-ur-nobody-2"] }), undefined as never)
    expect(res.status).toBe(200)
    expect(await count()).toBe(4)
    as(ORG, COLLEAGUE)
    expect(await count()).toBe(4)

    // Reading one of two unread messages leaves the conversation waiting.
    as(ORG, ME)
    await inbox.PATCH(request("/api/v1/inbox", "PATCH", { messageIds: ["m-ur-ig"] }), undefined as never)
    expect(await count()).toBe(4)
    await inbox.PATCH(request("/api/v1/inbox", "PATCH", { messageIds: ["m-ur-wa-same"] }), undefined as never)
    expect(await count()).toBe(3)
  })

  it("a conversation assigned away leaves this person's number and joins the new owner's", async () => {
    await bypass(() => prisma.socialConversation.update({ where: { id: C_MINE }, data: { assignedTo: COLLEAGUE } }))
    as(ORG, ME)
    expect(await count()).toBe(2) // part, e-mail
    as(ORG, COLLEAGUE)
    expect(await count()).toBe(4) // colleague's, part, the one just handed over, e-mail
  })
})
