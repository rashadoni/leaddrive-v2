/**
 * «Автопродление» of a contract on a real Postgres, connected as an application role without
 * BYPASSRLS, the tables under the standard tenant policy and the CHECKs of the migration — the real
 * finance deadline job, the real routes and the real reminder cron; only the browser session, the
 * bell, the e-mail and the clock are stood in (owner 2026-12-01, mock «Автопродление», «Давай»).
 *
 *  - The day after its last day a contract that renews by itself gets its next term: the same row
 *    and number, the end moved by the months of its clause, one term's amount added, the move in the
 *    audit log as the system's, the reminders of the new term scheduled. On its last day nothing
 *    moves. A contract several terms behind is brought to today one term at a time.
 *  - A plain contract, one told «не продлевать», and one with a termination date end as before.
 *  - The reminders count from the last day to object — 30, 14 and 7 days before it — and say when
 *    it renews and until when one may object; the e-mail opens the contract, not the renewal window.
 *  - The card's buttons: «включить / изменить» is a term of the contract (an administrator's on a
 *    signed one, back to draft on an approved one — after the person has seen that), «не продлевать»,
 *    «включить снова» and «пусть продлевается» are decisions about the term, written with a name.
 *  - Another organization's contract is not found; a closed one and one without an end are refused.
 *  - The database itself refuses a renewal without its terms or without an end date.
 *  - Nobody is reminded to renew a contract that is being terminated or is not in force; the form
 *    reschedules the reminders only when the last day really moved, and the prices that ran until
 *    the old last day follow it. «Ending soon» for the AI proposal, the advisor and the analytics
 *    is not a contract that renews by itself or is being terminated.
 *
 * Set CONTRACT_AUTO_RENEWAL_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55497:5432 postgres:16
 *   CONTRACT_AUTO_RENEWAL_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55497/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract
 * auto-renewal database gate»), where `CONTRACT_AUTO_RENEWAL_DB_GATE=required` turns a missing URL
 * into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { autoRenewView, termsOfAmount } from "@/lib/clm/contract-auto-renewal"

const adminUrl = process.env.CONTRACT_AUTO_RENEWAL_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_AUTO_RENEWAL_DB_GATE === "required") {
  throw new Error("CONTRACT_AUTO_RENEWAL_TEST_DATABASE_URL is required by the contract auto-renewal database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_AUTO_RENEWAL_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_auto_renewal_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-auto-renewal-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.CRON_SECRET = "contract-auto-renewal-cron-secret"
  return { name, role, adminDb: db.toString() }
})

const outbox = vi.hoisted(() => ({
  bell: [] as Array<{ userId: string; entityId?: string; title?: string; message?: string }>,
  mail: [] as Array<{ to: string; subject: string; html: string }>,
}))
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn(async (n: { userId: string; entityId?: string; title?: string; message?: string }) => { outbox.bell.push(n); return { id: `n-${outbox.bell.length}` } }),
}))
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => { outbox.mail.push(m); return { success: true } }),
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
const MIGRATION = "20270108090000_contract_auto_renewal"
const RLS_TABLES = [
  "contracts", "contract_versions", "contract_files", "contract_approval_stages", "contract_renewal_alerts", "contract_documents",
  "esign_envelopes", "esign_signers", "esign_audit_events", "audit_logs",
]

const ORG = "org-auto"
const OTHER = "org-auto-other"
const ADMIN = "user-auto-admin"
const MANAGER = "user-auto-manager"
const AUTHOR = "user-auto-author" // a sales rep who made the contract
const AUTO = "ctr-auto" // a year to 31.12.2026, renews for 12 months, 30 days of notice, made by AUTHOR
const PLAIN = "ctr-plain" // the same year, no such clause
const STOPPED = "ctr-stop" // renews by itself until somebody says «не продлевать»
const LATE = "ctr-late" // a quarter that ended on 30.06.2026 and renews by quarters: two terms behind
const LEAVING = "ctr-leaving" // renews by itself, but is terminated from 01.01.2027
const DRAFT = "ctr-draft" // a draft with the clause: its term does not run
const APPROVED = "ctr-approved" // approved, not yet signed
const OPEN = "ctr-open" // in force, no end date
const ENDED = "ctr-ended" // «Истёк»
const ENABLE = "ctr-enable" // in force to 31.03.2027, no clause yet
const FOREIGN = "ctr-foreign" // the other organization's, renews by itself

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-auto-renewal-schema-")), "schema.prisma")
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
/** The statements of a migration, comments dropped. `db push` builds the columns; the CHECKs are what it leaves out. */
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
const day = (text: string) => new Date(`${text}T00:00:00.000Z`)
const dayText = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null)

;(scratch ? describe : describe.skip)("«Автопродление» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let autoRenewal!: typeof import("@/app/api/v1/contracts/[id]/auto-renewal/route")
  let detail!: typeof import("@/app/api/v1/contracts/[id]/route")
  let renew!: typeof import("@/app/api/v1/contracts/[id]/renew/route")
  let alerts!: typeof import("@/app/api/cron/renewal-alerts/route")
  let runDeadlineJob!: typeof import("@/lib/cron/finance-deadline-job").runFinanceDeadlineJob
  let upsertRenewalAlerts!: typeof import("@/lib/contract-lifecycle/upsert-renewal-alerts").upsertRenewalAlerts
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // The exported prisma is untyped (CLAUDE.md, «Память тайпчека»), so are the rows it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
  const req = (url: string, method: string, payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const put = (id: string, payload: Record<string, unknown>) => call(autoRenewal.PUT(req(`/api/v1/contracts/${id}/auto-renewal`, "PUT", payload), ctx(id)))
  const card = (id: string) => call(detail.GET(req(`/api/v1/contracts/${id}`, "GET"), ctx(id))).then((r) => r.body.data)
  const row = (id: string) => bypass(() => prisma.contract.findUniqueOrThrow({
    where: { id },
    select: {
      status: true, endDate: true, valueAmount: true, autoRenew: true, autoRenewMonths: true, autoRenewNoticeDays: true, autoRenewTermAmount: true,
      autoRenewCount: true, autoRenewedAt: true, autoRenewStoppedAt: true, autoRenewStoppedBy: true, autoRenewKeptFor: true,
    },
  }))
  /** The reminders still to come, as «window → day». */
  const pending = async (contractId: string) => {
    const rows = await bypass(() => prisma.contractRenewalAlert.findMany({ where: { contractId, status: "pending" }, orderBy: { daysBeforeExpiry: "desc" }, select: { daysBeforeExpiry: true, dueAt: true } }))
    return Object.fromEntries(rows.map((r: { daysBeforeExpiry: number; dueAt: Date }) => [r.daysBeforeExpiry, dayText(r.dueAt)]))
  }
  const audit = (contractId: string) => bypass(() => prisma.auditLog.findMany({ where: { entityType: "contract", entityId: contractId }, orderBy: { createdAt: "asc" }, select: { organizationId: true, userId: true, oldValue: true, newValue: true } }))
  const clock = (iso: string) => vi.setSystemTime(new Date(iso))
  /** Run the job as the scheduler would at that moment — only `Date` is moved. */
  async function runJobAt(iso: string) {
    clock(iso)
    const run = await runDeadlineJob()
    expect(run).toMatchObject({ status: "completed" })
    return (run as unknown as { value: { expiredContracts: number; autoRenewedContracts: number; terminatedContracts: number; expiringContracts: number } }).value
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-auto-renewal-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration's own rules: every CHECK of it, in its own order.
    const checks = statements(MIGRATION).filter((s) => /ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(s))
    expect(checks).toHaveLength(5)
    sql(scratch!.adminDb, checks.join(";\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    // Nothing may leave the process: no organization here set up Telegram.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })
    vi.useFakeTimers({ toFake: ["Date"] })
    clock("2026-11-10T08:00:00Z")

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    autoRenewal = await import("@/app/api/v1/contracts/[id]/auto-renewal/route")
    detail = await import("@/app/api/v1/contracts/[id]/route")
    renew = await import("@/app/api/v1/contracts/[id]/renew/route")
    alerts = await import("@/app/api/cron/renewal-alerts/route")
    runDeadlineJob = (await import("@/lib/cron/finance-deadline-job")).runFinanceDeadlineJob
    upsertRenewalAlerts = (await import("@/lib/contract-lifecycle/upsert-renewal-alerts")).upsertRenewalAlerts

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true, contracts: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@auto.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@auto.test", name: "Menecer", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: AUTHOR, organizationId: ORG, email: "author@auto.test", name: "Satıcı", passwordHash: "x", role: "sales" } })
      await prisma.company.create({ data: { id: "co-auto", organizationId: ORG, name: "Müştəri MMC" } })
      const base = { organizationId: ORG, currency: "AZN", companyId: "co-auto", renderedBody: "<p>Şərtlər</p>", bodyHtml: "<p>Şərtlər</p>" }
      const year = { status: "active", signedAt: day("2026-01-01"), startDate: day("2026-01-01"), endDate: day("2026-12-31") }
      const clause = { autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 }
      await prisma.contract.create({ data: { ...base, ...year, ...clause, id: AUTO, contractNumber: "AR-1", title: "Xidmət", valueAmount: 12_000, createdBy: AUTHOR } })
      await prisma.contract.create({ data: { ...base, ...year, id: PLAIN, contractNumber: "AR-2", title: "Adi", valueAmount: 5_000 } })
      await prisma.contract.create({ data: { ...base, ...year, ...clause, id: STOPPED, contractNumber: "AR-3", title: "Dayandırılan", valueAmount: 6_000 } })
      await prisma.contract.create({
        data: { ...base, id: LATE, contractNumber: "AR-4", title: "Rüblük", status: "active", signedAt: day("2026-04-01"), startDate: day("2026-04-01"), endDate: day("2026-06-30"), valueAmount: 3_000, autoRenew: true, autoRenewMonths: 3, autoRenewNoticeDays: 0 },
      })
      await prisma.contract.create({
        data: { ...base, ...year, ...clause, id: LEAVING, contractNumber: "AR-5", title: "Xitam", valueAmount: 900, terminationDate: day("2027-01-01"), terminationReason: "mutual_agreement" },
      })
      await prisma.contract.create({ data: { ...base, ...clause, id: DRAFT, contractNumber: "AR-6", title: "Qaralama", status: "draft", startDate: day("2025-12-01"), endDate: day("2026-11-30"), valueAmount: 700 } })
      await prisma.contract.create({ data: { ...base, id: APPROVED, contractNumber: "AR-7", title: "Razılaşdırılmış", status: "approved", startDate: day("2026-07-01"), endDate: day("2027-06-30"), valueAmount: 1_000 } })
      await prisma.contractApprovalStage.create({ data: { organizationId: ORG, contractId: APPROVED, order: 1, label: "Direktor", assigneeRole: "admin", status: "approved" } })
      await prisma.contract.create({ data: { ...base, id: OPEN, contractNumber: "AR-8", title: "Müddətsiz", status: "active", signedAt: day("2026-01-01"), startDate: day("2026-01-01"), valueAmount: 400 } })
      await prisma.contract.create({ data: { ...base, id: ENDED, contractNumber: "AR-9", title: "Bitmiş", status: "expired", signedAt: day("2025-07-01"), startDate: day("2025-07-01"), endDate: day("2026-06-30"), valueAmount: 300 } })
      await prisma.contract.create({
        data: { ...base, id: ENABLE, contractNumber: "AR-10", title: "Qoşulacaq", status: "active", signedAt: day("2026-04-01"), startDate: day("2026-04-01"), endDate: day("2027-03-31"), valueAmount: 2_400 },
      })
      await prisma.contract.create({
        data: { ...year, ...clause, id: FOREIGN, organizationId: OTHER, contractNumber: "AR-1", title: "Özgə", currency: "AZN", valueAmount: 100, renderedBody: "<p>x</p>" },
      })
      // The reminders as saving each contract leaves them.
      for (const id of [AUTO, PLAIN, STOPPED, ENABLE]) {
        const contract = await prisma.contract.findUniqueOrThrow({ where: { id }, select: { endDate: true } })
        await upsertRenewalAlerts(ORG, id, contract.endDate, new Date())
      }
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

  // ── the database's own rules ────────────────────────────────────────────────────────────────

  it("the database refuses a renewal without its terms, without an end date, or out of range", async () => {
    const set = (id: string, assignment: string) => bypass(() => prisma.$executeRawUnsafe(`UPDATE "contracts" SET ${assignment} WHERE "id" = '${id}'`))
    await expect(set(PLAIN, `"autoRenew" = true`)).rejects.toThrow(/contracts_auto_renew_terms_check/)
    await expect(set(OPEN, `"autoRenew" = true, "autoRenewMonths" = 12, "autoRenewNoticeDays" = 30`)).rejects.toThrow(/contracts_auto_renew_end_date_check/)
    await expect(set(AUTO, `"endDate" = NULL`)).rejects.toThrow(/contracts_auto_renew_end_date_check/)
    await expect(set(PLAIN, `"autoRenewMonths" = 0`)).rejects.toThrow(/contracts_auto_renew_months_check/)
    await expect(set(PLAIN, `"autoRenewMonths" = 121`)).rejects.toThrow(/contracts_auto_renew_months_check/)
    await expect(set(PLAIN, `"autoRenewNoticeDays" = 366`)).rejects.toThrow(/contracts_auto_renew_notice_check/)
    await expect(set(PLAIN, `"autoRenewCount" = -1`)).rejects.toThrow(/contracts_auto_renew_count_check/)
    expect(await row(PLAIN)).toMatchObject({ autoRenew: false, autoRenewMonths: null, autoRenewNoticeDays: null, autoRenewCount: 0 })
  })

  // ── the reminders ──────────────────────────────────────────────────────────────────────────

  it("the reminders of a contract that renews by itself count from the last day to object; a plain one's from its end", async () => {
    // 31.12.2026 less 30 days of notice is 01.12.2026; on 10.11 the 30-day reminder is already behind.
    expect(await pending(AUTO)).toEqual({ 14: "2026-11-17", 7: "2026-11-24" })
    expect(await pending(PLAIN)).toEqual({ 30: "2026-12-01", 14: "2026-12-17", 7: "2026-12-24" })
  })

  it("the reminder says when it renews and until when one may object, and opens the contract — not the renewal window", async () => {
    clock("2026-11-17T09:00:00Z")
    const res = await alerts.POST(new NextRequest("http://localhost/api/cron/renewal-alerts", { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET! } }))
    expect(res.status).toBe(200)
    // Due on 17.11: the 14-day reminders of the two contracts that renew by themselves.
    expect((await res.json()).data).toMatchObject({ processed: 2, errors: 0 })

    // To the person who made the contract, as any reminder.
    const bell = outbox.bell.filter((n) => n.entityId === AUTO)
    expect(bell.map((n) => n.userId)).toEqual([AUTHOR])
    expect(bell[0].title).toContain("AR-1")
    for (const words of ["01.01.2027", "12", "01.12.2026", "14"]) expect(bell[0].message).toContain(words)
    const mail = outbox.mail.filter((m) => m.to === "author@auto.test")
    expect(mail).toHaveLength(1)
    expect(mail[0].html).toContain(`/contracts/${AUTO}"`)
    expect(mail[0].html).not.toContain("renew=1")
    // …and without an author, to the admins and managers.
    expect(outbox.bell.filter((n) => n.entityId === STOPPED).map((n) => n.userId).sort()).toEqual([ADMIN, MANAGER])
    expect(await pending(AUTO)).toEqual({ 7: "2026-11-24" })
    clock("2026-11-10T08:00:00Z")
  })

  it("nobody is reminded to renew a contract that is being terminated or is not in force — and the form with the same end date brings nothing back", async () => {
    const GOING = "ctr-plain-going"
    const schedule = async (id: string) => {
      const contract = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id }, select: { endDate: true } }))
      await bypass(() => upsertRenewalAlerts(ORG, id, contract.endDate, new Date()))
      return pending(id)
    }
    // terminated from 01.01, a draft, approved and not signed, «Истёк»: nothing is scheduled
    for (const id of [LEAVING, DRAFT, APPROVED, ENDED]) expect(await schedule(id)).toEqual({})

    // a plain contract in force is reminded — until it gets a termination date
    await bypass(() => prisma.contract.create({
      data: { id: GOING, organizationId: ORG, contractNumber: "AR-12", title: "Gedən", status: "active", currency: "AZN", companyId: "co-auto", signedAt: day("2026-01-01"), startDate: day("2026-01-01"), endDate: day("2026-12-31") },
    }))
    expect(await schedule(GOING)).toEqual({ 30: "2026-12-01", 14: "2026-12-17", 7: "2026-12-24" })
    await bypass(() => prisma.contract.update({ where: { id: GOING }, data: { terminationDate: day("2026-12-15"), terminationReason: "mutual_agreement" } }))
    expect(await schedule(GOING)).toEqual({})

    // The form always sends the end date. Saving a note on the contract being terminated schedules nothing…
    as(ADMIN, "admin")
    const save = (id: string, payload: Record<string, unknown>) => call(detail.PUT(req(`/api/v1/contracts/${id}`, "PUT", payload), ctx(id)))
    expect((await save(LEAVING, { notes: "Müştəri ilə danışıldı", endDate: "2026-12-31" })).status).toBe(200)
    // …and on the morning a reminder falls due, before the job has sent it, does not withdraw it.
    clock("2026-12-01T05:00:00Z")
    expect((await save(PLAIN, { notes: "Zəng edildi", endDate: "2026-12-31" })).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 300)) // the reminders are rescheduled after the answer
    expect(await pending(LEAVING)).toEqual({})
    expect(await pending(PLAIN)).toEqual({ 30: "2026-12-01", 14: "2026-12-17", 7: "2026-12-24" })

    await bypass(() => prisma.contract.delete({ where: { id: GOING } }))
    clock("2026-11-10T08:00:00Z")
  })

  it("«ending soon» for the AI proposal, the advisor and the analytics is a contract that really runs out: not one that renews by itself or is being terminated", async () => {
    const GOING = "ctr-plain-going"
    const RENEWING = "ctr-plain-renewing"
    const { findContractsForRenewal } = await import("@/lib/ai/renewal")
    const { collectContractSignals } = await import("@/lib/ai/advisor/signals")
    const { computeContractAnalytics } = await import("@/lib/contract-lifecycle/analytics")
    const plain = { organizationId: ORG, currency: "AZN", companyId: "co-auto", signedAt: day("2026-01-01"), startDate: day("2026-01-01"), endDate: day("2026-12-31") }
    await bypass(async () => {
      // no clause of its own, terminated from 20.12 — and one whose renewal is already drafted
      await prisma.contract.create({ data: { ...plain, id: GOING, contractNumber: "AR-12", title: "Gedən", status: "active", terminationDate: day("2026-12-20"), terminationReason: "mutual_agreement" } })
      await prisma.contract.create({ data: { ...plain, id: RENEWING, contractNumber: "AR-13", title: "Uzadılır", status: "renewing" } })
    })
    // Thirty days before 31.12: AUTO, STOPPED and LEAVING renew by their clause, GOING is leaving.
    clock("2026-12-01T09:00:00Z")
    const now = new Date()

    const proposals = await bypass(() => findContractsForRenewal(ORG, now))
    expect(proposals.map((c: { id: string }) => c.id)).toEqual([PLAIN])

    const signals = await bypass(() => collectContractSignals(ORG, [{ key: "contracts", label: "Contracts", moduleId: "contracts", status: "active" }], now))
    const nearRenewal = signals.filter((s: { id: string }) => s.id.startsWith("contracts:renewal:")).map((s: { entityId: string }) => s.entityId).sort()
    expect(nearRenewal).toEqual([PLAIN, RENEWING].sort())

    const analytics = await bypass(() => computeContractAnalytics(ORG))
    expect(analytics.summary.expiringSoon).toBe(2)

    await bypass(() => prisma.contract.deleteMany({ where: { id: { in: [GOING, RENEWING] } } }))
    clock("2026-11-10T08:00:00Z")
  })

  // ── the card ─────────────────────────────────────────────────────────────────────────────────

  it("«what to do now» asks to decide within thirty days of the last day to object, until somebody says «пусть продлевается»", async () => {
    as(MANAGER, "manager")
    const before = await card(AUTO)
    expect(before).toMatchObject({ autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30, autoRenewCount: 0 })
    const view = autoRenewView(before, new Date())
    expect(view).toMatchObject({ state: "on", daysToDeadline: 21, decide: true, late: false })
    expect(view.state === "on" && [dayText(view.deadline), dayText(view.renewsOn), dayText(view.nextEnd)]).toEqual(["2026-12-01", "2027-01-01", "2027-12-31"])

    expect(await put(AUTO, { action: "keep" })).toMatchObject({ status: 200, body: { data: { contract: { autoRenew: true } } } })
    expect(dayText((await row(AUTO)).autoRenewKeptFor)).toBe("2026-12-31")
    expect(autoRenewView(await card(AUTO), new Date())).toMatchObject({ state: "on", decide: false })
    // decided for this term — the reminders stay where they were
    expect(await pending(AUTO)).toEqual({ 7: "2026-11-24" })
    expect((await audit(AUTO)).at(-1)).toMatchObject({ userId: MANAGER, newValue: { reason: "auto_renewal_kept" } })
    // a contract that does not renew has nothing to keep
    expect(await put(PLAIN, { action: "keep" })).toMatchObject({ status: 409, body: { code: "NOT_AUTO_RENEWING" } })
  })

  it("«не продлевать» is anyone's who may change contracts: it is written with a name, and the reminders count to the end again", async () => {
    as(MANAGER, "manager")
    expect(await put(STOPPED, { action: "stop" })).toMatchObject({ status: 200, body: { data: { contract: { autoRenew: false, autoRenewStoppedBy: MANAGER } } } })
    const stopped = await row(STOPPED)
    expect(stopped).toMatchObject({ status: "active", autoRenew: false, autoRenewMonths: 12, autoRenewNoticeDays: 30, autoRenewStoppedBy: MANAGER })
    expect(stopped.autoRenewStoppedAt.toISOString()).toBe("2026-11-10T08:00:00.000Z")
    // the card names who said it
    const shown = await card(STOPPED)
    expect(shown.autoRenewStoppedByName).toBe("Menecer")
    expect(autoRenewView(shown, new Date())).toMatchObject({ state: "stopped" })
    // it ends on its date now: reminded as any contract, from the end
    expect(await pending(STOPPED)).toEqual({ 30: "2026-12-01", 14: "2026-12-17", 7: "2026-12-24" })
    expect((await audit(STOPPED)).at(-1)).toMatchObject({ userId: MANAGER, oldValue: { autoRenew: { old: true, new: false } }, newValue: { reason: "auto_renewal_stopped" } })
    expect(await put(STOPPED, { action: "stop" })).toMatchObject({ status: 409, body: { code: "NOT_AUTO_RENEWING" } })

    // «включить снова» puts the clause back as it was, and the reminders with it
    expect(await put(STOPPED, { action: "resume" })).toMatchObject({ status: 200, body: { data: { contract: { autoRenew: true, autoRenewStoppedAt: null, autoRenewStoppedBy: null } } } })
    expect(await pending(STOPPED)).toEqual({ 14: "2026-11-17", 7: "2026-11-24" })
    expect(await put(STOPPED, { action: "resume" })).toMatchObject({ status: 409, body: { code: "NOT_STOPPED" } })
    expect(await put(PLAIN, { action: "resume" })).toMatchObject({ status: 409, body: { code: "NOT_STOPPED" } })
    // …and it is stopped for good
    expect((await put(STOPPED, { action: "stop" })).status).toBe(200)
  })

  it("turning the clause on is a term of the contract: on a signed one an administrator's, and never without months and notice", async () => {
    expect(await pending(ENABLE)).toEqual({ 90: "2026-12-31", 60: "2027-01-30", 30: "2027-03-01", 14: "2027-03-17", 7: "2027-03-24" })
    as(MANAGER, "manager")
    expect(await put(ENABLE, { action: "enable", months: 12, noticeDays: 30 })).toMatchObject({ status: 403, body: { code: "SIGNED_EDIT_ADMIN_ONLY" } })
    as(ADMIN, "admin")
    for (const terms of [{ months: 0, noticeDays: 30 }, { months: 121, noticeDays: 30 }, { months: 12, noticeDays: 366 }, { months: 12 }, { months: 2.5, noticeDays: 30 }]) {
      expect(await put(ENABLE, { action: "enable", ...terms })).toMatchObject({ status: 400, body: { code: "INVALID_TERMS" } })
    }
    expect(await put(ENABLE, { action: "nonsense" })).toMatchObject({ status: 400, body: { code: "INVALID_REQUEST" } })
    expect(await row(ENABLE)).toMatchObject({ autoRenew: false, autoRenewMonths: null })
    expect(await audit(ENABLE)).toEqual([])

    expect(await put(ENABLE, { action: "enable", months: 12, noticeDays: 30 })).toMatchObject({ status: 200, body: { data: { contract: { autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 } } } })
    expect(await row(ENABLE)).toMatchObject({ status: "active", autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 })
    expect(await audit(ENABLE)).toEqual([expect.objectContaining({ userId: ADMIN, newValue: { reason: "auto_renewal_enabled", months: 12, noticeDays: 30 } })])
    // 31.03.2027 less 30 days is 01.03.2027: reminded 30, 14 and 7 days before it — the 90- and 60-day ones are gone
    expect(await pending(ENABLE)).toEqual({ 30: "2027-01-30", 14: "2027-02-15", 7: "2027-02-22" })

    // a manager may not change the terms either — but may repeat what is already there
    as(MANAGER, "manager")
    expect(await put(ENABLE, { action: "enable", months: 6, noticeDays: 30 })).toMatchObject({ status: 403, body: { code: "SIGNED_EDIT_ADMIN_ONLY" } })
    expect((await put(ENABLE, { action: "enable", months: 12, noticeDays: 30 })).status).toBe(200)
  })

  it("on an approved contract the clause sends it back to draft — only after the person has seen that", async () => {
    as(MANAGER, "manager")
    expect(await put(APPROVED, { action: "enable", months: 12, noticeDays: 14 })).toMatchObject({ status: 409, body: { code: "REAPPROVAL_REQUIRED", status: "approved" } })
    expect(await row(APPROVED)).toMatchObject({ status: "approved", autoRenew: false })
    expect(await bypass(() => prisma.contractApprovalStage.findMany({ where: { contractId: APPROVED }, select: { status: true } }))).toEqual([{ status: "approved" }])

    expect(await put(APPROVED, { action: "enable", months: 12, noticeDays: 14, confirmReapproval: true })).toMatchObject({
      status: 200, body: { data: { returnedToDraft: true, contract: { status: "draft", autoRenew: true, autoRenewNoticeDays: 14 } } },
    })
    // the approval was of other terms: its round no longer counts
    expect(await bypass(() => prisma.contractApprovalStage.findMany({ where: { contractId: APPROVED }, select: { status: true } }))).toEqual([{ status: "superseded" }])
    expect((await audit(APPROVED)).at(-1)).toMatchObject({ userId: MANAGER, newValue: { reason: "auto_renewal_enabled", returnedToDraft: true, status: "draft" } })
    // in a draft the clause is edited freely, and turning it off leaves no «stopped by»
    expect((await put(APPROVED, { action: "stop" })).status).toBe(200)
    expect(await row(APPROVED)).toMatchObject({ status: "draft", autoRenew: false, autoRenewStoppedAt: null, autoRenewStoppedBy: null })
  })

  it("refuses a contract without an end, a closed one, and another organization's", async () => {
    as(ADMIN, "admin")
    expect(await put(OPEN, { action: "enable", months: 12, noticeDays: 30 })).toMatchObject({ status: 409, body: { code: "NO_END_DATE" } })
    expect(await put(ENDED, { action: "enable", months: 12, noticeDays: 30 })).toMatchObject({ status: 409, body: { code: "CONTRACT_CLOSED", status: "expired" } })
    expect((await put(FOREIGN, { action: "stop" })).status).toBe(404)
    expect(await row(FOREIGN)).toMatchObject({ autoRenew: true, autoRenewStoppedAt: null })
    // …and from the other side the organization's contract is not there either
    as("user-foreign", "admin", OTHER)
    expect((await put(AUTO, { action: "stop" })).status).toBe(404)
    expect(await row(AUTO)).toMatchObject({ autoRenew: true })
  })

  // ── the day after the last day ─────────────────────────────────────────────────────────────

  it("on its last day nothing renews — the whole day; a contract found terms behind is brought to today one term at a time", async () => {
    const run = await runJobAt("2026-12-31T18:05:00Z")
    // the quarterly one ended on 30.06: two terms to reach 31.12, and it is still in force
    expect(run.autoRenewedContracts).toBe(2)
    expect(run.expiredContracts).toBe(0)
    const late = await row(LATE)
    expect(late).toMatchObject({ status: "active", autoRenewCount: 2 })
    expect(dayText(late.endDate)).toBe("2026-12-31")
    expect([Number(late.valueAmount), Number(late.autoRenewTermAmount)]).toEqual([9_000, 3_000])
    expect((await audit(LATE)).map((a: { newValue: Record<string, unknown> }) => a.newValue)).toEqual([
      { reason: "auto_renewed", endDate: "2026-09-30", months: 3, renewal: 1 },
      { reason: "auto_renewed", endDate: "2026-12-31", months: 3, renewal: 2 },
    ])
    for (const id of [AUTO, PLAIN, STOPPED, LEAVING, FOREIGN]) expect(dayText((await row(id)).endDate)).toBe("2026-12-31")
    expect((await row(AUTO)).status).toBe("active")
  })

  it("the day after, a contract that renews by itself has its next term: the end moved, one term's amount added, written as the system's", async () => {
    const run = await runJobAt("2027-01-01T00:05:00Z")
    // the yearly one, the quarterly one again, and the other organization's
    expect(run).toMatchObject({ autoRenewedContracts: 3, expiredContracts: 2, terminatedContracts: 1 })

    const auto = await row(AUTO)
    expect(auto).toMatchObject({ status: "active", autoRenew: true, autoRenewMonths: 12, autoRenewCount: 1, autoRenewKeptFor: null })
    expect(dayText(auto.endDate)).toBe("2027-12-31")
    expect([Number(auto.valueAmount), Number(auto.autoRenewTermAmount)]).toEqual([24_000, 12_000])
    expect(auto.autoRenewedAt.toISOString()).toBe("2027-01-01T00:05:00.000Z")
    expect(termsOfAmount(Number(auto.valueAmount), Number(auto.autoRenewTermAmount), auto.autoRenewCount)).toEqual({ terms: 2, termAmount: 12_000 })
    expect((await audit(AUTO)).at(-1)).toEqual({
      organizationId: ORG,
      userId: null,
      oldValue: { endDate: { old: "2026-12-31", new: "2027-12-31" }, valueAmount: { old: 12_000, new: 24_000 } },
      newValue: { reason: "auto_renewed", endDate: "2027-12-31", months: 12, renewal: 1 },
    })
    // the reminders of the new term: from its own last day to object, 01.12.2027
    expect(await pending(AUTO)).toEqual({ 30: "2027-11-01", 14: "2027-11-17", 7: "2027-11-24" })
    // the card: nothing to decide for a year
    expect(autoRenewView(auto, new Date())).toMatchObject({ state: "on", decide: false, late: false })

    const late = await row(LATE)
    expect([dayText(late.endDate), Number(late.valueAmount), late.autoRenewCount]).toEqual(["2027-03-31", 12_000, 3])
    // the other organization's contract is renewed in its own organization
    expect(dayText((await row(FOREIGN)).endDate)).toBe("2027-12-31")
    expect((await audit(FOREIGN)).map((a: { organizationId: string }) => a.organizationId)).toEqual([OTHER])
  })

  it("a plain contract, one told «не продлевать» and one terminated from that day end as before; a draft's term does not run", async () => {
    expect(await row(PLAIN)).toMatchObject({ status: "expired", autoRenewCount: 0 })
    const stopped = await row(STOPPED)
    expect(stopped).toMatchObject({ status: "expired", autoRenew: false, autoRenewCount: 0 })
    expect([dayText(stopped.endDate), Number(stopped.valueAmount)]).toEqual(["2026-12-31", 6_000])
    const leaving = await row(LEAVING)
    expect(leaving).toMatchObject({ status: "terminated", autoRenewCount: 0 })
    expect(dayText(leaving.endDate)).toBe("2026-12-31")
    const draft = await row(DRAFT)
    expect(draft).toMatchObject({ status: "draft", autoRenew: true, autoRenewCount: 0 })
    expect(dayText(draft.endDate)).toBe("2026-11-30")
    // a closed contract's renewal is over: the card says nothing, and the buttons are refused
    expect(autoRenewView(stopped, new Date())).toEqual({ state: "off" })
    as(ADMIN, "admin")
    expect(await put(STOPPED, { action: "resume" })).toMatchObject({ status: 409, body: { code: "CONTRACT_CLOSED" } })
  })

  it("the same run again renews nothing; a year later it is the third term, by the same amount", async () => {
    const again = await runJobAt("2027-01-01T06:05:00Z")
    expect(again).toMatchObject({ autoRenewedContracts: 0, expiredContracts: 0 })
    expect((await row(AUTO)).autoRenewCount).toBe(1)

    const nextYear = await runJobAt("2028-01-01T00:05:00Z")
    expect(nextYear.autoRenewedContracts).toBeGreaterThanOrEqual(1)
    const auto = await row(AUTO)
    expect([dayText(auto.endDate), Number(auto.valueAmount), Number(auto.autoRenewTermAmount), auto.autoRenewCount]).toEqual(["2028-12-31", 36_000, 12_000, 2])
  })

  it("«не продлевать» pressed after the last day to object still stops it: the contract ends on its date", async () => {
    // 31.12.2028 less 30 days is 01.12.2028 — the day has passed
    clock("2028-12-20T10:00:00Z")
    as(MANAGER, "manager")
    expect(autoRenewView(await card(AUTO), new Date())).toMatchObject({ state: "on", late: true, decide: false })
    expect((await put(AUTO, { action: "stop" })).status).toBe(200)
    const run = await runJobAt("2029-01-01T00:05:00Z")
    expect(run.expiredContracts).toBeGreaterThanOrEqual(1)
    const auto = await row(AUTO)
    expect(auto).toMatchObject({ status: "expired", autoRenewCount: 2 })
    expect([dayText(auto.endDate), Number(auto.valueAmount)]).toEqual(["2028-12-31", 36_000])
  })

  // ── around it ───────────────────────────────────────────────────────────────────────────────

  it("«Продлить» by hand of a contract that has renewed by itself offers one term's amount, and the new draft carries the clause", async () => {
    as(MANAGER, "manager")
    const res = await call(renew.POST(req(`/api/v1/contracts/${AUTO}/renew`, "POST", { startDate: "2029-01-01", endDate: "2029-12-31" }), ctx(AUTO)))
    expect(res.status).toBe(201)
    const draft = await row(res.body.data.id)
    expect(draft).toMatchObject({ status: "draft", autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30, autoRenewCount: 0, autoRenewTermAmount: null })
    expect(Number(draft.valueAmount)).toBe(12_000) // one term, not the 36 000 of three
  })

  it("the edit form clearing the end date takes the renewal with it", async () => {
    as(MANAGER, "manager")
    const res = await call(detail.PUT(req(`/api/v1/contracts/${DRAFT}`, "PUT", { endDate: null }), ctx(DRAFT)))
    expect(res.status).toBe(200)
    expect(await row(DRAFT)).toMatchObject({ endDate: null, autoRenew: false, autoRenewMonths: 12 })
  })

  it("the form moving the last day takes along the prices that ran until it, and reschedules the reminders only when the day really moved", async () => {
    const FORM = "ctr-form"
    await bypass(async () => {
      await prisma.contract.create({
        data: { id: FORM, organizationId: ORG, contractNumber: "AR-11", title: "Forma", status: "active", currency: "AZN", companyId: "co-auto", signedAt: day("2029-01-01"), startDate: day("2029-01-01"), endDate: day("2029-06-30"), valueAmount: 600 },
      })
      const protocol = { organizationId: ORG, contractId: FORM, kind: "price_protocol", documentDate: day("2029-01-01"), validFrom: day("2029-01-01"), currency: "AZN", vatRate: 0, subtotal: 0, vatAmount: 0, totalAmount: 0 }
      // made with the contract: runs to its last day
      await prisma.contractDocument.create({ data: { ...protocol, id: "pp-form", number: 1, status: "signed", signedAt: day("2029-01-01"), validTo: day("2029-06-30") } })
      // a last day somebody set, and a cancelled protocol: neither follows
      await prisma.contractDocument.create({ data: { ...protocol, id: "pp-form-own", number: 2, status: "draft", validTo: day("2029-03-31") } })
      await prisma.contractDocument.create({ data: { ...protocol, id: "pp-form-cancelled", number: 3, status: "cancelled", validTo: day("2029-06-30") } })
    })
    const lastDays = async () => {
      const rows = await bypass(() => prisma.contractDocument.findMany({ where: { contractId: FORM }, orderBy: { number: "asc" }, select: { validTo: true } }))
      return rows.map((r: { validTo: Date | null }) => dayText(r.validTo))
    }
    const save = (payload: Record<string, unknown>) => call(detail.PUT(req(`/api/v1/contracts/${FORM}`, "PUT", payload), ctx(FORM)))
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300)) // the reminders are rescheduled after the answer
    as(ADMIN, "admin")

    expect((await save({ endDate: "2029-12-31" })).status).toBe(200)
    expect(await lastDays()).toEqual(["2029-12-31", "2029-03-31", "2029-06-30"])
    await vi.waitFor(async () => expect(await pending(FORM)).toEqual({ 90: "2029-10-02", 60: "2029-11-01", 30: "2029-12-01", 14: "2029-12-17", 7: "2029-12-24" }))

    // the same day again, with a note: a reminder already sent is not sent a second time
    await bypass(() => prisma.contractRenewalAlert.updateMany({ where: { contractId: FORM, daysBeforeExpiry: 90 }, data: { status: "sent" } }))
    expect((await save({ notes: "Zəng edildi", endDate: "2029-12-31" })).status).toBe(200)
    await settle()
    expect(await pending(FORM)).toEqual({ 60: "2029-11-01", 30: "2029-12-01", 14: "2029-12-17", 7: "2029-12-24" })
    expect(await lastDays()).toEqual(["2029-12-31", "2029-03-31", "2029-06-30"])

    // no last day at all: the prices hold while the contract does, and there is nothing to remind of
    expect((await save({ endDate: null })).status).toBe(200)
    expect(await lastDays()).toEqual([null, "2029-03-31", "2029-06-30"])
    await vi.waitFor(async () => expect(await pending(FORM)).toEqual({}))
  })
})
