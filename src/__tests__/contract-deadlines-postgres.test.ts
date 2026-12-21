/**
 * «Сроки и обязательства» of a contract on a real Postgres, connected as an application role without
 * BYPASSRLS, the tables under the standard tenant policy and the CHECKs of the migration — the real
 * routes and the real reminder cron; only the browser session, the bell and the clock are stood in
 * (owner 2026-12-02, mock «Договор после подписи», «Давай»).
 *
 *  - A deadline is a day, every month, or after an event; the other side's obligations are watched
 *    the same way. The routes write each kind; the database refuses a deadline without a day that
 *    does not wait for an event, a monthly one without a first day, an unknown side.
 *  - «Готово» moves a monthly deadline to its next day past today and keeps it open, closes any
 *    other; «Наступило» gives a waiting deadline its day — counted in working days when asked. A
 *    second click on what is no longer there is refused, and nothing moves twice.
 *  - The reminder job holds each deadline to its own window, reminds the one who watches it — in the
 *    bell and by e-mail — and the admins and managers only of a deadline nobody watches; a deadline
 *    waiting for its event has no day and is not reminded.
 *  - The deadlines page reads «Мои» and one side; another organization's contract and deadline are
 *    not found.
 *  - «Из договора» (owner 2026-12-05, mock «Договоры: четыре экрана»): the end of a contract in force,
 *    the last day to object to its auto-renewal and the day an owed invoice is due are listed without
 *    anybody typing them, and each is gone when the contract or the invoice no longer says so — the
 *    real «Пусть продлевается» and «Не продлевать», a paid invoice, a terminated contract. Invoices
 *    are listed only for an organization with Finance and a reader who may read invoices; another
 *    organization sees none of it. A stored deadline says who added it and whether AI found it.
 *
 * Set CONTRACT_DEADLINES_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   CONTRACT_DEADLINES_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract
 * deadlines database gate»), where `CONTRACT_DEADLINES_DB_GATE=required` turns a missing URL into a
 * failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_DEADLINES_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_DEADLINES_DB_GATE === "required") {
  throw new Error("CONTRACT_DEADLINES_TEST_DATABASE_URL is required by the contract deadlines database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_DEADLINES_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_deadlines_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-deadlines-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.CRON_SECRET = "contract-deadlines-cron-secret"
  return { name, role, adminDb: db.toString() }
})

const outbox = vi.hoisted(() => ({
  bell: [] as Array<{ userId: string; entityId?: string; title?: string; message?: string; email?: boolean; type?: string }>,
}))
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn(async (n: { userId: string }) => { outbox.bell.push(n); return { id: `n-${outbox.bell.length}` } }),
}))

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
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
const MIGRATION = "20270109090000_contract_deadlines"
const RLS_TABLES = ["contracts", "contract_milestones", "audit_logs", "invoices"]

const ORG = "org-dl"
const OTHER = "org-dl-other"
const ADMIN = "user-dl-admin"
const MANAGER = "user-dl-manager"
const LEYLA = "user-dl-leyla" // a sales rep who watches deadlines
const RASIM = "user-dl-rasim" // another sales rep: reads contracts, watches none of these
const CONTRACT = "ctr-dl"
const FOREIGN = "ctr-dl-foreign"
const FOREIGN_DEADLINE = "ms-dl-foreign"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-deadlines-schema-")), "schema.prisma")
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
function statements(migration: string): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
  return text
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean)
}
const dayText = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null)

;(scratch ? describe : describe.skip)("«Сроки и обязательства» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let list!: typeof import("@/app/api/v1/contracts/[id]/milestones/route")
  let one!: typeof import("@/app/api/v1/contracts/[id]/milestones/[milestoneId]/route")
  let progress!: typeof import("@/app/api/v1/contracts/[id]/milestones/[milestoneId]/progress/route")
  let page!: typeof import("@/app/api/v1/contract-milestones/route")
  let automatic!: typeof import("@/app/api/v1/contract-milestones/automatic/route")
  let renewal!: typeof import("@/app/api/v1/contracts/[id]/auto-renewal/route")
  let cron!: typeof import("@/app/api/cron/contract-milestone-reminders/route")
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const req = (url: string, method: string, payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const create = (payload: Record<string, unknown>, contractId = CONTRACT) =>
    call(list.POST(req(`/api/v1/contracts/${contractId}/milestones`, "POST", payload), { params: Promise.resolve({ id: contractId }) }))
  const step = (milestoneId: string, s: "done" | "event", contractId = CONTRACT) =>
    call(progress.POST(req(`/api/v1/contracts/${contractId}/milestones/${milestoneId}/progress`, "POST", { step: s }), { params: Promise.resolve({ id: contractId, milestoneId }) }))
  const patch = (milestoneId: string, payload: Record<string, unknown>) =>
    call(one.PATCH(req(`/api/v1/contracts/${CONTRACT}/milestones/${milestoneId}`, "PATCH", payload), { params: Promise.resolve({ id: CONTRACT, milestoneId }) }))
  const read = (id: string) => bypass(() => prisma.contractMilestone.findUniqueOrThrow({ where: { id } }))
  const clock = (iso: string) => vi.setSystemTime(new Date(iso))
  const runCron = async () => {
    const res = await cron.POST(new NextRequest("http://localhost/api/cron/contract-milestone-reminders", { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET! } }))
    expect(res.status).toBe(200)
    return (await res.json()).data as { reminded: number; skipped: number; errors: number }
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-deadlines-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    const checks = statements(MIGRATION).filter((s) => /ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(s))
    expect(checks).toHaveLength(6)
    sql(scratch!.adminDb, checks.join(";\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })
    vi.useFakeTimers({ toFake: ["Date"] })
    clock("2026-12-02T09:00:00Z") // a Wednesday

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    list = await import("@/app/api/v1/contracts/[id]/milestones/route")
    one = await import("@/app/api/v1/contracts/[id]/milestones/[milestoneId]/route")
    progress = await import("@/app/api/v1/contracts/[id]/milestones/[milestoneId]/progress/route")
    page = await import("@/app/api/v1/contract-milestones/route")
    automatic = await import("@/app/api/v1/contract-milestones/automatic/route")
    renewal = await import("@/app/api/v1/contracts/[id]/auto-renewal/route")
    cron = await import("@/app/api/cron/contract-milestone-reminders/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true, contracts: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@dl.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@dl.test", name: "Menecer", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: LEYLA, organizationId: ORG, email: "leyla@dl.test", name: "Leyla", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: RASIM, organizationId: ORG, email: "rasim@dl.test", name: "Rasim", passwordHash: "x", role: "sales" } })
      await prisma.company.create({ data: { id: "co-dl", organizationId: ORG, name: "Xəzər Logistika MMC" } })
      await prisma.contract.create({
        data: { id: CONTRACT, organizationId: ORG, contractNumber: "XS/2026-0042", title: "Xidmət müqaviləsi", status: "active", currency: "AZN", companyId: "co-dl", startDate: new Date("2026-10-03"), endDate: new Date("2029-10-03") },
      })
      await prisma.contract.create({ data: { id: FOREIGN, organizationId: OTHER, contractNumber: "X-1", title: "Özgə", status: "active", currency: "AZN" } })
      await prisma.contractMilestone.create({ data: { id: FOREIGN_DEADLINE, organizationId: OTHER, contractId: FOREIGN, label: "Özgə müddət", dueAt: new Date("2026-12-03") } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  let monthly = ""
  let event = ""
  let theirs = ""
  let plain = ""
  let unwatched = ""

  it("the routes write each kind of deadline; a day is needed unless it waits for an event", async () => {
    as(MANAGER, "manager")
    const m = await create({ label: "Ay üzrə akt və e-qaimə", dueAt: "2026-12-05", repeat: "monthly", ownerUserId: LEYLA, remindDaysBefore: 2, clauseRef: "3.2" })
    expect(m.status).toBe(201)
    monthly = m.body.data.id
    const e = await create({ label: "30 % hesab", eventText: "İnteqrasiya bitdi", afterEventDays: 10, afterEventWorkingDays: true, ownerUserId: LEYLA })
    expect(e.status).toBe(201)
    event = e.body.data.id
    const t = await create({ label: "Müştəri aktı imzalayır", dueAt: "2026-12-01", party: "counterparty", ownerUserId: LEYLA, clauseRef: "4.2" })
    theirs = t.body.data.id
    const p = await create({ label: "Avans hesabı", dueAt: "2026-12-04", ownerUserId: LEYLA })
    plain = p.body.data.id
    const u = await create({ label: "Heç kimin müddəti", dueAt: "2026-12-03" })
    unwatched = u.body.data.id

    expect(await read(event)).toMatchObject({ dueAt: null, eventText: "İnteqrasiya bitdi", eventAt: null, afterEventDays: 10, afterEventWorkingDays: true, party: "ours" })
    expect(await read(theirs)).toMatchObject({ party: "counterparty", clauseRef: "4.2" })

    expect(await create({ label: "Tarixsiz" })).toMatchObject({ status: 400, body: { code: "DEADLINE_DATE" } })
    expect(await create({ label: "Aylıq tarixsiz", repeat: "monthly", eventText: "x" })).toMatchObject({ status: 400, body: { code: "DEADLINE_REPEAT" } })
    expect(await create({ label: "Özgə adam", dueAt: "2026-12-10", ownerUserId: "nobody" })).toMatchObject({ status: 400, body: { code: "OWNER_NOT_FOUND" } })
    // an edit may not leave a deadline without a day
    expect(await patch(plain, { dueAt: null })).toMatchObject({ status: 400, body: { code: "DEADLINE_DATE" } })
    expect(dayText((await read(plain)).dueAt)).toBe("2026-12-04")
  })

  it("the database itself refuses a deadline with no day and no event, a monthly one with no day, an unknown side", async () => {
    const set = (id: string, assignment: string) => bypass(() => prisma.$executeRawUnsafe(`UPDATE "contract_milestones" SET ${assignment} WHERE "id" = '${id}'`))
    await expect(set(plain, `"dueAt" = NULL`)).rejects.toThrow(/contract_milestones_due_check/)
    await expect(set(monthly, `"dueAt" = NULL, "eventText" = 'x'`)).rejects.toThrow(/contract_milestones_repeat_due_check/)
    await expect(set(plain, `"party" = 'them'`)).rejects.toThrow(/contract_milestones_party_check/)
    await expect(set(plain, `"repeat" = 'weekly'`)).rejects.toThrow(/contract_milestones_repeat_check/)
    await expect(set(plain, `"remindDaysBefore" = 91`)).rejects.toThrow(/contract_milestones_remind_check/)
    await expect(set(event, `"afterEventDays" = 366`)).rejects.toThrow(/contract_milestones_after_event_check/)
    expect(await read(plain)).toMatchObject({ party: "ours", repeat: null, remindDaysBefore: null })
  })

  it("the reminder job holds each deadline to its window and reminds the one who watches it — bell and e-mail", async () => {
    outbox.bell.length = 0
    const run = await runCron()
    // 02.12: theirs is overdue (01.12), plain is due in 2 days (7-day window), unwatched tomorrow,
    // monthly on 05.12 is 3 days off but asks for 2 — not yet; the event one has no day. The fourth is
    // the other organization's deadline of tomorrow: the job runs for every organization.
    expect(run).toMatchObject({ reminded: 4, errors: 0 })
    const byLabel = (needle: string) => outbox.bell.filter((n) => n.message?.includes(needle))
    expect(byLabel("Ay üzrə akt")).toHaveLength(0)
    expect(byLabel("30 % hesab")).toHaveLength(0)
    const overdue = byLabel("Müştəri aktı")
    expect(overdue.map((n) => n.userId)).toEqual([LEYLA])
    expect(overdue[0]).toMatchObject({ type: "warning", email: true })
    expect(overdue[0].title).toMatch(/Yoxlayın|Проверьте|Check/)
    expect(byLabel("Avans hesabı").map((n) => n.userId)).toEqual([LEYLA])
    // nobody watches it: the admins and managers, in the bell only
    const nobody = byLabel("Heç kimin")
    expect(nobody.map((n) => n.userId).sort()).toEqual([ADMIN, MANAGER].sort())
    expect(nobody.every((n) => n.email === undefined)).toBe(true)

    // the next day the monthly one is inside its 2 days
    clock("2026-12-03T09:00:00Z")
    outbox.bell.length = 0
    await runCron()
    expect(outbox.bell.filter((n) => n.message?.includes("Ay üzrə akt")).map((n) => n.userId)).toEqual([LEYLA])
  })

  it("«Готово» moves a monthly deadline to next month and keeps it open; a second click on the old day changes nothing", async () => {
    as(LEYLA, "sales")
    const first = await step(monthly, "done")
    expect(first.status).toBe(200)
    expect(first.body.data).toMatchObject({ status: "pending", lastRemindedAt: null })
    expect(dayText(first.body.data.dueAt)).toBe("2027-01-05")
    expect((await read(monthly)).metadata).toMatchObject({ done: [{ for: "2026-12-05T00:00:00.000Z" }] })

    const plainDone = await step(plain, "done")
    expect(plainDone.body.data).toMatchObject({ status: "completed" })
    expect(await step(plain, "done")).toMatchObject({ status: 409, body: { code: "DEADLINE_NOT_OPEN" } })

    // the journal of the contract says what was done
    const journal = await bypass(() => prisma.auditLog.findMany({ where: { entityType: "contract", entityId: CONTRACT }, select: { newValue: true, userId: true } }))
    expect(journal.map((j: { newValue: { deadline: string; step: string } }) => `${j.newValue.deadline}:${j.newValue.step}`)).toEqual(expect.arrayContaining(["Ay üzrə akt və e-qaimə:done", "Avans hesabı:done"]))
  })

  it("«Наступило» gives a waiting deadline its day in working days; it cannot happen twice; «Готово» waits for it", async () => {
    // a sales rep who only reads contracts marks only the deadlines they watch
    as(RASIM, "sales")
    expect(await step(event, "event")).toMatchObject({ status: 403, body: { code: "DEADLINE_FORBIDDEN" } })
    expect((await read(event)).eventAt).toBeNull()
    as(LEYLA, "sales")
    expect(await step(event, "done")).toMatchObject({ status: 409, body: { code: "DEADLINE_NOT_OPEN" } })
    const happened = await step(event, "event")
    expect(happened.status).toBe(200)
    // Thursday 03.12 + 10 working days = Thursday 17.12
    expect(dayText(happened.body.data.dueAt)).toBe("2026-12-17")
    expect(happened.body.data.eventAt).not.toBeNull()
    expect(await step(event, "event")).toMatchObject({ status: 409, body: { code: "DEADLINE_NOT_WAITING" } })
  })

  it("the deadlines page reads «Мои» and one side; another organization's contract and deadline are not found", async () => {
    as(LEYLA, "sales")
    const mine = await call(page.GET(req("/api/v1/contract-milestones?open=1&mine=1&pageSize=200", "GET"), { params: Promise.resolve({}) } as never))
    expect(mine.status).toBe(200)
    expect(mine.body.data.map((r: { label: string }) => r.label).sort()).toEqual(["30 % hesab", "Ay üzrə akt və e-qaimə", "Müştəri aktı imzalayır"].sort())
    expect(mine.body.data.find((r: { label: string }) => r.label === "Müştəri aktı imzalayır")).toMatchObject({ party: "counterparty", companyName: "Xəzər Logistika MMC", contractNumber: "XS/2026-0042" })
    const theirsOnly = await call(page.GET(req("/api/v1/contract-milestones?open=1&party=counterparty&pageSize=200", "GET"), { params: Promise.resolve({}) } as never))
    expect(theirsOnly.body.data.map((r: { label: string }) => r.label)).toEqual(["Müştəri aktı imzalayır"])
    const everybody = await call(page.GET(req("/api/v1/contract-milestones?open=1&pageSize=200", "GET"), { params: Promise.resolve({}) } as never))
    expect(everybody.body.data.map((r: { label: string }) => r.label)).not.toContain("Özgə müddət")

    expect((await create({ label: "x", dueAt: "2026-12-10" }, FOREIGN)).status).toBe(404)
    expect((await step(FOREIGN_DEADLINE, "done", FOREIGN)).status).toBe(404)
    expect(dayText((await read(FOREIGN_DEADLINE)).dueAt)).toBe("2026-12-03")
  })

  type AutoRow = { id: string; kind: string; dueAt: string; ownerUserId: string | null; ownerName: string | null; party: string; contractInForce: boolean; contractNumber: string | null; counterpartyName: string | null; invoice?: { number: string; amount: number; currency: string }; renewal?: { end: string; nextEnd: string; months: number } }
  const own = async () => {
    const res = await call(automatic.GET(req("/api/v1/contract-milestones/automatic", "GET"), { params: Promise.resolve({}) } as never))
    expect(res.status).toBe(200)
    return res.body.data as { rows: AutoRow[]; invoices: boolean; contracts: Array<{ id: string }>; contractsTotal: number }
  }
  const ids = (rows: AutoRow[]) => rows.map((row) => row.id)
  const decide = (contractId: string, action: "keep" | "stop") =>
    call(renewal.PUT(req(`/api/v1/contracts/${contractId}/auto-renewal`, "PUT", { action }), { params: Promise.resolve({ id: contractId }) }))

  it("«из договора»: a contract's end, the last day to object and an owed invoice are listed by themselves — and leave with them", async () => {
    clock("2026-12-05T09:00:00Z")
    const contract = (id: string, data: Record<string, unknown>) =>
      prisma.contract.create({ data: { id, organizationId: ORG, contractNumber: id, title: id, status: "active", currency: "AZN", companyId: "co-dl", createdBy: LEYLA, startDate: new Date("2026-01-08"), ...data } })
    const invoice = (id: string, data: Record<string, unknown>) =>
      prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: id, title: id, currency: "AZN", totalAmount: 1180, balanceDue: 1180, status: "sent", contractId: CONTRACT, dueDate: new Date("2026-11-28"), ...data } })
    await bypass(async () => {
      await contract("auto-end", { endDate: new Date("2026-12-20") })
      // renews for a year unless somebody objects thirty days before 07.01.2027 — by 08.12.2026
      await contract("auto-renew", { endDate: new Date("2027-01-07"), signedAt: new Date("2026-01-08"), autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 })
      await contract("auto-draft", { status: "draft", endDate: new Date("2026-12-15") })
      await contract("auto-leaving", { endDate: new Date("2026-12-25"), terminationDate: new Date("2026-12-10") })
      await contract("auto-next-year", { endDate: new Date("2027-06-01") })
      await contract("auto-closed", { status: "expired", endDate: new Date("2026-11-01") })
      await invoice("inv-owed", {})
      await invoice("inv-paid", { status: "paid", balanceDue: 0 })
      await invoice("inv-draft", { status: "draft" })
      await invoice("inv-called-off", { status: "cancelled" })
      await invoice("inv-no-contract", { contractId: null })
      await invoice("inv-far", { dueDate: new Date("2027-06-01") })
      await invoice("inv-of-closed", { contractId: "auto-closed", dueDate: new Date("2026-12-09") })
      // the other organization's: a contract ending next week and an invoice the client owes on
      await prisma.contract.update({ where: { id: FOREIGN }, data: { endDate: new Date("2026-12-12") } })
      await prisma.invoice.create({ data: { id: "inv-foreign", organizationId: OTHER, invoiceNumber: "F-1", title: "Özgə", currency: "AZN", totalAmount: 50, balanceDue: 50, status: "sent", contractId: FOREIGN, dueDate: new Date("2026-12-01") } })
    })

    // Contracts without Finance: the contract's own two dates, no invoice — and the answer says so.
    as(MANAGER, "manager")
    const bare = await own()
    expect(bare.invoices).toBe(false)
    expect(ids(bare.rows)).toEqual(["notice:auto-renew", "end:auto-end"])
    expect(bare.rows[0]).toMatchObject({ kind: "notice", party: "ours", ownerUserId: LEYLA, ownerName: "Leyla", contractNumber: "auto-renew", counterpartyName: "Xəzər Logistika MMC", contractInForce: true })
    expect(dayText(bare.rows[0].dueAt)).toBe("2026-12-08")
    expect(dayText(bare.rows[0].renewal!.end)).toBe("2027-01-07")
    expect(dayText(bare.rows[0].renewal!.nextEnd)).toBe("2028-01-07")
    expect(dayText(bare.rows[1].dueAt)).toBe("2026-12-20")
    // «Добавить срок» is offered the contracts that are not closed; the empty page learns there are contracts
    expect(bare.contracts.map((c) => c.id).sort()).toEqual([CONTRACT, "auto-draft", "auto-end", "auto-leaving", "auto-next-year", "auto-renew"].sort())
    expect(bare.contractsTotal).toBe(7)

    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, contracts: true, finance: true } } }))
    const full = await own()
    expect(full.invoices).toBe(true)
    // the owed invoice of the contract in force, and the one of an expired contract: no letter can be written from that one
    expect(ids(full.rows)).toEqual(["invoice:inv-owed", "notice:auto-renew", "invoice:inv-of-closed", "end:auto-end"])
    expect(full.rows[0]).toMatchObject({ kind: "invoice", party: "counterparty", contractInForce: true, contractNumber: "XS/2026-0042", invoice: { number: "inv-owed", amount: 1180, currency: "AZN" } })
    expect(full.rows[2]).toMatchObject({ contractInForce: false, ownerUserId: LEYLA })

    // a reader who may not read invoices gets the contract's dates only
    as("user-dl-buyer", "procurement")
    const buyer = await own()
    expect(buyer.invoices).toBe(false)
    expect(ids(buyer.rows)).toEqual(["notice:auto-renew", "end:auto-end"])

    // The rows leave with what made them. Paid:
    as(MANAGER, "manager")
    await bypass(() => prisma.invoice.update({ where: { id: "inv-owed" }, data: { status: "paid", balanceDue: 0 } }))
    expect(ids((await own()).rows)).toEqual(["notice:auto-renew", "invoice:inv-of-closed", "end:auto-end"])
    // «Пусть продлевается» — decided for this term, by the contract's own route:
    expect((await decide("auto-renew", "keep")).status).toBe(200)
    expect(ids((await own()).rows)).toEqual(["invoice:inv-of-closed", "end:auto-end"])
    // «Не продлевать» — the contract now ends on its day, and that day is listed instead:
    expect((await decide("auto-renew", "stop")).status).toBe(200)
    const stopped = await own()
    expect(ids(stopped.rows)).toEqual(["invoice:inv-of-closed", "end:auto-end", "end:auto-renew"])
    expect(dayText(stopped.rows[2].dueAt)).toBe("2027-01-07")
    // terminated:
    await bypass(() => prisma.contract.update({ where: { id: "auto-end" }, data: { status: "terminated" } }))
    expect(ids((await own()).rows)).toEqual(["invoice:inv-of-closed", "end:auto-renew"])
    // a contract that ended yesterday and nobody closed yet stays on the list, overdue
    clock("2027-01-08T09:00:00Z")
    expect(ids((await own()).rows)).toContain("end:auto-renew")
    clock("2026-12-05T09:00:00Z")
  })

  it("«из договора» stays inside the organization; a stored deadline says who added it and whether AI found it", async () => {
    await bypass(() => prisma.organization.update({ where: { id: OTHER }, data: { modules: { crm: true, contracts: true, finance: true } } }))
    as("user-dl-foreign", "admin", OTHER)
    const theirsOwn = await own()
    expect(ids(theirsOwn.rows)).toEqual(["invoice:inv-foreign", "end:ctr-dl-foreign"])
    expect(theirsOwn.contracts.map((c) => c.id)).toEqual([FOREIGN])
    expect(theirsOwn.contractsTotal).toBe(1)
    as(MANAGER, "manager")
    const ours = await own()
    expect(ids(ours.rows).join(" ")).not.toMatch(/foreign/)
    expect(ours.contracts.map((c) => c.id)).not.toContain(FOREIGN)

    const byHand = await create({ label: "Akt üzləşdirməsi", dueAt: "2026-12-11", ownerUserId: LEYLA })
    const byAi = await create({ label: "Sığorta polisinin surəti", dueAt: "2026-12-12", party: "counterparty", metadata: { foundByAi: true } })
    expect([byHand.status, byAi.status]).toEqual([201, 201])
    as(LEYLA, "sales")
    const everybody = await call(page.GET(req("/api/v1/contract-milestones?open=1&pageSize=200", "GET"), { params: Promise.resolve({}) } as never))
    const row = (label: string) => everybody.body.data.find((r: { label: string }) => r.label === label)
    expect(row("Akt üzləşdirməsi")).toMatchObject({ createdByName: "Menecer", foundByAi: false })
    expect(row("Sığorta polisinin surəti")).toMatchObject({ createdByName: "Menecer", foundByAi: true })
  })

  it("the job reminds once a calendar day and only while the contract is in force; on its own day a deadline is «today», the day after — overdue", async () => {
    await bypass(async () => {
      await prisma.contract.create({ data: { id: "ctr-dl-draft", organizationId: ORG, contractNumber: "XS/2027-0001", title: "Qaralama", status: "draft", currency: "AZN" } })
      await prisma.contract.create({ data: { id: "ctr-dl-closed", organizationId: ORG, contractNumber: "XS/2025-0009", title: "Xitam verilmiş", status: "terminated", currency: "AZN" } })
      await prisma.contractMilestone.create({ data: { organizationId: ORG, contractId: CONTRACT, label: "Bu günün müddəti", dueAt: new Date("2027-03-10"), ownerUserId: LEYLA } })
      await prisma.contractMilestone.create({ data: { organizationId: ORG, contractId: "ctr-dl-draft", label: "Qaralamanın müddəti", dueAt: new Date("2027-03-10"), ownerUserId: LEYLA } })
      await prisma.contractMilestone.create({ data: { organizationId: ORG, contractId: "ctr-dl-closed", label: "Bağlanmış müqavilənin müddəti", dueAt: new Date("2027-03-01"), ownerUserId: LEYLA } })
    })
    const told = (needle: string) => outbox.bell.filter((n) => n.message?.includes(needle))
    const pageOf = async (query: string) => {
      const res = await call(page.GET(req(`/api/v1/contract-milestones?${query}&pageSize=200`, "GET"), { params: Promise.resolve({}) } as never))
      return res.body.data as Array<{ label: string; isOverdue: boolean }>
    }
    as(MANAGER, "manager")

    // the morning of its day: a reminder, not a warning — and the page lists it under «upcoming», not «overdue»
    clock("2027-03-10T08:00:00Z")
    outbox.bell.length = 0
    await runCron()
    expect(told("Bu günün müddəti").map((n) => [n.userId, n.type])).toEqual([[LEYLA, "info"]])
    // a draft's deadlines have not started and a closed contract's are over: nobody is told
    expect(told("Qaralamanın müddəti")).toHaveLength(0)
    expect(told("Bağlanmış müqavilənin müddəti")).toHaveLength(0)
    expect((await pageOf("overdue=true")).map((r) => r.label)).not.toContain("Bu günün müddəti")
    expect((await pageOf("upcoming=7")).find((r) => r.label === "Bu günün müddəti")).toMatchObject({ isOverdue: false })

    // the same day again: nothing
    clock("2027-03-10T20:00:00Z")
    outbox.bell.length = 0
    await runCron()
    expect(told("Bu günün müddəti")).toHaveLength(0)

    // the next day, a second EARLIER than yesterday's run — under 24 hours, and still its day's reminder; now overdue
    clock("2027-03-11T07:59:59Z")
    outbox.bell.length = 0
    await runCron()
    expect(told("Bu günün müddəti").map((n) => [n.userId, n.type])).toEqual([[LEYLA, "warning"]])
    expect((await pageOf("overdue=true")).find((r) => r.label === "Bu günün müddəti")).toMatchObject({ isOverdue: true })
    expect((await pageOf("upcoming=7")).map((r) => r.label)).not.toContain("Bu günün müddəti")

    // the draft is signed: its deadline is reminded from then on
    await bypass(() => prisma.contract.update({ where: { id: "ctr-dl-draft" }, data: { status: "active" } }))
    clock("2027-03-12T08:00:00Z")
    outbox.bell.length = 0
    await runCron()
    expect(told("Qaralamanın müddəti").map((n) => n.userId)).toEqual([LEYLA])
    expect(told("Bağlanmış müqavilənin müddəti")).toHaveLength(0)
  })

  it("a monthly deadline set on the 31st is due on 28 February and on 31 March again", async () => {
    as(MANAGER, "manager")
    const made = await create({ label: "Ayın son günü hesabat", dueAt: "2027-01-31", repeat: "monthly", ownerUserId: LEYLA })
    expect(made.status).toBe(201)
    const id = made.body.data.id
    clock("2027-01-31T09:00:00Z")
    expect(dayText((await step(id, "done")).body.data.dueAt)).toBe("2027-02-28")
    clock("2027-02-28T09:00:00Z")
    expect(dayText((await step(id, "done")).body.data.dueAt)).toBe("2027-03-31")
    clock("2027-03-31T09:00:00Z")
    expect(dayText((await step(id, "done")).body.data.dueAt)).toBe("2027-04-30")
    // moved by hand to the 10th: that is its day from now on
    expect((await patch(id, { dueAt: "2027-04-10" })).status).toBe(200)
    clock("2027-04-10T09:00:00Z")
    expect(dayText((await step(id, "done")).body.data.dueAt)).toBe("2027-05-10")
  })
})
