/**
 * «The manager leaves — the conversations stay» on a real Postgres, connected as an application role
 * without BYPASSRLS, the tables under the standard tenant policy — the real routes, only the browser
 * session stubbed.
 *
 *  - Deleting a user hands his open inbox conversations and website chats to the administrator who
 *    deleted him, in the same transaction as the anonymization (lib/user-work-handover). Closed ones,
 *    the trash, other people's and another organization's stay exactly as they were, and nothing
 *    about a conversation changes but who answers it.
 *  - A conversation is never left without an owner by this: an open conversation nobody is assigned
 *    to is what the AI auto-reply takes.
 *  - The inbox's «Ответственный» filter (lib/inbox/assignee-conversations): the list is the
 *    organization's newest messages, so a conversation nobody wrote in lately is not in it; asked for
 *    one person, the list also holds her open conversations the window missed. The people who hold
 *    conversations are named even when they no longer work here.
 *  - «Hand over all» (`POST /api/v1/inbox/assignees/transfer`): everything one person holds goes to
 *    another in one press — a hundred and more, where a selection carries fifty. It moves exactly
 *    what the filter counted for the person; closed ones, the trash, a number hidden from the
 *    caller and another organization's stay, and the new owner must be somebody who can answer.
 *  - Without the filter, the conversations a WhatsApp history import wrote are in the list too:
 *    months of them arrive at once with their own old dates, and the window held a few dozen of the
 *    hundreds the import screen counted (16.11.2026). Only open ones the import made, on numbers that
 *    imported history, under the caller's own organization and hidden numbers. A conversation whose
 *    last word came with the history does not wait for an answer, and one with nothing in it but
 *    what WhatsApp did not hand over is not shown at all.
 *  - A conversation's lead when nobody holds the «Sales» role (owner 2026-12-06: the dialog said «add
 *    a seller first» and the lead could not be made). It is offered to the people already working
 *    here whose role may work leads, and nobody's role changes; an administrator — nobody else — can
 *    make one of the others a seller from the dialog. Once a seller exists only sellers are offered
 *    and accepted. Another organization's people are never offered and never accepted.
 *  - The person behind a conversation's lead is in «Контакты» too (owner 2026-12-07: «созданный лид
 *    в омни канале не попадает в контакты»; lib/inbox/lead-contact). A new person gets a card at
 *    once — read back through the contact list the owner looked at — with the phone in the contact
 *    base's spelling, in his company if the base has it, and an Instagram conversation becomes his.
 *    Somebody already in the base, under any spelling of the number or by e-mail, gets no second
 *    card, and neither does a second press or turning the lead into a deal. A reached contact limit
 *    costs the card, not the lead. Another organization's contacts are neither found nor touched.
 *  - The platform administrator's account is not the company's to manage (owner 2026-12-13,
 *    lib/platform-admin-protection): the administrators of the company it is a row of can neither
 *    change it, reset its password nor delete it, and «Forgot password» leaves no working link in a
 *    mail log their staff read — the platform administrator's letter does not touch the company at all.
 *  - Guessing a second code stops at five wrong ones per account whatever address they come from, on
 *    every route that answers whether a code is right, and a failed sign-in is in the company's
 *    journal with the account and the address (2027-01-01, lib/sign-in-journal).
 *
 *  - The company's own roles (owner 2027-01-01, docs/mockups/roles): a role made like a seller is given to
 *    a person, opens what it was made to open, sees its own, its team's or everybody's deals as set, and
 *    shows no phone it was told to hide. Two administrators on two cells at once both keep what they set.
 *    Another organization neither sees the role nor can give it, and it is deleted only when nobody has it.
 *
 * Set USER_HANDOVER_INBOX_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   USER_HANDOVER_INBOX_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («User handover
 * inbox database gate»), where `USER_HANDOVER_INBOX_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { convMatchesAssignee } from "@/lib/inbox/assignee-filter"
import { convMatchesView } from "@/lib/inbox-channels"

const adminUrl = process.env.USER_HANDOVER_INBOX_TEST_DATABASE_URL
if (!adminUrl && process.env.USER_HANDOVER_INBOX_DB_GATE === "required") {
  throw new Error("USER_HANDOVER_INBOX_TEST_DATABASE_URL is required by the user handover inbox database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.USER_HANDOVER_INBOX_TEST_DATABASE_URL
  if (!admin) return null
  const name = `user_handover_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "user-handover-fixture-only"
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
    // The module switch is not what this file is about; «Settings» is on.
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

/** The Auth.js session of somebody whose password was right and whose second code is still asked for. */
const halfSignedIn = vi.hoisted(() => ({ id: "", setup: false }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: halfSignedIn.id, needs2fa: !halfSignedIn.setup, needsSetup2fa: halfSignedIn.setup } })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["social_conversations", "web_chat_sessions", "channel_messages", "conversation_participants", "leads", "tickets", "audit_logs", "whatsapp_history_chunks", "contacts", "companies", "deals", "email_logs"]

const ORG = "org-handover"
const OTHER = "org-handover-other"
const ADMIN = "user-ho-admin"
const LEAVER = "user-ho-leaver"
const COLLEAGUE = "user-ho-colleague"
const SELLER = "user-ho-seller" // an admin hid the Instagram page from this one
const OFF = "user-ho-off" // switched off, not deleted — her name is still hers
const GHOST = "user-ho-ghost" // deleted before conversations were handed over
const OTHER_ADMIN = "user-ho-other-admin"
const WA = "cfg-ho-wa"
const IG = "cfg-ho-ig"
const CONTACT = "contact-ho-mail"

const C_OPEN = "conv-ho-open" // WhatsApp, written in today — in the list's window
const C_QUIET = "conv-ho-quiet" // Instagram, last written in a month ago — outside the window
const C_SNOOZED = "conv-ho-snoozed" // open, put off until next week, outside the window
const C_MAIL = "conv-ho-mail" // an e-mail thread's row: platform "inbox", no preview of its own
const C_RESOLVED = "conv-ho-resolved"
const C_ARCHIVED = "conv-ho-archived"
const C_TRASH = "conv-ho-trash"
const C_COLLEAGUE = "conv-ho-colleague"
const C_NOBODY = "conv-ho-nobody" // unassigned — the AI's; also holds the 510 newer messages
const C_OFF = "conv-ho-off"
const C_GHOST = "conv-ho-ghost"
const C_OTHER = "conv-ho-other-org" // another organization's, pointing at the SAME user id
const W_OPEN = "chat-ho-open"
const W_ESCALATED = "chat-ho-escalated"
const W_CLOSED = "chat-ho-closed"
const W_COLLEAGUE = "chat-ho-colleague"
const W_OTHER = "chat-ho-other-org"
const LEAD = "lead-ho-open"
const TICKET = "ticket-ho-open"

const NOW = new Date(Math.floor(Date.now() / 60_000) * 60_000)
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)
const MONTH_AGO = hoursAgo(24 * 30)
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
  const file = path.join(mkdtempSync(path.join(tmpdir(), "user-handover-schema-")), "schema.prisma")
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

type Row = {
  socialConversationId?: string | null
  webChatSessionId?: string | null
  assignedTo?: string | null
  status?: string
  lastMessage: string
  lastChannel: string
  messages: Array<{ id: string }>
  threadConversations?: Array<{ id: string; assignedTo?: string | null }>
  historyImport?: boolean
  unreadCount?: number
  lastMessageAt?: string
  lastDirection?: string | null
  lastFromHistory?: boolean
}
type Conv = { id: string; assignedTo: string | null; status: string; snoozedUntil: Date | null; folderId: string | null; tags: string[]; deletedAt: Date | null }
type Chat = { id: string; assignedUserId: string | null; status: string; aiPaused: boolean }

;(scratch ? describe : describe.skip)("the manager leaves, the conversations stay — on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let inbox!: typeof import("@/app/api/v1/inbox/route")
  let holders!: typeof import("@/app/api/v1/inbox/assignees/route")
  let transfer!: typeof import("@/app/api/v1/inbox/assignees/transfer/route")
  let history!: typeof import("@/app/api/v1/inbox/thread/route")
  let bulk!: typeof import("@/app/api/v1/inbox/conversations/bulk/route")
  let users!: typeof import("@/app/api/v1/users/[id]/route")
  let handoff!: typeof import("@/app/api/v1/inbox/conversations/[id]/convert-to-lead/route")
  let contactList!: typeof import("@/app/api/v1/contacts/route")
  let leadToDeal!: typeof import("@/app/api/v1/leads/[id]/convert/route")
  let createdDb = false
  let createdRole = false

  const as = (orgId: string, userId: string, role = "admin", hiddenChannelConfigIds?: string[]) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session", hiddenChannelConfigIds }
  }
  const bypass = <T,>(fn: () => Promise<T>): Promise<T> => rls.runWithRlsBypass(fn) as Promise<T>
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  })
  const idCtx = (id: string) => ({ params: Promise.resolve({ id }) })

  async function list(query = ""): Promise<{ rows: Row[]; assignee?: { id: string; more: boolean } }> {
    const res = await inbox.GET(request(`/api/v1/inbox${query}`), undefined as never)
    expect(res.status).toBe(200)
    const data = (await res.json()).data
    return { rows: data.conversations as Row[], assignee: data.assignee }
  }
  /** Every stored conversation the rows hold, as a row's own or as one of a customer's channels. */
  const conversationIds = (rows: Row[]) => [...new Set(rows.flatMap((row) => [
    row.socialConversationId,
    ...(row.threadConversations ?? []).map((tc) => tc.id),
  ]).filter((id): id is string => Boolean(id)))].sort()
  const of = (rows: Row[], person: string) => rows.filter((row) => convMatchesAssignee(row, person))

  const conversations = () => bypass<Conv[]>(() => prisma.socialConversation.findMany({
    select: { id: true, assignedTo: true, status: true, snoozedUntil: true, folderId: true, tags: true, deletedAt: true },
    orderBy: { id: "asc" },
  }))
  const chats = () => bypass<Chat[]>(() => prisma.webChatSession.findMany({
    select: { id: true, assignedUserId: true, status: true, aiPaused: true },
    orderBy: { id: "asc" },
  }))
  const owners = async () => Object.fromEntries((await conversations()).map((row) => [row.id, row.assignedTo]))
  const chatOwners = async () => Object.fromEntries((await chats()).map((row) => [row.id, row.assignedUserId]))

  const BEFORE = {
    [C_OPEN]: LEAVER, [C_QUIET]: LEAVER, [C_SNOOZED]: LEAVER, [C_MAIL]: LEAVER,
    [C_RESOLVED]: LEAVER, [C_ARCHIVED]: LEAVER, [C_TRASH]: LEAVER,
    [C_COLLEAGUE]: COLLEAGUE, [C_NOBODY]: null, [C_OFF]: OFF, [C_GHOST]: GHOST, [C_OTHER]: LEAVER,
  }
  const CHATS_BEFORE = { [W_OPEN]: LEAVER, [W_ESCALATED]: LEAVER, [W_CLOSED]: LEAVER, [W_COLLEAGUE]: COLLEAGUE, [W_OTHER]: LEAVER }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'user-handover-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    inbox = await import("@/app/api/v1/inbox/route")
    holders = await import("@/app/api/v1/inbox/assignees/route")
    transfer = await import("@/app/api/v1/inbox/assignees/transfer/route")
    history = await import("@/app/api/v1/inbox/thread/route")
    bulk = await import("@/app/api/v1/inbox/conversations/bulk/route")
    users = await import("@/app/api/v1/users/[id]/route")
    handoff = await import("@/app/api/v1/inbox/conversations/[id]/convert-to-lead/route")
    contactList = await import("@/app/api/v1/contacts/route")
    leadToDeal = await import("@/app/api/v1/leads/[id]/convert/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) await prisma.organization.create({ data: { id, name: id, slug: id } })
      const people: Array<[string, string, string, string, Record<string, unknown>?]> = [
        [ADMIN, ORG, "admin", "Rəşad"],
        [LEAVER, ORG, "sales", "Leyla"],
        [COLLEAGUE, ORG, "sales", "Aysel"],
        [SELLER, ORG, "sales", "Kamran"],
        [OFF, ORG, "sales", "Nigar", { isActive: false }],
        [GHOST, ORG, "sales", "Удалённый пользователь", { isActive: false, anonymizedAt: hoursAgo(24 * 60) }],
        [OTHER_ADMIN, OTHER, "admin", "Başqa şirkət"],
      ]
      for (const [id, organizationId, role, name, extra] of people) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name, role, passwordHash: "x", ...extra } })
      }
      await prisma.channelConfig.createMany({
        data: [
          { id: WA, organizationId: ORG, channelType: "whatsapp", configName: "Mağaza WhatsApp", phoneNumber: "+994121234567" },
          { id: IG, organizationId: ORG, channelType: "instagram", configName: "magaza.baku", pageId: "ig-page" },
        ],
      })
      await prisma.contact.create({ data: { id: CONTACT, organizationId: ORG, fullName: "Tural Əliyev", email: "tural@example.test" } })
      const folder = await prisma.inboxFolder.create({ data: { organizationId: ORG, name: "VIP" } })

      const conv = (id: string, platform: string, externalId: string, assignedTo: string | null, extra: Record<string, unknown> = {}) => ({
        id, organizationId: ORG, platform, externalId, assignedTo, contactName: externalId, lastMessageAt: MONTH_AGO, ...extra,
      })
      await prisma.socialConversation.createMany({
        data: [
          conv(C_OPEN, "whatsapp", "994500000001", LEAVER, { channelConfigId: WA, lastMessageAt: hoursAgo(1), folderId: folder.id, tags: ["vip"] }),
          conv(C_QUIET, "instagram", "ig-quiet", LEAVER, { channelConfigId: IG, contactName: "sevda.h", lastMessage: "Çatdırılma neçəyədir?" }),
          conv(C_SNOOZED, "whatsapp", "994500000002", LEAVER, { channelConfigId: WA, snoozedUntil: NEXT_WEEK, lastMessage: "Gələn həftə yazaram" }),
          conv(C_MAIL, "inbox", `c:${CONTACT}`, LEAVER, { contactId: CONTACT, contactName: "Tural Əliyev", metadata: { channel: "email", ensured: true } }),
          conv(C_RESOLVED, "whatsapp", "994500000003", LEAVER, { channelConfigId: WA, status: "resolved", closedAt: MONTH_AGO }),
          conv(C_ARCHIVED, "whatsapp", "994500000004", LEAVER, { channelConfigId: WA, status: "archived" }),
          conv(C_TRASH, "whatsapp", "994500000005", LEAVER, { channelConfigId: WA, deletedAt: MONTH_AGO, deletedBy: ADMIN }),
          conv(C_COLLEAGUE, "whatsapp", "994500000006", COLLEAGUE, { channelConfigId: WA, lastMessageAt: hoursAgo(1) }),
          conv(C_NOBODY, "whatsapp", "994500000007", null, { channelConfigId: WA, lastMessageAt: hoursAgo(2) }),
          conv(C_OFF, "whatsapp", "994500000008", OFF, { channelConfigId: WA }),
          conv(C_GHOST, "whatsapp", "994500000009", GHOST, { channelConfigId: WA }),
          // Another organization's conversation whose `assignedTo` — a bare string — is the SAME id.
          { ...conv(C_OTHER, "whatsapp", "994500000010", LEAVER), organizationId: OTHER },
        ],
      })
      // Each conversation is another customer: the list groups messages by who wrote them.
      const message = (id: string, conversationId: string, channelType: string, channelConfigId: string | null, direction: "inbound" | "outbound", body: string, createdAt: Date, extra: Record<string, unknown> = {}) => ({
        id, organizationId: ORG, conversationId, channelType, channelConfigId, direction, body, createdAt,
        from: direction === "inbound" ? `customer-${conversationId}` : "business",
        to: direction === "inbound" ? "business" : `customer-${conversationId}`,
        metadata: {}, ...extra,
      })
      await prisma.channelMessage.createMany({
        data: [
          message("m-ho-open-1", C_OPEN, "whatsapp", WA, "inbound", "Salam, sifarişim hazırdır?", hoursAgo(1.5)),
          message("m-ho-open-2", C_OPEN, "whatsapp", WA, "outbound", "Bəli, sabah çatdırırıq", hoursAgo(1)),
          message("m-ho-colleague", C_COLLEAGUE, "whatsapp", WA, "inbound", "Qiymət?", hoursAgo(1)),
          message("m-ho-quiet", C_QUIET, "instagram", IG, "inbound", "Çatdırılma neçəyədir?", MONTH_AGO),
          message("m-ho-snoozed", C_SNOOZED, "whatsapp", WA, "outbound", "Gələn həftə yazaram", MONTH_AGO),
          message("m-ho-mail", C_MAIL, "email", null, "inbound", "Müqavilə layihəsini göndərin", MONTH_AGO, { contactId: CONTACT, from: "tural@example.test" }),
          message("m-ho-resolved", C_RESOLVED, "whatsapp", WA, "inbound", "Təşəkkürlər", MONTH_AGO),
          // The organization kept writing: 510 newer messages push everything a month old out of the
          // list's window (the newest 500) — which is where a manager's quiet conversations really are.
          ...Array.from({ length: 510 }, (_, index) =>
            message(`m-ho-busy-${index}`, C_NOBODY, "whatsapp", WA, "inbound", `Sual ${index}`, new Date(hoursAgo(2).getTime() - index * 60_000))),
        ],
      })
      const chat = (id: string, organizationId: string, assignedUserId: string, status: string, aiPaused: boolean) => ({
        id, organizationId, assignedUserId, status, aiPaused, visitorName: id, lastMessageAt: hoursAgo(3),
      })
      await prisma.webChatSession.createMany({
        data: [
          chat(W_OPEN, ORG, LEAVER, "open", true),
          // The manager switched the AI back on by hand; whose chat it is has nothing to do with that.
          chat(W_ESCALATED, ORG, LEAVER, "escalated", false),
          chat(W_CLOSED, ORG, LEAVER, "closed", true),
          chat(W_COLLEAGUE, ORG, COLLEAGUE, "open", true),
          chat(W_OTHER, OTHER, LEAVER, "open", true),
        ],
      })
      // The work the handover already moved, in the same transaction — it must still move.
      await prisma.lead.create({ data: { id: LEAD, organizationId: ORG, contactName: "Yeni lid", assignedTo: LEAVER } })
      await prisma.ticket.create({ data: { id: TICKET, organizationId: ORG, ticketNumber: "T-1", subject: "Sual", assignedTo: LEAVER } })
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

  it("the list alone does not hold a conversation nobody wrote in lately", async () => {
    // The reason the filter cannot be a filter on the screen only.
    as(ORG, ADMIN)
    const { rows, assignee } = await list()
    const hers = conversationIds(of(rows, LEAVER))
    expect(hers).toContain(C_OPEN)
    expect(hers).not.toContain(C_QUIET)
    expect(hers).not.toContain(C_SNOOZED)
    expect(hers).not.toContain(C_MAIL)
    expect(assignee).toBeUndefined()
  })

  it("names everyone who holds open conversations — the people who left included", async () => {
    as(ORG, ADMIN)
    const res = await holders.GET(request("/api/v1/inbox/assignees"), undefined as never)
    expect(res.status).toBe(200)
    const data = ((await res.json()).data as Array<{ id: string; name: string | null; active: boolean; removed: boolean; open: number }>)
      .sort((a, b) => a.id.localeCompare(b.id))
    expect(data).toEqual([
      // One conversation and one website chat.
      { id: COLLEAGUE, name: "Aysel", active: true, removed: false, open: 2 },
      // Deleted before her conversations were handed over: no name, and it is not the placeholder.
      { id: GHOST, name: null, active: false, removed: true, open: 1 },
      // Four open conversations (the snoozed one and the e-mail thread among them) and two website
      // chats. The resolved, the archived, the one in the trash and the closed chat are not work.
      { id: LEAVER, name: "Leyla", active: true, removed: false, open: 6 },
      // Switched off: her name is still hers.
      { id: OFF, name: "Nigar", active: false, removed: false, open: 1 },
    ])

    // Another organization sees its own holders only. Its conversation points at an id that is no
    // user of that organization — held by nobody, and named as such, never as this organization's Leyla.
    as(OTHER, OTHER_ADMIN)
    const other = await (await holders.GET(request("/api/v1/inbox/assignees"), undefined as never)).json()
    expect(other.data).toEqual([{ id: LEAVER, name: null, active: false, removed: true, open: 2 }])
  })

  it("asked for one person, the list also holds her open conversations the window missed", async () => {
    as(ORG, ADMIN)
    const { rows, assignee } = await list(`?assignee=${LEAVER}`)
    const hers = of(rows, LEAVER)
    // Open and snoozed ones — all of them. Closed ones are not dug out of the past, the trash never.
    expect(conversationIds(hers)).toEqual([C_MAIL, C_OPEN, C_QUIET, C_SNOOZED].sort())
    expect(assignee).toEqual({ id: LEAVER, more: false })
    // Her website chats stand in the same list.
    expect(hers.map((row) => row.webChatSessionId).filter(Boolean).sort()).toEqual([W_CLOSED, W_ESCALATED, W_OPEN].sort())

    const quiet = hers.find((row) => row.socialConversationId === C_QUIET)!
    expect(quiet).toMatchObject({ assignedTo: LEAVER, status: "open", lastChannel: "instagram", lastMessage: "Çatdırılma neçəyədir?", messages: [] })
    // An e-mail thread's row keeps neither a preview nor the channel's name: both come from its newest message.
    const mail = hers.find((row) => row.socialConversationId === C_MAIL)!
    expect(mail).toMatchObject({ lastChannel: "email", lastMessage: "Müqavilə layihəsini göndərin", contactName: "Tural Əliyev" })

    // Nobody else's conversation was added: the colleague's, the unassigned one and those of the two
    // who left are in the answer only if the window held them — and none of them is hers.
    expect(conversationIds(of(rows, COLLEAGUE))).toEqual([C_COLLEAGUE])
    expect(conversationIds(rows)).not.toContain(C_GHOST)
    expect(conversationIds(rows)).not.toContain(C_OFF)
    expect(conversationIds(rows)).not.toContain(C_OTHER)
  })

  it("keeps the channel filter, a hidden number and another organization out of what it adds", async () => {
    as(ORG, ADMIN)
    const instagram = await list(`?assignee=${LEAVER}&channel=instagram`)
    expect(conversationIds(of(instagram.rows, LEAVER))).toEqual([C_QUIET])
    const mail = await list(`?assignee=${LEAVER}&channel=email`)
    expect(conversationIds(of(mail.rows, LEAVER))).toEqual([C_MAIL])

    // A seller the admin hid the Instagram page from gets her WhatsApp and mail, not the Instagram one.
    as(ORG, SELLER, "sales", [IG])
    const narrowed = await list(`?assignee=${LEAVER}`)
    expect(conversationIds(of(narrowed.rows, LEAVER))).toEqual([C_MAIL, C_OPEN, C_SNOOZED].sort())

    // The same id asked for in another organization finds only that organization's conversation.
    as(OTHER, OTHER_ADMIN)
    const elsewhere = await list(`?assignee=${LEAVER}`)
    expect(conversationIds(elsewhere.rows)).toEqual([C_OTHER])
  })

  it("a conversation added that way opens: its history is read, though the list held none of it", async () => {
    as(ORG, ADMIN)
    const res = await history.GET(request(`/api/v1/inbox/thread?conversationId=${C_QUIET}`), undefined as never)
    expect(res.status).toBe(200)
    expect((await res.json()).data.messages.map((m: { id: string }) => m.id)).toEqual(["m-ho-quiet"])
  })

  it("hands the conversations found that way to a colleague with the bulk «assign» that already exists", async () => {
    as(ORG, ADMIN)
    const res = await bulk.POST(request("/api/v1/inbox/conversations/bulk", "POST", { action: "assign", ids: [C_QUIET], assignedTo: COLLEAGUE }), undefined as never)
    expect(res.status).toBe(200)
    expect(await owners()).toEqual({ ...BEFORE, [C_QUIET]: COLLEAGUE })
  })

  it("does not let another organization's administrator delete this organization's user", async () => {
    as(OTHER, OTHER_ADMIN)
    const res = await users.DELETE(request(`/api/v1/users/${LEAVER}`, "DELETE"), idCtx(LEAVER))
    expect(res.status).toBe(404)
    expect(await owners()).toEqual({ ...BEFORE, [C_QUIET]: COLLEAGUE })
    expect(await chatOwners()).toEqual(CHATS_BEFORE)
    const leaver = await bypass<{ isActive: boolean; anonymizedAt: Date | null; name: string }>(() => prisma.user.findUniqueOrThrow({ where: { id: LEAVER }, select: { isActive: true, anonymizedAt: true, name: true } }))
    expect(leaver).toEqual({ isActive: true, anonymizedAt: null, name: "Leyla" })
  })

  it("deleting the manager hands his open conversations to the administrator who deleted him", async () => {
    const before = await conversations()
    as(ORG, ADMIN)
    const res = await users.DELETE(request(`/api/v1/users/${LEAVER}`, "DELETE"), idCtx(LEAVER))
    expect(res.status).toBe(200)
    const body = await res.json()
    // Three conversations (today's, the snoozed one, the e-mail thread) and two website chats.
    expect(body.handover).toMatchObject({ conversations: 5, leads: 1, tickets: 1 })

    expect(await owners()).toEqual({
      ...BEFORE,
      [C_OPEN]: ADMIN,
      [C_SNOOZED]: ADMIN,
      [C_MAIL]: ADMIN,
      // Handed to the colleague before the deletion — hers, not swept up with the rest.
      [C_QUIET]: COLLEAGUE,
      // Closed and in the trash: history, left as it was. The unassigned one is still nobody's;
      // other people's are theirs; another organization's is untouched though it names the same id.
    })
    expect(await chatOwners()).toEqual({ ...CHATS_BEFORE, [W_OPEN]: ADMIN, [W_ESCALATED]: ADMIN })

    // Nothing about a conversation changed but who answers it.
    const strip = (rows: Conv[]) => rows.map((row) => ({ ...row, assignedTo: "—" }))
    expect(strip(await conversations())).toEqual(strip(before))
    expect(await chats()).toEqual(expect.arrayContaining([
      { id: W_OPEN, assignedUserId: ADMIN, status: "open", aiPaused: true },
      // The AI the manager had switched back on stays on; the chat is simply someone's again.
      { id: W_ESCALATED, assignedUserId: ADMIN, status: "escalated", aiPaused: false },
      { id: W_CLOSED, assignedUserId: LEAVER, status: "closed", aiPaused: true },
    ]))

    // No open conversation was left to nobody — that is what the AI auto-reply answers.
    const open = (await conversations()).filter((row) => row.status === "open" && !row.deletedAt && row.id !== C_NOBODY)
    expect(open.every((row) => row.assignedTo !== null)).toBe(true)

    // The rest of his work went the same way, in the same transaction, and the account is closed.
    const lead = await bypass<{ assignedTo: string | null }>(() => prisma.lead.findUniqueOrThrow({ where: { id: LEAD }, select: { assignedTo: true } }))
    const ticket = await bypass<{ assignedTo: string | null }>(() => prisma.ticket.findUniqueOrThrow({ where: { id: TICKET }, select: { assignedTo: true } }))
    expect([lead.assignedTo, ticket.assignedTo]).toEqual([ADMIN, ADMIN])
    const leaver = await bypass<{ isActive: boolean; anonymizedAt: Date | null; name: string }>(() => prisma.user.findUniqueOrThrow({ where: { id: LEAVER }, select: { isActive: true, anonymizedAt: true, name: true } }))
    expect(leaver.isActive).toBe(false)
    expect(leaver.anonymizedAt).not.toBeNull()
    expect(leaver.name).not.toBe("Leyla")
  })

  it("afterwards the one who left holds no open conversation, and the administrator finds them under his own name", async () => {
    as(ORG, ADMIN)
    const data = (await (await holders.GET(request("/api/v1/inbox/assignees"), undefined as never)).json()).data as Array<{ id: string }>
    expect(data.map((holder) => holder.id).sort()).toEqual([ADMIN, COLLEAGUE, GHOST, OFF].sort())

    const { rows } = await list(`?assignee=${ADMIN}`)
    expect(conversationIds(of(rows, ADMIN))).toEqual([C_MAIL, C_OPEN, C_SNOOZED].sort())
    // The conversations stranded on an account deleted before today can be found — and so moved — too.
    const stranded = await list(`?assignee=${GHOST}`)
    expect(conversationIds(of(stranded.rows, GHOST))).toEqual([C_GHOST])
  })

  it("deleting the same user again finds nobody and moves nothing", async () => {
    as(ORG, ADMIN)
    const owned = await owners()
    const res = await users.DELETE(request(`/api/v1/users/${LEAVER}`, "DELETE"), idCtx(LEAVER))
    expect(res.status).toBe(404)
    expect(await owners()).toEqual(owned)
  })

  // ── «Hand over all» ────────────────────────────────────────────────────────────────────────────
  // By now: the administrator holds what the deleted manager held, Aysel a WhatsApp and an Instagram
  // conversation and a website chat, the switched-off Nigar and the long-deleted account one each.

  const handOver = (body: unknown) => transfer.POST(request("/api/v1/inbox/assignees/transfer", "POST", body), undefined as never)
  const openCounts = async () => Object.fromEntries(
    ((await (await holders.GET(request("/api/v1/inbox/assignees"), undefined as never)).json()).data as Array<{ id: string; open: number }>)
      .map((holder) => [holder.id, holder.open]),
  )
  const journal = () => bypass<Array<{ organizationId: string; userId: string | null; entityId: string | null; newValue: unknown }>>(() =>
    prisma.auditLog.findMany({
      where: { action: "bulk_update", entityType: "conversation", entityName: { startsWith: "Inbox handover" } },
      select: { organizationId: true, userId: true, entityId: true, newValue: true },
      orderBy: { createdAt: "asc" },
    }))

  it("refuses a new owner who cannot answer — and moves nothing", async () => {
    await bypass(() => prisma.user.create({
      data: { id: "user-ho-reviewer", organizationId: ORG, email: "user-ho-reviewer@example.test", name: "Yoxlayıcı", role: "reviewer", passwordHash: "x" },
    }))
    const owned = await owners()
    const chatsOwned = await chatOwners()
    as(ORG, ADMIN)
    const nobodyToAnswer: Array<[string, unknown]> = [
      ["switched off", { from: GHOST, to: OFF }],
      ["deleted", { from: GHOST, to: LEAVER }],
      ["another organization's administrator", { from: GHOST, to: OTHER_ADMIN }],
      ["an outside reviewer", { from: GHOST, to: "user-ho-reviewer" }],
      ["an id that is no user", { from: GHOST, to: "user-ho-nobody" }],
      ["the same person", { from: ADMIN, to: ADMIN }],
      // «To nobody» does not exist: an open conversation without an owner is what the AI takes.
      ["nobody", { from: GHOST, to: null }],
      ["nobody named", { from: GHOST }],
      ["nobody asked about", { to: COLLEAGUE }],
    ]
    for (const [who, body] of nobodyToAnswer) {
      const res = await handOver(body)
      expect(res.status, who).toBe(400)
    }
    expect(await owners()).toEqual(owned)
    expect(await chatOwners()).toEqual(chatsOwned)
    expect(await journal()).toEqual([])
  })

  it("is not for someone who may only read the inbox", async () => {
    const owned = await owners()
    as(ORG, SELLER, "viewer")
    expect((await handOver({ from: GHOST, to: COLLEAGUE })).status).toBe(403)
    expect(await owners()).toEqual(owned)
  })

  it("leaves a number hidden from the caller alone — to him those conversations are not there", async () => {
    // The seller the admin hid the Instagram page from: he is told Aysel holds two, and two move.
    as(ORG, SELLER, "sales", [IG])
    expect((await openCounts())[COLLEAGUE]).toBe(2)
    const owned = await owners()
    const res = await handOver({ from: COLLEAGUE, to: SELLER })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ conversations: 1, webChats: 1, total: 2 })
    expect(await owners()).toEqual({ ...owned, [C_COLLEAGUE]: SELLER })
    // Her Instagram conversation is still hers.
    expect((await owners())[C_QUIET]).toBe(COLLEAGUE)
    expect((await chatOwners())[W_COLLEAGUE]).toBe(SELLER)
  })

  it("moves only the caller's own organization's conversations, whatever id is named", async () => {
    const owned = await owners()
    as(OTHER, OTHER_ADMIN)
    // This organization's long-deleted account holds an open conversation; the other organization
    // names the same id and finds nothing of its own under it.
    const none = await handOver({ from: GHOST, to: OTHER_ADMIN })
    expect(none.status).toBe(200)
    expect((await none.json()).data).toEqual({ conversations: 0, webChats: 0, total: 0 })
    expect(await owners()).toEqual(owned)

    // The id both organizations use: only the other organization's conversation and chat move.
    const theirs = await handOver({ from: LEAVER, to: OTHER_ADMIN })
    expect((await theirs.json()).data).toEqual({ conversations: 1, webChats: 1, total: 2 })
    expect(await owners()).toEqual({ ...owned, [C_OTHER]: OTHER_ADMIN })
    expect(await chatOwners()).toMatchObject({ [W_OTHER]: OTHER_ADMIN, [W_CLOSED]: LEAVER })
    // What was moved is in that organization's journal, by the one who pressed; a press that moved
    // nothing left no row.
    expect(await journal()).toEqual([
      { organizationId: ORG, userId: SELLER, entityId: COLLEAGUE, newValue: { assignedTo: SELLER, conversations: 1, webChats: 1 } },
      { organizationId: OTHER, userId: OTHER_ADMIN, entityId: LEAVER, newValue: { assignedTo: OTHER_ADMIN, conversations: 1, webChats: 1 } },
    ])
  })

  it("hands over everything a person holds in one press — a hundred and twenty, where a selection carries fifty", async () => {
    // Nigar was switched off with 120 more open conversations nobody wrote in for a month — none of
    // them in the list's window — a snoozed one in a folder among them, one closed, one in the
    // trash, a website chat with the AI switched back on, a closed chat; and another organization
    // has a conversation that names her id.
    const MANY = Array.from({ length: 120 }, (_, index) => `conv-ho-many-${String(index).padStart(3, "0")}`)
    await bypass(async () => {
      const folder = await prisma.inboxFolder.findFirstOrThrow({ where: { organizationId: ORG, name: "VIP" }, select: { id: true } })
      const row = (id: string, index: number, extra: Record<string, unknown> = {}) => ({
        id, organizationId: ORG, platform: "whatsapp", externalId: `99455${String(index).padStart(7, "0")}`, channelConfigId: WA,
        assignedTo: OFF, contactName: id, lastMessageAt: MONTH_AGO, ...extra,
      })
      await prisma.socialConversation.createMany({
        data: [
          ...MANY.map((id, index) => row(id, index, index === 0 ? { snoozedUntil: NEXT_WEEK, folderId: folder.id, tags: ["vip"] } : {})),
          row("conv-ho-many-resolved", 500, { status: "resolved", closedAt: MONTH_AGO }),
          row("conv-ho-many-trash", 501, { deletedAt: MONTH_AGO, deletedBy: ADMIN }),
          { ...row("conv-ho-many-other", 502), organizationId: OTHER, channelConfigId: null },
        ],
      })
      await prisma.webChatSession.createMany({
        data: [
          { id: "chat-ho-many-open", organizationId: ORG, assignedUserId: OFF, status: "open", aiPaused: false, visitorName: "many", lastMessageAt: MONTH_AGO },
          { id: "chat-ho-many-closed", organizationId: ORG, assignedUserId: OFF, status: "closed", aiPaused: true, visitorName: "many", lastMessageAt: MONTH_AGO },
        ],
      })
    })
    as(ORG, ADMIN)
    // What the filter says she holds: the one from before, the 120, and the open website chat.
    const counted = await openCounts()
    expect(counted[OFF]).toBe(122)
    // The selection cannot carry them: the bulk action takes fifty at most.
    const tooMany = await bulk.POST(request("/api/v1/inbox/conversations/bulk", "POST", { action: "assign", ids: MANY, assignedTo: COLLEAGUE }), undefined as never)
    expect(tooMany.status).toBe(400)

    const before = await conversations()
    const owned = await owners()
    const chatsBefore = await chats()
    const res = await handOver({ from: OFF, to: COLLEAGUE })
    expect(res.status).toBe(200)
    // Exactly what the filter counted — the number on the button is the number that moves.
    expect((await res.json()).data).toEqual({ conversations: 121, webChats: 1, total: counted[OFF] })

    expect(await owners()).toEqual({
      ...owned,
      [C_OFF]: COLLEAGUE,
      ...Object.fromEntries(MANY.map((id) => [id, COLLEAGUE])),
      // The closed one, the one in the trash and the other organization's are still under her id.
    })
    expect((await owners())["conv-ho-many-resolved"]).toBe(OFF)
    expect((await owners())["conv-ho-many-trash"]).toBe(OFF)
    expect((await owners())["conv-ho-many-other"]).toBe(OFF)
    // Nothing about a conversation changed but who answers it: the snoozed one is still snoozed, in
    // its folder, with its label.
    const strip = (rows: Conv[]) => rows.map((row) => ({ ...row, assignedTo: "—" }))
    expect(strip(await conversations())).toEqual(strip(before))
    // The website chat moved with the AI as it was — somebody had switched it back on by hand; the
    // closed chat stayed hers.
    const moved = (rows: Chat[]) => rows.map((row) => (row.id === "chat-ho-many-open" ? { ...row, assignedUserId: COLLEAGUE } : row))
    expect(await chats()).toEqual(moved(chatsBefore))
    expect((await chats()).find((row) => row.id === "chat-ho-many-open")).toEqual({ id: "chat-ho-many-open", assignedUserId: COLLEAGUE, status: "open", aiPaused: false })

    // She holds nothing open any more, and Aysel holds her own Instagram conversation and the 122.
    const after = await openCounts()
    expect(after[OFF]).toBeUndefined()
    expect(after[COLLEAGUE]).toBe(123)
    // Aysel finds them under her own name — the ones the list's window never held included.
    const { rows, assignee } = await list(`?assignee=${COLLEAGUE}`)
    expect(conversationIds(of(rows, COLLEAGUE))).toEqual([C_OFF, C_QUIET, ...MANY].sort())
    expect(assignee).toEqual({ id: COLLEAGUE, more: false })
    expect((await journal()).at(-1)).toEqual({
      organizationId: ORG, userId: ADMIN, entityId: OFF, newValue: { assignedTo: COLLEAGUE, conversations: 121, webChats: 1 },
    })
  })

  it("hands over what was stranded on an account deleted long ago, and a second press finds nothing", async () => {
    as(ORG, ADMIN)
    const first = await handOver({ from: GHOST, to: COLLEAGUE })
    expect((await first.json()).data).toEqual({ conversations: 1, webChats: 0, total: 1 })
    expect((await owners())[C_GHOST]).toBe(COLLEAGUE)

    const owned = await owners()
    const rows = (await journal()).length
    const second = await handOver({ from: GHOST, to: ADMIN })
    expect(second.status).toBe(200)
    expect((await second.json()).data).toEqual({ conversations: 0, webChats: 0, total: 0 })
    expect(await owners()).toEqual(owned)
    expect((await journal()).length).toBe(rows)
    // Nobody who left holds an open conversation now.
    expect(Object.keys(await openCounts()).sort()).toEqual([ADMIN, COLLEAGUE, SELLER].sort())
  })

  it("without the filter, the list holds every open conversation a WhatsApp history import wrote", async () => {
    // A number connected with the WhatsApp Business app brings six months of conversations at once,
    // each with its own old date — the window (the newest 500 messages) holds none of them here.
    const OTHER_WA = "cfg-ho-other-wa"
    const IMPORTED = ["conv-ho-imported-1", "conv-ho-imported-2"]
    await bypass(async () => {
      await prisma.channelConfig.create({ data: { id: OTHER_WA, organizationId: OTHER, channelType: "whatsapp", configName: "Başqa nömrə" } })
      await prisma.whatsAppHistoryChunk.createMany({
        data: [
          { organizationId: ORG, channelConfigId: WA, kind: "contacts", fingerprint: "ho-contacts", status: "done", items: 2 },
          { organizationId: ORG, channelConfigId: WA, kind: "history", fingerprint: "ho-history", status: "done", items: 6, progress: 100 },
          { organizationId: OTHER, channelConfigId: OTHER_WA, kind: "history", fingerprint: "ho-other-history", status: "done", items: 1, progress: 100 },
        ],
      })
      const imported = (id: string, externalId: string, lastMessageAt: Date, extra: Record<string, unknown> = {}) => ({
        id, organizationId: ORG, platform: "whatsapp", externalId, channelConfigId: WA, assignedTo: null,
        contactName: externalId, lastMessage: `Köhnə yazışma ${externalId}`, lastMessageAt, metadata: { historyImport: true }, ...extra,
      })
      await prisma.socialConversation.createMany({
        data: [
          imported(IMPORTED[0], "994700000001", hoursAgo(24 * 40)),
          imported(IMPORTED[1], "994700000002", hoursAgo(24 * 150)),
          // What the import made but is closed or in the trash, or what nobody imported, stays out.
          imported("conv-ho-imported-resolved", "994700000003", hoursAgo(24 * 60), { status: "resolved", closedAt: MONTH_AGO }),
          imported("conv-ho-imported-trash", "994700000004", hoursAgo(24 * 60), { deletedAt: MONTH_AGO, deletedBy: ADMIN }),
          imported("conv-ho-live-quiet", "994700000005", hoursAgo(24 * 40), { metadata: {} }),
          { ...imported("conv-ho-imported-other", "994700000006", hoursAgo(24 * 40)), organizationId: OTHER, channelConfigId: OTHER_WA },
        ],
      })
      await prisma.channelMessage.createMany({
        data: [
          ...IMPORTED.map((conversationId, index) => ({
            id: `m-ho-imported-${index}`, organizationId: ORG, conversationId, channelType: "whatsapp", channelConfigId: WA,
            direction: "inbound", body: `Köhnə yazışma ${index}`, status: "read", from: `customer-${conversationId}`, to: "business",
            createdAt: index === 0 ? hoursAgo(24 * 40) : hoursAgo(24 * 150), historyImportedAt: NOW, metadata: { historyImport: true },
          })),
          {
            id: "m-ho-imported-other", organizationId: OTHER, conversationId: "conv-ho-imported-other", channelType: "whatsapp", channelConfigId: OTHER_WA,
            direction: "inbound", body: "Başqa şirkətin yazışması", status: "read", from: "customer-other", to: "business",
            createdAt: hoursAgo(24 * 40), historyImportedAt: NOW, metadata: { historyImport: true },
          },
        ],
      })
    })

    as(ORG, ADMIN)
    const { rows, assignee } = await list()
    const found = rows.filter((row) => row.socialConversationId && row.socialConversationId.startsWith("conv-ho-") && /imported|live-quiet/.test(row.socialConversationId))
    expect(found.map((row) => row.socialConversationId).sort()).toEqual([...IMPORTED].sort())
    for (const row of found) {
      // A row without messages, read and marked «idxal»; opening it reads its history as usual.
      expect(row).toMatchObject({ historyImport: true, unreadCount: 0, messages: [], lastChannel: "whatsapp", status: "open" })
    }
    // In the list by their own dates, below what was written today.
    const at = (id: string) => rows.findIndex((row) => row.socialConversationId === id)
    expect(at(C_OPEN)).toBeLessThan(at(IMPORTED[0]))
    expect(at(IMPORTED[0])).toBeLessThan(at(IMPORTED[1]))
    // Nothing else the window missed came with them — that is still the «Ответственный» filter's job.
    expect(conversationIds(rows)).not.toContain(C_QUIET)
    expect(assignee).toBeUndefined()

    const opened = await history.GET(request(`/api/v1/inbox/thread?conversationId=${IMPORTED[1]}`), undefined as never)
    expect(opened.status).toBe(200)
    expect((await opened.json()).data.messages.map((m: { id: string }) => m.id)).toEqual(["m-ho-imported-1"])

    // Another channel's list, a number hidden from the caller, the trash and another organization.
    expect(conversationIds((await list("?channel=instagram")).rows).filter((id) => IMPORTED.includes(id))).toEqual([])
    expect(conversationIds((await list("?view=trash")).rows).filter((id) => IMPORTED.includes(id))).toEqual([])
    as(ORG, SELLER, "sales", [WA])
    expect(conversationIds((await list()).rows).filter((id) => id.includes("imported"))).toEqual([])
    as(OTHER, OTHER_ADMIN)
    const other = conversationIds((await list()).rows)
    expect(other).toContain("conv-ho-imported-other")
    expect(other.filter((id) => IMPORTED.includes(id))).toEqual([])
  })

  it("an imported conversation does not wait for an answer, and one with nothing handed over is not shown", async () => {
    // 16.11.2026: 203 imported conversations in «Cavab gözləyir», answered on the phone months ago, and
    // half of the 348 holding nothing but «Kanalın ötürmədiyi mesaj» (owner: «Да, убери»).
    const IMPORTED = ["conv-ho-imported-1", "conv-ho-imported-2"] // the case above: outside the window
    const RECENT = "conv-ho-imported-recent" // last word from the history, inside the window
    const LIVE = "conv-ho-imported-live" // the customer wrote again after the import
    const CALLS = "conv-ho-imported-calls" // nothing handed over, outside the window
    const CALLS_RECENT = "conv-ho-imported-calls-recent" // nothing handed over, inside the window
    const CALLS_THEN_LIVE = "conv-ho-imported-calls-live" // nothing handed over — then a live message
    await bypass(async () => {
      const imported = (id: string, externalId: string, lastMessageAt: Date) => ({
        id, organizationId: ORG, platform: "whatsapp", externalId, channelConfigId: WA, assignedTo: null,
        contactName: externalId, lastMessage: "—", lastMessageAt, metadata: { historyImport: true },
      })
      await prisma.socialConversation.createMany({
        data: [
          imported(RECENT, "994700000011", hoursAgo(1)),
          imported(LIVE, "994700000012", hoursAgo(0.5)),
          imported(CALLS, "994700000013", hoursAgo(24 * 30)),
          imported(CALLS_RECENT, "994700000014", hoursAgo(1)),
          imported(CALLS_THEN_LIVE, "994700000015", hoursAgo(0.5)),
        ],
      })
      const message = (id: string, conversationId: string, at: Date, extra: Record<string, unknown> = {}) => ({
        id, organizationId: ORG, conversationId, channelType: "whatsapp", channelConfigId: WA, direction: "inbound",
        body: "Salam", status: "read", from: `customer-${conversationId}`, to: "business", createdAt: at,
        historyImportedAt: NOW, metadata: { historyImport: true }, ...extra,
      })
      const notHandedOver = { body: "[errors]", messageType: "errors" }
      await prisma.channelMessage.createMany({
        data: [
          message("m-ho-recent", RECENT, hoursAgo(1)),
          message("m-ho-live-old", LIVE, hoursAgo(24 * 20)),
          message("m-ho-live-new", LIVE, hoursAgo(0.5), { historyImportedAt: null, metadata: {}, status: "delivered" }),
          message("m-ho-calls-1", CALLS, hoursAgo(24 * 30), notHandedOver),
          message("m-ho-calls-2", CALLS, hoursAgo(24 * 31), notHandedOver),
          message("m-ho-calls-recent", CALLS_RECENT, hoursAgo(1), notHandedOver),
          message("m-ho-calls-live-old", CALLS_THEN_LIVE, hoursAgo(24 * 30), notHandedOver),
          message("m-ho-calls-live-new", CALLS_THEN_LIVE, hoursAgo(0.5), { historyImportedAt: null, metadata: {}, status: "delivered" }),
        ],
      })
    })

    as(ORG, ADMIN)
    const { rows } = await list()
    const ids = conversationIds(rows)
    const row = (id: string) => rows.find((r) => r.socialConversationId === id)!
    // Nothing handed over — not a row, whether the window holds it or not.
    expect(ids).not.toContain(CALLS)
    expect(ids).not.toContain(CALLS_RECENT)
    // One real message, here a live one, and it is a conversation again.
    expect(ids).toEqual(expect.arrayContaining([...IMPORTED, RECENT, LIVE, CALLS_THEN_LIVE]))

    // The last word came with the history: read, not waiting — in the window and outside it.
    for (const id of [RECENT, ...IMPORTED]) {
      expect(row(id)).toMatchObject({ lastDirection: "inbound", lastFromHistory: true })
      expect(convMatchesView(row(id), "awaiting", ADMIN), id).toBe(false)
    }
    // The customer wrote after the import: waiting again.
    for (const id of [LIVE, CALLS_THEN_LIVE]) {
      expect(row(id)).toMatchObject({ lastDirection: "inbound", lastFromHistory: false })
      expect(convMatchesView(row(id), "awaiting", ADMIN), id).toBe(true)
    }

    // Not shown in the list is not gone: the customer's history still reads it.
    const opened = await history.GET(request(`/api/v1/inbox/thread?conversationId=${CALLS}`), undefined as never)
    expect(opened.status).toBe(200)
    expect((await opened.json()).data.messages.map((m: { id: string }) => m.id).sort()).toEqual(["m-ho-calls-1", "m-ho-calls-2"])
  })

  describe("a conversation's lead in an organization with nobody in the Sales role", () => {
    const SOLO = "org-ho-no-seller"
    const BOSS = "user-ns-boss"
    const MANAGER = "user-ns-manager"
    const HELPER = "user-ns-helper" // support: cannot work leads
    const WATCHER = "user-ns-watcher" // viewer
    const GONE = "user-ns-gone" // a seller switched off
    const REVIEWER = "user-ns-reviewer"
    const C_FIRST = "conv-ns-first"
    const C_SECOND = "conv-ns-second"
    const C_THIRD = "conv-ns-third"

    type Offered = { id: string; name: string; activeLeadCount: number; recommended: boolean; role?: string }
    type Options = {
      candidates: Offered[]
      standIns: Offered[]
      promotable: Array<{ id: string; name: string; role: string }>
      recommendedAssigneeId: string | null
    }
    const options = async (conversation = C_FIRST): Promise<Options> => {
      const res = await handoff.GET(request(`/api/v1/inbox/conversations/${conversation}/convert-to-lead`), idCtx(conversation))
      expect(res.status).toBe(200)
      return (await res.json()).data as Options
    }
    const give = (conversation: string, assignedTo: string) => handoff.POST(
      request(`/api/v1/inbox/conversations/${conversation}/convert-to-lead`, "POST", {
        assignedTo, contactName: "Günel Həsənova", phone: "+994 50 123 45 67",
      }),
      idCtx(conversation),
    )
    const leadsOf = (conversation: string) => bypass<Array<{ id: string; assignedTo: string | null; organizationId: string }>>(() => prisma.lead.findMany({
      where: { organizationId: SOLO, notes: { contains: conversation } },
      select: { id: true, assignedTo: true, organizationId: true },
    }))
    const roleOf = async (id: string) =>
      (await bypass<{ role: string }>(() => prisma.user.findUniqueOrThrow({ where: { id }, select: { role: true } }))).role

    beforeAll(async () => {
      await bypass(async () => {
        await prisma.organization.create({ data: { id: SOLO, name: "Fanum", slug: SOLO } })
        const people: Array<[string, string, string, Record<string, unknown>?]> = [
          [BOSS, "admin", "Rəşad"],
          [MANAGER, "manager", "Aynur"],
          [HELPER, "support", "Samir"],
          [WATCHER, "viewer", "Vüqar"],
          [GONE, "sales", "Elçin", { isActive: false }],
          [REVIEWER, "reviewer", "Auditor"],
        ]
        for (const [id, role, name, extra] of people) {
          await prisma.user.create({ data: { id, organizationId: SOLO, email: `${id}@example.test`, name, role, passwordHash: "x", ...extra } })
        }
        await prisma.socialConversation.createMany({
          data: [C_FIRST, C_SECOND, C_THIRD].map((id) => ({
            id, organizationId: SOLO, platform: "instagram", externalId: `ig-${id}`, contactName: "gunel.h",
            lastMessage: "Qiymət neçədir?", lastMessageAt: hoursAgo(1),
          })),
        })
        await prisma.channelMessage.createMany({
          data: [C_FIRST, C_SECOND, C_THIRD].map((id) => ({
            id: `m-${id}`, organizationId: SOLO, conversationId: id, channelType: "instagram", direction: "inbound",
            from: `ig-${id}`, to: "business", body: "Qiymət neçədir?", createdAt: hoursAgo(1), metadata: {},
          })),
        })
        // The manager already works two leads; a closed one is not load.
        await prisma.lead.createMany({
          data: [
            { id: "lead-ns-1", organizationId: SOLO, contactName: "A", assignedTo: MANAGER, status: "new" },
            { id: "lead-ns-2", organizationId: SOLO, contactName: "B", assignedTo: MANAGER, status: "contacted" },
            { id: "lead-ns-3", organizationId: SOLO, contactName: "C", assignedTo: BOSS, status: "lost" },
          ],
        })
      })
    })

    it("offers the people who already work here and may work leads — and nobody's role changes", async () => {
      as(SOLO, MANAGER, "manager")
      const seen = await options()
      expect(seen.candidates).toEqual([])
      // Least loaded first, each with the role they keep. Not the support agent, the viewer, the
      // switched-off seller, the outside reviewer — and nobody from the organization next door,
      // which has sellers of its own.
      expect(seen.standIns).toEqual([
        { id: BOSS, name: "Rəşad", activeLeadCount: 0, recommended: false, role: "admin" },
        { id: MANAGER, name: "Aynur", activeLeadCount: 2, recommended: false, role: "manager" },
      ])
      // Two people to choose from: the person choosing decides.
      expect(seen.recommendedAssigneeId).toBeNull()
      // A manager cannot change roles, so nobody is offered to be made a seller.
      expect(seen.promotable).toEqual([])

      // Somebody who cannot work a lead is not given one, nor is another organization's seller.
      for (const refused of [HELPER, WATCHER, GONE, REVIEWER, COLLEAGUE]) {
        const res = await give(C_FIRST, refused)
        expect(res.status, refused).toBe(400)
        expect((await res.json()).code).toBe("invalid_assignee")
      }
      expect(await leadsOf(C_FIRST)).toEqual([])

      const res = await give(C_FIRST, BOSS)
      expect(res.status).toBe(201)
      expect(await leadsOf(C_FIRST)).toEqual([{ id: expect.any(String), assignedTo: BOSS, organizationId: SOLO }])
      expect(await roleOf(BOSS)).toBe("admin")
      const conversation = await bypass<{ status: string; metadata: unknown }>(() =>
        prisma.socialConversation.findUniqueOrThrow({ where: { id: C_FIRST }, select: { status: true, metadata: true } }))
      expect(conversation.status).toBe("resolved")
      expect(conversation.metadata).toMatchObject({ salesAssigneeId: BOSS, salesAssignedBy: MANAGER })
    })

    it("an administrator — nobody else — makes one of the staff a seller, and then only sellers are offered", async () => {
      as(SOLO, BOSS)
      expect((await options(C_SECOND)).promotable).toEqual([
        { id: HELPER, name: "Samir", role: "support" },
        { id: WATCHER, name: "Vüqar", role: "viewer" },
      ])

      // The dialog's «make a seller» is the ordinary user update: a manager is refused there.
      as(SOLO, MANAGER, "manager")
      const denied = await users.PUT(request(`/api/v1/users/${HELPER}`, "PUT", { role: "sales" }), idCtx(HELPER))
      expect(denied.status).toBe(403)
      expect(await roleOf(HELPER)).toBe("support")

      as(SOLO, BOSS)
      const made = await users.PUT(request(`/api/v1/users/${HELPER}`, "PUT", { role: "sales" }), idCtx(HELPER))
      expect(made.status).toBe(200)
      expect(await roleOf(HELPER)).toBe("sales")

      const seen = await options(C_SECOND)
      expect(seen.candidates).toEqual([{ id: HELPER, name: "Samir", activeLeadCount: 0, recommended: true }])
      expect(seen.standIns).toEqual([])
      expect(seen.promotable).toEqual([])
      expect(seen.recommendedAssigneeId).toBe(HELPER)

      // With a seller to offer, the administrator is no longer a stand-in.
      const refused = await give(C_SECOND, BOSS)
      expect(refused.status).toBe(400)
      expect(await leadsOf(C_SECOND)).toEqual([])
      expect((await give(C_SECOND, HELPER)).status).toBe(201)
      expect(await leadsOf(C_SECOND)).toEqual([{ id: expect.any(String), assignedTo: HELPER, organizationId: SOLO }])
    })

    it("a seller marked unavailable is not recommended, but the lead can still go to him or to a stand-in", async () => {
      await bypass(() => prisma.user.update({ where: { id: HELPER }, data: { isAvailable: false } }))
      as(SOLO, BOSS)
      const seen = await options(C_THIRD)
      expect(seen.candidates).toEqual([])
      expect(seen.standIns.map((person) => [person.id, person.role, person.activeLeadCount])).toEqual([
        [BOSS, "admin", 1],
        [HELPER, "sales", 1],
        [MANAGER, "manager", 2],
      ])
      expect((await give(C_THIRD, MANAGER)).status).toBe(201)
      expect(await leadsOf(C_THIRD)).toEqual([{ id: expect.any(String), assignedTo: MANAGER, organizationId: SOLO }])
    })
  })

  describe("the person behind a conversation's lead is in «Контакты» too", () => {
    const BASE = "org-ho-lead-contact"
    const NEXT_DOOR = "org-ho-lead-contact-next"
    const CHIEF = "user-lc-chief"
    const SALES = "user-lc-sales"
    const ZEYTUN = "company-lc-zeytun"
    const KNOWN = "contact-lc-known" // in the base already, by a number written with spaces
    const BY_MAIL = "contact-lc-mail" // in the base already, known by e-mail only
    const WA_CUSTOMER = "contact-lc-wa" // the WhatsApp webhook's own card
    const NEIGHBOUR = "contact-lc-neighbour" // another organization's, with the new person's number
    const C_NEW = "conv-lc-new" // Instagram, nobody's yet
    const C_SPELLED = "conv-lc-spelled" // Instagram; the number of KNOWN, typed the local way
    const C_MAIL = "conv-lc-mail" // Instagram; BY_MAIL's e-mail, a number nobody holds
    const C_WA = "conv-lc-wa" // WhatsApp: its messages carry the customer
    const C_TG = "conv-lc-tg" // Telegram, nobody's yet
    const C_FULL = "conv-lc-full" // Instagram, when the plan has no room for a contact

    type Card = { id: string; fullName: string; phone: string | null; email: string | null; source: string | null; company: { id: string; name: string } | null }
    type Answer = { lead: { id: string; phone: string | null }; created: boolean; contact: { id: string; fullName: string } | null; contactState: string }

    const give = async (conversation: string, person: Record<string, unknown>): Promise<{ status: number; data: Answer }> => {
      const res = await handoff.POST(
        request(`/api/v1/inbox/conversations/${conversation}/convert-to-lead`, "POST", { assignedTo: SALES, ...person }),
        idCtx(conversation),
      )
      return { status: res.status, data: (await res.json()).data as Answer }
    }
    /** «Контакты» as the screen reads it — the list the owner did not find the person in. */
    const contactsOnScreen = async (): Promise<Card[]> => {
      const res = await contactList.GET(request("/api/v1/contacts?limit=100"), undefined as never)
      expect(res.status).toBe(200)
      return (await res.json()).data.contacts as Card[]
    }
    const cardsStored = (organizationId: string) => bypass<Array<{ id: string; fullName: string; phone: string | null }>>(() =>
      prisma.contact.findMany({ where: { organizationId }, select: { id: true, fullName: true, phone: true }, orderBy: { id: "asc" } }))
    const conversationRow = (id: string) => bypass<{ contactId: string | null; metadata: unknown; status: string }>(() =>
      prisma.socialConversation.findUniqueOrThrow({ where: { id }, select: { contactId: true, metadata: true, status: true } }))
    const messageCustomers = (conversationId: string) => bypass<Array<{ contactId: string | null; leadId: string | null }>>(() =>
      prisma.channelMessage.findMany({ where: { conversationId }, select: { contactId: true, leadId: true } }))

    beforeAll(async () => {
      await bypass(async () => {
        for (const id of [BASE, NEXT_DOOR]) await prisma.organization.create({ data: { id, name: id, slug: id, maxContacts: 500 } })
        await prisma.user.create({ data: { id: CHIEF, organizationId: BASE, email: `${CHIEF}@example.test`, name: "Rəşad", role: "admin", passwordHash: "x" } })
        await prisma.user.create({ data: { id: SALES, organizationId: BASE, email: `${SALES}@example.test`, name: "Aysel", role: "sales", passwordHash: "x" } })
        await prisma.company.create({ data: { id: ZEYTUN, organizationId: BASE, name: "Zeytun Pharmaceuticals", status: "active" } })
        await prisma.contact.createMany({
          data: [
            { id: KNOWN, organizationId: BASE, fullName: "Nərmin Quliyeva", phone: "+994 55 111 22 33" },
            { id: BY_MAIL, organizationId: BASE, fullName: "Fərid Məmmədov", email: "Farid@Example.test" },
            { id: WA_CUSTOMER, organizationId: BASE, fullName: "WhatsApp +994707770011", phone: "+994707770011", source: "whatsapp" },
            // The same number as the person C_NEW's lead names — in somebody else's base.
            { id: NEIGHBOUR, organizationId: NEXT_DOOR, fullName: "Qonşunun müştərisi", phone: "+994500001133" },
          ],
        })
        const conversation = (id: string, platform: string, extra: Record<string, unknown> = {}) => ({
          id, organizationId: BASE, platform, externalId: `${platform}-${id}`, contactName: `sender-${id}`,
          lastMessage: "Qiymət neçədir?", lastMessageAt: hoursAgo(1), ...extra,
        })
        await prisma.socialConversation.createMany({
          data: [
            conversation(C_NEW, "instagram"),
            conversation(C_SPELLED, "instagram"),
            conversation(C_MAIL, "instagram"),
            conversation(C_WA, "whatsapp", { contactId: WA_CUSTOMER }),
            conversation(C_TG, "telegram"),
            conversation(C_FULL, "instagram"),
          ],
        })
        await prisma.channelMessage.createMany({
          data: [C_NEW, C_SPELLED, C_MAIL, C_WA, C_TG, C_FULL].map((id) => ({
            id: `m-${id}`, organizationId: BASE, conversationId: id,
            channelType: id === C_WA ? "whatsapp" : id === C_TG ? "telegram" : "instagram",
            direction: "inbound", from: `sender-${id}`, to: "business", body: "Qiymət neçədir?",
            createdAt: hoursAgo(1), metadata: {}, ...(id === C_WA ? { contactId: WA_CUSTOMER } : {}),
          })),
        })
      })
    })

    it("a new person gets a card at once — in his company, under the base's spelling of the number — and the conversation becomes his", async () => {
      as(BASE, CHIEF)
      expect((await contactsOnScreen()).map((card) => card.fullName)).not.toContain("Toğrul Misal")

      const made = await give(C_NEW, {
        contactName: "Toğrul Misal", phone: "+994 50 000 11 33", email: "togrul@example.test",
        companyName: "zeytun pharmaceuticals",
      })
      expect(made.status).toBe(201)
      expect(made.data.contactState).toBe("created")

      const card = (await contactsOnScreen()).find((row) => row.fullName === "Toğrul Misal")
      expect(card).toMatchObject({
        id: made.data.contact?.id,
        phone: "+994500001133",
        email: "togrul@example.test",
        source: "instagram",
        company: { id: ZEYTUN, name: "Zeytun Pharmaceuticals" },
      })
      // The lead keeps the number as it was typed; only the card is written the base's way.
      expect(made.data.lead.phone).toBe("+994 50 000 11 33")

      // An Instagram conversation says whose it is on its own row — where «Ayır» can undo it.
      const row = await conversationRow(C_NEW)
      expect(row.contactId).toBe(card!.id)
      expect(row.metadata).toMatchObject({ contactLink: { contactId: card!.id, by: CHIEF, via: "lead" } })
      expect(await messageCustomers(C_NEW)).toEqual([{ contactId: null, leadId: made.data.lead.id }])

      // No company was invented, and the neighbour's card with the same number is not ours to find.
      expect(await bypass(() => prisma.company.count({ where: { organizationId: BASE } }))).toBe(1)
      expect(await cardsStored(NEXT_DOOR)).toEqual([{ id: NEIGHBOUR, fullName: "Qonşunun müştərisi", phone: "+994500001133" }])
    })

    it("a second press on the same conversation, and turning the lead into a deal, make no second card", async () => {
      as(BASE, CHIEF)
      const before = await cardsStored(BASE)
      const card = before.find((row) => row.fullName === "Toğrul Misal")!

      const again = await give(C_NEW, { contactName: "Toğrul Misal", phone: "+994 50 000 11 33" })
      expect(again.status).toBe(200)
      expect(again.data.created).toBe(false)
      expect(again.data.contactState).toBe("linked")
      expect(again.data.contact).toEqual({ id: card.id, fullName: "Toğrul Misal" })
      expect(await cardsStored(BASE)).toEqual(before)

      // The lead says «+994 50 000 11 33», the card «+994500001133»: the conversion has to see one person.
      const res = await leadToDeal.POST(
        request(`/api/v1/leads/${again.data.lead.id}/convert`, "POST", { dealTitle: "Toğrul — SMM", createCompany: false }),
        idCtx(again.data.lead.id),
      )
      expect(res.status).toBe(201)
      const converted = (await res.json()).data as { contact: { id: string }; deal: { id: string } }
      expect(converted.contact.id).toBe(card.id)
      expect(await cardsStored(BASE)).toEqual(before)
      const deal = await bypass<{ contactId: string | null }>(() =>
        prisma.deal.findUniqueOrThrow({ where: { id: converted.deal.id }, select: { contactId: true } }))
      expect(deal.contactId).toBe(card.id)
    })

    it("somebody already in the base gets no second card — whatever way the number is typed, or by e-mail — and no conversation is merged for it", async () => {
      as(BASE, CHIEF)
      const before = await cardsStored(BASE)

      // The base holds «+994 55 111 22 33»; the manager types it the local way.
      const spelled = await give(C_SPELLED, { contactName: "Nermin", phone: "055 111 22 33" })
      expect(spelled.status).toBe(201)
      expect(spelled.data.contactState).toBe("existing")
      expect(spelled.data.contact).toEqual({ id: KNOWN, fullName: "Nərmin Quliyeva" })

      // A number nobody holds, an e-mail somebody does (letter case apart).
      const mailed = await give(C_MAIL, { contactName: "Farid M.", phone: "+994 70 222 33 44", email: "farid@example.test" })
      expect(mailed.status).toBe(201)
      expect(mailed.data.contactState).toBe("existing")
      expect(mailed.data.contact).toEqual({ id: BY_MAIL, fullName: "Fərid Məmmədov" })

      // Nobody was added or renamed, and whose conversation this is stays the manager's call.
      expect(await cardsStored(BASE)).toEqual(before)
      for (const id of [C_SPELLED, C_MAIL]) {
        const row = await conversationRow(id)
        expect(row.contactId, id).toBeNull()
        expect(row.metadata, id).not.toHaveProperty("contactLink")
        expect(row.status, id).toBe("resolved")
      }
    })

    it("a WhatsApp conversation already has its customer: his card is the lead's, as it is", async () => {
      as(BASE, CHIEF)
      const before = await cardsStored(BASE)
      const made = await give(C_WA, { contactName: "Sevda Hüseynova", phone: "+994 70 777 00 11" })
      expect(made.status).toBe(201)
      expect(made.data.contactState).toBe("linked")
      expect(made.data.contact).toEqual({ id: WA_CUSTOMER, fullName: "WhatsApp +994707770011" })
      expect(await cardsStored(BASE)).toEqual(before)
    })

    it("on a channel that finds its customer by itself the card is made and the conversation is left as it was", async () => {
      as(BASE, CHIEF)
      const made = await give(C_TG, { contactName: "Orxan Vəliyev", phone: "+49 151 1234 5678", companyName: "Heç kimin tanımadığı MMC" })
      expect(made.status).toBe(201)
      expect(made.data.contactState).toBe("created")
      const card = (await contactsOnScreen()).find((row) => row.fullName === "Orxan Vəliyev")
      // A foreign number keeps all its digits; a company the base does not know is not created for a lead.
      expect(card).toMatchObject({ id: made.data.contact?.id, phone: "+4915112345678", source: "telegram", company: null })
      expect(await bypass(() => prisma.company.count({ where: { organizationId: BASE } }))).toBe(1)
      const row = await conversationRow(C_TG)
      expect(row.contactId).toBeNull()
      expect(row.metadata).not.toHaveProperty("contactLink")
      expect(await messageCustomers(C_TG)).toEqual([{ contactId: null, leadId: made.data.lead.id }])
    })

    it("a reached contact limit costs the card, not the lead — and the answer says so", async () => {
      as(BASE, CHIEF)
      const before = await cardsStored(BASE)
      await bypass(() => prisma.organization.update({ where: { id: BASE }, data: { maxContacts: before.length } }))
      try {
        const made = await give(C_FULL, { contactName: "Limitdən sonra", phone: "+994 51 444 55 66" })
        expect(made.status).toBe(201)
        expect(made.data.contactState).toBe("limit")
        expect(made.data.contact).toBeNull()
        expect(await cardsStored(BASE)).toEqual(before)
        const lead = await bypass<{ assignedTo: string | null; contactName: string } | null>(() =>
          prisma.lead.findUnique({ where: { id: made.data.lead.id }, select: { assignedTo: true, contactName: true } }))
        expect(lead).toEqual({ assignedTo: SALES, contactName: "Limitdən sonra" })
        expect((await conversationRow(C_FULL)).contactId).toBeNull()
      } finally {
        await bypass(() => prisma.organization.update({ where: { id: BASE }, data: { maxContacts: 500 } }))
      }
    })
  })

  describe("the platform administrator's account inside a company", () => {
    const HOME = "org-platform-home"
    const COMPANY_ADMIN = "user-ph-admin"
    const PLATFORM = "user-ph-platform"
    const STAFF = "user-ph-staff"
    const mail = (id: string) => `${id}@example.test`
    type Account = { name: string; passwordHash: string | null; resetToken: string | null }
    const account = (id: string) => bypass<Account>(() => prisma.user.findUniqueOrThrow({ where: { id } }))
    let reset!: typeof import("@/app/api/v1/users/[id]/reset-password/route")
    let forgot!: typeof import("@/app/api/v1/auth/forgot-password/route")

    beforeAll(async () => {
      reset = await import("@/app/api/v1/users/[id]/reset-password/route")
      forgot = await import("@/app/api/v1/auth/forgot-password/route")
      await bypass(async () => {
        await prisma.organization.create({ data: { id: HOME, name: "Home", slug: HOME } })
        for (const [id, role] of [[COMPANY_ADMIN, "admin"], [PLATFORM, "superadmin"], [STAFF, "sales"]]) {
          await prisma.user.create({ data: { id, organizationId: HOME, email: mail(id), name: id, role, passwordHash: "x", totpEnabled: true } })
        }
      })
    })

    it("a company's administrator cannot change it, reset its password or delete it", async () => {
      as(HOME, COMPANY_ADMIN)
      const before = await account(PLATFORM)
      const attempts = [
        ...[{ email: "taken@example.test" }, { role: "viewer" }, { isActive: false }, { resetTotp: true }, { phone: "+994501112233" }, { name: "Başqa ad" }]
          .map((body) => () => users.PUT(request(`/api/v1/users/${PLATFORM}`, "PUT", body), idCtx(PLATFORM))),
        () => reset.POST(request(`/api/v1/users/${PLATFORM}/reset-password`, "POST", { password: "Yeni-Parol-2026!", confirmPassword: "Yeni-Parol-2026!" }), idCtx(PLATFORM)),
        () => users.DELETE(request(`/api/v1/users/${PLATFORM}`, "DELETE"), idCtx(PLATFORM)),
      ]
      for (const attempt of attempts) {
        const res = await attempt()
        expect(res.status).toBe(403)
        expect((await res.json()).code).toBe("PLATFORM_ADMIN_PROTECTED")
      }
      expect(await account(PLATFORM)).toEqual(before)
    })

    it("the same administrator still manages the company's own people, and the platform administrator their own account", async () => {
      as(HOME, COMPANY_ADMIN)
      const password = { password: "Yeni-Parol-2026!", confirmPassword: "Yeni-Parol-2026!" }
      expect((await reset.POST(request(`/api/v1/users/${STAFF}/reset-password`, "POST", password), idCtx(STAFF))).status).toBe(200)
      expect((await account(STAFF)).passwordHash).not.toBe("x")
      as(HOME, PLATFORM, "superadmin")
      expect((await users.PUT(request(`/api/v1/users/${PLATFORM}`, "PUT", { name: "Platforma" }), idCtx(PLATFORM))).status).toBe(200)
      expect((await account(PLATFORM)).name).toBe("Platforma")
    })

    it("«Forgot password» puts no working link in the company's mail log, and the platform administrator's letter is not there at all", async () => {
      const letters: Array<{ to: string | string[]; from: string; html: string }> = []
      vi.stubEnv("RESEND_API_KEY", "fixture-only")
      vi.stubEnv("EMAIL_FROM_ADDRESS", "platform@example.test")
      vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
        letters.push(JSON.parse(String(init?.body)))
        return Response.json({ id: `letter-${letters.length}` })
      }))
      try {
        for (const id of [STAFF, PLATFORM]) {
          expect((await forgot.POST(request("/api/v1/auth/forgot-password", "POST", { email: mail(id) }))).status).toBe(200)
        }
      } finally {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
      }
      // Both people get a link that works…
      expect(letters.map((letter) => [letter.to].flat()[0])).toEqual([mail(STAFF), mail(PLATFORM)])
      for (const letter of letters) expect(letter.html).toMatch(/reset-password#token=[\w-]{20,}/)
      expect(letters[1].from).not.toContain("Home")
      for (const id of [STAFF, PLATFORM]) expect((await account(id)).resetToken).toBeTruthy()
      // …and the log the staff read says only that a letter went to a colleague.
      const log = await bypass<Array<{ toEmail: string; body: string | null; status: string }>>(() =>
        prisma.emailLog.findMany({ select: { toEmail: true, body: true, status: true } }))
      expect(log.map(({ toEmail, status }) => ({ toEmail, status }))).toEqual([{ toEmail: mail(STAFF), status: "sent" }])
      expect(log[0].body).not.toContain("token=")
    })
  })
  describe("guessing at somebody's way in", () => {
    const COMPANY = "org-signin-guess"
    const ELSEWHERE = "org-signin-other"
    const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP" // gitleaks:allow — synthetic test secret
    type Journal = { action: string; entityId: string | null; entityName: string | null; userId: string | null; ipAddress: string | null }
    let verify!: typeof import("@/app/api/v1/auth/verify-2fa/route")
    let legacy!: typeof import("@/app/api/v1/auth/2fa/route")
    let sms!: typeof import("@/app/api/v1/auth/verify-sms-2fa/route")
    let signIn!: typeof import("@/lib/sign-in-journal")
    let otp!: typeof import("otplib")
    let bcrypt!: typeof import("bcryptjs")
    let address = 0

    const person = (id: string, data: Record<string, unknown> = {}) => bypass(() => prisma.user.create({
      data: { id, organizationId: COMPANY, email: `${id}@example.test`, name: id, role: "sales", passwordHash: "x", totpEnabled: true, totpSecret: SECRET, ...data },
    }))
    /** Every try from an address of its own, as a guesser with many of them would. */
    const asked = (body: unknown) => {
      address += 1
      const req = request("/api/v1/auth/verify-2fa", "POST", body)
      req.headers.set("x-real-ip", `198.51.100.${address}`)
      return req
    }
    const right = () => otp.generateSync({ secret: SECRET })
    const wrong = () => String((Number(right()) + 500_000) % 1_000_000).padStart(6, "0")
    const journal = (id: string) => bypass<Journal[]>(() => prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } }))

    beforeAll(async () => {
      verify = await import("@/app/api/v1/auth/verify-2fa/route")
      legacy = await import("@/app/api/v1/auth/2fa/route")
      sms = await import("@/app/api/v1/auth/verify-sms-2fa/route")
      signIn = await import("@/lib/sign-in-journal")
      otp = await import("otplib")
      bcrypt = await import("bcryptjs")
      await bypass(async () => {
        for (const id of [COMPANY, ELSEWHERE]) await prisma.organization.create({ data: { id, name: id, slug: id } })
      })
    })

    it("five wrong codes from five addresses close the account to codes — the right one too, on every route — and 15 minutes open it", async () => {
      await person("guess-totp")
      halfSignedIn.id = "guess-totp"
      for (let i = 0; i < 5; i += 1) expect((await verify.POST(asked({ code: wrong() }))).status).toBe(400)
      const locked = await verify.POST(asked({ code: right() }))
      expect(locked.status).toBe(429)
      expect((await locked.json()).code).toBe("TOO_MANY_CODES")
      const other = await legacy.POST(asked({ action: "validate", code: right() }))
      expect(other.status).toBe(429)

      const rows = await journal("guess-totp")
      expect(rows).toHaveLength(5)
      expect(new Set(rows.map((row) => row.ipAddress)).size).toBe(5)
      expect(rows[0]).toMatchObject({ action: "two_factor_failed", entityName: "guess-totp@example.test", userId: "guess-totp" })

      await bypass(() => prisma.auditLog.updateMany({ where: { entityId: "guess-totp" }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } }))
      expect((await verify.POST(asked({ code: right() }))).status).toBe(200)
    })

    it("a burst at once gets five answers, not thirty", async () => {
      await person("guess-burst")
      halfSignedIn.id = "guess-burst"
      const code = wrong()
      const statuses = (await Promise.all(Array.from({ length: 12 }, () => verify.POST(asked({ code }))))).map((res) => res.status)
      expect(statuses.filter((status) => status === 400)).toHaveLength(5)
      expect(statuses.filter((status) => status === 429)).toHaveLength(7)
    })

    it("the old route that only says whether a code is right counts too, and one person's tries do not close another's account", async () => {
      await person("guess-validate")
      await person("guess-neighbour")
      halfSignedIn.id = "guess-validate"
      for (let i = 0; i < 5; i += 1) {
        expect((await (await legacy.POST(asked({ action: "validate", code: wrong() }))).json()).data.valid).toBe(false)
      }
      expect((await verify.POST(asked({ code: right() }))).status).toBe(429)
      halfSignedIn.id = "guess-neighbour"
      expect((await verify.POST(asked({ code: right() }))).status).toBe(200)
    })

    it("a backup code works once, in either form the list is stored", async () => {
      await person("guess-backup", { backupCodes: JSON.stringify(["ABCD-1234", "EF01-5678"]) })
      halfSignedIn.id = "guess-backup"
      expect((await verify.POST(asked({ code: "abcd-1234" }))).status).toBe(200)
      expect((await verify.POST(asked({ code: "ABCD-1234" }))).status).toBe(400)
      expect((await verify.POST(asked({ code: "EF01-5678" }))).status).toBe(200)
    })

    it("the codes shown while a required second factor is set up let the person in without the phone, each once", async () => {
      await person("guess-required", { totpEnabled: false, totpSecret: null, require2fa: true })
      halfSignedIn.id = "guess-required"
      halfSignedIn.setup = true
      let shown: { secret: string; backupCodes: string[] }
      try {
        shown = (await (await legacy.POST(asked({ action: "setup" }))).json()).data
        expect(shown.backupCodes).toHaveLength(8)
        expect((await legacy.POST(asked({ action: "verify", code: otp.generateSync({ secret: shown.secret }) }))).status).toBe(200)
      } finally {
        halfSignedIn.setup = false
      }
      expect((await verify.POST(asked({ code: shown.backupCodes[3] }))).status).toBe(200)
      expect((await verify.POST(asked({ code: shown.backupCodes[3] }))).status).toBe(400)
      expect((await verify.POST(asked({ code: shown.backupCodes[7].toUpperCase() }))).status).toBe(200)
    })

    it("a fresh SMS code does not give five more tries", async () => {
      const phone = "+994501110022"
      await person("guess-sms", { totpEnabled: false, totpSecret: null, smsAuthEnabled: true, verifiedPhone: phone })
      halfSignedIn.id = "guess-sms"
      const send = async (code: string) => bypass(async () => {
        await prisma.otpCode.updateMany({ where: { phone }, data: { usedAt: new Date() } })
        await prisma.otpCode.create({ data: { phone, purpose: "2fa", userId: "guess-sms", organizationId: COMPANY, codeHash: await bcrypt.hash(code, 4), expiresAt: new Date(Date.now() + 600_000) } })
      })
      await send("111111")
      for (let i = 0; i < 3; i += 1) expect((await sms.POST(asked({ code: "999999" }))).status).toBe(400)
      await send("222222")
      for (let i = 0; i < 2; i += 1) expect((await sms.POST(asked({ code: "999999" }))).status).toBe(400)
      expect((await sms.POST(asked({ code: "222222" }))).status).toBe(429)
    })

    it("a wrong password is in that company's journal with the account and the address; unknown names do not flood it", async () => {
      await person("guess-password")
      const headers = new Headers({ "x-real-ip": "203.0.113.9", "user-agent": "guesser" })
      await signIn.recordWrongPassword([{ id: "guess-password", email: "guess-password@example.test", organizationId: COMPANY }], { headers })
      expect(await journal("guess-password")).toMatchObject([
        { action: "login_failed", entityName: "guess-password@example.test", userId: null, ipAddress: "203.0.113.9" },
      ])
      for (let i = 0; i < 15; i += 1) await signIn.recordUnknownAccount(ELSEWHERE, `nobody-${i}@example.test`, { headers })
      const seen = (org: string) => rls.runWithTenant(org, () => prisma.auditLog.count({ where: { action: "login_failed" } })) as Promise<number>
      expect(await seen(ELSEWHERE)).toBe(10)
      expect(await seen(COMPANY)).toBe(1)
    })
  })

  describe("the company's own roles", () => {
    const FIRM = "org-roles", RIVAL = "org-roles-rival", BOSS = "roles-boss", CHIEF = "roles-chief", JUNIOR = "roles-junior", FAR = "roles-far"
    const URL_ROLES = "/api/v1/settings/roles"
    let roles!: typeof import("@/app/api/v1/settings/roles/route")
    let deals!: typeof import("@/app/api/v1/deals/route")
    let senior = ""

    const send = (method: "POST" | "PUT", body: unknown) => roles[method](request(URL_ROLES, method, body), undefined as never) as Promise<Response>
    const give = async (person: string, role: string) => (await users.PUT(request(`/api/v1/users/${person}`, "PUT", { role }), idCtx(person))).status
    const stored = async () => (await bypass<{ settings: unknown }>(() => prisma.organization.findUniqueOrThrow({ where: { id: FIRM }, select: { settings: true } }))).settings as Record<string, never>
    const dealsOf = async (person: string, role: string) => {
      as(FIRM, person, role)
      const response = await deals.GET(request("/api/v1/deals?limit=50"), undefined as never)
      expect(response.status).toBe(200)
      const names = ((await response.json()).data.deals as Array<{ name: string }>).map((deal) => deal.name).sort()
      as(FIRM, BOSS)
      return names
    }

    beforeAll(async () => {
      roles = await import("@/app/api/v1/settings/roles/route")
      deals = await import("@/app/api/v1/deals/route")
      await bypass(async () => {
        await prisma.organization.create({ data: { id: FIRM, name: FIRM, slug: FIRM, settings: { language: "az" } } })
        await prisma.organization.create({ data: { id: RIVAL, name: RIVAL, slug: RIVAL } })
        for (const [id, organizationId, role, managerId] of [
          [BOSS, FIRM, "admin", null], ["roles-rival-boss", RIVAL, "admin", null], [CHIEF, FIRM, "sales", null], [JUNIOR, FIRM, "sales", CHIEF], [FAR, FIRM, "sales", null],
          ["roles-rival-seller", RIVAL, "sales", null],
        ] as const) await prisma.user.create({ data: { id, organizationId, role, managerId, name: id, email: `${id}@example.test`, passwordHash: "x", hiddenModules: ["procurement", "pos"] } })
        for (const owner of [CHIEF, JUNIOR, FAR]) await prisma.deal.create({ data: { organizationId: FIRM, name: owner, assignedTo: owner, stage: "LEAD" } })
        await prisma.contact.create({ data: { organizationId: FIRM, fullName: "Aynur", phone: "+994501234567", email: "aynur@example.test" } })
      })
      as(FIRM, BOSS)
    })

    it("only an administrator makes one, and not under the name of a ready role in any language", async () => {
      as(FIRM, CHIEF, "sales")
      expect((await send("POST", { name: "Mən", icon: "star", like: "sales" })).status).toBe(403)
      expect((await send("PUT", { access: { sales: { finance: "full" } } })).status).toBe(403)
      // Whoever reads the settings gets the names of the roles and nothing about the people.
      as(FIRM, FAR, "viewer")
      const seen = (await (await roles.GET(request(URL_ROLES), undefined as never)).json()).data
      expect(Object.keys(seen)).toEqual(["roles"])
      as(FIRM, BOSS)
      for (const name of ["Satıcı", "satici", "Кладовщик", "  Manager "]) expect((await send("POST", { name, icon: "star", like: null })).status, name).toBe(409)
      for (const like of ["admin", "reviewer", "superadmin", "sales~00000000"]) expect((await send("POST", { name: "Yeni", icon: "star", like })).status, like).toBe(404)
      const made = await send("POST", { name: "Baş satıcı", icon: "star", like: "sales", levels: { finance: "view", pos: "edit" } })
      expect(made.status).toBe(201)
      senior = (await made.json()).data.id
      expect(senior).toMatch(/^sales~[a-z0-9]{8}$/)
      // «Kassa» is what a seller has anyway: only the difference is kept.
      expect((await stored()).roleAccess).toMatchObject({ [senior]: { finance: "view" } })
      expect((await stored()).language).toBe("az")
      const board = (await (await roles.GET(request(URL_ROLES), undefined as never)).json()).data
      expect(board.people.map((person: { id: string }) => person.id).sort()).toEqual([BOSS, CHIEF, FAR, JUNIOR].sort())
      expect(board.roleAccess).toEqual({ [senior]: { finance: "view" } })
    })

    it("two administrators on two cells at once both keep what they set; a locked cell saves nothing", async () => {
      const both = await Promise.all([send("PUT", { access: { [senior]: { contracts: "full" } } }), send("PUT", { access: { support: { deals: "none" } } })])
      expect(both.map((response) => response.status)).toEqual([200, 200])
      expect((await stored()).roleAccess).toEqual({ [senior]: { finance: "view", contracts: "full" }, support: { deals: "none" } })
      for (const access of [{ admin: { deals: "none" } }, { sales: { settings: "full" } }, { accountant: { accounting: "none" } }]) {
        const response = await send("PUT", { access: { ...access, viewer: { deals: "none" } } })
        expect([400, 409]).toContain(response.status)
      }
      expect((await stored()).roleAccess).not.toHaveProperty("viewer")
    })

    it("is given to a person of this company only, and brings its modules", async () => {
      expect(await give(CHIEF, senior)).toBe(200)
      expect(await bypass(() => prisma.user.findUniqueOrThrow({ where: { id: CHIEF }, select: { role: true, hiddenModules: true } }))).toEqual({ role: senior, hiddenModules: ["procurement", "pos"] })
      as(RIVAL, "roles-rival-boss")
      expect(await give("roles-rival-seller", senior)).toBe(400)
      expect((await (await roles.GET(request(URL_ROLES), undefined as never)).json()).data.roles.map((role: { id: string }) => role.id)).not.toContain(senior)
      as(FIRM, BOSS)
    })

    it("sees its own deals, its team's or the whole company's, as the administrator set", async () => {
      expect(await dealsOf(CHIEF, senior)).toEqual([CHIEF])
      expect((await send("PUT", { reach: { [senior]: "team" } })).status).toBe(200)
      expect(await dealsOf(CHIEF, senior)).toEqual([CHIEF, JUNIOR])
      // The junior's role is the ready one, and nobody is under the junior.
      expect(await dealsOf(JUNIOR, "sales")).toEqual([JUNIOR])
      expect((await send("PUT", { reach: { [senior]: "all" } })).status).toBe(200)
      expect(await dealsOf(CHIEF, senior)).toEqual([CHIEF, FAR, JUNIOR])
      expect((await send("PUT", { reach: { [senior]: "own" } })).status).toBe(200)
      expect(await dealsOf(CHIEF, senior)).toEqual([CHIEF])
    })

    it("shows no phone it was told to hide, and shows it again when told so", async () => {
      expect((await send("PUT", { hidden: { [senior]: { phone: true } } })).status).toBe(200)
      as(FIRM, CHIEF, senior)
      const body = await (await contactList.GET(request("/api/v1/contacts"), undefined as never)).text()
      as(FIRM, BOSS)
      expect(body).toContain("Aynur")
      expect(body).not.toContain("501234567")
      const saved = (await (await send("PUT", { hidden: { [senior]: { phone: false, email: true } } })).json()).data.hidden
      expect(saved).toEqual({ [senior]: ["email"] })
    })

    it("is deleted only when nobody has it, and gives nothing to anybody afterwards", async () => {
      const remove = () => roles.DELETE(request(`${URL_ROLES}?id=${encodeURIComponent(senior)}`, "DELETE"), undefined as never) as Promise<Response>
      expect((await remove()).status).toBe(409)
      expect(await give(CHIEF, "sales")).toBe(200)
      expect((await remove()).status).toBe(200)
      expect(await give(CHIEF, senior)).toBe(400)
      as(FIRM, CHIEF, senior)
      expect((await deals.GET(request("/api/v1/deals"), undefined as never)).status).toBe(403)
      as(FIRM, BOSS)
      expect((await stored()).roleAccess).toEqual({ support: { deals: "none" } })
      expect(await bypass(() => prisma.fieldPermission.count({ where: { organizationId: FIRM } }))).toBe(0)
    })
  })
})
