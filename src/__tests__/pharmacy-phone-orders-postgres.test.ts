/**
 * Phone orders on a real Postgres under the application's own role: the list a
 * call saves, what a second save from the same call does, numbering when calls
 * end at the same moment, and the manager's card — with the product's FORCE
 * row-level security policies, so one organization never sees another's.
 *
 * Stood in for: the catalog snapshot (a two-item feed) and the session cookie.
 * Everything else is real — the writer, the routes, the policies and CHECKs.
 *
 * Set PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55511:5432 postgres:16
 *   PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55511/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the
 * deploy, where PHARMACY_PHONE_ORDERS_DB_GATE=required makes a missing URL a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Prisma, type PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL
if (!adminUrl && process.env.PHARMACY_PHONE_ORDERS_DB_GATE === "required") {
  throw new Error("PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL is required by the phone orders database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `phone_orders_${process.pid}`
  const role = `phone_orders_app_${process.pid}`
  const password = `pw${process.pid}x${Date.now()}`
  const adminScratch = new URL(admin)
  adminScratch.pathname = `/${name}`
  const app = new URL(adminScratch)
  app.username = role
  app.password = password
  process.env.DATABASE_URL = app.toString()
  return { name, role, password, adminScratch: adminScratch.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

/** Zeytun's 1C, stood in for at the one door every outbound POST goes through. */
type ErpAnswer = { status: number; json?: unknown } | "no_answer"
const erp = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; body: Record<string, unknown>; authorization: string }>,
  answer: (_url: string, _body: Record<string, unknown>): ErpAnswer => "no_answer",
}))
vi.mock("@/lib/integrations/webhook-url-guard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/integrations/webhook-url-guard")>()
  return { ...actual, postOutboundResource: async (url: string, options: { body: string; headers?: Record<string, string> }) => {
    const body = JSON.parse(options.body) as Record<string, unknown>
    erp.calls.push({ url, body, authorization: options.headers?.Authorization ?? "" })
    const answer = erp.answer(url, body)
    if (answer === "no_answer") throw new Error("outbound_timeout")
    return { ok: answer.status < 300, status: answer.status, url, redirects: 0, bodyBytes: new TextEncoder().encode(JSON.stringify(answer.json ?? {})) }
  } }
})

/**
 * The catalog the voice receipt re-reads before a product goes on a line
 * (phone-order-voice.ts). The screen's picker reads the same snapshot through
 * its own path, which these tests do not reach; this stands in for the snapshot.
 */
vi.mock("@/lib/pharmacy-orders/orders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pharmacy-orders/orders")>()
  return { ...actual, phoneOrderCatalogItem: async (_db: unknown, _orgId: string, _id: string, externalId: string) => {
    const item = CATALOG.find(externalId)
    if (!item) throw new actual.PhoneOrderError("invalid", 400)
    return { externalId: item.externalId, itemCode: item.itemCode, name: item.nameAz ?? item.name, sourceName: item.name,
      price: item.listPrice ? { amount: item.listPrice.amount, per: item.listPrice.per } : null }
  } }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "prisma/migrations/20261103090000_pharmacy_phone_orders/migration.sql"
const COMPANIES_MIGRATION = "prisma/migrations/20261106090000_pharmacy_companies/migration.sql"
const NAMED_MATCHED_MIGRATION = "prisma/migrations/20261126090000_pharmacy_phone_orders_named_matched/migration.sql"
const WAITLIST_MIGRATION = "prisma/migrations/20261127090000_pharmacy_waitlist/migration.sql"
const ZEYTUN = "org-zeytun"
const OTHER = "org-other"
const NOSPA = "11111111-1111-4111-8111-111111111111"
const KETONAL = "22222222-2222-4222-8222-222222222222"
const PHONE = "+994501234567"

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const directory = mkdtempSync(path.join(tmpdir(), "phone-orders-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

/** `db push` builds neither CHECKs nor policies: both come from the migration itself. */
function migrationGuards(): string {
  const migration = readFileSync(path.join(ROOT, MIGRATION), "utf8")
  const checks = [...migration.matchAll(/CONSTRAINT "((pharmacy_phone_order(?:s|_lines))_\w+_check)"\s+CHECK (\([\s\S]*?\))(?:,\n|\n\);)/g)]
  if (checks.length < 9) throw new Error(`phone order CHECKs not found in the migration (${checks.length})`)
  const policies = migration.slice(migration.indexOf(`ALTER TABLE "pharmacy_phone_orders" ENABLE ROW LEVEL SECURITY`))
  if (!policies.includes("FORCE ROW LEVEL SECURITY")) throw new Error("phone order policies not found in the migration")
  return [...checks.map(([, name, table, body]) => `ALTER TABLE "${table}" ADD CONSTRAINT "${name}" CHECK ${body};`), policies].join("\n")
}

const CATALOG = {
  source: "zeytun-feed", scopeKey: "a".repeat(64), version: "b".repeat(64), observedAt: "2026-10-23T15:34:38.270Z",
  find: (externalId: string) => ({
    [NOSPA]: { externalId: NOSPA, itemCode: "00000009322", name: "Но-шпа 2мл 40 мг № 25", nameAz: "No-şpa 2ml 40 mq № 25", listPrice: { amount: "12.5", per: "qutu" } },
    // 1C gives no price for it: found, but nothing to price it with.
    [KETONAL]: { externalId: KETONAL, itemCode: "00000006612", name: "Кетонал 2 мл № 10", nameAz: null, listPrice: null },
  } as Record<string, { externalId: string; itemCode: string; name: string; nameAz: string | null; listPrice: { amount: string; per: string } | null }>)[externalId] ?? null,
}

const json = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method, headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Test)" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

describe.skipIf(!scratch)("phone orders on a real Postgres under row-level security", () => {
  let admin!: PrismaClient
  let app!: typeof import("@/lib/prisma").prisma
  let save!: typeof import("@/lib/voice-agent/pharmacy/phone-orders").savePhoneOrderFromCall
  let list!: typeof import("@/app/api/v1/pharmacy-orders/route").GET
  let card!: typeof import("@/app/api/v1/pharmacy-orders/[id]/route")

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminScratch })
    sql(scratch!.adminScratch, migrationGuards())
    // The shared-number identification widens the CHECK (its own migration).
    sql(scratch!.adminScratch, readFileSync(path.join(ROOT, "prisma/migrations/20261104100000_pharmacy_phone_orders_shared_number/migration.sql"), "utf8"))
    // Pharmacies as companies: the register-key CHECK and the manager's identification, from that migration.
    const companies = readFileSync(path.join(ROOT, COMPANIES_MIGRATION), "utf8")
    const keyCheck = companies.match(/ALTER TABLE "companies" ADD CONSTRAINT "companies_external_key_check"[\s\S]*?;/)
    const identification = companies.slice(companies.indexOf(`ALTER TABLE "pharmacy_phone_orders" DROP CONSTRAINT`))
    if (!keyCheck || !identification.includes("manager_selected")) throw new Error("pharmacy company guards not found in the migration")
    sql(scratch!.adminScratch, `${keyCheck[0]}\n${identification}`)
    // A 1C pharmacy matched to the words said, not the number (named_matched): its own migration.
    sql(scratch!.adminScratch, readFileSync(path.join(ROOT, NAMED_MATCHED_MIGRATION), "utf8"))
    // The waiting list: its CHECKs and its policy, from its own migration.
    const waitlist = readFileSync(path.join(ROOT, WAITLIST_MIGRATION), "utf8")
    const waitlistChecks = [...waitlist.matchAll(/CONSTRAINT "(pharmacy_waitlist_items_\w+_check)" CHECK (\([\s\S]*?\))(?:,\n|\n\);)/g)]
    const waitlistPolicy = waitlist.slice(waitlist.indexOf(`ALTER TABLE "pharmacy_waitlist_items" ENABLE ROW LEVEL SECURITY`))
    if (waitlistChecks.length !== 2 || !waitlistPolicy.includes("FORCE ROW LEVEL SECURITY")) throw new Error("waiting list guards not found in the migration")
    sql(scratch!.adminScratch, [...waitlistChecks.map(([, name, body]) => `ALTER TABLE "pharmacy_waitlist_items" ADD CONSTRAINT "${name}" CHECK ${body};`),
      waitlistPolicy].join("\n"))
    // companies is under the same FORCE policy in production (an older migration).
    sql(scratch!.adminScratch, `ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON "companies"
        USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
        WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminScratch, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    const { PrismaClient: Client } = await import("@prisma/client")
    admin = new Client<Prisma.PrismaClientOptions>({ datasourceUrl: scratch!.adminScratch })
    await admin.organization.createMany({ data: [
      { id: ZEYTUN, name: "Zeytun Pharma", slug: "zeytun", modules: { mtm: true, sales: true }, features: ["mtm", "sales", "pharmacy_phone_orders"] },
      { id: OTHER, name: "Other", slug: "other", modules: { mtm: true, sales: true }, features: ["mtm", "sales"] },
    ] })
    await admin.user.createMany({ data: [
      { id: "user-zeytun", organizationId: ZEYTUN, email: "manager@zeytun.test", name: "Nigar", passwordHash: "-", role: "admin" },
      { id: "user-other", organizationId: OTHER, email: "admin@other.test", name: "Other", passwordHash: "-", role: "admin" },
    ] })
    app = (await import("@/lib/prisma")).prisma
    save = (await import("@/lib/voice-agent/pharmacy/phone-orders")).savePhoneOrderFromCall
    list = (await import("@/app/api/v1/pharmacy-orders/route")).GET
    card = await import("@/app/api/v1/pharmacy-orders/[id]/route")
  }, 300_000)

  afterAll(async () => {
    await app?.$disconnect()
    await admin?.$disconnect()
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)

  beforeEach(async () => {
    await admin.pharmacyWaitlistItem.deleteMany({})
    await admin.pharmacyPhoneOrder.deleteMany({})
    await admin.company.deleteMany({})
    await admin.systemJobCursor.deleteMany({})
    session.current = { user: { id: "user-zeytun", organizationId: ZEYTUN, role: "admin", email: "manager@zeytun.test", name: "Nigar" } }
  })

  const callId = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`
  const saveCall = (n: number, lines: Parameters<typeof save>[1]["lines"]) => save(app as unknown as PrismaClient, {
    organizationId: ZEYTUN, providerCallId: callId(n), callStartedAt: "2026-10-24T06:42:00.000Z",
    callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines,
  })
  const LIST = [
    { externalId: NOSPA, quantity: 10, unit: "qutu", spoken: "noşpa ampula, on qutu" },
    { externalId: KETONAL, quantity: 5, unit: "ədəd", spoken: "ketanol beş ədəd" },
    { quantity: 3, unit: "qutu", spoken: "fluimusil altı yüz, üç qutu" },
  ]
  const params = (id: string) => ({ params: Promise.resolve({ id }) })
  async function patch(id: string, body: Record<string, unknown>) {
    return card.PATCH(json("PATCH", `/api/v1/pharmacy-orders/${id}`, body), params(id))
  }

  it("keeps the caller's words, prices only from 1C's price, and stores the number encrypted", async () => {
    const saved = await saveCall(1, LIST)
    expect(saved).toMatchObject({ status: "saved", number: 1001, created: true, total: "125.00",
      unpriced: ["ketanol beş ədəd"], notFound: ["fluimusil altı yüz, üç qutu"] })
    const row = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(1) }, include: { lines: { orderBy: { position: "asc" } } } })
    expect(row.organizationId).toBe(ZEYTUN)
    expect(row.callerPhone).not.toContain("501234567")
    expect(row.lines.map(line => [line.status, line.productName, line.quantity, line.unit, line.unitPrice?.toFixed(2) ?? null, line.lineTotal?.toFixed(2) ?? null])).toEqual([
      ["resolved", "No-şpa 2ml 40 mq № 25", 10, "qutu", "12.50", "125.00"],
      // No price in 1C: not priced by a guess.
      ["resolved", "Кетонал 2 мл № 10", 5, "ədəd", null, null],
      ["not_found", null, 3, "qutu", null, null],
    ])
    expect(row.lines.every(line => line.organizationId === ZEYTUN)).toBe(true)
  })

  it("replaces the lines on a second save from the same call, and leaves a decided order alone", async () => {
    await saveCall(2, LIST)
    expect(await saveCall(2, LIST)).toMatchObject({ number: 1001, revision: 1, changed: false })
    const corrected = await saveCall(2, [{ ...LIST[0], quantity: 15 }])
    expect(corrected).toMatchObject({ status: "saved", number: 1001, revision: 2, created: false, changed: true, total: "187.50" })
    expect(await admin.pharmacyPhoneOrderLine.count()).toBe(1)
    await admin.pharmacyPhoneOrder.updateMany({ data: { status: "confirmed", confirmedAt: new Date(), confirmedById: "user-zeytun" } })
    expect(await saveCall(2, LIST)).toEqual({ status: "already_reviewed", number: 1001 })
    expect(await admin.pharmacyPhoneOrderLine.count()).toBe(1)
  })

  // Owner, 2026-10-28: «станция досылает заказ, если CRM не ответила».
  it("keeps the call's newest list against a late or repeated send, and never a manager's change after the call", async () => {
    const send = (seq: number, lines: Parameters<typeof save>[1]["lines"], afterCall = false) => save(app as unknown as PrismaClient, {
      organizationId: ZEYTUN, providerCallId: callId(3), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines, seq, afterCall })
    const lines = async () => (await admin.pharmacyPhoneOrderLine.findMany({ orderBy: { position: "asc" } })).map(line => [line.spokenText, line.quantity])
    await send(2, LIST)
    // An older save that arrives later, and the same save again, change nothing.
    expect(await send(1, [LIST[0]])).toMatchObject({ status: "saved", changed: false, total: "125.00", notFound: [LIST[2].spoken] })
    expect(await send(2, LIST)).toMatchObject({ status: "saved", changed: false })
    expect(await lines()).toHaveLength(3)
    // The end of the call already told everyone; the station delivers a longer list after it.
    await admin.pharmacyPhoneOrder.updateMany({ data: { managerNotice: { status: "sent" }, pharmacyReceipt: { status: "sent" } } })
    expect(await send(3, [{ ...LIST[0], quantity: 15 }, LIST[1], LIST[2]], true)).toMatchObject({ status: "saved", changed: true, revision: 2, total: "187.50" })
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(3) }, include: { lines: { orderBy: { position: "asc" } } } })
    expect([order.managerNotice, order.pharmacyReceipt, order.stationSeq, order.stationRevision]).toEqual([null, null, 3, 2])
    // A manager changes it; a later delivery for the same call leaves the change alone.
    expect((await patch(order.id, { action: "set_quantity", revision: 2, lineId: order.lines[0].id, quantity: 4 })).status).toBe(200)
    expect(await send(4, [LIST[0]], true)).toEqual({ status: "already_reviewed", number: order.number })
    expect(await lines()).toEqual([[LIST[0].spoken, 4], [LIST[1].spoken, 5], [LIST[2].spoken, 3]])
    // An order saved only after its call is created as usual.
    const created = await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(5),
      callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG,
      lines: LIST, seq: 1, afterCall: true })
    expect(created).toMatchObject({ status: "saved", created: true, number: order.number + 1 })
  })

  // Owner's queue 2026-11-06, task 1b: the call ended without the final save; its transcript adds what the order lacks.
  it("adds the transcript's missing lines to an unfinished order, leaves its own lines and tells everyone again", async () => {
    const { recoveredOrderLines, TRANSCRIPT_LINE_MARK } = await import("@/lib/voice-agent/pharmacy/zeytun-transcript-recovery")
    await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(6), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: LIST.slice(0, 2), seq: 2 })
    await admin.pharmacyPhoneOrder.updateMany({ where: { providerCallId: callId(6) }, data: { managerNotice: { status: "sent" } } })
    const held = await admin.pharmacyPhoneOrderLine.findMany({ where: { order: { providerCallId: callId(6) } }, orderBy: { position: "asc" } })
    const merged = recoveredOrderLines(held, [{ name: "Noşpa ampula", quantity: 10, unit: "qutu" },
      { name: "Smekta", quantity: 4, unit: "qutu" }], () => null)
    expect(merged).toHaveLength(3)
    const saved = await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(6),
      callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: merged!, afterCall: true })
    expect(saved).toMatchObject({ status: "saved", changed: true, notFound: [`Smekta 4 qutu${TRANSCRIPT_LINE_MARK}`] })
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(6) }, include: { lines: { orderBy: { position: "asc" } } } })
    expect(order.lines.map(line => [line.spokenText, line.quantity, line.externalId, line.status])).toEqual([
      [LIST[0].spoken, 10, NOSPA, "resolved"], [LIST[1].spoken, 5, KETONAL, "resolved"], [`Smekta 4 qutu${TRANSCRIPT_LINE_MARK}`, 4, null, "not_found"]])
    expect([order.managerNotice, order.finishedOnCallAt]).toEqual([null, null])
  })

  // Owner 2026-12-03 (Vahid's call): dictated fast, the finished order missed products the transcript has.
  it("adds the transcript's missing lines to an order the call finished, keeps it finished, and tells everyone again", async () => {
    const { recoveredOrderLines, TRANSCRIPT_LINE_MARK } = await import("@/lib/voice-agent/pharmacy/zeytun-transcript-recovery")
    await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(7), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: LIST.slice(0, 1), seq: 3, final: true })
    await admin.pharmacyPhoneOrder.updateMany({ where: { providerCallId: callId(7) },
      data: { managerNotice: { status: "sent" }, pharmacyReceipt: { status: "sent" } } })
    const before = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(7) }, include: { lines: true } })
    expect(before.finishedOnCallAt).not.toBeNull()
    const merged = recoveredOrderLines(before.lines, [{ name: "Noşpa ampula", quantity: 10, unit: "qutu" },
      { name: "Linkas pastil", quantity: 1, unit: "ədəd" }], () => null)
    const saved = await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(7),
      callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: merged!, afterCall: true })
    expect(saved).toMatchObject({ status: "saved", changed: true, notFound: [`Linkas pastil 1 ədəd${TRANSCRIPT_LINE_MARK}`] })
    const after = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(7) }, include: { lines: { orderBy: { position: "asc" } } } })
    expect(after.lines.map(line => [line.spokenText, line.status])).toEqual([[LIST[0].spoken, "resolved"], [`Linkas pastil 1 ədəd${TRANSCRIPT_LINE_MARK}`, "not_found"]])
    // Still finished on the call; managers and the pharmacy hear the fuller list.
    expect(after.finishedOnCallAt?.getTime()).toBe(before.finishedOnCallAt!.getTime())
    expect([after.managerNotice, after.pharmacyReceipt]).toEqual([null, null])
  })

  // Plan task 17 (owner 2026-12-07): the second reader settles a line's 1C product where the call does;
  // such a line comes priced and resolved, still marked as read from the transcript, and the rest as words.
  it("writes a line the reader settled with its 1C product, and one it did not as words for a manager", async () => {
    const { recoveredOrderLines, TRANSCRIPT_LINE_MARK } = await import("@/lib/voice-agent/pharmacy/zeytun-transcript-recovery")
    await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(8), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: LIST.slice(1, 2), seq: 1, final: true })
    const held = await admin.pharmacyPhoneOrderLine.findMany({ where: { order: { providerCallId: callId(8) } }, orderBy: { position: "asc" } })
    const merged = recoveredOrderLines(held, [
      { name: "Ketonal ampula", quantity: 5, unit: "qutu", externalId: KETONAL },   // the order has it
      { name: "Noşpa ampula", quantity: 3, unit: "qutu", externalId: NOSPA },       // the reader's product
      { name: "Smekta", quantity: 4, unit: "qutu", externalId: null }], () => null)
    const saved = await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(8),
      callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: merged!, afterCall: true })
    expect(saved).toMatchObject({ status: "saved", changed: true, notFound: [`Smekta 4 qutu${TRANSCRIPT_LINE_MARK}`] })
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(8) }, include: { lines: { orderBy: { position: "asc" } } } })
    expect(order.lines.map(line => [line.spokenText, line.quantity, line.externalId, line.status])).toEqual([
      [LIST[1].spoken, 5, KETONAL, "resolved"],
      [`Noşpa ampula 3 qutu${TRANSCRIPT_LINE_MARK}`, 3, NOSPA, "resolved"],
      [`Smekta 4 qutu${TRANSCRIPT_LINE_MARK}`, 4, null, "not_found"]])
    // 1C's price for the reader's product: the line is in the order's total like any other.
    expect(order.lines[1].lineTotal?.toFixed(2)).toBe("37.50")
  })

  // Call bc4985f9 (TS-1017, 2026-12-13): products confirmed and read back, every line saved without its 1C product.
  // The real reading after the call, on the order as the base holds it: prices come with the products, a sold-out
  // product stays the pharmacy's words, and a second reading of the same call changes nothing.
  it("gives the order's lines written as words the products its transcript settles, never in place of a sold-out one", async () => {
    const { createInboundPilotHost } = await import("@/lib/voice-agent/pharmacy/zeytun-inbound-host")
    const { recordCallWaitlist } = await import("@/lib/voice-agent/pharmacy/zeytun-waitlist")
    const db = app as unknown as PrismaClient
    const words = [{ quantity: 10, unit: "qutu", spoken: "No-şpa ampula 10 qutu" }, { quantity: 2, unit: "qutu", spoken: "Ketonal gel 2 qutu" },
      { quantity: 3, unit: "qutu", spoken: "Nurofen 3 qutu" }]
    await save(db, { organizationId: ZEYTUN, providerCallId: callId(62), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "phone_unique", catalog: CATALOG, lines: words, seq: 2, final: true })
    await recordCallWaitlist(db, { organizationId: ZEYTUN, providerCallId: callId(62), catalogScopeKey: CATALOG.scopeKey,
      lines: [{ externalId: "99999999-9999-4999-8999-999999999999", itemCode: "00000000001", productName: "Ketonal gel 2,5%", spokenText: words[1].spoken, quantity: 2, unit: "qutu" }] })
    const items = [NOSPA, KETONAL].map(id => ({ ...CATALOG.find(id)!, manufacturer: null, kind: null,
      priceAsReported: CATALOG.find(id)!.listPrice?.amount ?? null }))
    const announced: string[] = []
    const host = createInboundPilotHost({ configFile: "", snapshotDirectory: "", runtimeOrganizationId: "tenant-line", database: app as never, orders: db,
      announceOrder: async (_orgId, id) => announced.push(id) })
    const line = {
      ...host,
      loadConfig: async () => ({ version: 1, enabled: true, purpose: "zeytun_line", id: "dddddddd-1111-4111-8111-111111111111",
        organizationId: "tenant-line", channelConfigId: "line-test", issuedAt: "2026-10-24T06:00:00.000Z", approvalReference: "owner",
        approvedSource: { organizationId: "inspection-test", scopeKey: CATALOG.scopeKey }, orderOrganizationId: ZEYTUN }),
      loadCall: async () => ({ id: "call-62", organizationId: "tenant-line", channelConfigId: "line-test", providerCallId: callId(62), provider: "asterisk",
        direction: "inbound", callMode: "ai", status: "completed", wasAnswered: true, endedAt: "2026-10-24T06:45:00.000Z",
        startedAt: "2026-10-24T06:42:00.000Z", fromNumber: PHONE, targetPhoneE164: PHONE }),
      loadCatalog: async () => ({ organizationId: "inspection-test", scopeKey: CATALOG.scopeKey, version: CATALOG.version, observedAt: CATALOG.observedAt, source: "live",
        search: (query: { text?: string; externalId?: string }) => {
          const candidates = items.filter(item => query.externalId ? item.externalId === query.externalId
            : /[sş]pa/iu.test(query.text ?? "") ? item.externalId === NOSPA : /ketonal/iu.test(query.text ?? "") ? item.externalId === KETONAL : false)
          return { status: candidates.length ? "candidates_only" : "not_found_in_snapshot", candidateCount: candidates.length, candidates }
        } }) as never,
    }
    const reader = async (request: { contents: unknown }) => JSON.stringify(JSON.stringify(request.contents).includes("Line 1:")
      ? { choices: [{ line: 1, candidate: 1 }, { line: 2, candidate: 1 }, { line: 3, candidate: 0 }] }
      : { lines: [{ name: "No-şpa ampula", quantity: 10, unit: "qutu" }, { name: "Ketonal gel", quantity: 2, unit: "qutu" }, { name: "Nurofen", quantity: 3, unit: "qutu" }] })
    expect(await line.recoverOrderFromTranscript!(callId(62), "Müştəri: No-şpa, Ketonal, Nurofen", reader)).toMatchObject({ status: "saved", added: 0, filled: 1 })
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(62) }, include: { lines: { orderBy: { position: "asc" } } } })
    expect(order.lines.map(row => [row.spokenText, row.quantity, row.externalId, row.status])).toEqual([
      [words[0].spoken, 10, NOSPA, "resolved"], [words[1].spoken, 2, null, "not_found"], [words[2].spoken, 3, null, "not_found"]])
    expect([order.totalAmount.toFixed(2), order.finishedOnCallAt !== null, announced]).toEqual(["125.00", true, [callId(62)]])
    expect(await line.recoverOrderFromTranscript!(callId(62), "Müştəri: No-şpa, Ketonal, Nurofen", reader)).toEqual({ status: "nothing_new" })
  })

  it("numbers eight calls that end at once without a gap or a repeat", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => saveCall(10 + i, [LIST[0]])))
    const numbers = results.map(result => result.number).sort()
    expect(numbers).toEqual([1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008])
  })

  it("never shows one organization's orders to another, and the database refuses a line under another organization", async () => {
    await saveCall(3, LIST)
    const raw = await app.$queryRaw<{ count: bigint }[]>`SELECT count(*)::bigint AS count FROM pharmacy_phone_orders`
    expect(Number(raw[0].count)).toBe(0)
    session.current = { user: { id: "user-other", organizationId: OTHER, role: "admin", email: "admin@other.test", name: "Other" } }
    // The other organization has no phone orders feature: the list is not there at all.
    expect((await list(json("GET", "/api/v1/pharmacy-orders"))).status).toBe(404)
    await admin.organization.update({ where: { id: OTHER }, data: { features: ["mtm", "sales", "pharmacy_phone_orders"] } })
    const listed = await (await list(json("GET", "/api/v1/pharmacy-orders"))).json()
    expect(listed.data).toEqual([])
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(3) } })
    expect((await card.GET(json("GET", `/api/v1/pharmacy-orders/${order.id}`), params(order.id))).status).toBe(404)
    expect((await patch(order.id, { action: "confirm", revision: 1 })).status).toBe(404)
    const { runWithTenant } = await import("@/lib/rls-context")
    await expect(runWithTenant(OTHER, () => app.pharmacyPhoneOrderLine.create({ data: {
      organizationId: ZEYTUN, orderId: order.id, position: 9, status: "not_found", spokenText: "x", quantity: 1, unit: "qutu",
    } }))).rejects.toThrow()
  })

  // Owner 2026-12-03: «добавить поиски … если надо будет что то найти, также сортировки».
  it("finds an order by its number, its pharmacy or a product, and sorts the list on the server", async () => {
    await saveCall(20, [LIST[0]])
    await saveCall(21, [LIST[1], LIST[2]])
    await saveCall(22, LIST)
    const orders = await admin.pharmacyPhoneOrder.findMany({ orderBy: { number: "asc" } })
    expect(orders.map(order => order.number)).toEqual([1001, 1002, 1003])
    await admin.pharmacyPhoneOrder.update({ where: { id: orders[0].id }, data: { pharmacyName: "28 May Metro", callStartedAt: new Date("2026-11-28T08:00:00Z") } })
    await admin.pharmacyPhoneOrder.update({ where: { id: orders[1].id }, data: { pharmacyName: "92 Yasamal", callStartedAt: new Date("2026-12-01T05:44:00Z") } })
    await admin.pharmacyPhoneOrder.update({ where: { id: orders[2].id }, data: { pharmacyName: "Mərkəzi aptek", callStartedAt: new Date("2026-11-30T10:00:00Z") } })
    const labels = async (query: string) => {
      const body = await (await list(json("GET", `/api/v1/pharmacy-orders${query}`))).json()
      expect(body.more).toBe(false)
      return (body.data as Array<{ label: string }>).map(row => row.label)
    }
    // Newest call first, as before.
    expect(await labels("")).toEqual(["TS-1002", "TS-1003", "TS-1001"])
    // The number, with or without «TS-» and leading zeros.
    for (const q of ["TS-1003", "ts1003", "1003", "ts-01003"]) expect(await labels(`?q=${encodeURIComponent(q)}`)).toEqual(["TS-1003"])
    // A part of the pharmacy's name, any case, Azerbaijani letters as written.
    expect(await labels(`?q=${encodeURIComponent("yasamal")}`)).toEqual(["TS-1002"])
    expect(await labels(`?q=${encodeURIComponent("MƏRKƏZ")}`)).toEqual(["TS-1003"])
    // A product: by its 1C name in Cyrillic, its catalog name, or the caller's words.
    expect(await labels(`?q=${encodeURIComponent("но-шпа")}`)).toEqual(["TS-1003", "TS-1001"])
    expect(await labels(`?q=${encodeURIComponent("fluimusil")}`)).toEqual(["TS-1002", "TS-1003"])
    // Search and filters together; nothing found is an empty list, not an error.
    expect(await labels(`?q=${encodeURIComponent("но-шпа")}&status=confirmed`)).toEqual([])
    expect(await labels(`?q=${encodeURIComponent("Zəfər")}`)).toEqual([])
    // Sorting: pharmacy A→Z, lines and sum biggest first, number lowest first, date oldest first.
    expect(await labels("?sort=pharmacy&dir=asc")).toEqual(["TS-1001", "TS-1002", "TS-1003"])
    expect(await labels("?sort=lines&dir=desc")).toEqual(["TS-1003", "TS-1002", "TS-1001"])
    expect(await labels("?sort=number&dir=asc")).toEqual(["TS-1001", "TS-1002", "TS-1003"])
    expect(await labels("?sort=date&dir=asc")).toEqual(["TS-1001", "TS-1003", "TS-1002"])
    const byTotal = await (await list(json("GET", "/api/v1/pharmacy-orders?sort=total&dir=desc"))).json()
    const totals = (byTotal.data as Array<{ total: string }>).map(row => Number(row.total))
    expect(totals).toEqual([...totals].sort((a, b) => b - a))
    // An unknown sort is the default order, not an error.
    expect(await labels("?sort=callerPhone&dir=sideways")).toEqual(["TS-1002", "TS-1003", "TS-1001"])
  })

  it("lets the manager fix a line, refuses a stale card, and confirms only a fully resolved order", async () => {
    await saveCall(4, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(4) }, include: { lines: { orderBy: { position: "asc" } } } })
    const opened = await (await card.GET(json("GET", `/api/v1/pharmacy-orders/${order.id}`), params(order.id))).json()
    expect(opened.data).toMatchObject({ label: "TS-1001", status: "pending_review", callerPhone: PHONE, total: "125.00" })
    // Unresolved lines block the confirmation.
    expect((await patch(order.id, { action: "confirm", revision: 1 })).status).toBe(400)
    const quantity = await (await patch(order.id, { action: "set_quantity", revision: 1, lineId: order.lines[0].id, quantity: 4 })).json()
    expect(quantity.data).toMatchObject({ revision: 2, total: "50.00" })
    // A card still on revision 1 does not overwrite that change.
    expect((await patch(order.id, { action: "set_quantity", revision: 1, lineId: order.lines[0].id, quantity: 9 })).status).toBe(409)
    expect((await patch(order.id, { action: "remove_line", revision: 2, lineId: order.lines[2].id })).status).toBe(200)
    const confirmed = await (await patch(order.id, { action: "confirm", revision: 3 })).json()
    expect(confirmed.data).toMatchObject({ status: "confirmed", confirmedBy: "Nigar", total: "50.00" })
    expect((await patch(order.id, { action: "remove_line", revision: 4, lineId: order.lines[1].id })).status).toBe(409)
  })

  // Owner, 2026-11-03 («товаров 9к»): the line learns names from what the managers let through.
  it("reads the caller's words and the final product of confirmed orders only, under the organization's RLS", async () => {
    const { confirmedPhoneOrderLines } = await import("@/lib/voice-agent/pharmacy/phone-orders")
    const read = (organizationId: string, since = new Date("2026-01-01T00:00:00Z")) =>
      confirmedPhoneOrderLines(app as unknown as PrismaClient, { organizationId, catalogScopeKey: CATALOG.scopeKey, since, limit: 100 })
    await saveCall(20, LIST)
    await saveCall(21, LIST)
    const [confirmed, pending] = await Promise.all([callId(20), callId(21)].map(providerCallId =>
      admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId }, include: { lines: { orderBy: { position: "asc" } } } })))
    // The manager took "ketanol beş ədəd" for No-şpa, then confirmed.
    await admin.pharmacyPhoneOrderLine.update({ where: { id: confirmed.lines[1].id }, data: { externalId: NOSPA } })
    await admin.pharmacyPhoneOrder.update({ where: { id: confirmed.id }, data: { status: "confirmed", confirmedAt: new Date("2026-11-03T12:00:00Z") } })
    expect(pending.status).toBe("pending_review")
    // Unresolved lines and the order still waiting for a manager teach nothing.
    expect((await read(ZEYTUN)).sort((a, b) => a.spoken.localeCompare(b.spoken))).toEqual([
      { spoken: "ketanol beş ədəd", externalId: NOSPA },
      { spoken: "noşpa ampula, on qutu", externalId: NOSPA },
    ])
    // Older than asked, another catalog, another organization: nothing.
    expect(await read(ZEYTUN, new Date("2026-11-04T00:00:00Z"))).toEqual([])
    expect(await confirmedPhoneOrderLines(app as unknown as PrismaClient,
      { organizationId: ZEYTUN, catalogScopeKey: "c".repeat(64), since: new Date(0), limit: 100 })).toEqual([])
    expect(await read(OTHER)).toEqual([])
    // Hints: every resolved line the line wrote, confirmed or not (owner's call 2026-11-03).
    const { orderedPhoneOrderProducts } = await import("@/lib/voice-agent/pharmacy/phone-orders")
    const ordered = await orderedPhoneOrderProducts(app as unknown as PrismaClient,
      { organizationId: ZEYTUN, catalogScopeKey: CATALOG.scopeKey, since: new Date("2026-01-01T00:00:00Z"), limit: 100 })
    expect([...ordered].sort()).toEqual([KETONAL, NOSPA, NOSPA, NOSPA].sort())
    expect(await orderedPhoneOrderProducts(app as unknown as PrismaClient,
      { organizationId: OTHER, catalogScopeKey: CATALOG.scopeKey, since: new Date(0), limit: 100 })).toEqual([])
  })

  it("keeps the 1C pharmacy a number named, and refuses an identification it does not know", async () => {
    const saved = await save(app as unknown as PrismaClient, {
      organizationId: ZEYTUN, providerCallId: callId(6), callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE,
      identification: "phone_shared", pharmacyName: "Nur Aptek", pharmacyGuid: "55555555-6666-4777-8888-999999999999",
      pharmacyAddress: "Bakı, Yasamal", catalog: CATALOG, lines: [LIST[0]],
    })
    expect(saved.status).toBe("saved")
    const row = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(6) } })
    expect(row).toMatchObject({ pharmacyIdentification: "phone_shared", pharmacyName: "Nur Aptek",
      pharmacyGuid: "55555555-6666-4777-8888-999999999999", pharmacyAddress: "Bakı, Yasamal" })
    await expect(admin.pharmacyPhoneOrder.update({ where: { id: row.id }, data: { pharmacyIdentification: "guessed" } })).rejects.toThrow()
  })

  // 2026-12-13: the pilot pharmacy had no 1C sales file on prod. The night job looked for the line's callers among
  // the 1C source organisation's orders; every order is the order organisation's, and row security answers nothing
  // to anyone else. Here the job runs against the real table under the real policies; 1C is stood in for.
  it("the 1C sales job finds the line's callers among the order organisation's orders, and only there", async () => {
    const { refreshZeytunSalesHistory, nextNightStart, SalesHistoryStore, ZEYTUN_SALES_CONNECTION_FILE } = await import("@/lib/voice-agent/pharmacy/zeytun-sales-history")
    const CALLER = "55555555-6666-4777-8888-999999999999"
    expect((await save(app as unknown as PrismaClient, {
      organizationId: ZEYTUN, providerCallId: callId(61), callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE,
      identification: "phone_unique", pharmacyName: "Nur Aptek", pharmacyGuid: CALLER, catalog: CATALOG, lines: [LIST[0]],
    })).status).toBe("saved")
    const SOURCE = "zeytun-1c-source"
    const directory = mkdtempSync(path.join(tmpdir(), "zeytun-sales-"))
    try {
      const grantFile = path.join(directory, "inbound-grant.json")
      const grant = (orders: string) => writeFileSync(grantFile, JSON.stringify({ orderOrganizationId: orders, approvedSource: { organizationId: SOURCE, scopeKey: "a".repeat(64) } }), { mode: 0o600 })
      writeFileSync(path.join(directory, ZEYTUN_SALES_CONNECTION_FILE), JSON.stringify({
        organizationId: SOURCE, endpoint: "https://1c.zeytun.test/ws/Get_Sales.1cws", username: "crm", password: "sales-pw" }), { mode: 0o600 })
      const asked: string[] = []
      // 1C lists no sale for whoever is asked about: the question itself is what this checks.
      const download = (async (_url: string, options: { body?: unknown }) => {
        asked.push(/<g:GuidClient>([^<]*)</.exec(String(options.body))![1])
        const empty = '<ValueTable xmlns="http://v8.1c.ru/8.1/data/core"><column><Name>Регистратор</Name></column><column><Name>Период</Name></column></ValueTable>'
        return { ok: true, status: 200, bodyBytes: Buffer.from('<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><m:SalesResponse xmlns:m="GetSales"><m:return>'
          + empty.replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</m:return></m:SalesResponse></soap:Body></soap:Envelope>") }
      }) as unknown as NonNullable<Parameters<typeof refreshZeytunSalesHistory>[0]["download"]>
      // The coming Saturday, 23:00 in Baku: the only night the job may ask 1C, and within the callers' 90 days.
      const night = nextNightStart(Date.now()) + 3_600_000
      const run = (at: number) => refreshZeytunSalesHistory({ db: app as unknown as PrismaClient, env: { grantFile, cacheDir: directory },
        now: () => at, sleep: async () => {}, download })

      // The grant keeps its orders in another organisation: Zeytun's callers are not its callers.
      grant(OTHER)
      expect(await run(night)).toMatchObject({ outcome: "done", pharmacies: 0, due: 0 })
      expect(asked).toEqual([])

      grant(ZEYTUN)
      expect(await run(night + 60_000)).toMatchObject({ outcome: "done", pharmacies: 1, failures: 0 })
      expect(asked).toEqual([CALLER])
      // Its history is on disk under the 1C source's organisation, where the line reads it.
      expect(await new SalesHistoryStore(directory, SOURCE).load(CALLER)).toEqual(new Map())
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it("records a rejection with its reason", async () => {
    await saveCall(5, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(5) } })
    const rejected = await (await patch(order.id, { action: "reject", revision: 1, reason: "Dublikat" })).json()
    expect(rejected.data).toMatchObject({ status: "rejected", rejectedBy: "Nigar", rejectReason: "Dublikat" })
    // The status CHECKs hold the pair together in the database too.
    await expect(admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { rejectedAt: null } })).rejects.toThrow()
  })

  /* ─── Pharmacies from 1C as companies ─────────────────────────────── */

  const GUID = (n: number) => `${String(n).padStart(8, "0")}-aaaa-4bbb-8ccc-dddddddddddd`
  const pharmacyRows = (count: number, rename: Record<number, string> = {}) => Array.from({ length: count }, (_, i) => ({
    guid: GUID(i + 1), name: rename[i + 1] ?? `Aptek ${i + 1}`, address: `Küçə ${i + 1}`, city: "Bakı",
    // The first two share the caller's number, as 107 numbers do in Zeytun's list.
    phone: i < 2 ? PHONE : `+99450222${String(i).padStart(4, "0")}`,
  }))
  const T1 = new Date("2026-10-26T06:22:08.000Z")
  const T2 = new Date("2026-10-26T07:22:08.000Z")
  const T3 = new Date("2026-10-26T08:22:08.000Z")
  const T4 = new Date("2026-10-26T09:22:08.000Z")
  async function sync(rows: ReturnType<typeof pharmacyRows>, at: Date) {
    const { syncPharmacyCompanies } = await import("@/lib/pharmacy-orders/pharmacy-companies")
    return syncPharmacyCompanies(app as unknown as PrismaClient, ZEYTUN, rows, at)
  }
  const companyId = async (guid: string) => (await admin.company.findFirstOrThrow({ where: { externalId: guid } })).id

  it("loads 1C's pharmacies as companies, changes only what 1C owns, and keeps a closed one", async () => {
    expect(await sync(pharmacyRows(30), T1)).toMatchObject({ created: 30, updated: 0, removed: 0 })
    const first = await admin.company.findFirstOrThrow({ where: { externalId: GUID(1) } })
    expect(first).toMatchObject({ organizationId: ZEYTUN, name: "Aptek 1", address: "Küçə 1", city: "Bakı", phone: PHONE,
      status: "active", externalSource: "zeytun_1c", externalSyncedAt: T1, externalRemovedAt: null })
    // What the CRM keeps on top of 1C.
    await admin.company.update({ where: { id: first.id }, data: { description: "Sifarişi Aynur qəbul edir", category: "partner", managerId: "user-zeytun" } })
    // The same list again changes nothing.
    expect(await sync(pharmacyRows(30), T1)).toEqual({ created: 0, updated: 0, removed: 0, returned: 0, removalsHeld: 0, linkedOrders: 0 })
    // 1C renamed one pharmacy and closed another.
    expect(await sync(pharmacyRows(29, { 1: "Aptek Bir" }), T2)).toMatchObject({ created: 0, updated: 1, removed: 1 })
    expect(await admin.company.findFirstOrThrow({ where: { id: first.id } })).toMatchObject({ name: "Aptek Bir", externalSyncedAt: T2,
      description: "Sifarişi Aynur qəbul edir", category: "partner", managerId: "user-zeytun" })
    expect(await admin.company.findFirstOrThrow({ where: { externalId: GUID(30) } })).toMatchObject({ status: "inactive", externalRemovedAt: T2 })
    expect(await admin.company.count()).toBe(30)
    // It reopened.
    expect(await sync(pharmacyRows(30, { 1: "Aptek Bir" }), T3)).toMatchObject({ returned: 1, removed: 0 })
    expect(await admin.company.findFirstOrThrow({ where: { externalId: GUID(30) } })).toMatchObject({ status: "active", externalRemovedAt: null })
    // A list that suddenly lacks more than twenty pharmacies (and a fifth) is not believed.
    expect(await sync(pharmacyRows(9, { 1: "Aptek Bir" }), T4)).toMatchObject({ removed: 0, removalsHeld: 21 })
    expect(await admin.company.count({ where: { externalRemovedAt: { not: null } } })).toBe(0)
    // Another organization sees none of them; a read without any context is stopped before the database.
    const { runWithTenant } = await import("@/lib/rls-context")
    expect(await runWithTenant(OTHER, () => app.company.count())).toBe(0)
    await expect(app.company.count()).rejects.toThrow("RLS-GUARD")
    // Half a register key is refused by the database.
    await expect(admin.company.create({ data: { organizationId: ZEYTUN, name: "x", externalSource: "zeytun_1c" } })).rejects.toThrow()
  })

  it("links a call's order to its pharmacy, and an order taken before the list was loaded", async () => {
    const shared = { organizationId: ZEYTUN, callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE,
      identification: "phone_unique" as const, pharmacyName: "Aptek 3", pharmacyGuid: GUID(3), catalog: CATALOG, lines: [LIST[0]] }
    await save(app as unknown as PrismaClient, { ...shared, providerCallId: callId(20) })
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(20) } })).companyId).toBeNull()
    expect(await sync(pharmacyRows(30), T1)).toMatchObject({ created: 30, linkedOrders: 1 })
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(20) } })).companyId).toBe(await companyId(GUID(3)))
    await save(app as unknown as PrismaClient, { ...shared, providerCallId: callId(21) })
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(21) } })).companyId).toBe(await companyId(GUID(3)))
  })

  // Owner, 2026-11-04: «как обычно» — the line offers the pharmacy's last confirmed order again.
  it("reads the last confirmed order of the call's own pharmacy only, by the day it was ordered", async () => {
    const { lastPharmacyOrder, historyCandidates } = await import("@/lib/voice-agent/pharmacy/zeytun-pharmacy-history")
    const [ZAFAR, NUR, NEW] = [GUID(71), GUID(72), GUID(73)]
    await admin.company.createMany({ data: [
      { organizationId: ZEYTUN, name: "Zəfər Aptek", externalSource: "zeytun_1c", externalId: ZAFAR },
      { organizationId: ZEYTUN, name: "Nur Aptek", externalSource: "zeytun_1c", externalId: NUR },
      { organizationId: ZEYTUN, name: "Yeni Aptek", externalSource: "zeytun_1c", externalId: NEW },
      // The same 1C GUID in another organization is another company.
      { organizationId: OTHER, name: "Zəfər Aptek", externalSource: "zeytun_1c", externalId: ZAFAR },
    ] })
    const order = async (n: number, at: string, pharmacyGuid: string | null, status: "confirmed" | "rejected" | "pending_review",
      lines: Parameters<typeof save>[1]["lines"] = [LIST[0], LIST[1]], organizationId = ZEYTUN, confirmedAt = at) => {
      await save(app as unknown as PrismaClient, { organizationId, providerCallId: callId(n), callStartedAt: at, callerPhoneE164: PHONE,
        catalog: CATALOG, lines, ...(pharmacyGuid ? { identification: "phone_unique" as const, pharmacyName: "Aptek", pharmacyGuid }
          : { identification: "named_on_call" as const, pharmacyName: "Başqa aptek" }) })
      if (status !== "pending_review") {
        await admin.pharmacyPhoneOrder.updateMany({ where: { organizationId, providerCallId: callId(n) },
          data: status === "confirmed" ? { status, confirmedAt: new Date(confirmedAt) } : { status, rejectedAt: new Date(at) } })
      }
      return (await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { organizationId, providerCallId: callId(n) } })).number
    }
    // Ordered 20 October, confirmed only on 30 October: the 28 October order is still the later one.
    await order(70, "2026-10-20T07:00:00.000Z", ZAFAR, "confirmed", [LIST[0]], ZEYTUN, "2026-10-30T09:00:00.000Z")
    const last = await order(71, "2026-10-28T07:00:00.000Z", ZAFAR, "confirmed", [{ ...LIST[0], quantity: 15 }, LIST[1], LIST[2]])
    // Newer, but nobody confirmed it — or a manager rejected it.
    await order(72, "2026-11-01T07:00:00.000Z", ZAFAR, "pending_review")
    await order(73, "2026-11-02T07:00:00.000Z", ZAFAR, "rejected")
    // Another pharmacy of the same organization, and the same pharmacy's GUID in another organization, newest of all.
    const nur = await order(74, "2026-11-03T07:00:00.000Z", NUR, "confirmed",
      Array.from({ length: 12 }, (_, i) => ({ ...LIST[0], quantity: i + 1 })))
    const other = await order(75, "2026-11-04T07:00:00.000Z", ZAFAR, "confirmed", [LIST[1]], OTHER)
    const read = (providerCallId: string, numberPharmacyGuid: string | null, organizationId = ZEYTUN) =>
      lastPharmacyOrder(app as unknown as PrismaClient, { organizationId, providerCallId, numberPharmacyGuid })

    // Before the first save: the pharmacy the caller's number alone belongs to.
    const zafar = await read(callId(79), ZAFAR)
    expect(zafar).toEqual({ status: "found", number: last, orderedAt: "2026-10-28", lineCount: 3, lines: [
      { externalId: NOSPA, name: "No-şpa 2ml 40 mq № 25", quantity: 15, unit: "qutu" },
      { externalId: KETONAL, name: "Кетонал 2 мл № 10", quantity: 5, unit: "ədəd" },
    ] })
    // Once the call has an order, its pharmacy decides, not the number.
    await order(76, "2026-11-04T08:00:00.000Z", NUR, "pending_review")
    expect(await read(callId(76), ZAFAR)).toMatchObject({ status: "found", number: nur, lineCount: 12 })
    expect(((await read(callId(76), ZAFAR)) as { lines: unknown[] }).lines).toHaveLength(10)
    // The caller named another pharmacy than the number's: there is none to read.
    await order(77, "2026-11-04T08:00:00.000Z", null, "pending_review")
    expect(await read(callId(77), ZAFAR)).toEqual({ status: "pharmacy_unknown" })
    expect(await read(callId(78), null)).toEqual({ status: "pharmacy_unknown" })
    // A pharmacy without a confirmed order.
    expect(await read(callId(78), NEW)).toEqual({ status: "none" })
    // The other organization reads its own order of that GUID, never Zeytun's.
    expect(await read(callId(79), ZAFAR, OTHER)).toMatchObject({ status: "found", number: other, lineCount: 1,
      lines: [{ externalId: KETONAL, quantity: 5, unit: "ədəd" }] })
    // Today's catalog no longer has Ketonal: offered as unavailable, so the agent proposes a substitute.
    const today = (id: string) => id === NOSPA ? { externalId: NOSPA, name: "Но-шпа", listPrice: { amount: "13", per: "qutu" } } : null
    expect(historyCandidates((zafar as { lines: Parameters<typeof historyCandidates>[0] }).lines, today)).toEqual([
      { externalId: NOSPA, name: "Но-шпа", listPrice: { amount: "13", per: "qutu" }, ordered: { quantity: 15, unit: "qutu" } },
      { externalId: KETONAL, name: "Кетонал 2 мл № 10", ordered: { quantity: 5, unit: "ədəd" }, unavailable: true },
    ])
  })

  // Owner, 2026-11-04: «слух по истории аптеки» — what the calling pharmacy orders, for its call only.
  it("reads the calling pharmacy's confirmed products, never another's, nor one matched only to the words said", async () => {
    const { callPharmacy } = await import("@/lib/voice-agent/pharmacy/zeytun-pharmacy-history")
    const { confirmedOrdersSource } = await import("@/lib/voice-agent/pharmacy/zeytun-pharmacy-assortment")
    const [YASAMAL, NEAR] = [GUID(81), GUID(82)]
    await admin.company.createMany({ data: [
      { organizationId: ZEYTUN, name: "92 Yasamal", externalSource: "zeytun_1c", externalId: YASAMAL },
      { organizationId: ZEYTUN, name: "93 Yasamal", externalSource: "zeytun_1c", externalId: NEAR },
      { organizationId: OTHER, name: "92 Yasamal", externalSource: "zeytun_1c", externalId: YASAMAL },
    ] })
    const order = async (n: number, pharmacyGuid: string, identification: "phone_unique" | "named_matched", lines: Parameters<typeof save>[1]["lines"],
      status: "confirmed" | "pending_review" = "confirmed", organizationId = ZEYTUN) => {
      await save(app as unknown as PrismaClient, { organizationId, providerCallId: callId(n), callStartedAt: "2026-10-28T07:00:00.000Z",
        callerPhoneE164: PHONE, catalog: CATALOG, lines, identification, pharmacyName: "Aptek", pharmacyGuid })
      if (status === "confirmed") await admin.pharmacyPhoneOrder.updateMany({ where: { organizationId, providerCallId: callId(n) },
        data: { status, confirmedAt: new Date("2026-10-30T09:00:00.000Z") } })
    }
    // Ketonal twice, No-şpa once: the most ordered first. Unconfirmed, another pharmacy's, another organization's: not counted.
    await order(80, YASAMAL, "phone_unique", [LIST[1], LIST[0]])
    await order(81, YASAMAL, "phone_unique", [LIST[1], LIST[2]])
    await order(82, YASAMAL, "phone_unique", [LIST[0]], "pending_review")
    await order(83, NEAR, "phone_unique", [LIST[0], LIST[0]])
    await order(84, YASAMAL, "phone_unique", [LIST[0]], "confirmed", OTHER)
    const source = confirmedOrdersSource(app as unknown as PrismaClient, () => Date.parse("2026-11-04T12:00:00.000Z"))
    const products = async (providerCallId: string, numberPharmacyGuid: string | null, organizationId = ZEYTUN) => {
      const { pharmacy } = await callPharmacy(app as unknown as PrismaClient, { organizationId, providerCallId, numberPharmacyGuid })
      return pharmacy ? source.products({ organizationId, catalogScopeKey: CATALOG.scopeKey, pharmacy }) : null
    }
    // Before the first save: the number's pharmacy.
    expect(await products(callId(89), YASAMAL)).toEqual([KETONAL, NOSPA])
    expect(await products(callId(89), null)).toBeNull()
    expect(await products(callId(89), YASAMAL, OTHER)).toEqual([NOSPA])
    // The call's order named 93 Yasamal by the words alone: no pharmacy, no list — and no `history:` either.
    await order(85, NEAR, "named_matched", [LIST[1]], "pending_review")
    expect(await products(callId(85), YASAMAL)).toBeNull()
    const { lastPharmacyOrder } = await import("@/lib/voice-agent/pharmacy/zeytun-pharmacy-history")
    expect(await lastPharmacyOrder(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(85), numberPharmacyGuid: YASAMAL }))
      .toEqual({ status: "pharmacy_unknown" })
    // It is still the 1C pharmacy on the order, for the manager to check and send to 1C.
    expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(85) } })).toMatchObject({
      pharmacyIdentification: "named_matched", pharmacyGuid: NEAR, companyId: (await admin.company.findFirstOrThrow({
        where: { organizationId: ZEYTUN, externalId: NEAR } })).id })
  })

  // Owner's queue task 10 (2026-11-07): the line calls the pharmacy back once the product it waited for is in stock.
  it("calls one pharmacy back about what arrived, only when switched on and inside voice hours, never twice", async () => {
    const waitlist = await import("@/lib/voice-agent/pharmacy/zeytun-waitlist")
    const { placeWaitlistCallback, CALLBACK_MARKER } = await import("@/lib/voice-agent/pharmacy/zeytun-waitlist-callback")
    const db = app as unknown as PrismaClient
    const [YASAMAL, SOLD] = [GUID(95), "44444444-4444-4444-8444-444444444444"]
    const channel = await admin.channelConfig.create({ data: { organizationId: ZEYTUN, channelType: "voip", configName: "Zeytun line",
      phoneNumber: "+994120000000", isActive: true, settings: { provider: "asterisk" } } })
    const grant = { id: "grant-line", organizationId: ZEYTUN, channelConfigId: channel.id, orderOrganizationId: ZEYTUN }
    const dials: { toNumber: string; correlationId: string }[] = []
    const dial = async (input: { toNumber: string; correlationId: string }) => { dials.push(input); return { success: true } }
    const now = new Date("2026-11-03T08:00:00.000Z") // Tuesday 12:00 in Baku
    await save(db, { organizationId: ZEYTUN, providerCallId: callId(95), callStartedAt: "2026-11-01T07:00:00.000Z", callerPhoneE164: PHONE,
      catalog: CATALOG, lines: [{ quantity: 5, unit: "qutu", spoken: "Adefa beş qutu" }], identification: "phone_unique",
      pharmacyName: "92 Yasamal", pharmacyGuid: YASAMAL })
    await waitlist.recordCallWaitlist(db, { organizationId: ZEYTUN, providerCallId: callId(95), catalogScopeKey: CATALOG.scopeKey,
      lines: [{ externalId: SOLD, itemCode: "00000001111", productName: "Adefa № 30", spokenText: "Adefa beş qutu", quantity: 5, unit: "qutu" }] })
    await admin.pharmacyWaitlistItem.updateMany({ where: { externalId: SOLD }, data: { arrivedAt: new Date("2026-11-03T06:00:00.000Z") } })
    // Off by default; then outside voice hours (none configured is closed).
    expect(await placeWaitlistCallback({ db, grant, dial, now })).toEqual({ status: "off" })
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { waitlistCallback: { enabled: true } } } } })
    expect(await placeWaitlistCallback({ db, grant, dial, now })).toEqual({ status: "outside_hours" })
    const day = { enabled: true, intervals: [{ start: "09:00", end: "18:00" }] }
    await admin.businessHours.create({ data: { organizationId: ZEYTUN, channelType: "voice", timezone: "Asia/Baku", isActive: true,
      schedule: { mon: day, tue: day, wed: day, thu: day, fri: day } } })
    const placed = await placeWaitlistCallback({ db, grant, dial, now })
    expect(placed).toMatchObject({ status: "placed", items: 1 })
    // The pharmacy's own number, from the order; the record first, with the marker the line's pilot reads.
    expect(dials).toEqual([expect.objectContaining({ toNumber: PHONE, correlationId: placed.providerCallId })])
    const record = await admin.callLog.findFirstOrThrow({ where: { providerCallId: placed.providerCallId } })
    expect(record).toMatchObject({ organizationId: ZEYTUN, channelConfigId: channel.id, direction: "outbound", callMode: "ai", targetPhoneE164: PHONE })
    expect((record.consentAudit as Record<string, unknown>)[CALLBACK_MARKER]).toMatchObject({ grantId: "grant-line", pharmacyGuid: YASAMAL,
      items: [{ externalId: SOLD, name: "Adefa № 30" }], test: false })
    expect(await admin.pharmacyWaitlistItem.findFirstOrThrow({ where: { externalId: SOLD } })).toMatchObject({
      callbackCallId: placed.providerCallId, callbackStatus: "placed" })
    // One call at a time; once over, nothing left to call about: never twice.
    expect(await placeWaitlistCallback({ db, grant, dial, now })).toEqual({ status: "busy" })
    await admin.callLog.updateMany({ where: { providerCallId: placed.providerCallId }, data: { endedAt: now, status: "completed" } })
    expect(await placeWaitlistCallback({ db, grant, dial, now })).toEqual({ status: "nothing_due" })
    expect(dials).toHaveLength(1)
  })

  // Owner's client, 2026-11-06: a sold-out product the pharmacy still wants waits for it; its next call hears of it first.
  it("keeps a pharmacy's sold-out products on its waiting list and offers them, then its own products, when 1C has them again", async () => {
    const waitlist = await import("@/lib/voice-agent/pharmacy/zeytun-waitlist")
    const db = app as unknown as PrismaClient
    const [YASAMAL, SOLD] = [GUID(91), "33333333-3333-4333-8333-333333333333"]
    await admin.company.createMany({ data: [
      { organizationId: ZEYTUN, name: "92 Yasamal", externalSource: "zeytun_1c", externalId: YASAMAL },
      { organizationId: OTHER, name: "92 Yasamal", externalSource: "zeytun_1c", externalId: YASAMAL },
    ] })
    const withSold = { ...CATALOG, find: (id: string) => id === SOLD
      ? { externalId: SOLD, itemCode: "00000001111", name: "Адефа № 30", nameAz: null, listPrice: { amount: "8.1", per: "qutu" } } : CATALOG.find(id) }
    const order = (n: number, at: string, lines: Parameters<typeof save>[1]["lines"], catalog = CATALOG, organizationId = ZEYTUN) =>
      save(db, { organizationId, providerCallId: callId(n), callStartedAt: at, callerPhoneE164: PHONE, catalog, lines,
        identification: "phone_unique", pharmacyName: "92 Yasamal", pharmacyGuid: YASAMAL })
    const soldLine = { externalId: SOLD, itemCode: "00000001111", productName: "Адефа № 30", spokenText: "Adefa beş qutu", quantity: 5, unit: "qutu" }
    // No-şpa confirmed long ago: the pharmacy orders it.
    await order(90, "2026-10-28T07:00:00.000Z", [LIST[0]])
    await admin.pharmacyPhoneOrder.updateMany({ where: { providerCallId: callId(90) }, data: { status: "confirmed", confirmedAt: new Date("2026-10-29T09:00:00.000Z") } })
    // On 1 November Adefa was sold out: the order keeps the words, the waiting list its 1C id.
    const saved = await order(91, "2026-11-01T07:00:00.000Z", [{ externalId: SOLD, quantity: 5, unit: "qutu", spoken: "Adefa beş qutu" }])
    expect(saved).toMatchObject({ status: "saved", notFound: ["Adefa beş qutu"] })
    await waitlist.recordCallWaitlist(db, { organizationId: ZEYTUN, providerCallId: callId(91), catalogScopeKey: CATALOG.scopeKey, lines: [soldLine] })
    await waitlist.recordCallWaitlist(db, { organizationId: OTHER, providerCallId: callId(91), catalogScopeKey: CATALOG.scopeKey, lines: [soldLine] })
    const company = await admin.company.findFirstOrThrow({ where: { organizationId: ZEYTUN, externalId: YASAMAL } })
    expect(await admin.pharmacyWaitlistItem.findMany({ where: { organizationId: ZEYTUN } })).toEqual([expect.objectContaining({
      externalId: SOLD, quantity: 5, orderId: saved.status === "saved" ? saved.orderId : null, companyId: company.id, pharmacyGuid: YASAMAL,
      pharmacyName: "92 Yasamal", arrivedAt: null })])
    // The caller took it back, then wanted it again: the list follows the call's latest save.
    await waitlist.recordCallWaitlist(db, { organizationId: ZEYTUN, providerCallId: callId(91), catalogScopeKey: CATALOG.scopeKey, lines: [] })
    expect(await admin.pharmacyWaitlistItem.count({ where: { organizationId: ZEYTUN } })).toBe(0)
    await waitlist.recordCallWaitlist(db, { organizationId: ZEYTUN, providerCallId: callId(91), catalogScopeKey: CATALOG.scopeKey, lines: [soldLine] })
    // Row-level security: each organization sees its own row only.
    expect((await waitlist.listWaitlist(db, ZEYTUN)).map(row => [row.state, row.productName, row.orderNumber]))
      .toEqual([["waiting", "Адефа № 30", saved.status === "saved" ? saved.number : null]])
    expect(await waitlist.listWaitlist(db, OTHER)).toHaveLength(1)

    // The refresh finds it in 1C again.
    expect(await waitlist.markWaitlistArrivals(db, { organizationId: ZEYTUN, catalogScopeKey: CATALOG.scopeKey, inStock: id => id === SOLD,
      now: new Date("2026-11-05T08:00:00.000Z") })).toBe(1)
    expect(await waitlist.markWaitlistArrivals(db, { organizationId: ZEYTUN, catalogScopeKey: CATALOG.scopeKey, inStock: () => true })).toBe(0)
    expect((await waitlist.listWaitlist(db, ZEYTUN))[0]).toMatchObject({ state: "arrived", arrivedAt: "2026-11-05T08:00:00.000Z" })

    // The pharmacy calls on 6 November: what it waited for first, then No-şpa, back since its last call.
    const names: Record<string, string> = { [SOLD]: "Adefa № 30", [NOSPA]: "No-şpa 2ml 40 mq № 25" }
    const offers = (providerCallId: string, numberPharmacyGuid: string | null, organizationId = ZEYTUN) => waitlist.pharmacyArrivals(db, {
      organizationId, providerCallId, callStartedAt: "2026-11-06T09:00:00.000Z", numberPharmacyGuid, catalogScopeKey: CATALOG.scopeKey,
      arrived: [{ externalId: NOSPA, arrivedAt: "2026-11-05T08:00:00.000Z", goneAt: "2026-11-02T08:00:00.000Z" },
        { externalId: KETONAL, arrivedAt: "2026-11-05T08:00:00.000Z", goneAt: null }],
      inStock: id => names[id] ? { name: names[id] } : null, now: Date.parse("2026-11-06T09:00:00.000Z") })
    expect(await offers(callId(92), YASAMAL)).toEqual([{ externalId: SOLD, name: "Adefa № 30", waited: true },
      { externalId: NOSPA, name: "No-şpa 2ml 40 mq № 25", waited: false }])
    // No pharmacy for the number: nothing. Another organization never sees this one's list (its own row names no pharmacy).
    expect(await offers(callId(92), null)).toEqual([])
    expect(await offers(callId(92), YASAMAL, OTHER)).toEqual([])

    // It ordered Adefa on that call: the list says so, and the next call is not offered it again.
    await order(92, "2026-11-06T09:00:00.000Z", [{ externalId: SOLD, quantity: 5, unit: "qutu", spoken: "Adefa beş qutu" }], withSold)
    expect((await waitlist.listWaitlist(db, ZEYTUN))[0]).toMatchObject({ state: "ordered" })
    expect((await waitlist.pharmacyArrivals(db, { organizationId: ZEYTUN, providerCallId: callId(93), callStartedAt: "2026-11-07T09:00:00.000Z",
      numberPharmacyGuid: YASAMAL, catalogScopeKey: CATALOG.scopeKey, arrived: [], inStock: id => names[id] ? { name: names[id] } : null,
      now: Date.parse("2026-11-07T09:00:00.000Z") })).map(offer => offer.externalId)).toEqual([])

    // A manager takes a row off the list through the API; another organization's row is not found.
    const row = await admin.pharmacyWaitlistItem.findFirstOrThrow({ where: { organizationId: ZEYTUN } })
    const other = await admin.pharmacyWaitlistItem.findFirstOrThrow({ where: { organizationId: OTHER } })
    const route = await import("@/app/api/v1/pharmacy-orders/waitlist/[id]/route")
    const dismiss = (id: string) => route.PATCH(json("PATCH", `/api/v1/pharmacy-orders/waitlist/${id}`, { dismissed: true }), params(id))
    expect((await dismiss(row.id)).status).toBe(200)
    expect((await dismiss(other.id)).status).toBe(404)
    expect(await admin.pharmacyWaitlistItem.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ dismissedAt: null })
    const listed = await (await import("@/app/api/v1/pharmacy-orders/waitlist/route")).GET(json("GET", "/api/v1/pharmacy-orders/waitlist"))
    expect(((await listed.json()) as { data: { state: string }[] }).data.map(item => item.state)).toEqual(["dismissed"])
  })

  it("lets a manager name the pharmacy of a shared number, and lists the pharmacies with their orders", async () => {
    await sync(pharmacyRows(30), T1)
    // The number has two pharmacies; the caller named one, the agent could not tell which.
    await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(30), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "named_on_call", pharmacyName: "Aptek 2", catalog: CATALOG, lines: [LIST[0]] })
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(30) } })
    const { GET: candidatesRoute } = await import("@/app/api/v1/pharmacy-orders/[id]/pharmacies/route")
    const byPhone = (await (await candidatesRoute(json("GET", `/api/v1/pharmacy-orders/${order.id}/pharmacies`), params(order.id))).json()).data
    expect(byPhone).toMatchObject({ spoken: "Aptek 2", byPhone: true })
    expect(byPhone.candidates.map((c: { name: string; fitsWords: boolean }) => [c.name, c.fitsWords])).toEqual([["Aptek 1", false], ["Aptek 2", true]])
    const searched = (await (await candidatesRoute(json("GET", `/api/v1/pharmacy-orders/${order.id}/pharmacies?q=Aptek%2017`), params(order.id))).json()).data
    expect(searched.candidates.map((c: { name: string }) => c.name)).toEqual(["Aptek 17"])

    const target = await companyId(GUID(2))
    const named = await (await patch(order.id, { action: "set_pharmacy", revision: 1, companyId: target })).json()
    expect(named.data.pharmacy).toMatchObject({ identification: "manager_selected", name: "Aptek 2", company: { id: target, name: "Aptek 2" } })
    // A card still on revision 1 does not overwrite it; a company of no pharmacy register is refused.
    expect((await patch(order.id, { action: "set_pharmacy", revision: 1, companyId: await companyId(GUID(1)) })).status).toBe(409)
    const plain = await admin.company.create({ data: { organizationId: ZEYTUN, name: "Not a pharmacy" } })
    expect((await patch(order.id, { action: "set_pharmacy", revision: 2, companyId: plain.id })).status).toBe(400)

    const { GET: pharmaciesRoute } = await import("@/app/api/v1/pharmacy-orders/pharmacies/route")
    const listed = (await (await pharmaciesRoute(json("GET", "/api/v1/pharmacy-orders/pharmacies"))).json()).data
    expect(listed.counts).toEqual({ all: 30, ordered: 1, dormant: 0, shared: 2, removed: 0 })
    expect(listed.rows[0]).toMatchObject({ name: "Aptek 2", sharedWith: 2, monthOrders: 1, monthTotal: "125.00" })
    expect(listed.syncedAt).toBe(T1.toISOString())
    // Forty days on, the same pharmacy is the one to call.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } })
    const later = (await (await pharmaciesRoute(json("GET", "/api/v1/pharmacy-orders/pharmacies?filter=dormant"))).json()).data
    expect(later.counts).toMatchObject({ ordered: 0, dormant: 1 })
    expect(later.rows).toHaveLength(1)
    expect(later.rows[0]).toMatchObject({ name: "Aptek 2", daysSinceOrder: 40 })

    const { GET: companyOrdersRoute } = await import("@/app/api/v1/companies/[id]/phone-orders/route")
    const tab = (await (await companyOrdersRoute(json("GET", `/api/v1/companies/${target}/phone-orders`), params(target))).json()).data
    expect(tab).toMatchObject({ monthOrders: 0, orders: [{ label: "TS-1001", total: "125.00" }] })
  })

  it("serves every pharmacy through the paged route under tenant RLS", async () => {
    await sync(pharmacyRows(243), T1)
    const { GET: pharmaciesRoute } = await import("@/app/api/v1/pharmacy-orders/pharmacies/route")
    const pages = []
    for (let page = 1; page <= 3; page++) {
      const response = await pharmaciesRoute(json("GET", `/api/v1/pharmacy-orders/pharmacies?page=${page}`))
      expect(response.status).toBe(200)
      pages.push((await response.json()).data)
    }
    expect(pages.map(page => page.rows.length)).toEqual([100, 100, 43])
    for (const [index, page] of pages.entries()) {
      expect(page).toMatchObject({ page: index + 1, pageSize: 100, totalPages: 3, total: 243, counts: { all: 243 } })
    }
    const ids = pages.flatMap(page => page.rows.map((row: { id: string }) => row.id))
    expect(new Set(ids).size).toBe(243)
    expect([...ids].sort()).toEqual((await admin.company.findMany({ where: { organizationId: ZEYTUN }, select: { id: true } })).map(row => row.id).sort())
    const searched = (await (await pharmaciesRoute(json("GET", "/api/v1/pharmacy-orders/pharmacies?q=Aptek%20243&page=3"))).json()).data
    expect(searched).toMatchObject({ page: 1, total: 1, totalPages: 1, rows: [{ name: "Aptek 243" }] })
    const invalid = (await (await pharmaciesRoute(json("GET", "/api/v1/pharmacy-orders/pharmacies?page=NaN"))).json()).data
    expect(invalid).toMatchObject({ page: 1, total: 243 })
    const { runWithTenant } = await import("@/lib/rls-context")
    const { listPharmacies } = await import("@/lib/pharmacy-orders/pharmacy-companies")
    expect(await runWithTenant(OTHER, () => listPharmacies(app as unknown as PrismaClient, OTHER, { filter: "all", q: "", page: 3 })))
      .toMatchObject({ total: 0, page: 1, rows: [] })
  })

  it("does not rewrite a pharmacy 1C sent unchanged, and still shows when 1C last confirmed each one", async () => {
    // 2026-11-09: the hourly list rewrote all 1144 of Zeytun's pharmacies only to
    // move externalSyncedAt — ~230 thousand updates a week. xmin is the row version.
    await admin.organization.update({ where: { id: ZEYTUN }, data: { modules: { mtm: true, crm: true } } })
    const versions = async () => new Map((await admin.$queryRaw<{ externalId: string; xmin: string }[]>`
      SELECT "externalId", xmin::text AS xmin FROM "companies" WHERE "externalSource" = 'zeytun_1c'`).map(row => [row.externalId, row.xmin]))
    const rewritten = (before: Map<string, string>, after: Map<string, string>) => [...after].filter(([guid, v]) => before.get(guid) !== v).map(([guid]) => guid).sort()
    const { GET: pharmaciesRoute } = await import("@/app/api/v1/pharmacy-orders/pharmacies/route")
    const companyRoute = await import("@/app/api/v1/companies/[id]/route")
    const listSyncedAt = async () => (await (await pharmaciesRoute(json("GET", "/api/v1/pharmacy-orders/pharmacies"))).json()).data.syncedAt
    const cardSyncedAt = async (guid: string) => {
      const id = await companyId(guid)
      return (await (await companyRoute.GET(json("GET", `/api/v1/companies/${id}`), params(id))).json()).data.externalSyncedAt
    }

    await sync(pharmacyRows(30), T1)
    const loaded = await versions()
    // The next hour's list, 1C unchanged: not one company row is written.
    expect(await sync(pharmacyRows(30), T2)).toEqual({ created: 0, updated: 0, removed: 0, returned: 0, removalsHeld: 0, linkedOrders: 0 })
    expect(rewritten(loaded, await versions())).toEqual([])
    // The screens still say 1C confirmed them at T2.
    expect(await listSyncedAt()).toBe(T2.toISOString())
    expect(await cardSyncedAt(GUID(5))).toBe(T2.toISOString())

    // 1C renamed one and closed another: only those two rows are written.
    const before = await versions()
    expect(await sync(pharmacyRows(29, { 1: "Aptek Bir" }), T3)).toMatchObject({ updated: 1, removed: 1 })
    expect(rewritten(before, await versions())).toEqual([GUID(1), GUID(30)].sort())
    expect(await cardSyncedAt(GUID(1))).toBe(T3.toISOString())
    expect(await cardSyncedAt(GUID(5))).toBe(T3.toISOString())
    // The closed one was last seen in the T2 list, not when it was created.
    expect(await admin.company.findFirstOrThrow({ where: { externalId: GUID(30) } })).toMatchObject({ externalSyncedAt: T2, externalRemovedAt: T3 })
    expect(await cardSyncedAt(GUID(30))).toBe(T2.toISOString())

    // A list too short to trust: the listed ones were seen at T4, the held ones only at T3.
    expect(await sync(pharmacyRows(7, { 1: "Aptek Bir" }), T4)).toMatchObject({ removed: 0, removalsHeld: 22 })
    expect(await cardSyncedAt(GUID(5))).toBe(T4.toISOString())
    expect(await cardSyncedAt(GUID(20))).toBe(T3.toISOString())
    expect(await listSyncedAt()).toBe(T4.toISOString())
    // An older list read late does not take the time back.
    await sync(pharmacyRows(29, { 1: "Aptek Bir" }), T1)
    expect(await cardSyncedAt(GUID(20))).toBe(T3.toISOString())
    expect(await admin.systemJobCursor.findUniqueOrThrow({ where: { name: `pharmacy-companies-list:${ZEYTUN}` } })).toMatchObject({ cursor: T3.toISOString() })
  })

  it("keeps what 1C owns out of the company form, and does not delete a 1C pharmacy", async () => {
    await admin.organization.update({ where: { id: ZEYTUN }, data: { modules: { mtm: true, crm: true } } })
    await sync(pharmacyRows(3), T1)
    const id = await companyId(GUID(1))
    const companyRoute = await import("@/app/api/v1/companies/[id]/route")
    const put = (body: Record<string, unknown>) => companyRoute.PUT(json("PUT", `/api/v1/companies/${id}`, body), params(id))
    const renamed = await put({ name: "Renamed", description: "x" })
    expect(renamed.status).toBe(409)
    expect(await renamed.json()).toMatchObject({ code: "SOURCE_MANAGED", fields: ["name"] })
    // The form sends 1C's values back unchanged with the CRM's own fields: that saves.
    expect((await put({ name: "Aptek 1", phone: PHONE, address: "Küçə 1", city: "Bakı", description: "Qeyd", managerId: "user-zeytun" })).status).toBe(200)
    expect(await admin.company.findFirstOrThrow({ where: { id } })).toMatchObject({ name: "Aptek 1", description: "Qeyd", managerId: "user-zeytun" })
    // A manager from another organization is not a manager here.
    expect((await put({ managerId: "user-other" })).status).toBe(400)
    expect((await companyRoute.DELETE(json("DELETE", `/api/v1/companies/${id}`), params(id))).status).toBe(409)
    expect(await admin.company.count({ where: { id } })).toBe(1)
  })

  it("tells the managers of a new order on WhatsApp once, and records how it went", async () => {
    const { notifyManagersOfPhoneOrder } = await import("@/lib/pharmacy-orders/manager-notice")
    await saveCall(40, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(40) } })
    const sender = async () => ({ id: "ch", organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
      businessAccountId: null, verifyToken: null, appSecret: null, displayName: null })
    const sent: Array<{ url: string; body: { to: string; template: { name: string; components: Array<{ parameters: Array<{ text: string }> }> } } }> = []
    const fetchOk = (async (url: string, init: { body: string }) => {
      sent.push({ url, body: JSON.parse(init.body) })
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 })
    }) as unknown as typeof fetch
    const notify = (deps: Parameters<typeof notifyManagersOfPhoneOrder>[3]) => notifyManagersOfPhoneOrder(app as unknown as PrismaClient, ZEYTUN, order.id, deps)

    // No number set: nothing is sent, and the card says why.
    expect(await notify({ fetch: fetchOk, sender })).toMatchObject({ status: "no_recipient" })
    expect(sent).toHaveLength(0)
    // Once recorded, a second save of the call does not try again.
    expect(await notify({ fetch: fetchOk, sender })).toBeNull()

    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { managerNotice: Prisma.DbNull } })
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { managerWhatsApp: ["+994501112233", "+994552223344"] } } } })
    expect(await notify({ fetch: fetchOk, sender })).toMatchObject({ status: "sent", sent: 2, messageIds: ["wamid.1", "wamid.2"] })
    expect(sent.map(item => item.body.to)).toEqual(["994501112233", "994552223344"])
    expect(sent[0].url).toContain("/pn1/messages")
    expect(sent[0].body.template.name).toBe("phone_order_new")
    // Order number, pharmacy and total in the text; the button opens this order's card.
    expect(sent[0].body.template.components[0].parameters.map(item => item.text)).toEqual(["TS-1001", "—", "125.00"])
    expect(sent[0].body.template.components[1].parameters[0].text).toBe(order.id)
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).managerNotice).toMatchObject({ status: "sent", sent: 2 })
    expect(await notify({ fetch: fetchOk, sender })).toBeNull()
    expect(sent).toHaveLength(2)

    // Meta refuses one number: the notice is failed with Meta's code, never its text.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { managerNotice: Prisma.DbNull } })
    let calls = 0
    const fetchHalf = (async () => ++calls === 1
      ? new Response(JSON.stringify({ messages: [{ id: "wamid.x" }] }), { status: 200 })
      : new Response(JSON.stringify({ error: { code: 131026, message: "Message undeliverable to +994552223344" } }), { status: 400 })) as unknown as typeof fetch
    const failed = await notify({ fetch: fetchHalf, sender })
    expect(failed).toEqual(expect.objectContaining({ status: "failed", error: "meta_131026", sent: 1 }))
    expect(JSON.stringify(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } }))).not.toContain("552223344")

    // No WhatsApp channel: not connected.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { managerNotice: Prisma.DbNull } })
    expect(await notify({ fetch: fetchOk, sender: async () => null })).toMatchObject({ status: "not_connected" })
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: {} } })
  })

  // Connecting a second number must not move the order's messages onto it. Before 2026-11-10 the
  // sender was an unordered `findFirst` over the live channels, so the pharmacy's receipt could go
  // out from a number it does not know — and in a WABA where the template is not approved, which
  // means not go out at all. Here nothing is injected: this is the real sender choosing.
  it("keeps sending a phone order's messages from the oldest live WhatsApp number", async () => {
    const { notifyManagersOfPhoneOrder } = await import("@/lib/pharmacy-orders/manager-notice")
    await saveCall(44, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(44) } })
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { managerWhatsApp: ["+994501112233"] } } } })
    const channel = (configName: string, phoneNumberId: string, createdAt: string) =>
      admin.channelConfig.create({ data: { organizationId: ZEYTUN, channelType: "whatsapp", configName,
        phoneNumberId, accessToken: `token-${phoneNumberId}`, isActive: true, createdAt: new Date(createdAt) } })
    // The line's number, and the one the owner connects today to test disconnect/connect with. The
    // NEWER row is inserted first on purpose: an unordered `findFirst` over this table hands back the
    // row it reaches first, so with the previous code this case goes to "pn-test" and reds. Insert
    // them the other way round and the test passes either way, proving nothing.
    const fresh = await channel("Test number", "pn-test", "2026-11-10T09:00:00Z")
    const line = await channel("Zeytun line", "pn-line", "2026-10-24T09:00:00Z")
    const sent: string[] = []
    const fetchOk = (async (url: string) => {
      sent.push(url)
      return new Response(JSON.stringify({ messages: [{ id: "wamid.n" }] }), { status: 200 })
    }) as unknown as typeof fetch

    expect(await notifyManagersOfPhoneOrder(app as unknown as PrismaClient, ZEYTUN, order.id, { fetch: fetchOk }))
      .toMatchObject({ status: "sent", sent: 1 })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain("/pn-line/messages")

    // Switch the line's number off, as the card's button does, and the newer one takes over — the
    // choice follows a replaced number instead of freezing on a dead row.
    await admin.channelConfig.update({ where: { id: line.id }, data: { isActive: false } })
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { managerNotice: Prisma.DbNull } })
    expect(await notifyManagersOfPhoneOrder(app as unknown as PrismaClient, ZEYTUN, order.id, { fetch: fetchOk }))
      .toMatchObject({ status: "sent", sent: 1 })
    expect(sent[1]).toContain("/pn-test/messages")

    await admin.channelConfig.deleteMany({ where: { id: { in: [line.id, fresh.id] } } })
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: {} } })
  })

  // Owner, 2026-10-27: a long order must not be lost. The agent saves the list
  // after every line, so the managers hear of it when the call is over, and
  // the card does not change while the agent is still writing it.
  it("tells the managers and sends the pharmacy its list when the call is over, and keeps the card shut while the call still runs", async () => {
    const { announceCallOrder } = await import("@/lib/pharmacy-orders/manager-notice")
    await saveCall(41, LIST.slice(0, 1))
    await saveCall(41, LIST)
    // The caller confirmed the order: the agent's last save is final (the same lines).
    await save(app as unknown as PrismaClient, { organizationId: ZEYTUN, providerCallId: callId(41), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: LIST, final: true })
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(41) } })
    expect(order.finishedOnCallAt).not.toBeNull()
    const call = await admin.callLog.create({ data: { organizationId: ZEYTUN, direction: "inbound", fromNumber: PHONE, toNumber: "+994125550000",
      provider: "asterisk", providerCallId: callId(41), callMode: "ai", status: "in-progress", wasAnswered: true, startedAt: new Date() } })

    // Still on the line: the manager's change would be overwritten by the next save.
    const running = await patch(order.id, { action: "reject", reason: "dublikat", revision: order.revision })
    expect(running.status).toBe(409)
    expect(await running.json()).toMatchObject({ error: "call_in_progress" })
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).status).toBe("pending_review")

    await admin.callLog.update({ where: { id: call.id }, data: { status: "completed", endedAt: new Date() } })
    const sender = async () => ({ id: "ch", organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
      businessAccountId: null, verifyToken: null, appSecret: null, displayName: null })
    const sent: Array<{ to: string; template: { name: string; components: Array<{ parameters: Array<{ text: string }> }> } }> = []
    const fetchOk = (async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body))
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 })
    }) as unknown as typeof fetch
    const announce = (orgId: string, id: string) => announceCallOrder(app as unknown as PrismaClient, orgId, id, { fetch: fetchOk, sender })
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { managerWhatsApp: ["+994501112233"] } } } })
    // The whole list, once: the managers get the call's final total, the
    // pharmacy every line on the number it called from — a found line by its
    // catalog name, a line still to be found in the caller's words.
    expect(await announce(ZEYTUN, callId(41))).toEqual({
      manager: expect.objectContaining({ status: "sent", sent: 1 }),
      pharmacy: expect.objectContaining({ status: "sent", messageId: "wamid.2" }),
    })
    const texts = (index: number) => sent[index].template.components[0].parameters.map(item => item.text)
    expect(sent.map(message => [message.template.name, message.to])).toEqual([["phone_order_new", "994501112233"], ["phone_order_received", PHONE.slice(1)]])
    expect(texts(0)).toEqual(["TS-1001", "—", "125.00"])
    expect(texts(1)).toEqual(["TS-1001",
      "No-şpa 2ml 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN; Кетонал 2 мл № 10 — 5 ədəd; fluimusil altı yüz, üç qutu (yoxlanılır) — 3 qutu", "125.00"])
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyReceipt).toMatchObject({ status: "sent" })
    expect(await announce(ZEYTUN, callId(41))).toEqual({ manager: null, pharmacy: null })
    // A call that left no order, and another organization's call id, send nothing.
    expect(await announce(ZEYTUN, callId(42))).toBeNull()
    expect(await announce(OTHER, callId(41))).toBeNull()
    expect(sent).toHaveLength(2)

    // Over: the manager decides as before.
    const done = await patch(order.id, { action: "reject", reason: "dublikat", revision: order.revision })
    expect(done.status).toBe(200)
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: {} } })
    await admin.callLog.deleteMany({})
  })

  // Owner's call 2026-11-03: he hung up mid-order, annoyed, and the pharmacy got
  // "your order is received" on WhatsApp as if he had ordered.
  it("sends the pharmacy nothing for a call that broke off, and its list once the final save arrives", async () => {
    const { announceCallOrder } = await import("@/lib/pharmacy-orders/manager-notice")
    const send = (seq: number, extra: { final?: boolean; afterCall?: boolean } = {}) => save(app as unknown as PrismaClient, {
      organizationId: ZEYTUN, providerCallId: callId(61), callStartedAt: "2026-10-24T06:42:00.000Z",
      callerPhoneE164: PHONE, identification: "test_call", catalog: CATALOG, lines: LIST.slice(0, 2), seq, ...extra })
    await send(1)
    await send(2)
    const sender = async () => ({ id: "ch", organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
      businessAccountId: null, verifyToken: null, appSecret: null, displayName: null })
    const sent: Array<{ to: string; template: { name: string } }> = []
    const fetchOk = (async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body))
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 })
    }) as unknown as typeof fetch
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { managerWhatsApp: ["+994501112233"] } } } })
    const announce = () => announceCallOrder(app as unknown as PrismaClient, ZEYTUN, callId(61), { fetch: fetchOk, sender })
    // The call broke off: the managers have the list to look at, the pharmacy hears nothing.
    expect(await announce()).toEqual({ manager: expect.objectContaining({ status: "sent" }), pharmacy: null })
    expect(sent.map(message => message.template.name)).toEqual(["phone_order_new"])
    // «Слать с пометкой»: the managers read that the call broke off before a confirmation.
    const notice = sent[0] as unknown as { template: { components: Array<{ parameters: Array<{ text: string }> }> } }
    expect(notice.template.components[0].parameters[0].text).toBe("TS-1001 (zəng yarımçıq qaldı, sifariş təsdiqlənməyib)")
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(61) } })
    expect([order.finishedOnCallAt, order.pharmacyReceipt]).toEqual([null, null])
    // The final save the station still held arrives after the call, behind a later seq: the order is finished then.
    await send(4)
    expect(await send(3, { final: true, afterCall: true })).toMatchObject({ status: "saved", changed: false })
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).finishedOnCallAt).not.toBeNull()
    expect((await announce())?.pharmacy).toMatchObject({ status: "sent" })
    expect(sent.map(message => message.template.name)).toEqual(["phone_order_new", "phone_order_received"])
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: {} } })
  })

  // Owner's call 2026-10-31: asked to cancel, the agent said goodbye and the order went to the managers.
  it("cancels the call's order for the pharmacy: no later save, no WhatsApp, and never what a manager decided", async () => {
    const { cancelPhoneOrderFromCall } = await import("@/lib/voice-agent/pharmacy/phone-orders")
    const { announceCallOrder } = await import("@/lib/pharmacy-orders/manager-notice")
    const cancel = (orgId: string, n: number, seq?: number) =>
      cancelPhoneOrderFromCall(app as unknown as PrismaClient, { organizationId: orgId, providerCallId: callId(n), seq })
    await saveCall(51, LIST)
    expect(await cancel(ZEYTUN, 51, 4)).toEqual({ status: "cancelled", number: 1001 })
    const row = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(51) } })
    expect([row.status, row.rejectReason, row.rejectedById, row.stationSeq]).toEqual(["rejected", "caller_cancelled", null, 4])
    expect(row.rejectedAt).not.toBeNull()
    // A save of the call that arrives later (the station's spool, a reply in flight) changes nothing.
    expect(await saveCall(51, [LIST[0]])).toEqual({ status: "already_reviewed", number: 1001 })
    expect(await admin.pharmacyPhoneOrderLine.count({ where: { orderId: row.id } })).toBe(3)
    // Asked again, it is still the pharmacy's cancel.
    expect(await cancel(ZEYTUN, 51)).toEqual({ status: "cancelled", number: 1001 })
    // The end of the call tells nobody.
    const sent: unknown[] = []
    const fetchAny = (async (_url: string, init: { body: string }) => {
      sent.push(init.body)
      return new Response(JSON.stringify({ messages: [{ id: "wamid.x" }] }), { status: 200 })
    }) as unknown as typeof fetch
    const sender = async () => ({ id: "ch", organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
      businessAccountId: null, verifyToken: null, appSecret: null, displayName: null })
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { managerWhatsApp: ["+994501112233"] } } } })
    expect(await announceCallOrder(app as unknown as PrismaClient, ZEYTUN, callId(51), { fetch: fetchAny, sender })).toBeNull()
    expect(sent).toEqual([])
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: {} } })
    // A call without an order has nothing to cancel, and nothing is created.
    expect(await cancel(ZEYTUN, 52)).toEqual({ status: "cancelled", number: null })
    expect(await admin.pharmacyPhoneOrder.count({ where: { providerCallId: callId(52) } })).toBe(0)
    // What a manager decided stays, and another organization reaches nothing of Zeytun's.
    await saveCall(53, LIST)
    await admin.pharmacyPhoneOrder.updateMany({ where: { providerCallId: callId(53) },
      data: { status: "confirmed", confirmedAt: new Date(), confirmedById: "user-zeytun" } })
    expect(await cancel(ZEYTUN, 53)).toEqual({ status: "already_reviewed", number: 1002 })
    expect(await cancel(OTHER, 53)).toEqual({ status: "cancelled", number: null })
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(53) } })).status).toBe("confirmed")
  })

  // TS-1005, 2026-10-29: Meta accepted both messages, then refused them (131042) and the card said "sent".
  it("turns a notice Meta refused after accepting it into failed, with Meta's code", async () => {
    const { recordPhoneOrderMessageFailure } = await import("@/lib/pharmacy-orders/manager-notice")
    await saveCall(43, LIST)
    await admin.pharmacyPhoneOrder.updateMany({ where: { providerCallId: callId(43) }, data: {
      managerNotice: { status: "sent", at: "2026-10-29T13:14:48.775Z", sent: 1, messageIds: ["wamid.M"] },
      pharmacyReceipt: { status: "sent", at: "2026-10-29T13:14:49.477Z", messageId: "wamid.R" } } })
    const at = new Date("2026-10-29T13:14:59.000Z")
    // Another organization's webhook, or a message no order sent, changes nothing.
    expect(await recordPhoneOrderMessageFailure(app as unknown as PrismaClient, OTHER, "wamid.M", 131042, at)).toBe(0)
    expect(await recordPhoneOrderMessageFailure(app as unknown as PrismaClient, ZEYTUN, "wamid.other", 131042, at)).toBe(0)
    expect(await recordPhoneOrderMessageFailure(app as unknown as PrismaClient, ZEYTUN, "wamid.M", 131042, at)).toBe(1)
    expect(await recordPhoneOrderMessageFailure(app as unknown as PrismaClient, ZEYTUN, "wamid.R", 131042, at)).toBe(1)
    const row = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(43) } })
    expect(row.managerNotice).toEqual({ status: "failed", at: at.toISOString(), error: "meta_131042", sent: 0 })
    expect(row.pharmacyReceipt).toEqual({ status: "failed", at: at.toISOString(), error: "meta_131042" })
  })

  // Owner 2026-12-10, call e78377dd (TS-1012): «Qlikonem M 80 qutu», added by the second reader, reached the pharmacy.
  it("sends the pharmacy only the lines confirmed on the call; the reader's lines stay the manager's", async () => {
    const { sendPharmacyReceipt, receiptLines } = await import("@/lib/pharmacy-orders/manager-notice")
    await saveCall(53, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(53) },
      include: { lines: { orderBy: { position: "asc" } } } })
    // The first line (priced) came from the conversation, not from the agent.
    expect(order.lines[0].lineTotal).not.toBeNull()
    await admin.pharmacyPhoneOrderLine.update({ where: { id: order.lines[0].id }, data: { spokenText: "Noşpa 10 qutu (transkriptdən)" } })
    const calls: Array<{ url: string; body: { template: { name: string; components: Array<{ parameters: Array<{ text?: string }> }> } } }> = []
    const doFetch = (async (url: string, init?: { body?: unknown }) => {
      if (url.includes("/message_templates")) return new Response(JSON.stringify({ data: [
        { name: new URL(url).searchParams.get("name"), language: "az", status: "APPROVED", category: "MARKETING" }] }), { status: 200 })
      calls.push({ url, body: JSON.parse(String(init?.body)) })
      return new Response(JSON.stringify({ messages: [{ id: "wamid.r" }] }), { status: 200 })
    }) as unknown as typeof fetch
    const sender = async () => ({ id: "ch", organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
      businessAccountId: "waba-r", verifyToken: null, appSecret: null, displayName: null })
    expect(await sendPharmacyReceipt(app as unknown as PrismaClient, ZEYTUN, order.id, { fetch: doFetch, sender }))
      .toMatchObject({ status: "sent", format: "received" })
    const [number, lines, total] = calls[0].body.template.components[0].parameters.map(parameter => parameter.text)
    expect(number).toBe("TS-" + order.number)
    expect(lines).toBe(receiptLines([order.lines[1], order.lines[2]]))
    const confirmedTotal = order.lines.filter((_, index) => index !== 0)
      .reduce((sum, line) => line.lineTotal ? sum.plus(line.lineTotal) : sum, new Prisma.Decimal(0))
    expect(total).toBe(confirmedTotal.toFixed(2))
    expect(confirmedTotal.lessThan(order.totalAmount)).toBe(true)
    // The order itself keeps every line for the manager.
    expect(await admin.pharmacyPhoneOrderLine.count({ where: { orderId: order.id } })).toBe(3)
  })

  // Owner, 2026-10-29: the order as a PDF like Zeytun's 1C printout, «если точно уверен, что это не будет маркетинговое».
  // Owner, 2026-12-13: «не посылать при заказе PDF-файл, чтоб файл был после подтверждения заказа» — the list after
  // the call is text the pharmacy can answer; the file belongs to the manager's confirmation.
  it("sends the list after the call as text, and the 1C-named PDF only with the confirmation while Meta holds its template for utility", async () => {
    const { sendPharmacyReceipt, notifyPharmacyOfDecision } = await import("@/lib/pharmacy-orders/manager-notice")
    await saveCall(52, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(52) },
      include: { lines: { orderBy: { position: "asc" } } } })
    // The name exactly as 1C has it travels with the line.
    expect(order.lines.map(line => line.sourceName)).toEqual(["Но-шпа 2мл 40 мг № 25", "Кетонал 2 мл № 10", null])
    const sender = (waba: string) => async () => ({ id: "ch", organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
      businessAccountId: waba, verifyToken: null, appSecret: null, displayName: null })
    const meta = (category: string, upload = true) => {
      const calls: Array<{ url: string; body: unknown }> = []
      const doFetch = (async (url: string, init?: { body?: unknown }) => {
        calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body })
        if (url.includes("/message_templates")) return new Response(JSON.stringify({ data: [
          { name: new URL(url).searchParams.get("name"), language: "az", status: "APPROVED", category }] }), { status: 200 })
        if (url.endsWith("/media")) return upload ? new Response(JSON.stringify({ id: "media-1" }), { status: 200 }) : new Response("{}", { status: 500 })
        return new Response(JSON.stringify({ messages: [{ id: `wamid.${calls.length}` }] }), { status: 200 })
      }) as unknown as typeof fetch
      return { calls, doFetch }
    }
    const sent = (calls: Array<{ url: string; body: unknown }>) =>
      calls.filter(call => call.url.endsWith("/messages")).map(call => call.body as { template: { name: string; components: Array<{ type: string; parameters: unknown[] }> } })

    // Every template is utility, the PDF's too: the list still goes as text, by the template that asks for corrections.
    const utility = meta("UTILITY")
    expect(await sendPharmacyReceipt(app as unknown as PrismaClient, ZEYTUN, order.id, { fetch: utility.doFetch, sender: sender("waba-u") }))
      .toMatchObject({ status: "sent", format: "review" })
    expect(utility.calls.some(call => call.url.endsWith("/media"))).toBe(false)
    expect(sent(utility.calls).map(body => body.template.name)).toEqual(["phone_order_review"])

    // Meta took that template, then refused it on the webhook: the older list goes, once, and the card says which.
    const { recordPhoneOrderMessageFailure: listRefused } = await import("@/lib/pharmacy-orders/manager-notice")
    const reviewId = ((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyReceipt as { messageId: string }).messageId
    const older = meta("UTILITY")
    const refusedAt = new Date("2026-12-13T09:00:00.000Z")
    const refuseList = () => listRefused(app as unknown as PrismaClient, ZEYTUN, reviewId, 132001, refusedAt,
      { fetch: older.doFetch, sender: sender("waba-u") })
    expect(await refuseList()).toBe(1)
    expect(await refuseList()).toBe(0)
    expect(sent(older.calls).map(body => body.template.name)).toEqual(["phone_order_received"])
    const afterRefusal = (await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyReceipt as { messageId: string }
    expect(afterRefusal).toMatchObject({ status: "sent", format: "received", at: refusedAt.toISOString() })
    // The older template refused too: failed, with Meta's code, and nothing more is sent.
    expect(await listRefused(app as unknown as PrismaClient, ZEYTUN, afterRefusal.messageId, 131042, refusedAt,
      { fetch: older.doFetch, sender: sender("waba-u") })).toBe(1)
    expect(sent(older.calls)).toHaveLength(1)
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyReceipt)
      .toEqual({ status: "failed", at: refusedAt.toISOString(), error: "meta_131042" })

    // Meta holds that template for marketing: the older plain list instead.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { pharmacyReceipt: Prisma.DbNull } })
    const marketing = meta("MARKETING")
    expect(await sendPharmacyReceipt(app as unknown as PrismaClient, ZEYTUN, order.id, { fetch: marketing.doFetch, sender: sender("waba-m") }))
      .toMatchObject({ status: "sent", format: "received" })
    expect(marketing.calls.some(call => call.url.endsWith("/media"))).toBe(false)
    expect(sent(marketing.calls).map(body => body.template.name)).toEqual(["phone_order_received"])

    // The file does not upload: the plain confirmation, never a message without its file.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { status: "confirmed", confirmedAt: new Date(), confirmedById: "user-zeytun" } })
    const broken = meta("UTILITY", false)
    expect(await notifyPharmacyOfDecision(app as unknown as PrismaClient, ZEYTUN, order.id, { fetch: broken.doFetch, sender: sender("waba-b") }))
      .toMatchObject({ status: "sent", kind: "confirmed", pdfSkipped: "upload_failed" })
    expect(sent(broken.calls).map(body => body.template.name)).toEqual(["phone_order_confirmed"])

    // Utility again: the confirmed order goes as its PDF.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { pharmacyNotice: Prisma.DbNull } })
    const confirmed = meta("UTILITY")
    expect(await notifyPharmacyOfDecision(app as unknown as PrismaClient, ZEYTUN, order.id, { fetch: confirmed.doFetch, sender: sender("waba-c") }))
      .toMatchObject({ status: "sent", kind: "confirmed", format: "pdf" })
    expect(sent(confirmed.calls).map(body => body.template.name)).toEqual(["phone_order_confirmed_pdf"])
    // The file is uploaded to WhatsApp, with the number and the total in the text.
    const upload = confirmed.calls.find(call => call.url.endsWith("/media"))!.body as FormData
    const file = upload.get("file") as File
    // The upload's own name is ASCII; the pharmacy sees the message's filename.
    expect([upload.get("type"), file.name, file.size > 1000]).toEqual(["application/pdf", "Sifaris-TS-1001.pdf", true])
    expect(new TextDecoder("latin1").decode(new Uint8Array(await file.arrayBuffer())).startsWith("%PDF")).toBe(true)
    expect(sent(confirmed.calls)[0].template.components).toEqual([
      { type: "header", parameters: [{ type: "document", document: { id: "media-1", filename: "Sifariş TS-1001.pdf" } }] },
      { type: "body", parameters: [{ type: "text", text: "TS-1001" }, { type: "text", text: "125.00" }] }])

    // Meta took the PDF, then refused it on the webhook: the plain confirmation goes, once, and the card says why.
    const { recordPhoneOrderMessageFailure } = await import("@/lib/pharmacy-orders/manager-notice")
    const pdfId = ((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyNotice as { messageId: string }).messageId
    const fallback = meta("UTILITY")
    const at = new Date("2026-10-30T09:00:00.000Z")
    const refuse = () => recordPhoneOrderMessageFailure(app as unknown as PrismaClient, ZEYTUN, pdfId, 131053, at,
      { fetch: fallback.doFetch, sender: sender("waba-c") })
    expect(await refuse()).toBe(1)
    expect(await refuse()).toBe(0)
    expect(sent(fallback.calls).map(body => body.template.name)).toEqual(["phone_order_confirmed"])
    expect(fallback.calls.some(call => call.url.endsWith("/media"))).toBe(false)
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyNotice)
      .toMatchObject({ status: "sent", kind: "confirmed", pdfSkipped: "meta_131053", at: at.toISOString() })
  })

  // Owner, 2026-12-13: the manager has no time to listen to every recording to learn what was ordered.
  it("gives the card the call's transcript, turn by turn, and none of another organization's call", async () => {
    await saveCall(54, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(54) } })
    const read = async () => (await (await card.GET(json("GET", `/api/v1/pharmacy-orders/${order.id}`), params(order.id))).json()).data.call
    // No call log: no call on the card.
    expect(await read()).toBeNull()
    // The same call id in another organization is not this order's call.
    await admin.callLog.create({ data: { organizationId: OTHER, direction: "inbound", fromNumber: PHONE, toNumber: "+994125550000", provider: "asterisk",
      providerCallId: callId(54), callMode: "ai", status: "completed", wasAnswered: true, startedAt: new Date(), endedAt: new Date(),
      transcription: "Müştəri: başqa təşkilatın zəngi" } })
    expect(await read()).toBeNull()
    const call = await admin.callLog.create({ data: { organizationId: ZEYTUN, direction: "inbound", fromNumber: PHONE, toNumber: "+994125550000",
      provider: "asterisk", providerCallId: callId(54), callMode: "ai", status: "completed", wasAnswered: true, startedAt: new Date(), endedAt: new Date(),
      duration: 95 } })
    // A call whose transcript has not arrived yet: the block is simply not there.
    expect(await read()).toMatchObject({ id: call.id, duration: 95, transcript: [] })
    await admin.callLog.update({ where: { id: call.id }, data: { transcription: [
      "AI operator: Salam! Zeytun Pharmaceuticals, sifarişinizi deyin.", "Müştəri: Noşpa ampula, on qutu.", "AI operator: No-şpa on qutu, qeyd etdim. Başqa?",
      "Müştəri: Ketonal beş ədəd.", "Bu qədər.", "AI operator: Sifarişiniz qəbul olundu."].join("\n") } })
    expect((await read()).transcript).toEqual([
      { role: "agent", text: "Salam! Zeytun Pharmaceuticals, sifarişinizi deyin." },
      { role: "customer", text: "Noşpa ampula, on qutu." },
      { role: "agent", text: "No-şpa on qutu, qeyd etdim. Başqa?" },
      // A turn that ran over a line break stays one turn.
      { role: "customer", text: "Ketonal beş ədəd. Bu qədər." },
      { role: "agent", text: "Sifarişiniz qəbul olundu." },
    ])
    await admin.callLog.deleteMany({})
  })

  // Owner, 2026-10-30: the manager downloads the same PDF from the card, to forward it by hand.
  it("lets the manager download the order's PDF, and nobody else's", async () => {
    const { GET: pdfRoute } = await import("@/app/api/v1/pharmacy-orders/[id]/export/pdf/route")
    await saveCall(53, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(53) } })
    const response = await pdfRoute(json("GET", `/api/v1/pharmacy-orders/${order.id}/export/pdf`), params(order.id))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("application/pdf")
    expect(response.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent("Sifariş TS-1001.pdf")}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    expect(new TextDecoder("latin1").decode(bytes.slice(0, 5))).toBe("%PDF-")
    // An order of another organization is not found, even by its id and with the feature on.
    await admin.organization.update({ where: { id: OTHER }, data: { features: ["mtm", "sales", "pharmacy_phone_orders"] } })
    session.current = { user: { id: "user-other", organizationId: OTHER, role: "admin", email: "a@other.test", name: "Other" } }
    expect((await pdfRoute(json("GET", `/api/v1/pharmacy-orders/${order.id}/export/pdf`), params(order.id))).status).toBe(404)
  })

  it("tells the pharmacy of the manager's decision once, on the number it called from", async () => {
    const { notifyPharmacyOfDecision } = await import("@/lib/pharmacy-orders/manager-notice")
    await saveCall(50, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(50) } })
    const sender = async () => ({ id: "ch", organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
      businessAccountId: null, verifyToken: null, appSecret: null, displayName: null })
    const sent: Array<{ to: string; template: { name: string; components: Array<{ type: string; parameters: Array<{ text: string }> }> } }> = []
    const fetchOk = (async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body))
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 })
    }) as unknown as typeof fetch
    const notify = (deps: Parameters<typeof notifyPharmacyOfDecision>[3]) => notifyPharmacyOfDecision(app as unknown as PrismaClient, ZEYTUN, order.id, deps)

    // Still waiting for review: nothing to tell.
    expect(await notify({ fetch: fetchOk, sender })).toBeNull()
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { status: "confirmed", confirmedAt: new Date(), confirmedById: "user-zeytun" } })
    expect(await notify({ fetch: fetchOk, sender })).toMatchObject({ status: "sent", kind: "confirmed", messageId: "wamid.1" })
    expect(sent[0].to).toBe(PHONE.slice(1))
    expect(sent[0].template.name).toBe("phone_order_confirmed")
    expect(sent[0].template.components).toEqual([{ type: "body", parameters: [{ type: "text", text: "TS-1001" }, { type: "text", text: "125.00" }] }])
    // Once only.
    expect(await notify({ fetch: fetchOk, sender })).toBeNull()
    expect(sent).toHaveLength(1)

    // A refusal carries the manager's reason on one line, as Meta requires.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { status: "rejected", confirmedAt: null, confirmedById: null,
      rejectedAt: new Date(), rejectedById: "user-zeytun", rejectReason: "Anbarda\n\nyoxdur\t  hələ", pharmacyNotice: Prisma.DbNull } })
    expect(await notify({ fetch: fetchOk, sender })).toMatchObject({ status: "sent", kind: "rejected" })
    expect(sent[1].template.name).toBe("phone_order_rejected")
    expect(sent[1].template.components[0].parameters.map(item => item.text)).toEqual(["TS-1001", "Anbarda yoxdur hələ"])

    // Meta refuses: failed, with its code only.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { pharmacyNotice: Prisma.DbNull } })
    const fetchRefused = (async () => new Response(JSON.stringify({ error: { code: 131026, message: `Undeliverable to ${PHONE}` } }), { status: 400 })) as unknown as typeof fetch
    expect(await notify({ fetch: fetchRefused, sender })).toMatchObject({ status: "failed", error: "meta_131026" })
    expect(JSON.stringify((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyNotice)).not.toContain("501234567")

    // No WhatsApp channel.
    await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { pharmacyNotice: Prisma.DbNull } })
    expect(await notify({ fetch: fetchOk, sender: async () => null })).toMatchObject({ status: "not_connected", kind: "rejected" })
  })

  /* ─── Zeytun's 1C takes the confirmed order ───────────────────────── */

  const WAREHOUSE = "33333333-4444-4555-8666-777777777777"
  const PHARMACY = "55555555-6666-4777-8888-999999999999"
  // Zeytun's own method (its programmer, 2026-12-01), on the plain-HTTP service the balances come from.
  const CREATE = "http://1c.zeytun.test:6540/ztn_mobile/hs/zeytun_pharm/AcceptOrderPharmstore"
  const BALANCES = { organizationId: ZEYTUN, endpoint: "https://1c.zeytun.test/hs/AvailableBalances", username: "crm", password: "catalog-pw",
    request: { GUID: "44444444-5555-4666-8777-888888888888", METRO: false, Warehouse: WAREHOUSE } }
  /** The private directory beside the line's grant, as on the host: 0700, files 0600. */
  async function withErp(orders: Record<string, unknown> | null, run: (scopeKey: string) => Promise<void>,
    host: { balances?: typeof BALANCES; grant?: (scopeKey: string) => Record<string, unknown>; metroShops?: string } = {}) {
    const { zeytunBalanceScopeKey } = await import("@/lib/voice-agent/pharmacy/zeytun-balance-client")
    const balances = host.balances ?? BALANCES
    const directory = mkdtempSync(path.join(tmpdir(), "zeytun-erp-"))
    writeFileSync(path.join(directory, "zeytun-1c-connection.json"), JSON.stringify(balances), { mode: 0o600 })
    if (orders) writeFileSync(path.join(directory, "zeytun-1c-orders.json"), JSON.stringify(orders), { mode: 0o600 })
    process.env.ZEYTUN_INBOUND_PILOT_FILE = path.join(directory, "inbound-grant.json")
    if (host.grant) writeFileSync(process.env.ZEYTUN_INBOUND_PILOT_FILE, JSON.stringify(host.grant(zeytunBalanceScopeKey(balances))), { mode: 0o600 })
    if (host.metroShops !== undefined) writeFileSync(path.join(directory, "zeytun-metro-shops.json"), host.metroShops, { mode: 0o600 })
    erp.calls.length = 0
    try { await run(zeytunBalanceScopeKey(balances)) } finally {
      delete process.env.ZEYTUN_INBOUND_PILOT_FILE
      erp.answer = () => "no_answer"
      rmSync(directory, { recursive: true, force: true })
    }
  }
  const ORDERS = { organizationId: ZEYTUN, createEndpoint: CREATE, username: "crm-orders", password: "orders-pw", allowPlainHttp: true }
  const saveForErp = (n: number, scopeKey: string, lines: Parameters<typeof save>[1]["lines"]) => save(app as unknown as PrismaClient, {
    organizationId: ZEYTUN, providerCallId: callId(n), callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE,
    identification: "phone_unique", pharmacyName: "Nur Aptek", pharmacyGuid: PHARMACY, pharmacyAddress: "Bakı, Yasamal",
    catalog: { ...CATALOG, scopeKey }, lines,
  })
  const opened = async (id: string) => (await (await card.GET(json("GET", `/api/v1/pharmacy-orders/${id}`), params(id))).json()).data

  // Owner, 2026-10-30: «давай с нашей стороны сделаем» — confirm sends the order to 1C.
  it("confirms an order only once 1C has written it, shows a refusal line by line, and records what the manager changed", async () => {
    await withErp(ORDERS, async scopeKey => {
      await saveForErp(60, scopeKey, [LIST[0], LIST[1]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(60) }, include: { lines: { orderBy: { position: "asc" } } } })
      expect((await opened(order.id)).erp).toMatchObject({ connection: "on", state: null })

      // Five pieces of a product 1C sells by the box cannot go: 1C posts what it gets.
      const unit = await patch(order.id, { action: "confirm", revision: 1 })
      expect([unit.status, (await unit.json()).error]).toEqual([400, "erp_unit"])
      expect(erp.calls).toHaveLength(0)
      expect((await patch(order.id, { action: "remove_line", revision: 1, lineId: order.lines[1].id })).status).toBe(200)
      expect((await patch(order.id, { action: "set_quantity", revision: 2, lineId: order.lines[0].id, quantity: 12 })).status).toBe(200)

      // 1C refuses and writes nothing: the order waits, with 1C's own reason.
      erp.answer = () => ({ status: 200, json: { code: 2, Текст: "Qalıq çatmır: 8" } })
      const refused = (await (await patch(order.id, { action: "confirm", revision: 3 })).json()).data
      expect(refused).toMatchObject({ status: "pending_review", confirmedAt: null,
        erp: { state: "refused", errors: [{ code: "1c_2", position: null, text: "Qalıq çatmır: 8" }] } })
      expect(erp.calls).toHaveLength(1)
      // The body key for key as Zeytun's programmer gave it: METRO always false, the sum of exactly these lines.
      expect(erp.calls[0]).toEqual({ url: CREATE, authorization: `Basic ${Buffer.from("crm-orders:orders-pw").toString("base64")}`, body: {
        GUID: PHARMACY, METRO: false, Goods: [{ GUID: NOSPA, Количество: 12 }], Amount: 150, Warehouse: WAREHOUSE } })
      expect(Object.keys(erp.calls[0].body)).toEqual(["GUID", "METRO", "Goods", "Amount", "Warehouse"])
      expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).pharmacyNotice).toBeNull()

      // The manager fixes the line and confirms again. All 1C is known to answer is `code` 0: that is a written order.
      expect((await patch(order.id, { action: "set_quantity", revision: refused.revision, lineId: order.lines[0].id, quantity: 8 })).status).toBe(200)
      erp.answer = () => ({ status: 200, json: { code: 0 } })
      const confirmed = (await (await patch(order.id, { action: "confirm", revision: refused.revision + 1 })).json()).data
      expect(confirmed).toMatchObject({ status: "confirmed", confirmedBy: "Nigar", edits: 3, erp: { state: "created",
        document: { guid: null, number: null, existing: false }, differences: [] } })
      expect(erp.calls).toHaveLength(2)
      expect(erp.calls[1].body).toMatchObject({ Goods: [{ GUID: NOSPA, Количество: 8 }], Amount: 100 })
      const row = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })
      expect((row.managerEdits as Array<Record<string, unknown>>).map(edit => [edit.action, edit.position, edit.from, edit.to, edit.by])).toEqual([
        ["remove_line", 2, KETONAL, undefined, "user-zeytun"], ["set_quantity", 1, 10, 12, "user-zeytun"], ["set_quantity", 1, 12, 8, "user-zeytun"]])
      // Confirmed in 1C: nothing changes it any more.
      expect((await patch(order.id, { action: "set_quantity", revision: confirmed.revision, lineId: order.lines[0].id, quantity: 1 })).status).toBe(409)
    })
  })

  // Zeytun, 2026-12-01: 1C has no key of ours and cannot be asked; it drops a second order of the same sum within five minutes.
  it("never sends an order again by itself: after no clear answer the order is frozen until the manager says what 1C holds", async () => {
    await withErp(ORDERS, async scopeKey => {
      await saveForErp(61, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(61) }, include: { lines: true } })
      // The send times out: maybe written, maybe not. Nothing is sent a second time.
      erp.answer = () => "no_answer"
      const unknown = (await (await patch(order.id, { action: "confirm", revision: 1 })).json()).data
      expect(unknown).toMatchObject({ status: "pending_review", erp: { state: "unknown", error: "no_answer" } })
      expect(erp.calls.map(call => call.url)).toEqual([CREATE])
      // Frozen: the lines 1C may hold are not changed, the order is not rejected behind 1C's back,
      // and a plain «Подтвердить» (an old card, the voice) does not send it again.
      for (const action of [{ action: "set_quantity", lineId: order.lines[0].id, quantity: 3 }, { action: "reject", reason: "Dublikat" }, { action: "confirm" }]) {
        const response = await patch(order.id, { ...action, revision: unknown.revision })
        expect([response.status, (await response.json()).error]).toEqual([409, "erp_pending"])
      }
      await expect(byVoice("confirm_phone_order", { orderId: order.id, revision: unknown.revision }))
        .rejects.toMatchObject({ code: "CONFLICT", safeDetails: { reason: "erp_pending" } })
      expect(erp.calls).toHaveLength(1)
      // A late save from the call does not change the lines under 1C either.
      expect(await saveForErp(61, scopeKey, [{ ...LIST[0], quantity: 99 }])).toMatchObject({ status: "already_reviewed" })
      expect((await admin.pharmacyPhoneOrderLine.findFirstOrThrow({ where: { orderId: order.id } })).quantity).toBe(10)
      // Without the connection nothing can go, so the order is not confirmed in CRM alone.
      const file = path.join(path.dirname(process.env.ZEYTUN_INBOUND_PILOT_FILE!), "zeytun-1c-orders.json")
      const connection = readFileSync(file)
      rmSync(file)
      const offline = await patch(order.id, { action: "confirm", revision: unknown.revision, erp: "resend" })
      expect([offline.status, (await offline.json()).error]).toEqual([503, "erp_unavailable"])
      writeFileSync(file, connection, { mode: 0o600 })

      // While that order may be in 1C, the same pharmacy's next order for the same sum does not go:
      // 1C would take it for the repeat and write nothing.
      await saveForErp(62, scopeKey, [LIST[0]])
      const twin = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(62) } })
      const held = await patch(twin.id, { action: "confirm", revision: 1 })
      expect([held.status, (await held.json()).error]).toEqual([409, "erp_same_sum"])
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: twin.id } })).toMatchObject({ erpState: null, revision: 1 })
      expect(erp.calls).toHaveLength(1)

      // «Отправить в 1С ещё раз»: the manager's word sends the same order once more.
      erp.answer = () => ({ status: 200, json: { code: "0", data: { Документ: { Номер: "ЗК-000124" } } } })
      const settled = (await (await patch(order.id, { action: "confirm", revision: unknown.revision, erp: "resend" })).json()).data
      expect(settled).toMatchObject({ status: "confirmed", erp: { state: "created", document: { number: "ЗК-000124", existing: false }, differences: [] } })
      expect(erp.calls).toHaveLength(2)
      expect(erp.calls[1].body).toEqual(erp.calls[0].body)

      // Five minutes on, the twin goes as an order of its own.
      await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { erpAttemptAt: new Date(Date.now() - 7 * 60_000) } })
      // Its own send is left behind by a process that died: in flight it is not doubled, …
      await admin.pharmacyPhoneOrder.update({ where: { id: twin.id }, data: { erpState: "sending", erpAttemptAt: new Date() } })
      expect((await (await patch(twin.id, { action: "confirm", revision: 1, erp: "resend" })).json()).error).toBe("erp_pending")
      // … and once it is old, the card reads it as "no clear answer" and takes the manager's word.
      await admin.pharmacyPhoneOrder.update({ where: { id: twin.id }, data: { erpAttemptAt: new Date(Date.now() - 5 * 60_000) } })
      expect((await opened(twin.id)).erp.state).toBe("unknown")
      expect((await (await patch(twin.id, { action: "confirm", revision: 1 })).json()).error).toBe("erp_pending")
      // «Заказ уже в 1С»: the manager found it there. Confirmed as it was sent; 1C hears nothing.
      const found = (await (await patch(twin.id, { action: "confirm", revision: 1, erp: "exists" })).json()).data
      expect(found).toMatchObject({ status: "confirmed", confirmedBy: "Nigar",
        erp: { state: "created", document: { number: null, existing: true, manual: true } } })
      expect(erp.calls).toHaveLength(2)
      // The word is for an order that may be in 1C, not a way around sending one.
      await saveForErp(69, scopeKey, [{ ...LIST[0], quantity: 3 }])
      const fresh = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(69) } })
      expect((await patch(fresh.id, { action: "confirm", revision: 1, erp: "exists" })).status).toBe(409)
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: fresh.id } })).toMatchObject({ status: "pending_review", erpState: null })
    })
  })

  it("does not quietly skip 1C when its connection is set up wrongly, and works as before without one", async () => {
    // Plain HTTP only when the file says so; and a file of the earlier contract (a status method) is not read as this one.
    for (const wrong of [{ ...ORDERS, allowPlainHttp: false }, { ...ORDERS, statusEndpoint: "https://1c.zeytun.test/hs/orders/OrderStatus" }]) {
      await withErp(wrong, async scopeKey => {
        await admin.pharmacyPhoneOrder.deleteMany({})
        await saveForErp(63, scopeKey, [LIST[0]])
        const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(63) } })
        expect((await opened(order.id)).erp.connection).toBe("broken")
        const response = await patch(order.id, { action: "confirm", revision: 1 })
        expect([response.status, (await response.json()).error]).toEqual([503, "erp_unavailable"])
        expect(erp.calls).toHaveLength(0)
      })
    }
    await withErp({ ...ORDERS, allowPlainHttp: false, createEndpoint: CREATE.replace("http:", "https:") }, async scopeKey => {
      await saveForErp(68, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(68) } })
      expect((await opened(order.id)).erp.connection).toBe("on")
    })
    // A wrong login is a refusal that wrote nothing, not a "maybe".
    await withErp(ORDERS, async scopeKey => {
      await saveForErp(64, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(64) } })
      erp.answer = () => ({ status: 401 })
      expect((await (await patch(order.id, { action: "confirm", revision: 1 })).json()).data).toMatchObject({ status: "pending_review",
        erp: { state: "refused", errors: [{ code: "http_401", position: null }] } })
    })
    // No order connection: «Подтвердить» confirms in CRM alone, as before.
    await withErp(null, async scopeKey => {
      await saveForErp(65, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(65) } })
      expect((await (await patch(order.id, { action: "confirm", revision: 1 })).json()).data).toMatchObject({ status: "confirmed",
        erp: { connection: "off", state: null } })
      expect(erp.calls).toHaveLength(0)
    })
  })

  // Prod, 2026-12-01 (PR #1847): the line's 1C source is an organization of its own (zeytun-api-inspection), the orders
  // are Zeytun's. The warehouse is the line's because the grant takes Zeytun's orders from that very catalog.
  it("sends the warehouse of the line's own 1C source when the line's grant takes the orders from it, and nothing on any other", async () => {
    const SOURCE = "zeytun-1c-source"
    const balances = { ...BALANCES, organizationId: SOURCE }
    const lineGrant = (scopeKey: string) => ({ version: 1, enabled: true, purpose: "zeytun_line", id: "8b2f0c4e-0d7e-4c55-9d1e-6a1f3f0b2a11",
      organizationId: ZEYTUN, channelConfigId: "channel-line", issuedAt: "2026-10-27T00:00:00.000Z", approvalReference: "owner-2026-10-27",
      approvedSource: { organizationId: SOURCE, scopeKey }, orderOrganizationId: ZEYTUN })
    await withErp(ORDERS, async scopeKey => {
      await saveForErp(80, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(80) } })
      expect((await opened(order.id)).erp.connection).toBe("on")
      erp.answer = () => ({ status: 200, json: { code: 0 } })
      expect((await (await patch(order.id, { action: "confirm", revision: 1 })).json()).data).toMatchObject({ status: "confirmed",
        erp: { state: "created" } })
      expect(erp.calls).toHaveLength(1)
      expect(erp.calls[0].body).toMatchObject({ GUID: PHARMACY, METRO: false, Warehouse: WAREHOUSE })
    }, { balances, grant: lineGrant })
    // No grant; a grant that approves another catalog; one whose orders are another organization's: not the
    // line's warehouse. The connection is broken and 1C hears nothing — never «confirmed in CRM alone».
    const others: Array<((scopeKey: string) => Record<string, unknown>) | undefined> = [undefined,
      scopeKey => ({ ...lineGrant(scopeKey), approvedSource: { organizationId: SOURCE, scopeKey: "0".repeat(64) } }),
      scopeKey => ({ ...lineGrant(scopeKey), orderOrganizationId: "org-other" })]
    for (const [index, grant] of others.entries()) {
      await withErp(ORDERS, async scopeKey => {
        await saveForErp(81 + index, scopeKey, [LIST[0]])
        const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(81 + index) } })
        expect((await opened(order.id)).erp.connection).toBe("broken")
        const response = await patch(order.id, { action: "confirm", revision: 1 })
        expect([response.status, (await response.json()).error]).toEqual([503, "erp_unavailable"])
        expect(erp.calls).toHaveLength(0)
        expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).toMatchObject({ status: "pending_review", erpState: null })
      }, { balances, grant })
    }
  })

  // Samir (1C), 2026-12-02: the «Aptek Metro» shops are one 1C counterparty with a contract each — «для аптек
  // метро true а для других false». Their list is the private file beside the grant.
  it("sends METRO true for an «Aptek Metro» shop's order, false for any other pharmacy, and nothing on an unreadable shop list", async () => {
    const SHOP = "aaaaaaaa-2222-4333-8444-555555555555"
    const metroShops = JSON.stringify({ shops: [{ guid: SHOP.toUpperCase(), name: "Aptek Metro 28 May" }] })
    const saveFor = (n: number, scopeKey: string, pharmacyGuid: string, pharmacyName: string) => save(app as unknown as PrismaClient, {
      organizationId: ZEYTUN, providerCallId: callId(n), callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE,
      identification: "phone_unique", pharmacyName, pharmacyGuid, pharmacyAddress: null, catalog: { ...CATALOG, scopeKey }, lines: [LIST[0]],
    })
    const confirmed = async (n: number) => {
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(n) } })
      erp.answer = () => ({ status: 200, json: { code: 0 } })
      expect((await (await patch(order.id, { action: "confirm", revision: 1 })).json()).data).toMatchObject({ status: "confirmed", erp: { state: "created" } })
    }
    await withErp(ORDERS, async scopeKey => {
      await saveFor(86, scopeKey, SHOP, "Aptek Metro 28 May")
      await confirmed(86)
      await saveFor(87, scopeKey, PHARMACY, "Nur Aptek")
      await confirmed(87)
      expect(erp.calls.map(call => call.body)).toMatchObject([{ GUID: SHOP, METRO: true }, { GUID: PHARMACY, METRO: false }])
    }, { metroShops })
    // A shop list that is there but not the list: the send would have to guess METRO, so 1C hears nothing.
    await withErp(ORDERS, async scopeKey => {
      await saveFor(88, scopeKey, SHOP, "Aptek Metro 28 May")
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(88) } })
      expect((await opened(order.id)).erp.connection).toBe("broken")
      const response = await patch(order.id, { action: "confirm", revision: 1 })
      expect([response.status, (await response.json()).error]).toEqual([503, "erp_unavailable"])
      expect(erp.calls).toHaveLength(0)
    }, { metroShops: "{not json" })
  })

  // Owner, 2026-11-11 (разбор «гардрейлов»): «я из 92 Yasamal» с чужого номера — это слова, а не аптека заказа.
  it("does not confirm, send to 1C or confirm by voice an order whose pharmacy was only named on the call, until a manager confirms it", async () => {
    const YASAMAL = "00000096-aaaa-4bbb-8ccc-dddddddddddd"
    const company = await admin.company.create({ data: { organizationId: ZEYTUN, name: "92 Yasamal", externalSource: "zeytun_1c", externalId: YASAMAL } })
    const named = (n: number, scopeKey: string) => save(app as unknown as PrismaClient, {
      organizationId: ZEYTUN, providerCallId: callId(n), callStartedAt: "2026-10-24T06:42:00.000Z", callerPhoneE164: PHONE,
      identification: "named_matched", pharmacyName: "92 Yasamal", pharmacyGuid: YASAMAL, pharmacyAddress: null,
      catalog: { ...CATALOG, scopeKey }, lines: [LIST[0]],
    })
    // With 1C: «Подтвердить» refuses and 1C hears nothing — by the button and by voice.
    await withErp(ORDERS, async scopeKey => {
      await named(66, scopeKey)
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(66) } })
      const refused = await patch(order.id, { action: "confirm", revision: 1 })
      expect([refused.status, (await refused.json()).error]).toEqual([409, "pharmacy_unconfirmed"])
      await expect(byVoice("confirm_phone_order", { orderId: order.id, revision: 1 }))
        .rejects.toMatchObject({ code: "CONFLICT", safeDetails: { reason: "pharmacy_unconfirmed" } })
      expect(erp.calls).toHaveLength(0)
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } }))
        .toMatchObject({ status: "pending_review", erpState: null, revision: 1, confirmedAt: null })
      // The manager says it is this pharmacy: the same card, now the manager's choice — and the order goes.
      expect((await patch(order.id, { action: "set_pharmacy", revision: 1, companyId: company.id })).status).toBe(200)
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } }))
        .toMatchObject({ pharmacyIdentification: "manager_selected", pharmacyGuid: YASAMAL, companyId: company.id })
      erp.answer = () => ({ status: 200, json: { code: 0, data: { Создан: true,
        Документ: { Guid: "doc-96", Номер: "ЗК-000196", Дата: "20261111120000", Сумма: 125 },
        Товары: [{ Номенклатура: NOSPA, Количество: 10, Цена: 12.5, Сумма: 125 }] } } })
      const confirmed = (await (await patch(order.id, { action: "confirm", revision: 2 })).json()).data
      expect(confirmed).toMatchObject({ status: "confirmed", erp: { state: "created" } })
      expect(erp.calls).toHaveLength(1)
      expect(erp.calls[0].body).toMatchObject({ GUID: YASAMAL })
    })
    // Without 1C: the plain confirm refuses the same way, by the button and by voice.
    await withErp(null, async scopeKey => {
      await named(67, scopeKey)
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(67) } })
      const refused = await patch(order.id, { action: "confirm", revision: 1 })
      expect([refused.status, (await refused.json()).error]).toEqual([409, "pharmacy_unconfirmed"])
      await expect(byVoice("confirm_phone_order", { orderId: order.id, revision: 1 }))
        .rejects.toMatchObject({ code: "CONFLICT", safeDetails: { reason: "pharmacy_unconfirmed" } })
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } }))
        .toMatchObject({ status: "pending_review", confirmedAt: null })
      // Rejecting it needs no check: nothing reaches the pharmacy's history.
      expect((await patch(order.id, { action: "reject", revision: 1, reason: "dublikat" })).status).toBe(200)
    })
  })

  /* ─── The same work by voice (этап 5, owner 2026-11-10) ───────────── */

  /** What the voice receipt does on «Подтвердить»: the command inside its own transaction, effects after commit. */
  async function byVoice(actionType: Parameters<typeof import("@/lib/crm-commands/phone-order/phone-order-voice").runVoicePhoneOrderCommand>[1],
    payload: Record<string, unknown>) {
    const { runVoicePhoneOrderCommand } = await import("@/lib/crm-commands/phone-order/phone-order-voice")
    const { runWithTenant } = await import("@/lib/rls-context")
    const effects: Array<() => void | Promise<void>> = []
    const actor = { organizationId: ZEYTUN, userId: "user-zeytun", role: "admin" as const, source: "voice" as const }
    const result = await runWithTenant(ZEYTUN, () => app.$transaction(tx =>
      runVoicePhoneOrderCommand(actor, actionType, payload, { transaction: tx, postCommitEffects: effects })))
    return { result, effects }
  }

  it("changes a line by voice under the order's revision, and a draft the order outgrew writes nothing", async () => {
    await saveCall(70, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(70) }, include: { lines: { orderBy: { position: "asc" } } } })
    // The third line was never found: by voice the manager puts No-şpa on it and sets the count.
    const nospa = CATALOG.find(NOSPA)!
    await byVoice("update_phone_order_line", { orderId: order.id, revision: 1, lineId: order.lines[2].id, quantity: 2,
      externalId: NOSPA, itemCode: nospa.itemCode, productName: nospa.nameAz, sourceName: nospa.name, unitPrice: "12.5" })
    const after = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id }, include: { lines: { orderBy: { position: "asc" } } } })
    expect([after.revision, after.totalAmount?.toFixed(2)]).toEqual([3, "150.00"])
    expect([after.lines[2].status, after.lines[2].externalId, after.lines[2].quantity, after.lines[2].lineTotal?.toFixed(2)])
      .toEqual(["resolved", NOSPA, 2, "25.00"])
    expect((after.managerEdits as Array<Record<string, unknown>>).map(edit => [edit.action, edit.position, edit.by]))
      .toEqual([["pick_product", 3, "user-zeytun"], ["set_quantity", 3, "user-zeytun"]])

    // The receipt was prepared at revision 1; the order is at 3 now. Nothing is written.
    await expect(byVoice("update_phone_order_line", { orderId: order.id, revision: 1, lineId: order.lines[0].id, quantity: 99 }))
      .rejects.toMatchObject({ code: "STALE_WRITE", status: 409 })
    // A price the receipt showed that 1C no longer has: refused, not written at today's price.
    await expect(byVoice("update_phone_order_line", { orderId: order.id, revision: 3, lineId: order.lines[0].id,
      externalId: NOSPA, itemCode: nospa.itemCode, productName: nospa.nameAz, sourceName: nospa.name, unitPrice: "11.0" }))
      .rejects.toMatchObject({ code: "STALE_WRITE" })
    expect((await admin.pharmacyPhoneOrderLine.findFirstOrThrow({ where: { id: order.lines[0].id } })).quantity).toBe(10)
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).revision).toBe(3)

    // Add and remove a line, as the card does.
    await byVoice("add_phone_order_line", { orderId: order.id, revision: 3, externalId: NOSPA, itemCode: nospa.itemCode,
      productName: nospa.nameAz, sourceName: nospa.name, unitPrice: "12.5", quantity: 1, unit: "qutu" })
    await byVoice("remove_phone_order_line", { orderId: order.id, revision: 4, lineId: order.lines[1].id })
    const lines = await admin.pharmacyPhoneOrderLine.findMany({ where: { orderId: order.id }, orderBy: { position: "asc" } })
    expect(lines.map(line => [line.position, line.externalId, line.quantity])).toEqual([[1, NOSPA, 10], [3, NOSPA, 2], [4, NOSPA, 1]])
  })

  it("does not change an order by voice while its call is on the line, nor one of another organization", async () => {
    await saveCall(71, LIST)
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(71) }, include: { lines: true } })
    await admin.callLog.create({ data: { organizationId: ZEYTUN, provider: "asterisk", providerCallId: callId(71), direction: "inbound",
      fromNumber: PHONE, toNumber: "+994120000000", status: "in_progress", startedAt: new Date() } })
    await expect(byVoice("remove_phone_order_line", { orderId: order.id, revision: 1, lineId: order.lines[0].id }))
      .rejects.toMatchObject({ code: "CONFLICT", safeDetails: { reason: "call_in_progress" } })
    await admin.callLog.deleteMany({})
    const { runVoicePhoneOrderCommand } = await import("@/lib/crm-commands/phone-order/phone-order-voice")
    const { runWithTenant } = await import("@/lib/rls-context")
    await expect(runWithTenant(OTHER, () => app.$transaction(tx => runVoicePhoneOrderCommand(
      { organizationId: OTHER, userId: "user-other", role: "admin", source: "voice" }, "confirm_phone_order",
      { orderId: order.id, revision: 1 }, { transaction: tx, postCommitEffects: [] })))).rejects.toMatchObject({ code: "NOT_FOUND" })
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).revision).toBe(1)
  })

  it("confirms by voice without 1C in the receipt's transaction, and tells the pharmacy only after it commits", async () => {
    await withErp(null, async scopeKey => {
      await saveForErp(72, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(72) } })
      const { effects } = await byVoice("confirm_phone_order", { orderId: order.id, revision: 1 })
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).toMatchObject({
        status: "confirmed", confirmedById: "user-zeytun", erpState: null, pharmacyNotice: null })
      // The WhatsApp to the pharmacy waits for the commit: one effect, not yet run.
      expect(effects).toHaveLength(1)
      const { finishVoicePhoneOrderConfirm } = await import("@/lib/crm-commands/phone-order/phone-order-voice")
      const { runWithTenant } = await import("@/lib/rls-context")
      expect(await runWithTenant(ZEYTUN, () => finishVoicePhoneOrderConfirm(ZEYTUN, "user-zeytun", order.id))).toEqual({ erp: "none" })
    })
  })

  it("claims the 1C send with the receipt, sends it after the commit, and a rolled-back receipt claims nothing", async () => {
    await withErp(ORDERS, async scopeKey => {
      await saveForErp(73, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(73) } })
      const { runVoicePhoneOrderCommand, finishVoicePhoneOrderConfirm } = await import("@/lib/crm-commands/phone-order/phone-order-voice")
      const { runWithTenant } = await import("@/lib/rls-context")

      // The receipt's transaction fails after the claim (its own result could not be stored): the order stays untouched.
      await expect(runWithTenant(ZEYTUN, () => app.$transaction(async tx => {
        await runVoicePhoneOrderCommand({ organizationId: ZEYTUN, userId: "user-zeytun", role: "admin", source: "voice" },
          "confirm_phone_order", { orderId: order.id, revision: 1 }, { transaction: tx, postCommitEffects: [] })
        throw new Error("receipt result lost")
      }))).rejects.toThrow("receipt result lost")
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).toMatchObject({ erpState: null, revision: 1 })
      expect(erp.calls).toHaveLength(0)

      // The receipt commits: the order is claimed, nothing sent yet, the screen cannot send it a second time.
      const { effects } = await byVoice("confirm_phone_order", { orderId: order.id, revision: 1 })
      expect(effects).toHaveLength(0)
      const claimed = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })
      expect([claimed.status, claimed.erpState, claimed.revision]).toEqual(["pending_review", "sending", 2])
      expect(erp.calls).toHaveLength(0)
      expect((await (await patch(order.id, { action: "confirm", revision: 2 })).json()).error).toBe("erp_pending")

      // After the commit: 1C writes the document; the order is confirmed by the voice user.
      erp.answer = () => ({ status: 200, json: { code: 0, Номер: "ЗК-000200" } })
      expect(await runWithTenant(ZEYTUN, () => finishVoicePhoneOrderConfirm(ZEYTUN, "user-zeytun", order.id)))
        .toEqual({ erp: "created", document: expect.objectContaining({ number: "ЗК-000200" }) })
      expect(erp.calls.map(call => call.url)).toEqual([CREATE])
      expect(await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).toMatchObject({
        status: "confirmed", erpState: "created", confirmedById: "user-zeytun" })
      // A second finish (a replayed receipt) sends nothing more.
      expect(await runWithTenant(ZEYTUN, () => finishVoicePhoneOrderConfirm(ZEYTUN, "user-zeytun", order.id)))
        .toMatchObject({ erp: "created" })
      expect(erp.calls).toHaveLength(1)
    })
  })

  it("does not reject by voice an order 1C may already hold", async () => {
    await withErp(ORDERS, async scopeKey => {
      await saveForErp(74, scopeKey, [LIST[0]])
      const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { providerCallId: callId(74) } })
      await admin.pharmacyPhoneOrder.update({ where: { id: order.id }, data: { erpState: "unknown" } })
      await expect(byVoice("reject_phone_order", { orderId: order.id, revision: 1, reason: "Dublikat" }))
        .rejects.toMatchObject({ code: "CONFLICT", safeDetails: { reason: "erp_pending" } })
      expect((await admin.pharmacyPhoneOrder.findFirstOrThrow({ where: { id: order.id } })).status).toBe("pending_review")
    })
  })
})
