/**
 * A voice write under the tenant policy, on a real Postgres.
 *
 * A voice receipt runs its CRM command inside its own transaction, and the command asks helpers that read with the
 * global client (field permissions, required fields, the related record…). `ai-voice-assistant-postgres.test.ts` runs
 * as the database owner without policies, so it cannot see what those helpers read. Here every table with an
 * `organizationId` is under FORCE ROW LEVEL SECURITY and the app connects as an ordinary role, as in production:
 *   - the company's rules bind a voice write exactly as they bind the screen, and what is read there is what the
 *     screens of the same process read afterwards;
 *   - inside a tenant's transaction the global client answers for that tenant — no rows would be read as «no rules» —
 *     and never for another one, while the transaction's own operations stay in the transaction.
 *
 * Shares the database and the switch of the voice gate: `AI_VOICE_ASSISTANT_TEST_DATABASE_URL`,
 * `AI_VOICE_ASSISTANT_DB_GATE=required` in CI.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import type { Prisma } from "@prisma/client"
import type { Role } from "@/lib/permissions"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.AI_VOICE_ASSISTANT_TEST_DATABASE_URL
if (!adminUrl && process.env.AI_VOICE_ASSISTANT_DB_GATE === "required") {
  throw new Error("AI_VOICE_ASSISTANT_TEST_DATABASE_URL is required by the AI voice assistant database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.AI_VOICE_ASSISTANT_TEST_DATABASE_URL
  if (!admin) return null
  const name = `voice_rls_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "voice-rls-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

const auth = vi.hoisted(() => ({
  orgId: "org-voice-rls",
  userId: "user-voice-rls",
  role: "manager" as Role,
  email: "manager@example.com",
  name: "Manager",
  principalType: "session" as const,
}))
const ORG = auth.orgId
const OTHER = "org-voice-rls-other"

vi.mock("@/lib/api-auth", async (importOriginal) => {
  const { enterTenantContext } = await import("@/lib/rls-context")
  const signedIn = async () => { enterTenantContext(auth.orgId); return { ...auth } }
  return {
    ...await importOriginal<typeof import("@/lib/api-auth")>(),
    requireSessionAuth: vi.fn(signedIn),
    requireAuth: vi.fn(signedIn),
    getSession: vi.fn(signedIn),
    getOrgId: vi.fn(async () => (await signedIn()).orgId),
    getOrgModuleContext: vi.fn(async () => ({
      plan: "enterprise",
      addons: [] as string[],
      modules: { crm: true, sales: true, boards: true, tasks: true, ai: true, core: true } as Record<string, boolean>,
    })),
  }
})
vi.mock("@/lib/ai/voice/gate", () => ({
  checkVoicePilotAccess: vi.fn(async () => ({ ok: true })),
  checkVoiceWriteAccess: vi.fn(async () => ({ ok: true })),
}))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

/** The service database of CI has no pgvector; the two columns that need it are not read here. */
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "voice-rls-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

/** The production policy, on every table that belongs to an organization. */
const POLICIES = `DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables b
    ON b.table_schema = c.table_schema AND b.table_name = c.table_name AND b.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ("organizationId" = current_setting(''app.org_id'', true) OR current_setting(''app.rls_bypass'', true) = ''on'') WITH CHECK ("organizationId" = current_setting(''app.org_id'', true) OR current_setting(''app.rls_bypass'', true) = ''on'')', t);
  END LOOP;
END $$;`

type Receipt = { id: string; revision: number; payloadHash: string }

;(scratch ? describe : describe.skip)("a voice write under the tenant policy", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let fields!: typeof import("@/lib/field-filter")
  let draftRoute!: typeof import("@/app/api/v1/ai/voice/actions/draft/route")
  let confirmRoute!: typeof import("@/app/api/v1/ai/voice/actions/[id]/confirmation/route")
  let commitRoute!: typeof import("@/app/api/v1/ai/voice/actions/[id]/commit/route")
  let session = ""
  let keys = 0
  let createdRole = false
  let createdDb = false

  const post = (url: string, body: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify(body),
  })
  const tenant = <T>(fn: () => Promise<T>) => rls.runWithTenant(ORG, fn)
  const bypass = <T>(fn: () => Promise<T>) => rls.runWithRlsBypass(fn)

  /** One phrase: the receipt on the screen. */
  async function speak(actionType: string, payload: Record<string, unknown>): Promise<Receipt> {
    const response = await draftRoute.POST(post("/api/v1/ai/voice/actions/draft", {
      voiceSessionId: session, actionType, payload, idempotencyKey: `voice-rls.${actionType}.${++keys}`,
    }))
    const draft = await response.json() as { data: Receipt }
    expect(response.status, JSON.stringify(draft)).toBe(201)
    return draft.data
  }

  /** The press on it: what the write answered. */
  async function press({ id, revision: expectedRevision, payloadHash }: Receipt, beforeWrite?: () => Promise<unknown>) {
    const params = { params: Promise.resolve({ id }) }
    const confirmed = await confirmRoute.POST(
      post(`/api/v1/ai/voice/actions/${id}/confirmation`, { expectedRevision, payloadHash, confirmed: true }), params)
    const proof = await confirmed.json() as { data: { confirmationEventId: string; confirmationToken: string } }
    expect(confirmed.status, JSON.stringify(proof)).toBe(201)
    await beforeWrite?.()
    const { confirmationEventId, confirmationToken } = proof.data
    const response = await commitRoute.POST(
      post(`/api/v1/ai/voice/actions/${id}/commit`, { confirmationEventId, confirmationToken, expectedRevision, payloadHash }), params)
    return { status: response.status, body: JSON.stringify(await response.json()) }
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'voice-rls-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `${POLICIES}
      GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    fields = await import("@/lib/field-filter")
    draftRoute = await import("@/app/api/v1/ai/voice/actions/draft/route")
    confirmRoute = await import("@/app/api/v1/ai/voice/actions/[id]/confirmation/route")
    commitRoute = await import("@/app/api/v1/ai/voice/actions/[id]/commit/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise" } })
        await prisma.deal.create({ data: { id: `deal-${id}`, organizationId: id, name: `Deal of ${id}`, stage: "LEAD", valueAmount: 1, currency: "AZN" } })
      }
      await prisma.user.create({
        data: { id: auth.userId, organizationId: ORG, email: auth.email, name: auth.name, role: auth.role, isActive: true, passwordHash: "not-a-login-path" },
      })
    })
  }, 420_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  afterEach(() => { vi.useRealTimers() })

  beforeEach(async () => {
    session = await bypass(async () => (await prisma.voiceSession.create({
      data: {
        organizationId: ORG, userId: auth.userId, status: "active", reservedSeconds: 600,
        expiresAt: new Date(Date.now() + 600_000), elevenlabsConversationId: "gemini:connected:test",
      },
    })).id)
  })

  const forbidPhone = () => tenant(() => prisma.fieldPermission.upsert({
    where: { organizationId_roleId_entityType_fieldName: { organizationId: ORG, roleId: "manager", entityType: "lead", fieldName: "phone" } },
    create: { organizationId: ORG, roleId: "manager", entityType: "lead", fieldName: "phone", access: "hidden" },
    update: {},
  }))
  /** Permissions are remembered for a minute; from here on nothing read before is. */
  const aMinuteLater = () => { vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 }) }

  it("refuses a field forbidden between the confirmation and the write", async () => {
    // Draft and confirmation read the table themselves; the command has to find the prohibition on its own.
    const answer = await press(await speak("create_lead", { contactName: "Aysel", phone: "+994501234567" }), forbidPhone)
    expect(answer.status, answer.body).toBe(403)
    expect(answer.body).toContain("FORBIDDEN_FIELD")
    expect(await tenant(() => prisma.lead.count())).toBe(0)
  })

  it("leaves the role's prohibitions standing for every screen after a voice write", async () => {
    await forbidPhone()
    aMinuteLater()
    const answer = await press(await speak("create_lead", { contactName: "Leyla" }))
    expect(answer.status, answer.body).toBe(200)
    // The memory of permissions is shared with the ordinary routes of this process, reading and writing.
    expect(await tenant(() => fields.requireFieldPermissions(ORG, "manager", "lead"))).toEqual({ phone: "hidden" })
    expect(await tenant(() => fields.getFieldPermissions(ORG, "manager", "lead"))).toEqual({ phone: "hidden" })
  })

  it("finds the record a task is about", async () => {
    const answer = await press(await speak("create_task", { title: "Call back", relatedType: "deal", relatedId: `deal-${ORG}` }))
    expect(answer.status, answer.body).toBe(200)
    expect(await tenant(() => prisma.task.findMany({ select: { title: true, relatedId: true } }))).toEqual([{ title: "Call back", relatedId: `deal-${ORG}` }])
  })

  it("asks for the field the company made required", async () => {
    const receipt = await speak("create_task", { title: "No region" })
    await tenant(() => prisma.customField.create({
      data: { organizationId: ORG, entityType: "task", fieldName: "region", fieldLabel: "Region", fieldType: "text", isRequired: true },
    }))
    const answer = await press(receipt)
    expect(answer.status, answer.body).toBeGreaterThanOrEqual(400)
    expect(await tenant(() => prisma.task.count({ where: { title: "No region" } }))).toBe(0)
  })

  it("never remembers permissions that were read without a tenant", async () => {
    await bypass(() => prisma.fieldPermission.create({
      data: { organizationId: ORG, roleId: "sales", entityType: "deal", fieldName: "valueAmount", access: "hidden" },
    }))
    // Outside any request: the caller names the organization, so the read is made as that organization.
    expect(await rls.rlsStorage.exit(() => fields.getFieldPermissions(ORG, "sales", "deal"))).toEqual({ valueAmount: "hidden" })
    expect(await tenant(() => fields.requireFieldPermissions(ORG, "sales", "deal"))).toEqual({ valueAmount: "hidden" })
  })

  it("answers for the transaction's tenant through the global client, and for no other", async () => {
    const seen = await tenant(() => prisma.$transaction(async () => ({
      one: await prisma.deal.findMany({ select: { id: true } }),
      raw: await prisma.$queryRaw`SELECT "id" FROM "deals"`,
      batch: await prisma.$transaction([prisma.deal.findMany({ select: { id: true } }), prisma.deal.count()]),
      nested: await prisma.$transaction((inner: Prisma.TransactionClient) => inner.deal.findMany({ select: { id: true } })),
    })))
    const own = [{ id: `deal-${ORG}` }]
    expect(seen).toEqual({ one: own, raw: own, batch: [own, 1], nested: own })
  })

  it("keeps the transaction's own operations inside it", async () => {
    await expect(tenant(() => prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.deal.update({ where: { id: `deal-${ORG}` }, data: { name: "Renamed" } })
      await tx.$executeRaw`UPDATE "deals" SET "notes" = 'raw' WHERE "id" = ${`deal-${ORG}`}`
      // Uncommitted: seen by the transaction, not by the global client beside it.
      expect((await tx.deal.findFirstOrThrow({ where: { id: `deal-${ORG}` } })).name).toBe("Renamed")
      expect((await prisma.deal.findFirstOrThrow({ where: { id: `deal-${ORG}` } })).name).toBe(`Deal of ${ORG}`)
      throw new Error("changed my mind")
    }))).rejects.toThrow("changed my mind")
    expect(await tenant(() => prisma.deal.findFirst({ select: { name: true, notes: true } }))).toEqual({ name: `Deal of ${ORG}`, notes: null })
  })
})
