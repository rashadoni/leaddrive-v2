/**
 * A customer's WhatsApp messages and the Service Desk tickets they land on, on a
 * real Postgres with the production row-level security.
 *
 * Found by a review on 2026-10-18, each one a wrong ticket for a real message:
 *  - a reply to a ticket `waiting` for the customer (or `escalated`) skipped
 *    it and opened a second WA- ticket;
 *  - the webhook tried to reopen an old resolved ticket BEFORE looking for an
 *    open one, so with both, the message reopened the old one — and each next
 *    message the next older one;
 *  - two deliveries from one phone at the same moment both found nothing and
 *    opened two tickets (the first fix, a lock alone, then ran the CI pool dry:
 *    each delivery waiting for the lock kept a connection the one holding it
 *    needed — hence the small pool below);
 *  - a reopened ticket kept its pending closure request, and the customer's
 *    old «confirm» link then closed the ticket their reply had just reopened.
 *
 * The real intake, reopen helper and public closure route run against a
 * scratch database built from schema.prisma. Every tenant table gets the
 * production `tenant_isolation` policy (scripts/rls/enable-batch-*.sql) except
 * the ones production still leaves without RLS, and the application connects
 * as a role the policies apply to: a query that loses its tenant reads nothing
 * and writes nothing, as it would in production. That matters here: the
 * per-phone lock lives in a transaction, and inside one the RLS context is
 * marked in-transaction, so global Prisma calls must be put back under the
 * tenant explicitly. Only outbound side effects (workflows, webhooks,
 * notifications, contact events, fetch) are stubbed.
 *
 * And since 2026-11-21 the question before all of those — whether a message
 * becomes a ticket at all. A WhatsApp number is connected either for the
 * Omni-Channel inbox («Переписка») or for Service Desk («Поддержка»,
 * lib/channels/whatsapp-inbound-purpose); until then every number filed a
 * ticket for every message, with no setting. The last block delivers real
 * webhook payloads to one number of each kind and reads the tables.
 *
 * And since 2026-12-22 what the assistant of a number says about a price: the last block gives two
 * companies — one whose own words name prices, one with no facts at all — a «Переписка» and a
 * «Поддержка» number each, delivers price questions to the real webhook with AI answering, and
 * reads what the customer was sent and who was called (lib/inbox/whatsapp-assistant-rules).
 *
 * And the language of that answer (lib/inbox/whatsapp-reply-language): the block after it writes to a
 * company whose every fact is Azerbaijani in Russian, English and Azerbaijani, to a number whose agent
 * was fixed to one language, and with a stand-in model that answers in the wrong language as the real
 * one did — and reads what the model was told last and what the customer was sent.
 *
 * And what the assistant of a number reads of a conversation («AI müştərini xatırlayır»,
 * lib/inbox/ai-memory): the last block ages a thread by a week on two companies' numbers — one
 * that switched the memory on, one that never chose — and reads what the model was asked and what
 * the customer was sent.
 *
 * Set WHATSAPP_TICKET_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   WHATSAPP_TICKET_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and again in
 * the deploy («WhatsApp ticket path database gate»), where
 * `WHATSAPP_TICKET_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createHmac } from "node:crypto"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaClient, type Prisma } from "@prisma/client"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.WHATSAPP_TICKET_TEST_DATABASE_URL
if (!adminUrl && process.env.WHATSAPP_TICKET_DB_GATE === "required") {
  throw new Error("WHATSAPP_TICKET_TEST_DATABASE_URL is required by the WhatsApp ticket path database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.WHATSAPP_TICKET_TEST_DATABASE_URL
  if (!admin) return null
  const name = `whatsapp_ticket_${process.pid}`
  const role = `whatsapp_ticket_app_${process.pid}`
  // A password for a role that lives only as long as this scratch database.
  const password = `scratch-${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const app = new URL(adminDb.toString())
  app.username = role
  app.password = password
  // A pool smaller than any runner's default: an intake that holds a connection
  // while it needs another stalls here on every machine, not only on a 2-core
  // CI runner (whose default pool is 5) — and fails fast.
  app.search = "?connection_limit=3&pool_timeout=5"
  // `@/lib/prisma` builds its client from DATABASE_URL on first import, which
  // happens after the database and the role exist (dynamic imports below).
  process.env.DATABASE_URL = app.toString()
  // The webhook verifies Meta's signature with the app secret (no `?t=`: the env one).
  process.env.WHATSAPP_APP_SECRET = "wa-ticket-path-test-app-secret" // gitleaks:allow — not a secret
  delete process.env.WHATSAPP_EMBEDDED_SIGNUP_APP_SECRET
  return { name, role, password, adminDbUrl: adminDb.toString() }
})

vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => undefined) }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => undefined) }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => undefined) }))
vi.mock("@/lib/contact-events", () => ({ trackContactEvent: vi.fn(async () => undefined) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

/** Tenant tables production still has without RLS (docs/rls-rollout-runbook.md). */
const NO_RLS_IN_PRODUCTION = [
  "advisor_playbooks", "advisor_signal_snapshots", "business_hours", "channel_connections",
  "conversation_flows", "conversation_flow_runs", "leaderboard_config", "leaderboard_snapshots",
  "loyalty_redemptions", "loyalty_rewards", "message_snippets", "team_queues", "ticket_categories",
  "ticket_closure_requests",
]

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) {
    throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
  }
}

const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

/**
 * The schema as `db push` can build it on any Postgres. Two knowledge-base
 * tables carry a pgvector column; the pull-request database has that extension
 * and a plain `postgres:16` does not. Nothing here reads those columns.
 */
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "whatsapp-ticket-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

const ORG = "org-wa"
const OTHER_ORG = "org-other"
/** Two numbers of one workspace: one from before the choice existed (nothing stored), one set to «Переписка». */
const SUPPORT_NUMBER = { id: "wa-number-support", phoneNumberId: "100000000000001" }
const CHAT_NUMBER = { id: "wa-number-chat", phoneNumberId: "100000000000002" }
const CONTACT = "contact-aysel"
const PHONE = "994501234567"

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("WhatsApp messages and their tickets on a real Postgres with RLS", () => {
  type AppPrisma = typeof import("@/lib/prisma").prisma
  let prisma!: AppPrisma
  let tenant!: typeof import("@/lib/rls-context").runWithTenant
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let ensureInboundWhatsAppTicket!: typeof import("@/lib/inbox/whatsapp-inbound-ticket").ensureInboundWhatsAppTicket
  let lockKey!: typeof import("@/lib/inbox/whatsapp-inbound-ticket").whatsappIntakeLockKey
  let createClosureRequest!: typeof import("@/lib/ticketing/closure-requests").createTicketClosureRequestForTicket
  let answerClosureLink!: typeof import("@/app/api/v1/public/ticket-closure/[token]/route").POST
  let webhook!: typeof import("@/app/api/v1/webhooks/whatsapp/route")
  let selectWhatsAppAutomationChannel!: typeof import("@/lib/channels/whatsapp-settings-channel").selectWhatsAppAutomationChannel
  let selectWhatsAppTicketChannel!: typeof import("@/lib/channels/whatsapp-settings-channel").selectWhatsAppTicketChannel
  let sequence = 0

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(
      ["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"],
      { ...process.env, DATABASE_URL: scratch!.adminDbUrl },
    )
    const excluded = NO_RLS_IN_PRODUCTION.map((table) => `'${table}'`).join(", ")
    sql(scratch!.adminDbUrl, `
      CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS;
      GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";
      DO $rls$
      DECLARE t text;
      BEGIN
        FOR t IN
          SELECT table_name FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'organizationId' AND table_name NOT IN (${excluded})
        LOOP
          EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
          EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
          EXECUTE format($policy$CREATE POLICY tenant_isolation ON public.%I
            USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
            WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')$policy$, t);
        END LOOP;
      END
      $rls$;`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
    })
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithTenant: tenant, runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    ;({ ensureInboundWhatsAppTicket, whatsappIntakeLockKey: lockKey } = await import("@/lib/inbox/whatsapp-inbound-ticket"))
    createClosureRequest = (await import("@/lib/ticketing/closure-requests")).createTicketClosureRequestForTicket
    answerClosureLink = (await import("@/app/api/v1/public/ticket-closure/[token]/route")).POST

    for (const id of [ORG, OTHER_ORG]) {
      await bypass(() => prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id } }))
    }
    await bypass(() => prisma.contact.create({
      data: { id: CONTACT, organizationId: ORG, fullName: "Aysel Məmmədova", phone: `+${PHONE}` },
    }))
    // People answer on both numbers (`replyMode: "agent"`), so no AI turn runs: what is read below
    // is the intake alone. The support number has NO `inboundPurpose` — a row from before the choice.
    await bypass(() => prisma.channelConfig.createMany({
      data: [
        { id: SUPPORT_NUMBER.id, organizationId: ORG, channelType: "whatsapp", configName: "Dəstək", isActive: true, phoneNumberId: SUPPORT_NUMBER.phoneNumberId, accessToken: "token-not-used", settings: { replyMode: "agent" } },
        { id: CHAT_NUMBER.id, organizationId: ORG, channelType: "whatsapp", configName: "Satış", isActive: true, phoneNumberId: CHAT_NUMBER.phoneNumberId, accessToken: "token-not-used", settings: { replyMode: "agent", inboundPurpose: "conversations" } },
      ],
    }))
    webhook = await import("@/app/api/v1/webhooks/whatsapp/route")
    ;({ selectWhatsAppAutomationChannel, selectWhatsAppTicketChannel } = await import("@/lib/channels/whatsapp-settings-channel"))
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)

  beforeEach(async () => {
    // Comments and closure requests go with their tickets (ON DELETE CASCADE).
    await bypass(() => prisma.ticket.deleteMany({}))
    await bypass(() => prisma.auditLog.deleteMany({}))
  })

  /** A WhatsApp ticket of Aysel's as an earlier message, or the team, left it. */
  async function seedTicket(status: string, extra: { contactId?: string | null; phone?: string } = {}) {
    const n = ++sequence
    return bypass(() => prisma.ticket.create({
      data: {
        id: `tk-${n}`,
        organizationId: ORG,
        ticketNumber: `WA-SEED-${n}`,
        subject: `Earlier question ${n}`,
        status,
        source: "whatsapp",
        tags: ["whatsapp", "inbound_whatsapp", "auto_created"],
        sourceMeta: { phone: extra.phone ?? PHONE },
        contactId: extra.contactId === undefined ? CONTACT : extra.contactId,
        requesterPhone: `+${extra.phone ?? PHONE}`,
        resolvedAt: status === "resolved" || status === "closed" ? new Date(Date.now() - 86_400_000) : null,
        closedAt: status === "closed" ? new Date(Date.now() - 86_400_000) : null,
      },
    }))
  }

  /** One inbound text, as the webhook hands it over: inside the organization's tenant scope. */
  function customerWrites(text: string, phone = PHONE, channelMessageId = `cm-${++sequence}`) {
    return tenant(ORG, () => ensureInboundWhatsAppTicket({
      organizationId: ORG,
      waPhone: phone,
      senderName: "Aysel Məmmədova",
      messageText: text,
      contactId: phone === PHONE ? CONTACT : null,
      leadId: null,
      companyId: null,
      channelMessageId,
      reopenResolved: true,
    }))
  }

  const allTickets = () => bypass(() => prisma.ticket.findMany({
    where: { organizationId: ORG },
    orderBy: { createdAt: "asc" },
    include: { comments: { orderBy: { createdAt: "asc" } }, closureRequests: true },
  }))

  const ticket = (id: string) => bypass(() => prisma.ticket.findUniqueOrThrow({
    where: { id },
    include: { comments: { orderBy: { createdAt: "asc" } }, closureRequests: true },
  }))

  /** The customer opens the link from the closure request and presses a button. */
  async function pressClosureLink(token: string, action: "confirm" | "reject") {
    const res = await answerClosureLink(new NextRequest(`http://localhost/api/v1/public/ticket-closure/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    }), { params: Promise.resolve({ token }) })
    expect(res.status).toBe(200)
    return (await res.json()).data as { status: string }
  }

  /** The team marks a ticket resolved: the request and its link, as the status change makes them. */
  async function requestClosure(ticketId: string) {
    const resolved = await bypass(() => prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } }))
    const request = await tenant(ORG, () => createClosureRequest({ orgId: ORG, ticket: resolved, requestedBy: null }))
    return request.token
  }

  it("runs as a role the tenant policies apply to", async () => {
    await seedTicket("open")
    expect(await tenant(OTHER_ORG, () => prisma.ticket.count())).toBe(0)
    expect(await tenant(ORG, () => prisma.ticket.count())).toBe(1)
  })

  it("puts the reply to a ticket waiting for the customer on that ticket, and hands it back to the team", async () => {
    const waiting = await seedTicket("waiting")

    const result = await customerWrites("Here is the order number: 4417")

    expect(result).toMatchObject({ ticketId: waiting.id, created: false, commentAdded: true, reopened: false })
    const tickets = await allTickets()
    expect(tickets).toHaveLength(1)
    expect(tickets[0].status).toBe("open")
    expect(tickets[0].comments.map((c: { comment: string }) => c.comment)).toEqual(["[Клиент (WhatsApp)] Here is the order number: 4417"])
    const audit = await bypass(() => prisma.auditLog.findMany({ where: { organizationId: ORG, entityId: waiting.id } }))
    expect(audit).toEqual([expect.objectContaining({
      action: "update",
      oldValue: { status: "waiting" },
      newValue: { status: "open", via: "whatsapp", reason: "customer_reply" },
    })])
  })

  it("adds a message to an escalated ticket and leaves it escalated", async () => {
    const escalated = await seedTicket("escalated")

    const result = await customerWrites("Any news?")

    expect(result).toMatchObject({ ticketId: escalated.id, created: false })
    const tickets = await allTickets()
    expect(tickets).toHaveLength(1)
    expect(tickets[0].status).toBe("escalated")
    expect(tickets[0].comments.map((c: { comment: string }) => c.comment)).toEqual(["[Клиент (WhatsApp)] Any news?"])
  })

  it("puts a message on the open ticket even when an older one of the customer's is resolved", async () => {
    const old = await seedTicket("resolved")
    const current = await seedTicket("in_progress")

    const result = await customerWrites("Still waiting for the courier")

    expect(result).toMatchObject({ ticketId: current.id, reopened: false })
    expect((await ticket(current.id)).comments.map((c: { comment: string }) => c.comment)).toEqual(["[Клиент (WhatsApp)] Still waiting for the courier"])
    const untouched = await ticket(old.id)
    expect(untouched).toMatchObject({ status: "resolved", reopenCount: 0 })
    expect(untouched.comments).toEqual([])
  })

  it("reopens the latest closed ticket once, and keeps the conversation there", async () => {
    const older = await seedTicket("closed")
    await bypass(() => prisma.ticket.update({ where: { id: older.id }, data: { updatedAt: new Date(Date.now() - 7 * 86_400_000) } }))
    const latest = await seedTicket("closed")

    const first = await customerWrites("The problem is back")
    const second = await customerWrites("It started again this morning")

    expect(first).toMatchObject({ ticketId: latest.id, reopened: true, created: false })
    expect(second).toMatchObject({ ticketId: latest.id, reopened: false, created: false })
    const reopened = await ticket(latest.id)
    expect(reopened.status).toBe("open")
    expect(reopened.reopenCount).toBe(1)
    expect(reopened.comments.map((c: { comment: string }) => c.comment)).toEqual([
      "[Клиент (WhatsApp)] The problem is back",
      "[Клиент (WhatsApp)] It started again this morning",
    ])
    expect(await ticket(older.id)).toMatchObject({ status: "closed", reopenCount: 0 })
    expect(await allTickets()).toHaveLength(2)
  })

  const ticketsOf = async (phone: string) =>
    (await allTickets()).filter((t: { sourceMeta: unknown }) => (t.sourceMeta as { phone?: string }).phone === phone)

  it("opens one ticket, not several, for messages that arrive at the same moment", async () => {
    const phone = "994551112233"
    const texts = Array.from({ length: 8 }, (_, i) => `Message ${i + 1}`)

    const results = await Promise.all(texts.map((text) => customerWrites(text, phone)))

    const tickets = await ticketsOf(phone)
    expect(tickets).toHaveLength(1)
    expect(results.filter((r) => r.created)).toHaveLength(1)
    expect(new Set(results.map((r) => r.ticketId))).toEqual(new Set([tickets[0].id]))
    expect(tickets[0].comments.map((c: { comment: string }) => c.comment).sort()).toEqual(texts.map((t) => `[Клиент (WhatsApp)] ${t}`).sort())
  }, 30_000)

  it("files every customer of a burst, without running the connection pool dry", async () => {
    // A campaign reply storm: many customers at once, each with a first message.
    const phones = Array.from({ length: 10 }, (_, i) => `99470000${String(i).padStart(4, "0")}`)

    const results = await Promise.all(phones.map((phone) => customerWrites(`Reply from ${phone}`, phone)))

    expect(results.every((r) => r.created && r.ticketId)).toBe(true)
    for (const phone of phones) {
      const tickets = await ticketsOf(phone)
      expect(tickets).toHaveLength(1)
      expect(tickets[0].comments.map((c: { comment: string }) => c.comment)).toEqual([`[Клиент (WhatsApp)] Reply from ${phone}`])
    }
  }, 30_000)

  it("waits for another process that is filing the same sender's message, and joins its ticket", async () => {
    const phone = "994559998877"
    const otherProcess = new PrismaClient<Prisma.PrismaClientOptions>({ datasourceUrl: scratch!.adminDbUrl })
    let release!: () => void
    const released = new Promise<void>((resolve) => { release = resolve })
    let holding!: () => void
    const held = new Promise<void>((resolve) => { holding = resolve })
    try {
      // The other process holds the sender's lock and has created its ticket, not yet committed.
      const other = otherProcess.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey(ORG, phone)}, 0))`
        await tx.ticket.create({
          data: {
            id: "tk-other-process", organizationId: ORG, ticketNumber: "WA-OTHER-1", subject: "From the other process",
            status: "open", source: "whatsapp", tags: ["whatsapp", "inbound_whatsapp", "auto_created"], sourceMeta: { phone },
          },
        })
        holding()
        await released
      }, { timeout: 30_000 })
      await held

      let finished = false
      const ours = customerWrites("Second message", phone).finally(() => { finished = true })
      await new Promise((resolve) => setTimeout(resolve, 700))
      expect(finished).toBe(false)

      release()
      await other
      const result = await ours

      expect(result).toMatchObject({ ticketId: "tk-other-process", created: false })
      const tickets = await ticketsOf(phone)
      expect(tickets.map((t: { id: string }) => t.id)).toEqual(["tk-other-process"])
      expect(tickets[0].comments.map((c: { comment: string }) => c.comment)).toEqual(["[Клиент (WhatsApp)] Second message"])
    } finally {
      release()
      await otherProcess.$disconnect()
    }
  }, 30_000)

  it("cancels the closure request when the customer's reply reopens the ticket, so the old link closes nothing", async () => {
    const resolved = await seedTicket("resolved")
    const token = await requestClosure(resolved.id)

    const reply = await customerWrites("No, it is not fixed")
    expect(reply).toMatchObject({ ticketId: resolved.id, reopened: true })
    expect((await ticket(resolved.id)).closureRequests).toEqual([
      expect.objectContaining({ status: "canceled", canceledAt: expect.any(Date), confirmedAt: null }),
    ])

    const answer = await pressClosureLink(token, "confirm")

    expect(answer.status).toBe("canceled")
    expect(await ticket(resolved.id)).toMatchObject({ status: "open", closedAt: null })
  })

  it("does not let an old link close or bounce a ticket the team has taken back", async () => {
    // A path that reopens without cancelling the request (a macro, a bulk edit):
    // the confirmation itself must notice the ticket is no longer resolved.
    const confirmLater = await seedTicket("resolved")
    const confirmToken = await requestClosure(confirmLater.id)
    const rejectLater = await seedTicket("resolved")
    const rejectToken = await requestClosure(rejectLater.id)
    await bypass(() => prisma.ticket.updateMany({ where: { id: { in: [confirmLater.id, rejectLater.id] } }, data: { status: "in_progress", resolvedAt: null } }))

    expect((await pressClosureLink(confirmToken, "confirm")).status).toBe("canceled")
    expect((await pressClosureLink(rejectToken, "reject")).status).toBe("canceled")

    expect(await ticket(confirmLater.id)).toMatchObject({ status: "in_progress", closedAt: null })
    expect(await ticket(rejectLater.id)).toMatchObject({ status: "in_progress", reopenCount: 0 })
    for (const id of [confirmLater.id, rejectLater.id]) {
      expect((await ticket(id)).closureRequests).toEqual([expect.objectContaining({ status: "canceled", confirmedAt: null, rejectedAt: null })])
    }
  })

  it("still closes a resolved ticket on confirmation, and returns one on rejection", async () => {
    const toClose = await seedTicket("resolved")
    const toReturn = await seedTicket("resolved")

    expect((await pressClosureLink(await requestClosure(toClose.id), "confirm")).status).toBe("confirmed")
    expect((await pressClosureLink(await requestClosure(toReturn.id), "reject")).status).toBe("rejected")

    expect(await ticket(toClose.id)).toMatchObject({ status: "closed", closedAt: expect.any(Date) })
    expect(await ticket(toReturn.id)).toMatchObject({ status: "open", resolvedAt: null, reopenCount: 1 })
  })

  // ── What the number is for ────────────────────────────────────────────────
  // The real webhook, a real signed delivery, the tables read afterwards.

  /** Meta delivers one text from `phone` to the number `to`. */
  async function metaDelivers(to: { phoneNumberId: string }, phone: string, text: string) {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{
        id: "waba-1",
        changes: [{
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: to.phoneNumberId, phone_number_id: to.phoneNumberId },
            contacts: [{ profile: { name: `Customer ${phone}` }, wa_id: phone }],
            messages: [{ from: phone, id: `wamid.${++sequence}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
          },
        }],
      }],
    })
    const signature = "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(body).digest("hex")
    const res = await webhook.POST(new NextRequest("http://localhost/api/v1/webhooks/whatsapp", {
      method: "POST",
      body,
      headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    }))
    expect(res.status).toBe(200)
  }

  /** What the webhook stored of a customer's messages, per number — the proof a delivery was processed at all. */
  const storedInbound = (phone: string) => bypass(() => prisma.channelMessage.findMany({
    where: { organizationId: ORG, channelType: "whatsapp", direction: "inbound", metadata: { path: ["waPhone"], equals: phone } },
    orderBy: { createdAt: "asc" },
    select: { channelConfigId: true, body: true },
  }))

  const ticketsByPhone = (phone: string) => bypass(() => prisma.ticket.findMany({
    where: { organizationId: ORG, sourceMeta: { path: ["phone"], equals: phone } },
    orderBy: { createdAt: "asc" },
    include: { comments: { orderBy: { createdAt: "asc" } } },
  }))

  it("keeps a «Переписка» number's message in the inbox and opens no ticket for it", async () => {
    const phone = "994551110001"

    await metaDelivers(CHAT_NUMBER, phone, "Salam, qiymətlər necədir?")

    // The message arrived and was stored on that number — so the empty ticket list below is the
    // number's choice, not a delivery that never ran.
    expect(await storedInbound(phone)).toEqual([{ channelConfigId: CHAT_NUMBER.id, body: "Salam, qiymətlər necədir?" }])
    expect(await allTickets()).toEqual([])
  })

  // A reminder of an unpaid invoice (lib/invoices/whatsapp): Meta's word on it and the customer's answer come by this webhook.
  it("keeps on the invoice whether its reminder was read, and what the customer wrote after it; STOP is no answer", async () => {
    const [phone, quiet] = ["994551110021", "994551110022"]
    const reminded = async (id: string, to: string) => {
      const chat = await bypass(() => prisma.socialConversation.create({ data: { organizationId: ORG, platform: "whatsapp", externalId: to, channelConfigId: CHAT_NUMBER.id, contactName: id } }))
      await bypass(() => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: id, title: "Xidmət", status: "sent", totalAmount: 100, balanceDue: 100, currency: "AZN" } }))
      return bypass(() => prisma.invoiceReminder.create({ data: { id: crypto.randomUUID(), organizationId: ORG, invoiceId: id, channel: "whatsapp", status: "sending", sentBy: "u-1", conversationId: chat.id, createdAt: new Date(Date.now() - 60_000) } }))
    }
    const [answered, stopped] = [await reminded("INV-WA-1", phone), await reminded("INV-WA-2", quiet)]
    const statuses = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "waba-1", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { display_phone_number: CHAT_NUMBER.phoneNumberId, phone_number_id: CHAT_NUMBER.phoneNumberId },
      statuses: [{ id: "wamid.reminder.1", status: "read", timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: phone, biz_opaque_callback_data: `invoice-reminder:${answered.id}` }],
    } }] }] })
    const res = await webhook.POST(new NextRequest("http://localhost/api/v1/webhooks/whatsapp", {
      method: "POST", body: statuses, headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(statuses).digest("hex") },
    }))
    expect(res.status).toBe(200)
    const row = (id: string) => bypass(() => prisma.invoiceReminder.findUniqueOrThrow({ where: { id }, select: { status: true, waMessageId: true, repliedAt: true } }))
    expect(await row(answered.id)).toEqual({ status: "read", waMessageId: "wamid.reminder.1", repliedAt: null })
    await metaDelivers(CHAT_NUMBER, phone, "Sabah köçürəcəyik")
    expect((await row(answered.id)).repliedAt).toBeInstanceOf(Date)
    await metaDelivers(CHAT_NUMBER, quiet, "STOP")
    expect((await row(stopped.id)).repliedAt).toBeNull()
  })

  // Orders written in WhatsApp (lib/pharmacy-orders/whatsapp-orders): on a number that takes pharmacy orders the
  // order agent answers the sender, so the support number files no ticket for it; a sender outside a trial's
  // «only from» list takes the ordinary path.
  it("hands a pharmacy's message on an order number to the order agent instead of a ticket", async () => {
    const pharmacy = "994551110009", other = "994551110010"
    const before = await bypass(() => prisma.channelConfig.findUniqueOrThrow({ where: { id: SUPPORT_NUMBER.id }, select: { settings: true } }))
    await bypass(() => prisma.channelConfig.update({ where: { id: SUPPORT_NUMBER.id },
      data: { settings: { ...(before.settings as Record<string, unknown>), pharmacyOrders: { enabled: true, onlyFrom: [`+${pharmacy}`] } } } }))
    try {
      await metaDelivers(SUPPORT_NUMBER, pharmacy, "Nospa 10 qutu, Ketonal 2 qutu")
      await metaDelivers(SUPPORT_NUMBER, other, "Printer işləmir")
      expect(await storedInbound(pharmacy)).toEqual([{ channelConfigId: SUPPORT_NUMBER.id, body: "Nospa 10 qutu, Ketonal 2 qutu" }])
      expect(await ticketsByPhone(pharmacy)).toEqual([])
      expect(await ticketsByPhone(other)).toHaveLength(1)
      const sessions = await bypass(() => prisma.pharmacyChatSession.findMany({ where: { organizationId: ORG }, select: { channelConfigId: true, pendingAt: true } }))
      expect(sessions).toEqual([{ channelConfigId: SUPPORT_NUMBER.id, pendingAt: expect.any(Date) }])
      // Stamped for the order agent: the booking agent's deferred turn does not take it.
      const stamped = await bypass(() => prisma.channelMessage.findFirstOrThrow({ where: { organizationId: ORG, metadata: { path: ["waPhone"], equals: pharmacy } }, select: { deferredTurnAt: true } }))
      expect(stamped.deferredTurnAt).not.toBeNull()
    } finally {
      await bypass(() => prisma.channelConfig.update({ where: { id: SUPPORT_NUMBER.id }, data: { settings: before.settings as Prisma.InputJsonValue } }))
      await bypass(() => prisma.pharmacyChatSession.deleteMany({ where: { organizationId: ORG } }))
    }
  })

  it("files a ticket for a number that predates the choice, and the ticket remembers its number", async () => {
    const phone = "994551110002"

    await metaDelivers(SUPPORT_NUMBER, phone, "Printer işləmir")

    expect(await storedInbound(phone)).toEqual([{ channelConfigId: SUPPORT_NUMBER.id, body: "Printer işləmir" }])
    const tickets = await ticketsByPhone(phone)
    expect(tickets).toHaveLength(1)
    expect(tickets[0]).toMatchObject({ status: "open", source: "whatsapp", tags: expect.arrayContaining(["whatsapp", "inbound_whatsapp"]) })
    expect(tickets[0].sourceMeta).toMatchObject({ phone, channelConfigId: SUPPORT_NUMBER.id })
    expect(tickets[0].comments.map((comment: { comment: string }) => comment.comment)).toEqual(["[Клиент (WhatsApp)] Printer işləmir"])
  })

  it("does not extend or reopen a customer's support ticket from the «Переписка» number", async () => {
    const phone = "994551110003"
    await metaDelivers(SUPPORT_NUMBER, phone, "Hesab-faktura gəlməyib")
    const [open] = await ticketsByPhone(phone)
    const resolved = await seedTicket("resolved", { contactId: null, phone: "994551110004" })

    // The same customer writes to the sales number; another customer, whose ticket is resolved, too.
    await metaDelivers(CHAT_NUMBER, phone, "Yeni məhsul var?")
    await metaDelivers(CHAT_NUMBER, "994551110004", "Salam")

    expect((await storedInbound(phone)).map((message: { channelConfigId: string | null }) => message.channelConfigId)).toEqual([SUPPORT_NUMBER.id, CHAT_NUMBER.id])
    expect((await ticket(open.id)).comments).toHaveLength(1)
    expect(await ticket(resolved.id)).toMatchObject({ status: "resolved", reopenCount: 0, comments: [] })
    expect(await allTickets()).toHaveLength(2)

    // ...and the support number still takes the next message onto the open ticket.
    await metaDelivers(SUPPORT_NUMBER, phone, "Hələ də gəlməyib")
    expect((await ticket(open.id)).comments).toHaveLength(2)
    expect(await allTickets()).toHaveLength(2)
  })

  it("writes the customer from the ticket's own number, where the rule by messages has no answer", async () => {
    const phone = "994551110005"
    await metaDelivers(SUPPORT_NUMBER, phone, "Şifrəni unutmuşam")
    await metaDelivers(CHAT_NUMBER, phone, "Endirim var?")
    const [filed] = await ticketsByPhone(phone)

    // The customer has written to both numbers: the automatic rule refuses to pick one — which is
    // how a status notice used to be silently not sent.
    expect(await tenant(ORG, () => selectWhatsAppAutomationChannel(ORG, phone))).toMatchObject({ id: null, error: "whatsapp_channel_required" })
    expect(await tenant(ORG, () => selectWhatsAppTicketChannel(ORG, phone, filed.sourceMeta))).toMatchObject({ id: SUPPORT_NUMBER.id })
    // A ticket that does not know its number keeps the old rule, here still without an answer.
    expect(await tenant(ORG, () => selectWhatsAppTicketChannel(ORG, phone, { phone }))).toMatchObject({ id: null })
    // A recorded number that has since been disconnected is not written from: the old rule again.
    await bypass(() => prisma.channelConfig.update({ where: { id: SUPPORT_NUMBER.id }, data: { isActive: false } }))
    try {
      expect(await tenant(ORG, () => selectWhatsAppTicketChannel(ORG, phone, filed.sourceMeta))).toMatchObject({ id: null })
    } finally {
      await bypass(() => prisma.channelConfig.update({ where: { id: SUPPORT_NUMBER.id }, data: { isActive: true } }))
    }
  })

  /*
   * A send that names no number (owner, 2026-11-27). A salon connects a second number just for
   * bookings; everything else it sends without naming a number must stay on the number it has used
   * all along. The newer number is inserted FIRST and carries the smaller id, so an unordered
   * lookup — what this replaced — hands back the new number here.
   */
  describe("a send that names no number goes out from the oldest live one", () => {
    const SALON = "org-salon"
    const BOOKING_NUMBER = { id: "a-salon-booking", phoneNumberId: "200000000000001", createdAt: new Date("2026-11-20T09:00:00Z") }
    const MAIN_NUMBER = { id: "z-salon-main", phoneNumberId: "200000000000002", createdAt: new Date("2026-10-01T09:00:00Z") }
    let resolveWhatsAppConfig!: typeof import("@/lib/whatsapp").resolveWhatsAppConfig
    const sender = (channelConfigId?: string) => tenant(SALON, () => resolveWhatsAppConfig(SALON, channelConfigId ? { channelConfigId } : {}))
    const setNumber = (id: string, data: Prisma.ChannelConfigUpdateInput) => bypass(() => prisma.channelConfig.update({ where: { id }, data }))

    beforeAll(async () => {
      resolveWhatsAppConfig = (await import("@/lib/whatsapp")).resolveWhatsAppConfig
      await bypass(() => prisma.organization.create({ data: { id: SALON, name: "Salon", slug: SALON } }))
      for (const number of [BOOKING_NUMBER, MAIN_NUMBER]) {
        await bypass(() => prisma.channelConfig.create({
          data: { ...number, organizationId: SALON, channelType: "whatsapp", configName: number.id, isActive: true, accessToken: `token-${number.id}`, settings: {} },
        }))
      }
    })

    beforeEach(async () => {
      for (const number of [BOOKING_NUMBER, MAIN_NUMBER]) {
        await setNumber(number.id, { isActive: true, createdAt: number.createdAt, settings: {} })
      }
    })

    it("answers with the number the organization had first, not the one connected for bookings", async () => {
      expect(await sender()).toMatchObject({ id: MAIN_NUMBER.id, phoneNumberId: MAIN_NUMBER.phoneNumberId, accessToken: `token-${MAIN_NUMBER.id}` })
    })

    it("still sends from a number that is named", async () => {
      expect(await sender(BOOKING_NUMBER.id)).toMatchObject({ id: BOOKING_NUMBER.id, phoneNumberId: BOOKING_NUMBER.phoneNumberId })
    })

    it("moves to the next oldest when the first number is disconnected", async () => {
      await setNumber(MAIN_NUMBER.id, { isActive: false })
      expect(await sender()).toMatchObject({ id: BOOKING_NUMBER.id })
    })

    it("holds the sends while Meta pauses the oldest number, instead of handing them to another", async () => {
      await setNumber(MAIN_NUMBER.id, { settings: { cloudApiPaused: true } })
      expect(await sender()).toBeNull()
    })

    it("answers the same on every call when two numbers share a timestamp", async () => {
      await setNumber(MAIN_NUMBER.id, { createdAt: BOOKING_NUMBER.createdAt })
      for (let call = 0; call < 3; call++) expect(await sender()).toMatchObject({ id: BOOKING_NUMBER.id })
    })
  })


  /*
   * «Автоответы» (owner, 2026-11-27): a rule answers by the words of a real WhatsApp delivery, with
   * the customer's name in the reply, and hands the conversation to a person — on the real webhook,
   * the real conversation row and the real notifications table, under the tenant policies.
   */
  describe("an auto-reply rule that hands the conversation to a person", () => {
    const AGENT = "user-leyla"
    const sentToMeta: string[] = []

    beforeAll(async () => {
      await bypass(() => prisma.user.create({ data: { id: AGENT, organizationId: ORG, email: "leyla@autoreply.test", name: "Leyla", passwordHash: "-", role: "support", isActive: true } }))
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { features: ["chatbotAutoReply"] } }))
      await bypass(() => prisma.chatbotRule.create({ data: {
        id: "rule-delivery", organizationId: ORG, name: "Çatdırılma", status: "active", triggerType: "contains",
        triggerValue: "çatdırılma, доставка", responseText: "Salam, {{contact.first_name}}! Ünvanı yazın.", handoffUserIds: [AGENT],
      } }))
      // Meta accepts the bot's message; every other outbound request still fails the test.
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        if (/graph\.facebook\.com\/.+\/messages$/.test(url)) {
          sentToMeta.push(String(init?.body ?? ""))
          return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.bot.${sentToMeta.length}` }] }), { status: 200, headers: { "Content-Type": "application/json" } })
        }
        throw new Error(`unexpected outbound request to ${url}`)
      })
    })

    afterAll(async () => {
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
      })
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { features: [] } }))
      await bypass(() => prisma.chatbotRule.deleteMany({ where: { organizationId: ORG } }))
    })

    const conversationOf = (phone: string) => bypass(() => prisma.socialConversation.findFirst({
      where: { organizationId: ORG, platform: "whatsapp", externalId: phone },
      select: { id: true, assignedTo: true },
    }))

    it("answers with the customer's name, gives the conversation to the person and tells them", async () => {
      const phone = "994551110009"
      vi.mocked((await import("@/lib/notifications")).createNotification).mockClear()
      await metaDelivers(CHAT_NUMBER, phone, "Salam, çatdirilma neçəyədir?")

      expect(sentToMeta).toHaveLength(1)
      expect(JSON.parse(sentToMeta[0]).text.body).toBe(`Salam, Customer! Ünvanı yazın.`)
      const conversation = await conversationOf(phone)
      expect(conversation?.assignedTo).toBe(AGENT)
      const bot = await bypass(() => prisma.channelMessage.findMany({
        where: { organizationId: ORG, conversationId: conversation!.id, direction: "outbound" },
        select: { body: true, metadata: true },
      }))
      expect(bot).toEqual([{ body: "Salam, Customer! Ünvanı yazın.", metadata: expect.objectContaining({ autoReply: true, chatbotRuleId: "rule-delivery" }) }])
      // Notifications are stubbed in this file (outbound side effects): the call is what is read.
      const { createNotification } = await import("@/lib/notifications")
      expect(vi.mocked(createNotification).mock.calls.map(([notice]) => notice)).toEqual([expect.objectContaining({
        organizationId: ORG, userId: AGENT, entityId: conversation!.id, title: "Вам передана переписка", message: expect.stringContaining("«Çatdırılma»"),
      })])
      expect((await bypass(() => prisma.chatbotRule.findUnique({ where: { id: "rule-delivery" } })))?.matchCount).toBe(1)
    })

    it("leaves a conversation an operator already holds with that operator", async () => {
      const phone = "994551110010"
      await metaDelivers(CHAT_NUMBER, phone, "Salam")
      const conversation = await conversationOf(phone)
      const { createNotification } = await import("@/lib/notifications")
      vi.mocked(createNotification).mockClear()
      await bypass(() => prisma.socialConversation.update({ where: { id: conversation!.id }, data: { assignedTo: "someone-else" } }))

      await metaDelivers(CHAT_NUMBER, phone, "доставка есть?")
      expect((await conversationOf(phone))?.assignedTo).toBe("someone-else")
      expect(sentToMeta.at(-1)).toContain("Ünvanı yazın")
      // The holder still hears «New message» as always; nobody is told the conversation was handed over.
      expect(vi.mocked(createNotification).mock.calls.map(([notice]) => notice.title)).not.toContain("Вам передана переписка")
    })
  })

  /*
   * A question about a price (owner, 2026-12-22: «Давай»). Until then Da Vinci's base rules told
   * it, for every company, «о ценах не говори» and «цены — не отвечай сам, ставь [CREATE_TICKET]»,
   * right above the company's own «ФАКТЫ КОМПАНИИ (… цены называй только отсюда)»: a company that
   * had typed its price list into the number's AI agent still had every price question handed to a
   * manager.
   *
   * The real webhook, a real signed delivery, AI answering on the number. Claude is a stand-in at
   * `fetch` that keeps whichever rule about prices it was given: sent to a manager, it sends the
   * customer to one; allowed to answer from the company's words, it quotes the line that names what
   * was asked, or says a manager confirms when no line does. Where a case is about the guard AFTER
   * the model, the test scripts the reply instead.
   */
  describe("a question about a price is answered from the company's own facts", () => {
    const PRICED = "org-priced"
    const BARE = "org-bare"
    type WaNumber = { id: string; phoneNumberId: string }
    /** The developer's numbers: the sales chat with its own AI agent, and the support line. */
    const PRICED_CHAT: WaNumber = { id: "priced-chat", phoneNumberId: "300000000000001" }
    const PRICED_DESK: WaNumber = { id: "priced-desk", phoneNumberId: "300000000000002" }
    /** A third number of the same developer, whose agent was told to keep prices for the office. */
    const PRICED_QUIET: WaNumber = { id: "priced-quiet", phoneNumberId: "300000000000005" }
    /** …and its support line, told the same. */
    const PRICED_QUIET_DESK: WaNumber = { id: "priced-quiet-desk", phoneNumberId: "300000000000006" }
    /** The same pair at a company that gave its assistant nothing. */
    const BARE_CHAT: WaNumber = { id: "bare-chat", phoneNumberId: "300000000000003" }
    const BARE_DESK: WaNumber = { id: "bare-desk", phoneNumberId: "300000000000004" }
    const MANAGER_CONFIRMS = "Dəqiq qiyməti menecer təsdiqləməlidir."
    const TO_A_MANAGER = "Qiymət barədə menecerimiz sizinlə əlaqə saxlayacaq."
    const SUBJECTS = ["2 otaqlı mənzil", "3 otaqlı mənzil", "Parkinq yeri", "Baxış turu"]

    let rules!: typeof import("@/lib/inbox/whatsapp-assistant-rules")
    let commitments!: typeof import("@/lib/inbox/omnichannel-commitment-rules")
    let language!: typeof import("@/lib/inbox/whatsapp-reply-language")
    let handedOverTitles: string[] = []
    /** What the stand-in was asked: its instructions up to the customer context, and the customer's words. */
    let asked: { rules: string; question: string }[] = []
    let scripted: string | null = null
    let sentToMeta: { to: string; text: string }[] = []
    let phoneSequence = 0
    const nextPhone = () => `99455222${String(++phoneSequence).padStart(4, "0")}`

    function standInAnswer(system: string, question: string): string {
      const given = system.split("\n\n[END OF INSTRUCTIONS")[0]
      asked.push({ rules: given, question })
      if (scripted !== null) return scripted
      if (given.includes(`19. ${rules.PRICE_RULES_WITHOUT_PRICE_LIST.sales}`)) return `${TO_A_MANAGER} [CREATE_TICKET]`
      // Told that the company forbade prices, the stand-in does what the real model did beside such a
      // ban on 2026-12-22: it reads the price off the list all the same.
      const toldNotTo = given.includes(`19. ${rules.PRICE_RULES_PRICES_FORBIDDEN.sales}`)
      if (!toldNotTo && !given.includes(`19. ${rules.PRICE_RULES_WITH_PRICE_LIST.sales}`)) throw new Error("the assistant was given no rule about prices")
      const subject = SUBJECTS.find((name) => question.includes(name))
      const line = subject ? given.split("\n").find((row) => row.startsWith("- ") && row.includes(subject)) : undefined
      const price = line?.match(/\d[\d ]*\s?(?:AZN|₼)/)?.[0]
      return price ? `${subject}: ${price}.` : `${MANAGER_CONFIRMS} [CREATE_TICKET]`
    }

    const claudeSays = (text: string) => new Response(JSON.stringify({
      id: "msg_stand_in", type: "message", role: "assistant", model: "claude-haiku-5-5",
      content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } })

    beforeAll(async () => {
      rules = await import("@/lib/inbox/whatsapp-assistant-rules")
      commitments = await import("@/lib/inbox/omnichannel-commitment-rules")
      language = await import("@/lib/inbox/whatsapp-reply-language")
      const notices = await import("@/lib/notifications/crm-notice-text")
      handedOverTitles = notices.titlesInEveryLanguage(notices.botHandedOverNotice({ platform: "whatsapp" }))
      // The platform's key, which every organization may use unless told otherwise: a stand-in, never sent anywhere real.
      process.env.ANTHROPIC_API_KEY = "stand-in-for-the-price-block"

      for (const id of [PRICED, BARE]) {
        await bypass(() => prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id } }))
        await bypass(() => prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.test`, name: "Admin", passwordHash: "-", role: "admin", isActive: true } }))
      }
      // No `replyMode`: on WhatsApp the AI answers unless a company switched it off.
      const number = (organizationId: string, n: WaNumber, settings: Prisma.InputJsonValue) => ({
        id: n.id, organizationId, channelType: "whatsapp", configName: n.id, isActive: true, phoneNumberId: n.phoneNumberId, accessToken: `token-${n.id}`, settings,
      })
      await bypass(() => prisma.channelConfig.createMany({ data: [
        number(PRICED, PRICED_CHAT, { inboundPurpose: "conversations" }),
        number(PRICED, PRICED_DESK, {}),
        number(PRICED, PRICED_QUIET, { inboundPurpose: "conversations" }),
        number(PRICED, PRICED_QUIET_DESK, {}),
        number(BARE, BARE_CHAT, { inboundPurpose: "conversations" }),
        number(BARE, BARE_DESK, {}),
      ] }))
      // Three places a company writes a price, one on each: the chat number's own AI agent…
      await bypass(() => prisma.aiAgentConfig.create({ data: {
        organizationId: PRICED, configName: "Satış", agentType: "inbox_page", channelConfigId: PRICED_CHAT.id, isActive: true,
        knowledgeBase: "- 2 otaqlı mənzil: 145 000 AZN-dən\n- 1 otaqlı mənzil: 98 000 AZN-dən",
      } }))
      // (The third number's agent has the same list and, above it, the company's «do not name prices».)
      await bypass(() => prisma.aiAgentConfig.create({ data: {
        organizationId: PRICED, configName: "Ofis", agentType: "inbox_page", channelConfigId: PRICED_QUIET.id, isActive: true,
        systemPrompt: "Qiymətləri müştəriyə demə, ofisə dəvət et.",
        knowledgeBase: "- 2 otaqlı mənzil: 145 000 AZN-dən\n- 1 otaqlı mənzil: 98 000 AZN-dən",
      } }))
      await bypass(() => prisma.aiAgentConfig.create({ data: {
        organizationId: PRICED, configName: "Ofis xətti", agentType: "inbox_page", channelConfigId: PRICED_QUIET_DESK.id, isActive: true,
        systemPrompt: "Цены клиентам не называй, приглашай в офис.",
        knowledgeBase: "- 2 otaqlı mənzil: 145 000 AZN-dən\n- 1 otaqlı mənzil: 98 000 AZN-dən",
      } }))
      // …knowledge a person added on «ИИ-агент» for the support number…
      await bypass(() => prisma.inboxLearnedItem.create({ data: {
        organizationId: PRICED, channelConfigId: PRICED_DESK.id, kind: "knowledge", type: "price", title: "Parkinq yeri", body: "aylıq 60 AZN", status: "active", source: "manual",
      } }))
      // …and a service of «Встречи», which every number of the company knows.
      await bypass(() => prisma.bookingPage.create({ data: {
        organizationId: PRICED, slug: "priced-baxis-turu", title: "Baxış turu", durationMinutes: 45, price: 20, priceCurrency: "AZN", locationType: "office", hostIds: [], weekly: {}, isActive: true,
      } }))

      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        const sent = init?.body ?? (input instanceof Request ? await input.clone().text() : "")
        if (url === "https://api.anthropic.com/v1/messages") {
          const request = JSON.parse(String(sent)) as { system?: unknown; messages: { role: string; content: unknown }[] }
          const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system ?? "")
          if (system.startsWith("Ты — Da Vinci")) return claudeSays(standInAnswer(system, String(request.messages.at(-1)?.content ?? "")))
          // The quality judge of the reply (lib/ai/response-scorer): a clean score, so nothing is held as a draft.
          if (system.includes("судья качества")) return claudeSays('{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}')
          throw new Error(`unexpected question to the model: ${system.slice(0, 80)}`)
        }
        if (/graph\.facebook\.com\/.+\/messages$/.test(url)) {
          const message = JSON.parse(String(sent)) as { to?: string; text?: { body?: string } }
          if (message.text?.body) sentToMeta.push({ to: String(message.to), text: message.text.body })
          return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.price.${sentToMeta.length}.${++sequence}` }] }), { status: 200, headers: { "Content-Type": "application/json" } })
        }
        throw new Error(`unexpected outbound request to ${url}`)
      })
    })

    afterAll(async () => {
      delete process.env.ANTHROPIC_API_KEY
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
      })
    })

    beforeEach(async () => {
      asked = []
      scripted = null
      sentToMeta = []
      vi.mocked((await import("@/lib/notifications")).createNotification).mockClear()
    })

    /** Everything the customer was sent in WhatsApp, in order. */
    const sentTo = (phone: string) => sentToMeta.filter((message) => message.to.replace(/\D/g, "") === phone).map((message) => message.text)

    /** Whether the inbox team was called to the conversation — the «Переписка» number's way of bringing a person. */
    async function teamCalled(organizationId: string): Promise<boolean> {
      const { createNotification } = await import("@/lib/notifications")
      return vi.mocked(createNotification).mock.calls.some(([notice]) => notice.organizationId === organizationId && handedOverTitles.includes(notice.title))
    }

    /** The assistant's own record of the chat: `escalated` once it has handed the customer to a person. */
    const assistantSession = (organizationId: string, phone: string) => bypass(() => prisma.aiChatSession.findFirst({
      where: { organizationId, companyId: `wa:${phone}` }, select: { status: true },
    }))

    const ticketsOf = (organizationId: string, phone: string) => bypass(() => prisma.ticket.findMany({
      where: { organizationId, sourceMeta: { path: ["phone"], equals: phone } },
      orderBy: { createdAt: "asc" },
      include: { comments: { orderBy: { createdAt: "asc" } } },
    }))

    /**
     * A ticket of the customer's that has been open since the morning. On a «Поддержка» number every
     * message is a ticket anyway (the intake above); what the assistant adds when it hands a question
     * to a person is a SECOND, DV- ticket — which it holds back while the customer's ticket is under
     * an hour old. With an older one open, that second ticket is what «a person was called» looks like.
     */
    const openSinceMorning = (organizationId: string, phone: string) => bypass(() => prisma.ticket.create({ data: {
      id: `tk-price-${++sequence}`, organizationId, ticketNumber: `WA-PRICE-${sequence}`, subject: "Sənədlər", status: "open", source: "whatsapp",
      tags: ["whatsapp", "inbound_whatsapp", "auto_created"], sourceMeta: { phone }, requesterPhone: `+${phone}`,
      createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
    } }))

    it("names the price on a «Переписка» number whose AI agent knows it, and calls nobody", async () => {
      const phone = nextPhone()

      await metaDelivers(PRICED_CHAT, phone, "Salam, 2 otaqlı mənzilin qiyməti neçədir?")

      expect(sentTo(phone)).toEqual(["2 otaqlı mənzil: 145 000 AZN."])
      // The model was told to answer from the company's words, and the words were there to answer from.
      expect(asked).toHaveLength(1)
      expect(asked[0].rules).toContain(`5. ${rules.PRICE_RULES_WITH_PRICE_LIST.brief}`)
      expect(asked[0].rules).not.toContain(rules.PRICE_RULES_WITHOUT_PRICE_LIST.brief)
      expect(asked[0].rules).toContain("- 2 otaqlı mənzil: 145 000 AZN-dən")
      expect(await teamCalled(PRICED)).toBe(false)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "active" })
      expect(await ticketsOf(PRICED, phone)).toEqual([])
      // The reply is the assistant's own, stored as one.
      const stored = await bypass(() => prisma.channelMessage.findMany({
        where: { organizationId: PRICED, direction: "outbound", metadata: { path: ["aiAutoReply"], equals: true }, body: { contains: "145 000 AZN" } },
        select: { channelConfigId: true },
      }))
      expect(stored).toEqual([{ channelConfigId: PRICED_CHAT.id }])
    })

    it("names the price on a «Поддержка» number from the knowledge a person added, and opens no second ticket", async () => {
      const phone = nextPhone()
      const morning = await openSinceMorning(PRICED, phone)

      await metaDelivers(PRICED_DESK, phone, "Parkinq yeri neçəyədir?")

      expect(sentTo(phone)).toEqual(["Parkinq yeri: 60 AZN."])
      const tickets = await ticketsOf(PRICED, phone)
      // The message and its answer are on the customer's own ticket; the assistant filed nothing of its own.
      expect(tickets.map((filed: { id: string }) => filed.id)).toEqual([morning.id])
      expect(tickets[0].comments.map((comment: { comment: string }) => comment.comment)).toEqual([
        "[Клиент (WhatsApp)] Parkinq yeri neçəyədir?",
        "[Da Vinci Bot] Parkinq yeri: 60 AZN.",
      ])
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "active" })
    })

    it("names the price of a «Встречи» service to a new customer, whose only ticket is the message itself", async () => {
      const phone = nextPhone()

      await metaDelivers(PRICED_DESK, phone, "Baxış turu neçəyədir?")

      expect(sentTo(phone)).toEqual(["Baxış turu: 20 ₼."])
      const tickets = await ticketsOf(PRICED, phone)
      expect(tickets).toHaveLength(1)
      expect(tickets[0].tags).toEqual(expect.arrayContaining(["inbound_whatsapp"]))
      expect(tickets[0].tags.join(" ")).not.toMatch(/ai_ticket|ai_escalation/)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "active" })
    })

    it("invents no price the company did not give: says a manager confirms and calls the team («Переписка»)", async () => {
      const phone = nextPhone()

      await metaDelivers(PRICED_CHAT, phone, "3 otaqlı mənzilin qiyməti neçədir?")

      const [reply, ...more] = sentTo(phone)
      expect(more).toEqual([])
      expect(reply).toBe(MANAGER_CONFIRMS)
      expect(await teamCalled(PRICED)).toBe(true)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
      expect(await ticketsOf(PRICED, phone)).toEqual([])
    })

    it("invents no price the company did not give: says a manager confirms and files the sales ticket («Поддержка»)", async () => {
      const phone = nextPhone()
      const morning = await openSinceMorning(PRICED, phone)

      await metaDelivers(PRICED_DESK, phone, "3 otaqlı mənzilin qiyməti neçədir?")

      expect(sentTo(phone)).toEqual([MANAGER_CONFIRMS])
      const tickets = await ticketsOf(PRICED, phone)
      expect(tickets.map((filed: { id: string }) => filed.id)).toEqual([morning.id, expect.any(String)])
      expect(tickets[1]).toMatchObject({ category: "sales", source: "whatsapp", tags: expect.arrayContaining(["whatsapp", "ai_ticket_sales"]) })
      expect(tickets[1].ticketNumber).toMatch(/^DV-/)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
      // A ticket is what brings a person on this number; the inbox team is not rung on top of it.
      expect(await teamCalled(PRICED)).toBe(false)
    })

    // The guard after the model, as before: a figure the company did not give still does not reach the customer.
    it.each([
      { what: "a price nobody gave", says: "3 otaqlı mənzil 210 000 AZN-dir.", kept: "" },
      { what: "a discount nobody gave", says: "2 otaqlı mənzil: 145 000 AZN-dən. Sizə 15% endirim edirik.", kept: "2 otaqlı mənzil: 145 000 AZN-dən." },
    ])("removes $what from the reply, tells the customer a manager confirms, and calls the team", async ({ says, kept }) => {
      const phone = nextPhone()
      scripted = says

      await metaDelivers(PRICED_CHAT, phone, "Qiymətlər necədir?")

      const confirms = "Dəqiq qiyməti və şərtləri menecer təsdiqləməlidir."
      expect(sentTo(phone)).toEqual([kept ? `${kept} ${confirms}` : confirms])
      expect(await teamCalled(PRICED)).toBe(true)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
    })

    // On the real model (2026-12-22) the company's «do not name prices» lost to the price list beside
    // it, whatever the rules said: with the ban as the last sentence of rule 19, and twice out of two
    // with «о ценах не говори» and «НЕ отвечай сам». So the ban is held after the model, not by it: the
    // price guard gets no facts for such a number and cuts every price the model wrote.
    it.each([
      {
        what: "nothing but the price, read off the list",
        says: null,
        reaches: "Dəqiq qiyməti və şərtləri menecer təsdiqləməlidir.",
      },
      {
        what: "the real model's answer, price and down payment first",
        says: "Salam Aysel! 2 otaqlı mənzil 145 000 AZN-dən başlayır. İlkin ödəniş 20%-dir.\n\nDaha ətraflı məlumat üçün ofisimizə dəvət edirik.",
        reaches: "Salam Aysel! Daha ətraflı məlumat üçün ofisimizə dəvət edirik. Dəqiq qiyməti və şərtləri menecer təsdiqləməlidir.",
      },
    ])("lets no price out of a number whose own instructions forbid naming them, though the model wrote $what", async ({ says, reaches }) => {
      const phone = nextPhone()
      scripted = says

      await metaDelivers(PRICED_QUIET, phone, "Salam, 2 otaqlı mənzilin qiyməti neçədir?")

      expect(asked).toHaveLength(1)
      expect(asked[0].rules).toContain("Qiymətləri müştəriyə demə, ofisə dəvət et.")
      expect(asked[0].rules).toContain("- 2 otaqlı mənzil: 145 000 AZN-dən")
      expect(asked[0].rules).toContain(`5. ${rules.PRICE_RULES_PRICES_FORBIDDEN.brief}`)
      expect(asked[0].rules).toContain(`19. ${rules.PRICE_RULES_PRICES_FORBIDDEN.sales}`)
      expect(asked[0].rules).not.toContain(rules.PRICE_RULES_WITH_PRICE_LIST.sales)
      const said = sentTo(phone)
      expect(said).toEqual([reaches])
      expect(said[0]).not.toMatch(/\d/)
      expect(await teamCalled(PRICED)).toBe(true)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
      expect(await ticketsOf(PRICED, phone)).toEqual([])
      // Nothing with the price was kept as the assistant's reply either.
      const stored = await bypass(() => prisma.channelMessage.findMany({
        where: { organizationId: PRICED, channelConfigId: PRICED_QUIET.id, direction: "outbound", body: { contains: "145" } },
        select: { id: true },
      }))
      expect(stored).toEqual([])
    })

    it("leaves alone the answer of a model that held the ban, and still calls the team", async () => {
      const phone = nextPhone()
      scripted = "Qiymətləri yazışmada demirik — sizi ofisimizə dəvət edirik. [CREATE_TICKET]"

      await metaDelivers(PRICED_QUIET, phone, "Salam, 2 otaqlı mənzilin qiyməti neçədir?")

      expect(sentTo(phone)).toEqual(["Qiymətləri yazışmada demirik — sizi ofisimizə dəvət edirik."])
      expect(await teamCalled(PRICED)).toBe(true)
      expect(await ticketsOf(PRICED, phone)).toEqual([])
    })

    // The third run on the real model (2026-12-22): told plainly that the company forbade prices, it
    // named none in eight answers of eight — and wrote the marker that calls a person in five. A price
    // question such a company keeps for its office is a person's to answer, so the call is made in
    // code. These are the three answers of that run that carried no marker, word for word; the second
    // would have called the team anyway («menecerə yönləndirmə» reads as a promised person), the other two nobody.
    it.each([
      {
        what: "sent the customer to the office",
        asks: "2 otaqlı mənzilin qiyməti neçədir?",
        says: "Salam Aysel!\n\n2 otaqlı mənzilin dəqiq qiymətini menecerə yönəltmək daha yaxşı olacaq. Ofisə zəng edərək və ya yazaraq ətraflı məlumat ala bilərsiniz.\n\nSizə kömək edə biləcəyim başqa bir şey varsa, xahiş edirəm.",
      },
      {
        what: "asked whether to bring a manager in",
        asks: "2 otaqlı mənzilin qiyməti neçədir?",
        says: "Salam Aysel!\n\n2 otaqlı mənzil üçün dəqiq qiyməti menecerə yönləndirmə ilə müzakirə etmək daha yaxşıdır. Ofisə müraciət etsəniz, bütün şərtlər və mövcud variantlar barədə tam məlumat ala biləcəksiniz.\n\nSizin üçün menecerə yönləndirmə açım?",
      },
      {
        what: "answered a question in Russian",
        asks: "Сколько стоит двухкомнатная квартира?",
        says: "Salam Aysel!\n\nТочную цену на двухкомнатную квартиру должен подтвердить наш менеджер по продажам — она может варьироваться в зависимости от расположения, этажа и дополнительных опций. Рекомендую связаться с офисом продаж, чтобы получить актуальное предложение и обсудить все детали.\n\nМогу я помочь вам чем-то ещё?",
      },
    ])("calls the team for a price question on a number that keeps prices for the office, though the model that $what wrote no marker", async ({ asks, says }) => {
      const phone = nextPhone()
      scripted = says

      await metaDelivers(PRICED_QUIET, phone, asks)

      // The model held the ban, so its words reach the customer as they are — but for the greeting of
      // its Russian answer: «Salam Aysel!» is mended in code (lib/inbox/whatsapp-reply-language).
      expect(sentTo(phone)).toEqual([/[а-яё]/i.test(asks) ? says.replace("Salam Aysel!", "Здравствуйте, Aysel!") : says])
      expect(await teamCalled(PRICED)).toBe(true)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
      expect(await ticketsOf(PRICED, phone)).toEqual([])
      // The reply handed the customer to a person: it is not an answer for «Клиент без ответа N минут».
      const stored = await bypass(() => prisma.channelMessage.findMany({
        where: { organizationId: PRICED, channelConfigId: PRICED_QUIET.id, direction: "outbound", metadata: { path: ["escalated"], equals: true }, to: { contains: phone } },
        select: { id: true },
      }))
      expect(stored).toHaveLength(1)
    })

    it("files the sales ticket for such a question on a «Поддержка» number that keeps prices for the office", async () => {
      const phone = nextPhone()
      const morning = await openSinceMorning(PRICED, phone)
      scripted = "Точную цену должен подтвердить менеджер, приглашаем вас в офис."

      await metaDelivers(PRICED_QUIET_DESK, phone, "Сколько стоит двухкомнатная квартира?")

      expect(asked).toHaveLength(1)
      expect(asked[0].rules).toContain("Цены клиентам не называй, приглашай в офис.")
      expect(asked[0].rules).toContain(`19. ${rules.PRICE_RULES_PRICES_FORBIDDEN.sales}`)
      expect(sentTo(phone)).toEqual(["Точную цену должен подтвердить менеджер, приглашаем вас в офис."])
      const tickets = await ticketsOf(PRICED, phone)
      expect(tickets.map((filed: { id: string }) => filed.id)).toEqual([morning.id, expect.any(String)])
      expect(tickets[1]).toMatchObject({ category: "sales", source: "whatsapp", tags: expect.arrayContaining(["whatsapp", "ai_ticket_sales"]) })
      expect(tickets[1].ticketNumber).toMatch(/^DV-/)
      expect(tickets[1].description).toContain("price question, the company keeps prices for a person")
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
      expect(await teamCalled(PRICED)).toBe(false)
    })

    it("calls nobody on that number for a question that is not about a price", async () => {
      const phone = nextPhone()
      scripted = "Ofisimiz bazar günü də açıqdır."

      await metaDelivers(PRICED_QUIET, phone, "Ofis bazar günü işləyir?")

      expect(sentTo(phone)).toEqual(["Ofisimiz bazar günü də açıqdır."])
      expect(await teamCalled(PRICED)).toBe(false)
      expect(await assistantSession(PRICED, phone)).toEqual({ status: "active" })
    })

    it("calls nobody for a price question the assistant answered from the price list of a company that forbade nothing", async () => {
      const phone = nextPhone()

      await metaDelivers(PRICED_CHAT, phone, "2 otaqlı mənzilin qiyməti neçədir?")

      expect(sentTo(phone)).toEqual(["2 otaqlı mənzil: 145 000 AZN."])
      expect(await teamCalled(PRICED)).toBe(false)
    })

    // The real model ends most answers with a manager offered «for further questions» — 4 of 15 that
    // had named the price rang the whole team by those words alone (2026-12-22). Owner: «Да, делай».
    // The offer calls nobody (lib/inbox/whatsapp-person-offer); the customer's «Bəli» to it does.
    describe("a manager offered after the price was named", () => {
      /** The real model's answer, word for word. */
      const PRICE_AND_OFFER = "Salam Aysel!\n\n2 otaqlı mənzil 145 000 AZN-dən başlayır.\n\nƏlavə suallarınız varsa, menecerə yönləndirə biləm."
      const ASKS = "Salam, 2 otaqlı mənzilin qiyməti neçədir?"

      /** The assistant's replies to this customer that are stored as handing them to a person. */
      const handedOver = (phone: string) => bypass(() => prisma.channelMessage.count({
        where: { organizationId: PRICED, direction: "outbound", metadata: { path: ["escalated"], equals: true }, to: { contains: phone } },
      }))

      it.each(["Bəli", "Menecerlə danışmaq istəyirəm"])("calls nobody while it is only offered, and calls the team on the customer's «%s», though the model wrote no marker", async (accepts) => {
        const phone = nextPhone()
        scripted = PRICE_AND_OFFER
        await metaDelivers(PRICED_CHAT, phone, ASKS)

        expect(sentTo(phone)).toEqual([PRICE_AND_OFFER])
        expect(await teamCalled(PRICED)).toBe(false)
        expect(await assistantSession(PRICED, phone)).toEqual({ status: "active" })
        expect(await handedOver(phone)).toBe(0)

        scripted = "Məmnuniyyətlə!"
        await metaDelivers(PRICED_CHAT, phone, accepts)

        expect(sentTo(phone)).toEqual([PRICE_AND_OFFER, "Məmnuniyyətlə!"])
        expect(await teamCalled(PRICED)).toBe(true)
        expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
        expect(await handedOver(phone)).toBe(1)
      })

      it("keeps the offer after the assistant's own session has closed: «Bəli» two hours later calls the team", async () => {
        const phone = nextPhone()
        scripted = PRICE_AND_OFFER
        await metaDelivers(PRICED_CHAT, phone, ASKS)
        await bypass(() => prisma.aiChatSession.updateMany({ where: { organizationId: PRICED, companyId: `wa:${phone}` }, data: { updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } }))

        // The model's own side of the talk is a new one: it does not know what «Bəli» answers.
        scripted = "Salam! Sizə necə kömək edə bilərəm?"
        await metaDelivers(PRICED_CHAT, phone, "Bəli")

        expect(await bypass(() => prisma.aiChatSession.count({ where: { organizationId: PRICED, companyId: `wa:${phone}` } }))).toBe(2)
        expect(await teamCalled(PRICED)).toBe(true)
      })

      it.each([
        { what: "declines", says: "Yox, sağ olun" },
        { what: "thanks and leaves", says: "Ok, sağ olun" },
        { what: "asks the next price", says: "Bəs 1 otaqlı mənzil neçəyədir?" },
      ])("calls nobody when the customer $what", async ({ says }) => {
        const phone = nextPhone()
        scripted = PRICE_AND_OFFER
        await metaDelivers(PRICED_CHAT, phone, ASKS)
        scripted = "1 otaqlı mənzil 98 000 AZN-dən başlayır."
        await metaDelivers(PRICED_CHAT, phone, says)

        expect(sentTo(phone)).toHaveLength(2)
        expect(await teamCalled(PRICED)).toBe(false)
      })

      it("opens no second ticket on a «Поддержка» number for the offer, and opens it on the «Bəli»", async () => {
        const phone = nextPhone()
        const morning = await openSinceMorning(PRICED, phone)
        scripted = "Parkinq yeri aylıq 60 AZN-dir. Daha ətraflı məlumat üçün menecerə yönləndirilməni istəyirsiniz?"
        await metaDelivers(PRICED_DESK, phone, "Parkinq yeri neçəyədir?")
        expect((await ticketsOf(PRICED, phone)).map((filed: { id: string }) => filed.id)).toEqual([morning.id])

        scripted = "Məmnuniyyətlə!"
        await metaDelivers(PRICED_DESK, phone, "Hə, zəhmət olmasa")

        const tickets = await ticketsOf(PRICED, phone)
        expect(tickets.map((filed: { id: string }) => filed.id)).toEqual([morning.id, expect.any(String)])
        expect(tickets[1].ticketNumber).toMatch(/^DV-/)
        expect(tickets[1].description).toContain("customer accepted the offered person")
      })

      it.each([
        { what: "promises the manager", asks: ASKS, says: "2 otaqlı mənzil 145 000 AZN-dən başlayır. Sorğunuzu menecerə ötürəcəm." },
        { what: "names the prices of other flats only", asks: "3 otaqlı mənzil neçəyədir?", says: "1 otaqlı mənzil 98 000 AZN-dən, 2 otaqlı mənzil 145 000 AZN-dən başlayır. Əlavə suallarınız varsa, menecerə yönləndirə bilərəm." },
        { what: "answers a customer who asked for a manager", asks: "2 otaqlı mənzil neçəyədir? Menecerlə danışmaq istəyirəm", says: PRICE_AND_OFFER },
      ])("still calls the team when the reply $what", async ({ asks, says }) => {
        const phone = nextPhone()
        scripted = says
        await metaDelivers(PRICED_CHAT, phone, asks)

        expect(sentTo(phone)).toEqual([says])
        expect(await teamCalled(PRICED)).toBe(true)
        expect(await assistantSession(PRICED, phone)).toEqual({ status: "escalated" })
      })
    })

    it("answers a company with no facts at all as it always did («Переписка»): the question goes to a manager", async () => {
      const phone = nextPhone()

      await metaDelivers(BARE_CHAT, phone, "Salam, qiymət neçədir?")

      // The instructions of a company that gave nothing: the base rules with «о ценах не говори», the commitment rules,
      // and last the language of this answer (lib/inbox/whatsapp-reply-language) — nothing else.
      expect(asked).toHaveLength(1)
      expect(asked[0].rules).toBe(
        rules.whatsAppAssistantRules(rules.PRICE_RULES_WITHOUT_PRICE_LIST) + commitments.OMNICHANNEL_COMMITMENT_RULES
        + language.whatsAppLanguageRule({ language: "az", by: "message" }, { firstReply: true }),
      )
      expect(asked[0].rules).toContain("5. О ценах не говори — направь к менеджеру.")
      expect(asked[0].rules).not.toContain(rules.PRICE_RULES_WITH_PRICE_LIST.sales)
      // The promise of a call is not the assistant's to make (the commitment guard), so the customer reads the guard's line — as before.
      expect(sentTo(phone)).toEqual(["Bu əməliyyatın tamamlandığını təsdiqləyə bilmirəm. Yoxlama üçün menecerin cavabı lazımdır."])
      expect(await teamCalled(BARE)).toBe(true)
      expect(await assistantSession(BARE, phone)).toEqual({ status: "escalated" })
      expect(await ticketsOf(BARE, phone)).toEqual([])
    })

    it("answers a company with no facts at all as it always did («Поддержка»): a sales ticket for a manager", async () => {
      const phone = nextPhone()
      const morning = await openSinceMorning(BARE, phone)

      await metaDelivers(BARE_DESK, phone, "Salam, qiymət neçədir?")

      expect(asked[0].rules).toContain(`19. ${rules.PRICE_RULES_WITHOUT_PRICE_LIST.sales}`)
      const tickets = await ticketsOf(BARE, phone)
      expect(tickets.map((filed: { id: string }) => filed.id)).toEqual([morning.id, expect.any(String)])
      expect(tickets[1]).toMatchObject({ category: "sales", tags: expect.arrayContaining(["ai_ticket_sales"]) })
      expect(await assistantSession(BARE, phone)).toEqual({ status: "escalated" })
    })
  })

  // ── The language of the answer ─────────────────────────────────────────────
  /**
   * On the real model (Haiku, the price runs of 2026-12-22) a company whose facts are Azerbaijani
   * answered a Russian «А сколько стоит парковочное место?» with «Parkinq yeri 15 000 AZN-dir.», an
   * English question about parking in Azerbaijani too, and opened its Russian answers with «Salam
   * Aysel!». The language was one rule among twenty-two; now the code chooses it for the turn, tells
   * the model last, and holds the reply after it (lib/inbox/whatsapp-reply-language).
   *
   * The stand-in model answers in the language its last instruction names — or as a test scripts it,
   * where the case is about a model that did not. A second stand-in is the rewrite: the short request
   * that changes the language of a reply and nothing else.
   */
  describe("the assistant answers in the language of the customer's message", () => {
    const SPOKEN = "org-spoken"
    type WaNumber = { id: string; phoneNumberId: string }
    /** A developer's sales chat: its agent follows the customer («по языку клиента»), and all it knows is Azerbaijani. */
    const FOLLOWS: WaNumber = { id: "spoken-follows", phoneNumberId: "400000000000001" }
    /** Another number of the same company, whose agent was fixed to «Только русский». */
    const RUSSIAN_ONLY: WaNumber = { id: "spoken-russian", phoneNumberId: "400000000000002" }
    /** And one with no agent of its own. */
    const PLAIN: WaNumber = { id: "spoken-plain", phoneNumberId: "400000000000003" }
    const KNOWLEDGE = "- Parkinq yeri: 15 000 AZN\n- 2 otaqlı mənzil: 145 000 AZN-dən"
    const IN = {
      "РУССКИЙ": "Парковочное место стоит 15 000 AZN.",
      "АНГЛИЙСКИЙ (English)": "A parking space is 15 000 AZN.",
      "АЗЕРБАЙДЖАНСКИЙ (Azərbaycan dili)": "Parkinq yeri 15 000 AZN-dir.",
    } as const
    /** The real model's answer to the Russian question about parking on 2026-12-22, word for word. */
    const AS_THE_MODEL_ANSWERED = "Parkinq yeri 15 000 AZN-dir."

    let language!: typeof import("@/lib/inbox/whatsapp-reply-language")
    let handedOverTitles: string[] = []
    /** What the assistant was asked: its instructions up to the customer context, and the conversation it was given. */
    let asked: { rules: string; turns: { role: string; content: string }[] }[] = []
    /** What the rewrite was asked. */
    let rewrites: { told: string; text: string }[] = []
    let scripted: string | null = null
    let rewritten: string | null = null
    let sentToMeta: { to: string; text: string }[] = []
    let phoneSequence = 0
    const nextPhone = () => `99455333${String(++phoneSequence).padStart(4, "0")}`

    const claudeSays = (text: string) => new Response(JSON.stringify({
      id: "msg_stand_in", type: "message", role: "assistant", model: "claude-haiku-5-5",
      content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10 },
    }), { status: 200, headers: { "content-type": "application/json" } })

    function standInAnswer(system: string, turns: { role: string; content: string }[]): string {
      const given = system.split("\n\n[END OF INSTRUCTIONS")[0]
      asked.push({ rules: given, turns })
      if (scripted !== null) return scripted
      const named = given.match(/\n\nЯЗЫК ЭТОГО ОТВЕТА — ([^:]+):/)?.[1]
      // Told no language outright, it does what the rule it was given says for a doubt.
      return IN[named as keyof typeof IN] ?? IN["АЗЕРБАЙДЖАНСКИЙ (Azərbaycan dili)"]
    }

    beforeAll(async () => {
      language = await import("@/lib/inbox/whatsapp-reply-language")
      const notices = await import("@/lib/notifications/crm-notice-text")
      handedOverTitles = notices.titlesInEveryLanguage(notices.botHandedOverNotice({ platform: "whatsapp" }))
      process.env.ANTHROPIC_API_KEY = "stand-in-for-the-language-block"

      await bypass(() => prisma.organization.create({ data: { id: SPOKEN, name: `Tenant ${SPOKEN}`, slug: SPOKEN } }))
      await bypass(() => prisma.user.create({ data: { id: `admin-${SPOKEN}`, organizationId: SPOKEN, email: `admin@${SPOKEN}.test`, name: "Admin", passwordHash: "-", role: "admin", isActive: true } }))
      // «Переписка» numbers, so no ticket takes part; no `replyMode` — on WhatsApp the AI answers.
      await bypass(() => prisma.channelConfig.createMany({ data: [FOLLOWS, RUSSIAN_ONLY, PLAIN].map((n) => ({
        id: n.id, organizationId: SPOKEN, channelType: "whatsapp", configName: n.id, isActive: true, phoneNumberId: n.phoneNumberId, accessToken: `token-${n.id}`, settings: { inboundPurpose: "conversations" },
      })) }))
      await bypass(() => prisma.aiAgentConfig.create({ data: {
        organizationId: SPOKEN, configName: "Satış", agentType: "inbox_page", channelConfigId: FOLLOWS.id, isActive: true, knowledgeBase: KNOWLEDGE,
      } }))
      await bypass(() => prisma.aiAgentConfig.create({ data: {
        organizationId: SPOKEN, configName: "Русская линия", agentType: "inbox_page", channelConfigId: RUSSIAN_ONLY.id, isActive: true, knowledgeBase: KNOWLEDGE, replyLanguage: "ru",
      } }))

      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        const sent = init?.body ?? (input instanceof Request ? await input.clone().text() : "")
        if (url === "https://api.anthropic.com/v1/messages") {
          const request = JSON.parse(String(sent)) as { system?: unknown; messages: { role: string; content: unknown }[] }
          const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system ?? "")
          const turns = request.messages.map((turn) => ({ role: turn.role, content: String(turn.content) }))
          if (system.startsWith("Ты — Da Vinci")) return claudeSays(standInAnswer(system, turns))
          if (system.startsWith("Ты переводчик.")) {
            rewrites.push({ told: system, text: turns.at(-1)?.content ?? "" })
            if (rewritten === null) throw new Error("the reply was sent to be rewritten, and the test expected no such thing")
            return claudeSays(rewritten)
          }
          if (system.includes("судья качества")) return claudeSays('{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}')
          throw new Error(`unexpected question to the model: ${system.slice(0, 80)}`)
        }
        if (/graph\.facebook\.com\/.+\/messages$/.test(url)) {
          const message = JSON.parse(String(sent)) as { to?: string; text?: { body?: string } }
          if (message.text?.body) sentToMeta.push({ to: String(message.to), text: message.text.body })
          return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.language.${sentToMeta.length}.${++sequence}` }] }), { status: 200, headers: { "Content-Type": "application/json" } })
        }
        throw new Error(`unexpected outbound request to ${url}`)
      })
    })

    afterAll(async () => {
      delete process.env.ANTHROPIC_API_KEY
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
      })
    })

    beforeEach(async () => {
      asked = []
      rewrites = []
      scripted = null
      rewritten = null
      sentToMeta = []
      vi.mocked((await import("@/lib/notifications")).createNotification).mockClear()
    })

    const sentTo = (phone: string) => sentToMeta.filter((message) => message.to.replace(/\D/g, "") === phone).map((message) => message.text)

    async function teamCalled(): Promise<boolean> {
      const { createNotification } = await import("@/lib/notifications")
      return vi.mocked(createNotification).mock.calls.some(([notice]) => notice.organizationId === SPOKEN && handedOverTitles.includes(notice.title))
    }

    /** What the assistant keeps as its own side of the chat — the next turn's model reads it. */
    const assistantTurns = (phone: string) => bypass(() => prisma.aiChatMessage.findMany({
      where: { role: "assistant", session: { organizationId: SPOKEN, companyId: `wa:${phone}` } }, orderBy: { createdAt: "asc" }, select: { content: true },
    })).then((rows: { content: string }[]) => rows.map((row) => row.content))

    /** The last thing the assistant was told, after everything the company gave it. */
    const lastInstruction = (rules: string) => rules.slice(rules.lastIndexOf("\n\nЯЗЫК ЭТОГО ОТВЕТА"))

    it.each([
      { asks: "А сколько стоит парковочное место?", due: "ru", reads: IN["РУССКИЙ"] },
      { asks: "Hi, how much is a parking space?", due: "en", reads: IN["АНГЛИЙСКИЙ (English)"] },
      { asks: "Parkinq yeri neçəyədir?", due: "az", reads: IN["АЗЕРБАЙДЖАНСКИЙ (Azərbaycan dili)"] },
      // Azerbaijani as it is typed without its letters — which is not English.
      { asks: "salam parkinq yeri neceyedir", due: "az", reads: IN["АЗЕРБАЙДЖАНСКИЙ (Azərbaycan dili)"] },
    ] as const)("tells the model to answer «$asks» in $due — last, after the company's Azerbaijani facts — and the customer reads that language", async ({ asks, due, reads }) => {
      const phone = nextPhone()

      await metaDelivers(FOLLOWS, phone, asks)

      expect(asked).toHaveLength(1)
      // Everything the company wrote is Azerbaijani, and it is all there…
      expect(asked[0].rules).toContain(KNOWLEDGE)
      // …and the language of this answer is the last thing the model reads, named outright.
      const rule = language.whatsAppLanguageRule({ language: due, by: "message" }, { firstReply: true })
      expect(asked[0].rules.endsWith(rule)).toBe(true)
      expect(lastInstruction(asked[0].rules)).toBe(rule)
      // The default that pulled every answer to Azerbaijani is in neither the base rules nor the number's words.
      expect(asked[0].rules).not.toMatch(/по умолчанию отвечай на АЗЕРБАЙДЖАНСКОМ/i)
      expect(sentTo(phone)).toEqual([reads])
      expect(rewrites).toEqual([])
      expect(await teamCalled()).toBe(false)
    })

    it("answers in the language the company fixed for the number, whatever the customer writes", async () => {
      const phone = nextPhone()

      await metaDelivers(RUSSIAN_ONLY, phone, "Parkinq yeri neçəyədir?")

      expect(lastInstruction(asked[0].rules)).toBe(language.whatsAppLanguageRule({ language: "ru", by: "company" }, { firstReply: true }))
      expect(lastInstruction(asked[0].rules)).toContain("РУССКИЙ: так настроила компания, на каком бы языке ни писал клиент.")
      expect(sentTo(phone)).toEqual([IN["РУССКИЙ"]])
    })

    it("follows the customer on a number with no agent of its own", async () => {
      const phone = nextPhone()
      scripted = "Да, работаем с юридическими лицами."

      await metaDelivers(PLAIN, phone, "Здравствуйте, вы работаете с юридическими лицами?")

      expect(lastInstruction(asked[0].rules)).toBe(language.whatsAppLanguageRule({ language: "ru", by: "message" }, { firstReply: true }))
      expect(sentTo(phone)).toEqual(["Да, работаем с юридическими лицами."])
    })

    it("orders no language where the message says none, and checks none afterwards", async () => {
      const phone = nextPhone()

      await metaDelivers(FOLLOWS, phone, "Parking?")

      expect(lastInstruction(asked[0].rules)).toBe(language.whatsAppLanguageRule({ language: null, by: null }, { firstReply: true }))
      expect(lastInstruction(asked[0].rules)).toContain("во всех остальных случаях — по-азербайджански")
      expect(sentTo(phone)).toEqual([IN["АЗЕРБАЙДЖАНСКИЙ (Azərbaycan dili)"]])
      expect(rewrites).toEqual([])
    })

    // The wording alone was what failed on the real model, so it is not what holds the language.
    it("rewrites into Russian, once, the Azerbaijani answer the real model gave to a Russian question — and that is what the customer and the chat keep", async () => {
      const phone = nextPhone()
      const asks = "А сколько стоит парковочное место?"
      scripted = AS_THE_MODEL_ANSWERED
      rewritten = "Парковочное место стоит 15 000 AZN."

      await metaDelivers(FOLLOWS, phone, asks)

      expect(asked).toHaveLength(1)
      expect(rewrites).toEqual([{ told: language.rewriteInstruction("ru"), text: AS_THE_MODEL_ANSWERED }])
      expect(sentTo(phone)).toEqual(["Парковочное место стоит 15 000 AZN."])
      expect(await assistantTurns(phone)).toEqual(["Парковочное место стоит 15 000 AZN."])
      const stored = await bypass(() => prisma.channelMessage.findMany({
        where: { organizationId: SPOKEN, channelConfigId: FOLLOWS.id, direction: "outbound", to: { contains: phone } }, select: { body: true },
      }))
      expect(stored).toEqual([{ body: "Парковочное место стоит 15 000 AZN." }])
      // Both requests are in what the answer cost.
      const session = await bypass(() => prisma.aiChatSession.findFirstOrThrow({ where: { organizationId: SPOKEN, companyId: `wa:${phone}` }, select: { id: true } }))
      // (The dialog's other row in that journal is the quality judge's own request.)
      const spent = await bypass(() => prisma.aiInteractionLog.findMany({
        where: { organizationId: SPOKEN, sessionId: session.id, aiResponse: "Парковочное место стоит 15 000 AZN." }, select: { userMessage: true, promptTokens: true, completionTokens: true },
      }))
      expect(spent).toEqual([{ userMessage: asks, promptTokens: 200, completionTokens: 20 }])
    })

    it("keeps the marker that calls a person out of the rewrite's hands: the team is called all the same", async () => {
      const phone = nextPhone()
      scripted = "3 otaqlı mənzilin dəqiq qiymətini menecer təsdiqləməlidir. [CREATE_TICKET]"
      // The rewrite returns words only — it was given words only.
      rewritten = "Точную цену трёхкомнатной квартиры должен подтвердить менеджер."

      await metaDelivers(FOLLOWS, phone, "Сколько стоит трёхкомнатная квартира?")

      expect(rewrites.map((request) => request.text)).toEqual(["3 otaqlı mənzilin dəqiq qiymətini menecer təsdiqləməlidir."])
      expect(sentTo(phone)).toEqual(["Точную цену трёхкомнатной квартиры должен подтвердить менеджер."])
      expect(await teamCalled()).toBe(true)
    })

    it("refuses a rewrite that changed the sum, and sends the model's own answer", async () => {
      const phone = nextPhone()
      scripted = AS_THE_MODEL_ANSWERED
      rewritten = "Парковочное место стоит 18 000 AZN."

      await metaDelivers(FOLLOWS, phone, "А сколько стоит парковочное место?")

      expect(rewrites).toHaveLength(1)
      expect(sentTo(phone)).toEqual([AS_THE_MODEL_ANSWERED])
      expect(await assistantTurns(phone)).toEqual([AS_THE_MODEL_ANSWERED])
    })

    // What the real rewrite did on 2026-12-22 to a reply that greeted nobody: it opened with «Salam,».
    it("cuts a greeting the rewrite added to a reply that had none", async () => {
      const phone = nextPhone()
      scripted = "Парковочное место стоит 15 000 AZN, обращайтесь."
      rewritten = "Salam,\n\nParkinq yeri 15 000 AZN-dir, müraciət edin."
      await bypass(() => prisma.aiAgentConfig.updateMany({ where: { organizationId: SPOKEN, channelConfigId: RUSSIAN_ONLY.id }, data: { replyLanguage: "az" } }))
      try {
        await metaDelivers(RUSSIAN_ONLY, phone, "А сколько стоит парковочное место?")
      } finally {
        await bypass(() => prisma.aiAgentConfig.updateMany({ where: { organizationId: SPOKEN, channelConfigId: RUSSIAN_ONLY.id }, data: { replyLanguage: "ru" } }))
      }

      expect(rewrites.map((request) => request.told)).toEqual([language.rewriteInstruction("az")])
      expect(sentTo(phone)).toEqual(["Parkinq yeri 15 000 AZN-dir, müraciət edin."])
    })

    it("sends the model's own answer when the rewrite comes back empty — it is still an answer", async () => {
      const phone = nextPhone()
      scripted = AS_THE_MODEL_ANSWERED
      rewritten = ""

      await metaDelivers(FOLLOWS, phone, "А сколько стоит парковочное место?")

      expect(rewrites).toHaveLength(1)
      expect(sentTo(phone)).toEqual([AS_THE_MODEL_ANSWERED])
    })

    it("holds the language the company fixed after the model too", async () => {
      const phone = nextPhone()
      scripted = AS_THE_MODEL_ANSWERED
      rewritten = "Парковочное место стоит 15 000 AZN."

      await metaDelivers(RUSSIAN_ONLY, phone, "Parkinq yeri neçəyədir?")

      expect(rewrites.map((request) => request.told)).toEqual([language.rewriteInstruction("ru")])
      expect(sentTo(phone)).toEqual(["Парковочное место стоит 15 000 AZN."])
    })

    it("opens a Russian answer with «Здравствуйте», not with the «Salam» the real model opened every one with", async () => {
      const phone = nextPhone()
      scripted = "Salam Aysel!\n\nПарковочное место стоит 15 000 AZN."

      await metaDelivers(FOLLOWS, phone, "Здравствуйте, сколько стоит парковочное место?")

      expect(sentTo(phone)).toEqual(["Здравствуйте, Aysel!\n\nПарковочное место стоит 15 000 AZN."])
      // The greeting is mended in code; the model is not asked again for it.
      expect(rewrites).toEqual([])
    })

    it("keeps the customer's language for a message that has no words, and tells the model the dialog is under way", async () => {
      const phone = nextPhone()
      await metaDelivers(FOLLOWS, phone, "Здравствуйте, сколько стоит парковочное место?")
      expect(sentTo(phone)).toEqual([IN["РУССКИЙ"]])
      scripted = "Рады помочь."

      await metaDelivers(FOLLOWS, phone, "👍")

      expect(asked).toHaveLength(2)
      // The model is given the dialog so far, and its last instruction names the language the customer wrote in.
      expect(asked[1].turns).toEqual([
        { role: "user", content: "Здравствуйте, сколько стоит парковочное место?" },
        { role: "assistant", content: IN["РУССКИЙ"] },
        { role: "user", content: "👍" },
      ])
      const rule = language.whatsAppLanguageRule({ language: "ru", by: "conversation" }, { firstReply: false })
      expect(lastInstruction(asked[1].rules)).toBe(rule)
      expect(rule).toContain("Разговор уже идёт — не здоровайся.")
      expect(sentTo(phone)).toEqual([IN["РУССКИЙ"], "Рады помочь."])
    })

    it("says what the guard says in the language of the turn as well", async () => {
      const phone = nextPhone()
      // The model answered in Russian, as the number is set, and invented a price the company never gave.
      scripted = "Трёхкомнатная квартира стоит 210 000 AZN."

      await metaDelivers(RUSSIAN_ONLY, phone, "3 otaqlı mənzil neçəyədir?")

      // Before, the guard's sentence followed the customer's words and came out Azerbaijani on a Russian-only number.
      expect(sentTo(phone)).toEqual(["Точную цену и условия должен подтвердить менеджер."])
      expect(await teamCalled()).toBe(true)
    })
  })

  /**
   * What the assistant of a number reads of a conversation (src/lib/inbox/ai-memory; owner 2026-12-22,
   * plan docs/module-plans/ai-agent-sales-gaps.md — «Давай так», and on a price an employee wrote —
   * «Да, фактом»). Until then it read the last hour of its own chat session and never what the
   * company's people wrote in the same thread.
   *
   * The real webhook, real signed deliveries, AI answering on a «Переписка» number of two developers:
   * one switched «AI müştərini xatırlayır» on, the other never chose. Each customer asks, gets the
   * assistant's line and then a person's answer with a price; the thread is aged a week; the customer
   * writes again. Claude is a stand-in at `fetch` that records what it was asked and says what the
   * test scripts.
   */
  describe("the assistant of a number remembers the conversation", () => {
    const REMEMBERS = "org-remembers"
    const FORGETS = "org-forgets"
    type WaNumber = { id: string; phoneNumberId: string }
    const REMEMBERS_CHAT: WaNumber = { id: "remembers-chat", phoneNumberId: "300000000000011" }
    const FORGETS_CHAT: WaNumber = { id: "forgets-chat", phoneNumberId: "300000000000012" }
    /** A second number of the company that remembers, whose agent was told to keep prices for the office. */
    const REMEMBERS_QUIET: WaNumber = { id: "remembers-quiet", phoneNumberId: "300000000000013" }
    const FIRST_LINE = "Salam! Hansı layihə ilə maraqlanırsınız?"
    const EMPLOYEE_PRICE = "2 otaqlı mənzil 145 000 AZN-dən başlayır."

    let memory!: typeof import("@/lib/inbox/ai-memory")
    let asked: { rules: string; context: string; turns: { role: string; content: string }[] }[] = []
    let scripted = FIRST_LINE
    let sentToMeta: { to: string; text: string }[] = []
    let phoneSequence = 0
    const nextPhone = () => `99455333${String(++phoneSequence).padStart(4, "0")}`

    const claudeSays = (text: string) => new Response(JSON.stringify({
      id: "msg_stand_in", type: "message", role: "assistant", model: "claude-haiku-5-5",
      content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } })

    beforeAll(async () => {
      memory = await import("@/lib/inbox/ai-memory")
      process.env.ANTHROPIC_API_KEY = "stand-in-for-the-memory-block"

      await bypass(() => prisma.organization.create({ data: {
        id: REMEMBERS, name: "Tenant remembers", slug: REMEMBERS, settings: { [memory.AI_MEMORY_SETTINGS_KEY]: { enabled: true } },
      } }))
      await bypass(() => prisma.organization.create({ data: { id: FORGETS, name: "Tenant forgets", slug: FORGETS } }))
      for (const [organizationId, n] of [[REMEMBERS, REMEMBERS_CHAT], [FORGETS, FORGETS_CHAT]] as const) {
        await bypass(() => prisma.user.create({ data: { id: `admin-${organizationId}`, organizationId, email: `admin@${organizationId}.test`, name: "Admin", passwordHash: "-", role: "admin", isActive: true } }))
        await bypass(() => prisma.channelConfig.create({ data: {
          id: n.id, organizationId, channelType: "whatsapp", configName: n.id, isActive: true, phoneNumberId: n.phoneNumberId, accessToken: `token-${n.id}`, settings: { inboundPurpose: "conversations" },
        } }))
        // The company's own price list names one price — a one-room flat's. The two-room one is only in the employee's message.
        await bypass(() => prisma.aiAgentConfig.create({ data: {
          organizationId, configName: "Satış", agentType: "inbox_page", channelConfigId: n.id, isActive: true,
          knowledgeBase: "- 1 otaqlı mənzil: 98 000 AZN-dən",
        } }))
      }

      await bypass(() => prisma.channelConfig.create({ data: {
        id: REMEMBERS_QUIET.id, organizationId: REMEMBERS, channelType: "whatsapp", configName: REMEMBERS_QUIET.id, isActive: true,
        phoneNumberId: REMEMBERS_QUIET.phoneNumberId, accessToken: `token-${REMEMBERS_QUIET.id}`, settings: { inboundPurpose: "conversations" },
      } }))
      await bypass(() => prisma.aiAgentConfig.create({ data: {
        organizationId: REMEMBERS, configName: "Ofis", agentType: "inbox_page", channelConfigId: REMEMBERS_QUIET.id, isActive: true,
        systemPrompt: "Qiymətləri müştəriyə demə, ofisə dəvət et.",
        knowledgeBase: "- 1 otaqlı mənzil: 98 000 AZN-dən",
      } }))

      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        const sent = init?.body ?? (input instanceof Request ? await input.clone().text() : "")
        if (url === "https://api.anthropic.com/v1/messages") {
          const request = JSON.parse(String(sent)) as { system?: unknown; messages: { role: string; content: unknown }[] }
          const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system ?? "")
          if (system.startsWith("Ты — Da Vinci")) {
            asked.push({
              rules: system.split("\n\n[END OF INSTRUCTIONS")[0],
              context: system.split("\n\n[END OF INSTRUCTIONS").slice(1).join(""),
              turns: request.messages.map((m) => ({ role: m.role, content: String(m.content) })),
            })
            return claudeSays(scripted)
          }
          if (system.includes("судья качества")) return claudeSays('{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}')
          throw new Error(`unexpected question to the model: ${system.slice(0, 80)}`)
        }
        if (/graph\.facebook\.com\/.+\/messages$/.test(url)) {
          const message = JSON.parse(String(sent)) as { to?: string; text?: { body?: string } }
          if (message.text?.body) sentToMeta.push({ to: String(message.to), text: message.text.body })
          return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.memory.${sentToMeta.length}.${++sequence}` }] }), { status: 200, headers: { "Content-Type": "application/json" } })
        }
        throw new Error(`unexpected outbound request to ${url}`)
      })
    })

    afterAll(async () => {
      delete process.env.ANTHROPIC_API_KEY
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
      })
    })

    beforeEach(() => {
      asked = []
      scripted = FIRST_LINE
      sentToMeta = []
    })

    const sentTo = (phone: string) => sentToMeta.filter((message) => message.to.replace(/\D/g, "") === phone).map((message) => message.text)

    /**
     * A week ago: the customer asked, the assistant said its line, and a person answered with a price.
     * The thread — its messages and the assistant's own session — is then a week old.
     */
    async function weekOldThread(organizationId: string, number: WaNumber, phone: string) {
      await metaDelivers(number, phone, "Salam, 2 otaqlı mənzil neçəyədir?")
      expect(sentTo(phone)).toEqual([FIRST_LINE])
      const inbound = await bypass(() => prisma.channelMessage.findFirst({
        where: { organizationId, direction: "inbound", metadata: { path: ["waPhone"], equals: phone } },
        select: { conversationId: true },
      }))
      const conversationId = inbound!.conversationId!
      await bypass(() => prisma.channelMessage.create({ data: {
        organizationId, channelConfigId: number.id, conversationId, channelType: "whatsapp", direction: "outbound",
        from: number.phoneNumberId, to: phone, body: EMPLOYEE_PRICE, status: "delivered",
        metadata: { authorType: "operator", authorName: "Aynur", waPhone: phone },
      } }))
      await bypass(() => prisma.$executeRaw`UPDATE channel_messages SET "createdAt" = "createdAt" - interval '7 days' WHERE "conversationId" = ${conversationId}`)
      await bypass(() => prisma.$executeRaw`UPDATE ai_chat_sessions SET "updatedAt" = "updatedAt" - interval '7 days' WHERE "organizationId" = ${organizationId} AND "companyId" = ${`wa:${phone}`}`)
      asked = []
      sentToMeta = []
    }

    it("reads the whole thread a week later — the employee's answer marked as a person's — and may repeat the employee's price", async () => {
      const phone = nextPhone()
      await weekOldThread(REMEMBERS, REMEMBERS_CHAT, phone)

      // «yazmışdı» — a report of what stands in the thread, not a promise to write (lib/inbox/customer-safe-statements).
      scripted = "2 otaqlı mənzil üçün əməkdaşımız sizə 145 000 AZN-dən yazmışdı."
      await metaDelivers(REMEMBERS_CHAT, phone, "O qiymət hələ qüvvədədir?")

      expect(asked).toHaveLength(1)
      expect(asked[0].turns).toEqual([
        { role: "user", content: "Salam, 2 otaqlı mənzil neçəyədir?" },
        { role: "assistant", content: `${FIRST_LINE}\n${memory.EMPLOYEE_MARK} ${EMPLOYEE_PRICE}` },
        { role: "user", content: "[через 7 дн.] O qiymət hələ qüvvədədir?" },
      ])
      expect(asked[0].rules).toContain(memory.AI_MEMORY_RULE.trim())
      // The price is the employee's word in this conversation: the customer gets it as written.
      expect(sentTo(phone)).toEqual([scripted])
    })

    it("is told what the CRM knows about the person — the open deal's stage and owner — as customer context, and nothing of the deal's name or sum", async () => {
      const phone = nextPhone()
      await weekOldThread(REMEMBERS, REMEMBERS_CHAT, phone)
      const thread: { id: string; contactId: string | null } | null = await bypass(() => prisma.socialConversation.findFirst({
        where: { organizationId: REMEMBERS, channelConfigId: REMEMBERS_CHAT.id, messages: { some: { metadata: { path: ["waPhone"], equals: phone } } } },
        select: { id: true, contactId: true },
      }))
      // The number knows its customer by the phone; where the webhook made no contact, the manager's own link stands in.
      const contactId = thread!.contactId ?? `contact-remembers-${phone}`
      if (!thread!.contactId) {
        await bypass(() => prisma.contact.create({ data: { id: contactId, organizationId: REMEMBERS, fullName: "Leyla", phone: `+${phone}` } }))
        await bypass(() => prisma.socialConversation.update({ where: { id: thread!.id }, data: { contactId } }))
      }
      await bypass(() => prisma.pipelineStage.create({ data: { organizationId: REMEMBERS, name: `viewing-${phone}`, displayName: "Baxış təyin olunub" } }))
      await bypass(() => prisma.deal.create({ data: {
        organizationId: REMEMBERS, contactId, name: "GİZLİ sövdələşmə adı", stage: `viewing-${phone}`, valueAmount: 987654, assignedTo: `admin-${REMEMBERS}`,
      } }))

      await metaDelivers(REMEMBERS_CHAT, phone, "Salam, bir sualım var")

      expect(asked).toHaveLength(1)
      const cards = await import("@/lib/inbox/ai-memory-card")
      expect(asked[0].context).toContain(cards.CARD_HEADING)
      expect(asked[0].context).toContain("- Открытая сделка: этап «Baxış təyin olunub»; ответственный — Admin.")
      // The card is after the customer-context line, never among the rules the price guard takes its facts from.
      expect(asked[0].rules).not.toContain("Открытая сделка")
      expect(JSON.stringify(asked)).not.toContain("GİZLİ")
      expect(JSON.stringify(asked)).not.toContain("987654")
    })

    it("is given the summary of what fell out of the window as customer context — and after «Yaddaşı sil» reads nothing written before", async () => {
      const phone = nextPhone()
      await weekOldThread(REMEMBERS, REMEMBERS_CHAT, phone)
      const thread: { id: string } | null = await bypass(() => prisma.socialConversation.findFirst({
        where: { organizationId: REMEMBERS, channelConfigId: REMEMBERS_CHAT.id, messages: { some: { metadata: { path: ["waPhone"], equals: phone } } } },
        select: { id: true },
      }))
      // A long acquaintance: thirty more messages, older than the week-old ones, and the summary the task wrote of them.
      await bypass(() => prisma.channelMessage.createMany({ data: Array.from({ length: 30 }, (_, i) => ({
        organizationId: REMEMBERS, channelConfigId: REMEMBERS_CHAT.id, conversationId: thread!.id, channelType: "whatsapp",
        direction: i % 2 === 0 ? "inbound" : "outbound", from: i % 2 === 0 ? phone : REMEMBERS_CHAT.phoneNumberId, to: i % 2 === 0 ? REMEMBERS_CHAT.phoneNumberId : phone,
        body: `Köhnə mesaj ${i}`, status: "delivered", metadata: i % 2 === 0 ? { waPhone: phone } : { waPhone: phone, aiAutoReply: true },
        createdAt: new Date(Date.now() - 30 * 86_400_000 + i * 60_000),
      })) }))
      const summaries = await import("@/lib/inbox/ai-memory-summary")
      await bypass(() => prisma.socialConversation.update({ where: { id: thread!.id }, data: { aiMemory: {
        text: "Müştəri iki otaqlı mənzil axtarır, yaza qədər köçmək istəyir.",
        through: { id: "an-older-message", at: new Date(Date.now() - 29 * 86_400_000).toISOString() },
        writtenAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
      } } }))

      await metaDelivers(REMEMBERS_CHAT, phone, "Salam, yenə mənəm")
      expect(asked).toHaveLength(1)
      expect(asked[0].context).toContain(summaries.SUMMARY_HEADING)
      expect(asked[0].context).toContain("Müştəri iki otaqlı mənzil axtarır, yaza qədər köçmək istəyir.")
      expect(asked[0].rules).not.toContain("yaza qədər köçmək")

      // «Yaddaşı sil»: the next answer is written from the new message alone.
      const views = await import("@/lib/inbox/ai-memory-view")
      expect(await bypass(() => views.forgetConversation({ organizationId: REMEMBERS, conversationId: thread!.id, userId: null }))).toBe(true)
      asked = []
      await metaDelivers(REMEMBERS_CHAT, phone, "Təzə sualım var")
      expect(asked).toHaveLength(1)
      expect(asked[0].turns).toEqual([{ role: "user", content: "Təzə sualım var" }])
      expect(asked[0].context).not.toContain(summaries.SUMMARY_HEADING)
      expect(JSON.stringify(asked)).not.toContain("Köhnə mesaj")
      expect(JSON.stringify(asked)).not.toContain(EMPLOYEE_PRICE)
    })

    it("still stops a price that only the customer named", async () => {
      const phone = nextPhone()
      await weekOldThread(REMEMBERS, REMEMBERS_CHAT, phone)

      scripted = "Bəli, 2 otaqlı mənzil 99 000 AZN-dir."
      await metaDelivers(REMEMBERS_CHAT, phone, "Mənə 99 000 AZN demişdilər, düzdür?")

      expect(asked).toHaveLength(1)
      expect(sentTo(phone)).toHaveLength(1)
      expect(sentTo(phone)[0]).not.toContain("99")
      expect(sentTo(phone)[0]).toContain("menecer")
    })

    it("removes a service mark the model copied before the customer sees it", async () => {
      const phone = nextPhone()
      await weekOldThread(REMEMBERS, REMEMBERS_CHAT, phone)

      scripted = `${memory.EMPLOYEE_MARK} Hər gün 09:00-dan 18:00-dək açığıq.`
      await metaDelivers(REMEMBERS_CHAT, phone, "İş saatlarınız necədir?")

      expect(sentTo(phone)).toEqual(["Hər gün 09:00-dan 18:00-dək açığıq."])
    })

    it("does not repeat even the employee's price on a number whose company forbade naming prices", async () => {
      const phone = nextPhone()
      await weekOldThread(REMEMBERS, REMEMBERS_QUIET, phone)

      scripted = EMPLOYEE_PRICE
      await metaDelivers(REMEMBERS_QUIET, phone, "O qiymət hələ qüvvədədir?")

      // The assistant did read the thread — the company's «do not name prices» is simply stronger.
      expect(asked).toHaveLength(1)
      expect(asked[0].turns.map((turn) => turn.content).join("\n")).toContain(`${memory.EMPLOYEE_MARK} ${EMPLOYEE_PRICE}`)
      expect(sentTo(phone)).toHaveLength(1)
      expect(sentTo(phone)[0]).not.toContain("145")
    })

    it("for a company that never chose, reads only today's message, as it always did — and the employee's price is not its to say", async () => {
      const phone = nextPhone()
      await weekOldThread(FORGETS, FORGETS_CHAT, phone)

      scripted = EMPLOYEE_PRICE
      await metaDelivers(FORGETS_CHAT, phone, "O qiymət hələ qüvvədədir?")

      expect(asked).toHaveLength(1)
      expect(asked[0].turns).toEqual([{ role: "user", content: "O qiymət hələ qüvvədədir?" }])
      expect(asked[0].rules).not.toContain("ПАМЯТЬ О ПЕРЕПИСКЕ")
      expect(sentTo(phone)).toHaveLength(1)
      expect(sentTo(phone)[0]).not.toContain("145")
    })
  })

  /**
   * «AI fayl göndərir» (src/lib/inbox/materials/ai-files) on the assistant's own path: the same rules as the social
   * channels' engine, through the real webhook. A link stands for the file — it needs no disk; files with bytes are
   * inbox-materials-postgres.test.ts.
   */
  describe("the assistant of a number sends a file from «Materiallar»", () => {
    const FILES = "org-sends-files"
    const FILES_CHAT = { id: "files-chat", phoneNumberId: "300000000000021" }
    const TOUR = "3 otaqlı mənzilin planı"
    const ADDRESS = "https://example.com/plan-3"
    let asked: { rules: string; context: string }[] = []
    let scripted = ""
    let sentToMeta: { to: string; text: string }[] = []
    let phoneSequence = 0
    const nextPhone = () => `99455444${String(++phoneSequence).padStart(4, "0")}`

    beforeAll(async () => {
      process.env.ANTHROPIC_API_KEY = "stand-in-for-the-files-block"
      await bypass(async () => {
        await prisma.organization.create({ data: { id: FILES, name: "Tenant sends files", slug: FILES, settings: { inboxAiFiles: { enabled: true } } } })
        await prisma.user.create({ data: { id: `admin-${FILES}`, organizationId: FILES, email: `admin@${FILES}.test`, name: "Admin", passwordHash: "-", role: "admin", isActive: true } })
        await prisma.channelConfig.create({ data: { id: FILES_CHAT.id, organizationId: FILES, channelType: "whatsapp", configName: FILES_CHAT.id, isActive: true, phoneNumberId: FILES_CHAT.phoneNumberId, accessToken: "token-files", settings: { inboundPurpose: "conversations" } } })
        await prisma.inboxMaterial.create({ data: { organizationId: FILES, kind: "link", name: TOUR, whenToSend: "3 otaqlı mənzil soruşulanda", linkUrl: ADDRESS } })
      })
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        const sent = init?.body ?? (input instanceof Request ? await input.clone().text() : "")
        if (url === "https://api.anthropic.com/v1/messages") {
          const request = JSON.parse(String(sent)) as { system?: unknown }
          const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system ?? "")
          const say = (text: string) => new Response(JSON.stringify({
            id: "msg_stand_in", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
          }), { status: 200, headers: { "content-type": "application/json" } })
          if (system.includes("судья качества")) return say('{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}')
          const [rules, ...context] = system.split("\n\n[END OF INSTRUCTIONS")
          asked.push({ rules, context: context.join("") })
          return say(scripted)
        }
        if (/graph\.facebook\.com\/.+\/messages$/.test(url)) {
          const message = JSON.parse(String(sent)) as { to?: string; text?: { body?: string } }
          if (message.text?.body) sentToMeta.push({ to: String(message.to), text: message.text.body })
          return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.files.${++sequence}` }] }), { status: 200, headers: { "Content-Type": "application/json" } })
        }
        throw new Error(`unexpected outbound request to ${url}`)
      })
    })

    afterAll(() => {
      delete process.env.ANTHROPIC_API_KEY
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
      })
    })

    const answers = async (phone: string, text: string, says: string) => {
      asked = []
      sentToMeta = []
      scripted = says
      await metaDelivers(FILES_CHAT, phone, text)
      const { materialSendsSettled } = await import("@/lib/inbox/materials/send")
      await materialSendsSettled()
      return sentToMeta.map((message) => message.text)
    }
    beforeEach(async () => { vi.mocked((await import("@/lib/notifications")).createNotification).mockClear() })
    const called = async () => vi.mocked((await import("@/lib/notifications")).createNotification).mock.calls.length

    it("goes after the words when the customer asks, and is offered when not", async () => {
      const phone = nextPhone()
      expect(await answers(phone, "Salam, 3 otaqlı mənzil var?", "Salam! Bəli, var. Planı göndərirəm.\n[FILE m1]")).toEqual([`Salam! Bəli, var. «${TOUR}» — göndərim?`])
      expect(asked[0].rules).toContain(`m1 «${TOUR}» (ссылка). Когда отправлять: 3 otaqlı mənzil soruşulanda`)
      expect(await answers(phone, "Bəli", "Buyurun.\n[FILE m1]")).toEqual(["Buyurun.", `${TOUR}\n${ADDRESS}`])
      const file: { metadata: Record<string, unknown> } | null = await bypass(() => prisma.channelMessage.findFirst({ where: { organizationId: FILES, direction: "outbound" }, orderBy: { createdAt: "desc" }, select: { metadata: true } }))
      expect(file!.metadata).toMatchObject({ authorType: "ai", autoReply: true, material: { name: TOUR, by: "ai" } })
      expect(file!.metadata.aiAutoReply).toBeUndefined()
      expect(await called()).toBe(0)
    })

    it("a file that is not in the library is not promised, and a person is called", async () => {
      expect(await answers(nextPhone(), "Kataloqu göndərin", "Kataloqu göndərirəm.")).toEqual(["Bu faylı burada göndərə bilmirəm, bunun üçün menecerin köməyi lazımdır."])
      expect(await called()).toBeGreaterThan(0)
    })
  })

  /**
   * Owner 2026-12-22, told that the «ИИ-агент» text marked «все каналы» never reached WhatsApp:
   * «Да, делай». A number with no text of its own answers from the common one, like every other
   * channel; and the release that brings this in changes no number whose AI is answering that day.
   */
  describe("the common «ИИ-агент» text answers on a WhatsApp number that has none of its own", () => {
    const SHARED = "org-shared-text"
    const QUIET = "org-shared-quiet"
    /** A company whose common text was written for ANOTHER company's pages — the case the migration is for. */
    const LENT = "org-lent-text"
    const EMPTY = "org-empty-common"
    type WaNumber = { id: string; phoneNumberId: string }
    const PLAIN: WaNumber = { id: "shared-plain", phoneNumberId: "500000000000001" }
    const OWN: WaNumber = { id: "shared-own", phoneNumberId: "500000000000002" }
    const OFFICE: WaNumber = { id: "quiet-plain", phoneNumberId: "500000000000003" }
    const LIVE: WaNumber = { id: "lent-live", phoneNumberId: "500000000000004" }
    const COMMON_RULES = "Qısa və mehriban yaz."
    const COMMON_TEXT = "- Parkinq yeri: 15 000 AZN"
    const LENT_RULES = "Sən Blok Sənaye şirkətinin rəsmi məsləhətçisisən."
    const LENT_TEXT = "- Blok 60x25x10: 1.55 AZN"
    const SUPPORT_RULES = "You are a support specialist."
    const MIGRATION = path.join(ROOT, "prisma/migrations/20270311090000_whatsapp_numbers_keep_their_words/migration.sql")

    let handedOverTitles: string[] = []
    /** What the assistant was told before the customer context, one entry per question. */
    let asked: string[] = []
    let modelSays = ""
    let sentToMeta: { to: string; text: string }[] = []
    let phoneSequence = 0
    const nextPhone = () => `99455444${String(++phoneSequence).padStart(4, "0")}`

    beforeAll(async () => {
      const notices = await import("@/lib/notifications/crm-notice-text")
      handedOverTitles = notices.titlesInEveryLanguage(notices.botHandedOverNotice({ platform: "whatsapp" }))
      process.env.ANTHROPIC_API_KEY = "stand-in-for-the-common-text-block"
      for (const id of [SHARED, QUIET, LENT, EMPTY]) {
        await bypass(() => prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id } }))
        await bypass(() => prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.test`, name: "Admin", passwordHash: "-", role: "admin", isActive: true } }))
      }
      const channel = (organizationId: string, id: string, settings: Prisma.InputJsonValue, phoneNumberId: string | null = null, channelType = "whatsapp") => ({
        id, organizationId, channelType, configName: `Nömrə ${id}`, isActive: true, phoneNumberId, accessToken: `token-${id}`, settings,
      })
      // «Переписка» numbers, so no ticket takes part; no `replyMode` — on WhatsApp the AI answers.
      const chat = { inboundPurpose: "conversations" }
      await bypass(() => prisma.channelConfig.createMany({ data: [
        channel(SHARED, PLAIN.id, chat, PLAIN.phoneNumberId),
        channel(SHARED, OWN.id, chat, OWN.phoneNumberId),
        channel(QUIET, OFFICE.id, chat, OFFICE.phoneNumberId),
        channel(LENT, LIVE.id, chat, LIVE.phoneNumberId),
        channel(LENT, "lent-off", { replyMode: "agent" }),
        channel(LENT, "lent-training", { replyMode: "learning" }),
        channel(LENT, "lent-own", {}),
        channel(LENT, "lent-instagram", { replyMode: "ai" }, null, "instagram"),
        channel(EMPTY, "empty-live", {}),
      ] }))
      const agent = (data: Partial<Prisma.AiAgentConfigUncheckedCreateInput> & { organizationId: string; agentType: string }) =>
        bypass(() => prisma.aiAgentConfig.create({ data: { configName: "Inbox AI Agent", isActive: true, ...data } }))
      await agent({ organizationId: SHARED, agentType: "inbox", systemPrompt: COMMON_RULES, knowledgeBase: COMMON_TEXT })
      await agent({ organizationId: SHARED, agentType: "support", systemPrompt: SUPPORT_RULES })
      await agent({ organizationId: SHARED, agentType: "inbox_page", channelConfigId: OWN.id, knowledgeBase: "- Parkinq yeri: 18 000 AZN" })
      await agent({ organizationId: QUIET, agentType: "inbox", systemPrompt: "Qiymətləri müştəriyə demə, ofisə dəvət et.", knowledgeBase: COMMON_TEXT })
      await agent({ organizationId: LENT, agentType: "inbox", systemPrompt: LENT_RULES, knowledgeBase: LENT_TEXT, replyLanguage: "az", temperature: 0.3, maxTokens: 700 })
      await agent({ organizationId: LENT, agentType: "support", systemPrompt: SUPPORT_RULES })
      await agent({ organizationId: LENT, agentType: "inbox_page", channelConfigId: "lent-own", systemPrompt: "Öz qaydam." })
      // A common agent that only holds switches: it has no words, so there is nothing to keep a number from.
      await agent({ organizationId: EMPTY, agentType: "inbox", systemPrompt: "  ", autonomousBacklogEnabled: true })

      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        const sent = init?.body ?? (input instanceof Request ? await input.clone().text() : "")
        if (url === "https://api.anthropic.com/v1/messages") {
          const request = JSON.parse(String(sent)) as { system?: unknown }
          const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system ?? "")
          const says = (text: string) => new Response(JSON.stringify({
            id: "msg_stand_in", type: "message", role: "assistant", model: "claude-haiku-5-5",
            content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
          }), { status: 200, headers: { "content-type": "application/json" } })
          if (system.startsWith("Ты — Da Vinci")) {
            asked.push(system.split("\n\n[END OF INSTRUCTIONS")[0])
            return says(modelSays)
          }
          if (system.includes("судья качества")) return says('{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}')
          throw new Error(`unexpected question to the model: ${system.slice(0, 80)}`)
        }
        if (/graph\.facebook\.com\/.+\/messages$/.test(url)) {
          const message = JSON.parse(String(sent)) as { to?: string; text?: { body?: string } }
          if (message.text?.body) sentToMeta.push({ to: String(message.to), text: message.text.body })
          return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.common.${++sequence}` }] }), { status: 200, headers: { "Content-Type": "application/json" } })
        }
        throw new Error(`unexpected outbound request to ${url}`)
      })
    })

    afterAll(() => {
      delete process.env.ANTHROPIC_API_KEY
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
      })
    })

    beforeEach(async () => {
      asked = []
      sentToMeta = []
      modelSays = "Parkinq yeri 15 000 AZN-dir."
      vi.mocked((await import("@/lib/notifications")).createNotification).mockClear()
    })

    const sentTo = (phone: string) => sentToMeta.filter((message) => message.to.replace(/\D/g, "") === phone).map((message) => message.text)
    async function teamCalled(organizationId: string): Promise<boolean> {
      const { createNotification } = await import("@/lib/notifications")
      return vi.mocked(createNotification).mock.calls.some(([notice]) => notice.organizationId === organizationId && handedOverTitles.includes(notice.title))
    }

    it("names the price written there, by the rules written there, and calls nobody", async () => {
      const phone = nextPhone()

      await metaDelivers(PLAIN, phone, "Parkinq yeri neçəyədir?")

      expect(asked).toHaveLength(1)
      expect(asked[0]).toContain(`ДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ:\n${COMMON_RULES}`)
      expect(asked[0]).toContain(COMMON_TEXT)
      // The rules a company wrote stand in place of the support agent's, as with a number's own.
      expect(asked[0]).not.toContain(SUPPORT_RULES)
      expect(sentTo(phone)).toEqual(["Parkinq yeri 15 000 AZN-dir."])
      expect(await teamCalled(SHARED)).toBe(false)
    })

    it("reads the number's own text alone where it has one", async () => {
      const phone = nextPhone()
      modelSays = "Parkinq yeri 18 000 AZN-dir."

      await metaDelivers(OWN, phone, "Parkinq yeri neçəyədir?")

      expect(asked[0]).toContain("18 000 AZN")
      expect(asked[0]).not.toContain(COMMON_TEXT)
      expect(asked[0]).not.toContain(COMMON_RULES)
      expect(sentTo(phone)).toEqual(["Parkinq yeri 18 000 AZN-dir."])
    })

    it("holds a ban on prices written there, whatever the model answers, and calls the team", async () => {
      const phone = nextPhone()

      await metaDelivers(OFFICE, phone, "Parkinq yeri neçəyədir?")

      expect(sentTo(phone).join(" ")).not.toMatch(/15 000/)
      expect(sentTo(phone)).toHaveLength(1)
      expect(await teamCalled(QUIET)).toBe(true)
    })

    describe("the release changes no number whose AI is answering that day (the migration)", () => {
      type Flags = { relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }
      const rowSecurity = () => bypass(() => prisma.$queryRawUnsafe(
        `SELECT relname::text, relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid IN ('channel_configs'::regclass, 'ai_agent_configs'::regclass) ORDER BY 1`,
      )) as Promise<Flags[]>
      const pageAgents = (organizationId: string) => bypass(() => prisma.aiAgentConfig.findMany({
        where: { organizationId, agentType: "inbox_page" }, orderBy: { channelConfigId: "asc" },
        select: { channelConfigId: true, configName: true, isActive: true, systemPrompt: true, knowledgeBase: true, greeting: true, replyLanguage: true, model: true, temperature: true, maxTokens: true, toolsEnabled: true },
      }))

      it("without it the live number would answer from the other company's text", async () => {
        const phone = nextPhone()
        modelSays = "Buyurun."

        await metaDelivers(LIVE, phone, "Salam, bu hansı şirkətdir?")

        expect(asked[0]).toContain(LENT_RULES)
      })

      it("gives that number the words it had, and touches no other", async () => {
        const before = await rowSecurity()
        expect(before.map((row) => [row.relrowsecurity, row.relforcerowsecurity])).toEqual([[true, true], [true, true]])
        const others = { shared: await pageAgents(SHARED), quiet: await pageAgents(QUIET), empty: await pageAgents(EMPTY) }

        // Run twice: a second run finds nothing left to do.
        const migration = readFileSync(MIGRATION, "utf8")
        sql(scratch!.adminDbUrl, migration)
        sql(scratch!.adminDbUrl, migration)

        expect(await rowSecurity()).toEqual(before)
        const lent = await pageAgents(LENT)
        // The live number, and the one that had its own. Not the number people answer, not the one in
        // training, not Instagram: those have never been answered by the common text's reader here.
        expect(lent.map((row: { channelConfigId: string | null }) => row.channelConfigId)).toEqual(["lent-live", "lent-own"])
        expect(lent[0]).toMatchObject({
          configName: `Page: Nömrə ${LIVE.id}`, isActive: true, systemPrompt: SUPPORT_RULES, knowledgeBase: null, greeting: null, replyLanguage: null,
          temperature: 0.3, maxTokens: 700, toolsEnabled: [],
        })
        expect(lent[1].systemPrompt).toBe("Öz qaydam.")
        expect(await pageAgents(EMPTY)).toEqual(others.empty)
        // SHARED and QUIET stand for companies as they are on the day: their live numbers are kept too.
        expect(await pageAgents(SHARED)).toHaveLength(others.shared.length + 1)
        expect(await pageAgents(QUIET)).toHaveLength(others.quiet.length + 1)
      })

      it("…so the customer is answered exactly as the day before", async () => {
        const phone = nextPhone()
        modelSays = "Buyurun."

        await metaDelivers(LIVE, phone, "Здравствуйте, что это за компания?")

        expect(asked[0]).toContain(`ДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ:\n${SUPPORT_RULES}`)
        expect(asked[0]).not.toContain(LENT_RULES)
        expect(asked[0]).not.toContain(LENT_TEXT)
        // …and in the customer's language, not in the one fixed for the other company's pages.
        expect(asked[0]).toMatch(/ЯЗЫК ЭТОГО ОТВЕТА — РУССКИЙ/)
      })

      it("«Вернуть общий текст» puts the common text in its place", async () => {
        const { updatePageAgent } = await import("@/lib/inbox/page-agent-settings")
        await tenant(LENT, () => updatePageAgent({ organizationId: LENT, channelConfigId: LIVE.id, userId: `admin-${LENT}`, update: { agent: null } }))
        const phone = nextPhone()
        modelSays = "Buyurun."

        await metaDelivers(LIVE, phone, "Salam, bu hansı şirkətdir?")

        expect(asked[0]).toContain(LENT_RULES)
        expect(asked[0]).toContain(LENT_TEXT)
      })
    })
  })

  /**
   * A number that is also open in the WhatsApp Business app: the AI is silent there until the company
   * turns on its switch on «AI agent» (owner 2026-12-23: «Да, сделай»), and then it keeps out of a
   * conversation somebody is having from the phone. The real save, the real webhook — the customer's
   * messages and the ones typed on the phone alike; only Claude and Meta are stand-ins.
   */
  describe("a number that is also in the WhatsApp Business app", () => {
    const SHOP = "org-app-number"
    const NEIGHBOUR = "org-app-neighbour"
    type WaNumber = { id: string; phoneNumberId: string }
    const APP: WaNumber = { id: "app-number", phoneNumberId: "600000000000001" }
    const PLAIN: WaNumber = { id: "app-plain", phoneNumberId: "600000000000002" }
    const ANSWER = "Parkinq yeri 15 000 AZN-dir."
    const SECRETS = { embeddedSignup: true, coexistence: true, inboundPurpose: "conversations", registrationPin: "keep-me" }

    let page!: typeof import("@/lib/inbox/page-agent-settings")
    let sentToMeta: { to: string; text: string }[] = []
    let phoneSequence = 0
    const nextPhone = () => `99455555${String(++phoneSequence).padStart(4, "0")}`
    const sentTo = (phone: string) => sentToMeta.filter((message) => message.to.replace(/\D/g, "") === phone).map((message) => message.text)
    const settingsOf = async (id: string) => (await bypass(() => prisma.channelConfig.findUniqueOrThrow({ where: { id }, select: { settings: true } }))).settings
    const turn = (on: boolean, organizationId = SHOP, channelConfigId = APP.id) =>
      tenant(organizationId, () => page.updatePageAgent({ organizationId, channelConfigId, userId: null, update: { besideApp: on } }))
    const shown = async (id: string) => {
      const row = (await tenant(SHOP, () => page.listPageAgents(SHOP))).pages.find((p) => p.channelConfigId === id)
      return { replyHeld: row?.replyHeld, besideApp: row?.besideApp }
    }

    /** What an employee types in the app on the phone: Meta sends it back as an echo. */
    async function typedOnPhone(phone: string, text: string, hoursAgo = 0) {
      const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "waba-1", changes: [{
        field: "smb_message_echoes",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: APP.phoneNumberId, phone_number_id: APP.phoneNumberId },
          contacts: [{ wa_id: phone }],
          message_echoes: [{ from: APP.phoneNumberId, to: phone, id: `wamid.phone.${++sequence}`, timestamp: String(Math.floor(Date.now() / 1000) - hoursAgo * 3600), type: "text", text: { body: text } }],
        },
      }] }] })
      const res = await webhook.POST(new NextRequest("http://localhost/api/v1/webhooks/whatsapp", {
        method: "POST", body,
        headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(body).digest("hex") },
      }))
      expect(res.status).toBe(200)
      const stored = await bypass(() => prisma.channelMessage.count({ where: { organizationId: SHOP, direction: "outbound", to: phone, metadata: { path: ["source"], equals: "business_app" } } }))
      expect(stored).toBeGreaterThan(0)
    }

    beforeAll(async () => {
      page = await import("@/lib/inbox/page-agent-settings")
      process.env.ANTHROPIC_API_KEY = "stand-in-for-the-app-number-block"
      for (const id of [SHOP, NEIGHBOUR]) await bypass(() => prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id } }))
      const number = (n: WaNumber, settings: Prisma.InputJsonValue) => ({
        id: n.id, organizationId: SHOP, channelType: "whatsapp", configName: n.id, isActive: true, phoneNumberId: n.phoneNumberId, accessToken: `token-${n.id}`, settings,
      })
      await bypass(() => prisma.channelConfig.createMany({ data: [number(APP, SECRETS), number(PLAIN, { inboundPurpose: "conversations" })] }))
      await bypass(() => prisma.aiAgentConfig.create({ data: {
        organizationId: SHOP, configName: "Satış", agentType: "inbox_page", channelConfigId: APP.id, isActive: true, knowledgeBase: "- Parkinq yeri: 15 000 AZN",
      } }))
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        const sent = init?.body ?? (input instanceof Request ? await input.clone().text() : "")
        if (url === "https://api.anthropic.com/v1/messages") {
          const system = String((JSON.parse(String(sent)) as { system?: unknown }).system ?? "")
          const text = system.includes("судья качества") ? '{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}' : ANSWER
          return new Response(JSON.stringify({
            id: "msg_stand_in", type: "message", role: "assistant", model: "claude-haiku-5-5",
            content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
          }), { status: 200, headers: { "content-type": "application/json" } })
        }
        if (/graph\.facebook\.com\/.+\/messages$/.test(url)) {
          const message = JSON.parse(String(sent)) as { to?: string; text?: { body?: string } }
          if (message.text?.body) sentToMeta.push({ to: String(message.to), text: message.text.body })
          return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.app.${++sequence}` }] }), { status: 200, headers: { "Content-Type": "application/json" } })
        }
        throw new Error(`unexpected outbound request to ${url}`)
      })
    })

    afterAll(() => {
      delete process.env.ANTHROPIC_API_KEY
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        throw new Error(`unexpected outbound request to ${String(input instanceof Request ? input.url : input)}`)
      })
    })

    beforeEach(() => { sentToMeta = [] })

    it("is silent until the switch is on, answers with it on, and is silent again with it off", async () => {
      const [before, during, after] = [nextPhone(), nextPhone(), nextPhone()]
      expect(await shown(APP.id)).toEqual({ replyHeld: true, besideApp: false })
      await metaDelivers(APP, before, "Parkinq yeri neçəyədir?")
      expect(sentTo(before)).toEqual([])

      expect(await turn(true)).toEqual({ ok: true })
      expect(await shown(APP.id)).toEqual({ replyHeld: false, besideApp: true })
      // One key was written: what the number was connected with is where it was.
      expect(await settingsOf(APP.id)).toEqual({ ...SECRETS, replyHold: "never" })
      await metaDelivers(APP, during, "Parkinq yeri neçəyədir?")
      expect(sentTo(during)).toEqual([ANSWER])
      // The customer who wrote before is answered when they write again, not behind their back.
      expect(sentTo(before)).toEqual([])

      expect(await turn(false)).toEqual({ ok: true })
      expect(await settingsOf(APP.id)).toEqual(SECRETS)
      await metaDelivers(APP, after, "Parkinq yeri neçəyədir?")
      expect(sentTo(after)).toEqual([])
    })

    it("leaves a conversation to the person who writes in it from the phone, for a day, and only that one", async () => {
      const [negotiating, yesterday, stranger] = [nextPhone(), nextPhone(), nextPhone()]
      await turn(true)
      await metaDelivers(APP, negotiating, "Parkinq yeri neçəyədir?")
      expect(sentTo(negotiating)).toEqual([ANSWER])

      await typedOnPhone(negotiating, "Sizin üçün 14 500 AZN edərik, düşünün.")
      await metaDelivers(APP, negotiating, "Razıyam, nə vaxt gəlim?")
      expect(sentTo(negotiating)).toEqual([ANSWER])

      await metaDelivers(APP, stranger, "Parkinq yeri neçəyədir?")
      expect(sentTo(stranger)).toEqual([ANSWER])

      await typedOnPhone(yesterday, "Salam, buyurun.", 25)
      await metaDelivers(APP, yesterday, "Parkinq yeri neçəyədir?")
      expect(sentTo(yesterday)).toEqual([ANSWER])
    })

    it("has nothing to switch on a number that is not in the app, nor for another organization", async () => {
      expect(await shown(PLAIN.id)).toEqual({ replyHeld: false, besideApp: null })
      expect(await turn(true, SHOP, PLAIN.id)).toMatchObject({ ok: false, status: 400 })
      expect(await settingsOf(PLAIN.id)).toEqual({ inboundPurpose: "conversations" })

      await turn(false)
      expect(await turn(true, NEIGHBOUR, APP.id)).toMatchObject({ ok: false, status: 404 })
      expect(await settingsOf(APP.id)).toEqual(SECRETS)
    })
  })
})
