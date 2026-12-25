/**
 * «Hesabatlar» and the report builder on a real Postgres under the tenant policy (owner 2026-12-25, «Исправь»):
 * the page's money by currency and by the month a deal was won; a report that shows its reader only what their own lists
 * do; and the mailing — what the screen saves is what arrives, once a period, with today's rights of whoever saved it.
 *
 * Runs with crm-metrics-parity-postgres.test.ts and on its database: CRM_METRICS_TEST_DATABASE_URL.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import ExcelJS from "exceljs"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CRM_METRICS_TEST_DATABASE_URL
if (!adminUrl && process.env.CRM_METRICS_DB_GATE === "required") {
  throw new Error("CRM_METRICS_TEST_DATABASE_URL is required by the CRM metrics database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CRM_METRICS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `saved_reports_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "saved-reports-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_SECRET = "saved-reports-fixture-only"
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-reports"
const OTHER = "org-reports-other"
const ADMIN = "user-reports-admin"
const SALES = "user-reports-sales"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutVectors(): string {
  const schema = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8")
    .split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "saved-reports-schema-")), "schema.prisma")
  writeFileSync(file, schema)
  return file
}


const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; file: Buffer; filename: string }>, refuse: false }))
vi.mock("@/lib/email", async () => {
  const { readFile } = await import("node:fs/promises")
  return {
    sendEmail: async (letter: { to: string; subject: string; attachments: Array<{ filename: string; path: string }> }) => {
      if (mail.refuse) return { success: false }
      mail.sent.push({ to: letter.to, subject: letter.subject, filename: letter.attachments[0].filename, file: await readFile(letter.attachments[0].path) })
      return { success: true }
    },
  }
})

;(scratch ? describe : describe.skip)("reports and their mailing, on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let createdDb = false
  let createdRole = false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  // The routes read the clock themselves: it is held in the middle of a month of the next year, nine in the morning in
  // Baku, so no case stands on the edge of a day or a month.
  const year = new Date().getUTCFullYear() + 1
  const now = new Date(Date.UTC(year, 5, 15, 5))
  const day = (month: number, date: number) => new Date(Date.UTC(year, month - 1, date))
  const as = (id: string, role: string) => { session.current = { user: { id, organizationId: ORG, role, email: `${id}@example.test`, name: id } } }

  const request = (path: string, method: string, body?: unknown) =>
    new NextRequest(`http://localhost${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) })
  const preview = async (body: unknown) => {
    const { POST } = await import("@/app/api/v1/reports/builder/preview/route")
    const res = await POST(request("/api/v1/reports/builder/preview", "POST", body))
    return { status: res.status, body: await res.json() }
  }
  const save = async (body: unknown) => {
    const { POST } = await import("@/app/api/v1/reports/builder/route")
    const res = await POST(request("/api/v1/reports/builder", "POST", body))
    return { status: res.status, body: await res.json() }
  }
  const listed = async () => {
    const { GET } = await import("@/app/api/v1/reports/builder/route")
    return (await (await GET(request("/api/v1/reports/builder", "GET"))).json()).data as Array<Record<string, unknown> & { id: string }>
  }
  const mailing = async (at: Date) => {
    const { runReportMailing } = await import("@/lib/reports/mailing")
    return bypass(() => runReportMailing(at))
  }
  const rowsOf = async (file: Buffer) => {
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(file as unknown as ArrayBuffer)
    const rows: unknown[][] = []
    book.worksheets[0].eachRow((row) => { rows.push((row.values as unknown[]).slice(1)) })
    return rows
  }
  /** What the builder's window sends. */
  const config = { entity: "deals", columns: ["name", "stage", "valueAmount"], filters: [{ id: "f1", field: "stage", operator: "eq", value: "NEW" }], groupBy: "", sortBy: "valueAmount", sortOrder: "desc", chartType: "table" }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'saved-reports-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutVectors(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `
      GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      ${["deals", "companies", "contacts", "tasks", "contracts", "saved_reports", "field_permissions"].map((table) => `
      ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON "${table}" USING (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true));`).join("\n")}`)
    prisma = (await import("@/lib/prisma")).prisma
    // auth(), stood in for here, reads the organization's own rights for its roles with every session.
    ;(await import("@/lib/role-access-server")).rememberRoleAccess(ORG, { roleAccess: { sales: { reports: "edit" } } })
    rls = await import("@/lib/rls-context")
    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, settings: { language: "az", invoice: { defaultCurrency: "AZN" }, roleAccess: { sales: { reports: "edit" } } }, modules: { crm: true, sales: true, support: false, analytics: true, contracts: true } } })
      }
      const user = (id: string, role: string) => prisma.user.create({ data: { id, organizationId: ORG, email: `${id}@example.test`, name: id, passwordHash: "x", role } })
      await user(ADMIN, "admin")
      await user(SALES, "sales")
      await prisma.pipelineStage.createMany({ data: [["NEW", false, false], ["WON", true, false], ["LOST", false, true]].map(([name, isWon, isLost], sortOrder) => ({ organizationId: ORG, name: name as string, displayName: name as string, isWon: isWon as boolean, isLost: isLost as boolean, sortOrder })) })
      await prisma.company.createMany({ data: [{ id: "c-nur", organizationId: ORG, name: "Nur" }, { id: "c-ay", organizationId: ORG, name: "Ay" }] })
      const deal = (id: string, data: Record<string, unknown>) => prisma.deal.create({ data: { id, organizationId: ORG, name: id, currency: "AZN", probability: 50, assignedTo: ADMIN, ...data } as never })
      await deal("open-july", { stage: "NEW", valueAmount: 1000, expectedClose: day(7, 10), assignedTo: SALES })
      await deal("open-past", { stage: "NEW", valueAmount: 400, expectedClose: day(6, 1) })
      await deal("open-usd", { stage: "NEW", valueAmount: 200, currency: "USD", expectedClose: day(6, 20) })
      await deal("won-may", { stage: "WON", valueAmount: 3000, stageChangedAt: day(5, 5), companyId: "c-nur" })
      await deal("won-alias", { stage: "CLOSED_WON", valueAmount: 500, stageChangedAt: day(6, 2), companyId: "c-ay" })
      await deal("won-undated", { stage: "WON", valueAmount: 70, companyId: "c-ay" })
      await deal("won-usd", { stage: "WON", valueAmount: 9000, currency: "USD", stageChangedAt: day(6, 3), companyId: "c-ay" })
      await deal("lost", { stage: "LOST", valueAmount: 8000, companyId: "c-nur" })
      await deal("foreign", { organizationId: OTHER, stage: "NEW", valueAmount: 77777, assignedTo: null })
      for (const [index, status] of ["todo", "review", "done", "completed", "cancelled"].entries()) await prisma.task.create({ data: { id: `t-${index}`, organizationId: ORG, title: status, status } })
      const contract = (id: string, status: string, valueAmount: number) => prisma.contract.create({ data: { id, organizationId: ORG, contractNumber: id, title: id, status, valueAmount, currency: "AZN", companyId: "c-nur" } })
      await contract("k-active", "active", 1200)
      await contract("k-draft", "draft", 50000)
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("counts the page's money by currency, by the month it was won and by probability", async () => {
    as(ADMIN, "admin")
    const { GET } = await import("@/app/api/v1/reports/route")
    const res = await GET(request("/api/v1/reports", "GET"))
    expect(res.status).toBe(200)
    const { data } = await res.json()
    const [azn, usd] = data.sales.byCurrency
    expect(azn).toMatchObject({ currency: "AZN", won: { amount: 3570, count: 3, average: 1190 }, open: { amount: 1400, count: 2 }, undatedWon: 1, unplacedOpen: 1 })
    expect(usd).toMatchObject({ currency: "USD", won: { amount: 9000, count: 1 }, open: { amount: 200, count: 1 }, undatedWon: 0, unplacedOpen: 0 })
    expect(azn.months.map((row: { month: string }) => row.month)).toEqual(Array.from({ length: 11 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`))
    expect(azn.months.filter((row: { won: number; expected: number }) => row.won || row.expected)).toEqual([
      { month: `${year}-05`, won: 3000, expected: 0 }, { month: `${year}-06`, won: 500, expected: 0 }, { month: `${year}-07`, won: 0, expected: 500 },
    ])
    expect(usd.months[5]).toEqual({ month: `${year}-06`, won: 9000, expected: 100 })
    expect(data.sales.topClients).toEqual([
      { companyId: "c-nur", name: "Nur", currency: "AZN", amount: 3000 }, { companyId: "c-ay", name: "Ay", currency: "AZN", amount: 570 }, { companyId: "c-ay", name: "Ay", currency: "USD", amount: 9000 },
    ])
    expect(data.sales.activeContracts).toEqual({ count: 1, byCurrency: [{ currency: "AZN", amount: 1200 }] })
    expect(data.contracts.total).toBe(2)
    // Two finished of four that count; the cancelled one is neither done nor left.
    expect(data.tasks.completionRate).toBe(50)
    expect(data.tasks.byStatus).toEqual([{ status: "todo", count: 1 }, { status: "in_progress", count: 1 }, { status: "done", count: 2 }, { status: "cancelled", count: 1 }])
  })

  it("groups on the server, each currency apart, and names what it found", async () => {
    as(ADMIN, "admin")
    const byStage = await preview({ ...config, filters: [], groupBy: "stage", sortBy: "" })
    expect(byStage.status).toBe(200)
    expect(byStage.body.columns.map((column: { key: string }) => column.key)).toEqual(["stage", "currency", "_count", "valueAmount"])
    expect(byStage.body.total).toBe(8)
    expect(byStage.body.rows).toContainEqual(expect.objectContaining({ currency: "AZN", _count: 3, valueAmount: 3570 }))
    expect(byStage.body.rows).toContainEqual(expect.objectContaining({ currency: "USD", _count: 1, valueAmount: 9000 }))
    const byCompany = await preview({ ...config, columns: ["company.name", "valueAmount"], filters: [{ field: "company.name", operator: "contains", value: "nu" }], groupBy: "company.name", sortBy: "" })
    expect(byCompany.body.rows).toEqual([{ "company.name": "Nur", currency: "AZN", _count: 2, valueAmount: 11000 }])
    const byMonth = await preview({ ...config, columns: ["valueAmount"], filters: [{ field: "currency", operator: "eq", value: "AZN" }], groupBy: "expectedClose", sortBy: "" })
    expect(byMonth.body.rows.map((row: { expectedClose: string | null }) => row.expectedClose)).toEqual([`${year}-06`, `${year}-07`, null])
    const inJune = await preview({ ...config, filters: [{ field: "expectedClose", operator: "between", value: `01.06.${year}, 30.06.${year}` }] })
    expect(inJune.body.rows.map((row: { name: string }) => row.name)).toEqual(["open-past", "open-usd"])
  })

  it("shows a salesperson their own list, and refuses what is closed or hidden", async () => {
    as(SALES, "sales")
    const own = await preview({ ...config, filters: [], sortBy: "" })
    expect(own.body.rows.map((row: { name: string }) => row.name)).toEqual(["open-july"])
    expect(own.body.total).toBe(1)
    expect((await preview({ entity: "tickets", columns: ["subject"], filters: [] })).body.code).toBe("FORBIDDEN")
    expect((await preview({ entity: "deals", columns: ["notes"], filters: [] })).body).toMatchObject({ code: "UNKNOWN_FIELD", field: "notes" })
    // A filter that cannot be read is an error, never «everything».
    expect((await preview({ ...config, filters: [{ field: "valueAmount", operator: "gt", value: "çox" }] })).body).toMatchObject({ code: "BAD_FILTER", field: "valueAmount" })
    await bypass(() => prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "sales", entityType: "contact", fieldName: "email", access: "hidden" } }))
    expect((await preview({ entity: "contacts", columns: ["fullName", "email"], filters: [] })).body).toMatchObject({ code: "FIELD_HIDDEN", field: "email" })
    expect((await preview({ entity: "contacts", columns: ["fullName"], filters: [{ field: "email", operator: "contains", value: "a" }] })).status).toBe(403)
    expect((await preview({ entity: "contacts", columns: ["fullName"], filters: [] })).status).toBe(200)
  })

  it("opens a saved report again as it was saved, and mails exactly it, once a period", async () => {
    as(ADMIN, "admin")
    expect((await save({ name: "New deals", config, scheduleFreq: "daily", scheduleEmails: [] })).body.code).toBe("RECIPIENTS_REQUIRED")
    const saved = await save({ name: "New deals", config, scheduleFreq: "daily", scheduleEmails: ["boss@example.test"] })
    expect(saved.status).toBe(201)
    const [shown] = await listed()
    expect(shown).toMatchObject({ name: "New deals", mailing: "on", config: { entity: "deals", columns: config.columns, sortBy: "valueAmount", filters: [{ field: "stage", operator: "eq", value: "NEW" }] } })

    // Saved at nine: the first letter is tomorrow's.
    await mailing(now)
    expect(mail.sent).toHaveLength(0)
    const tomorrow = new Date(now.getTime() + 86_400_000)
    await Promise.all([mailing(tomorrow), mailing(tomorrow)])
    await mailing(new Date(tomorrow.getTime() + 600_000))
    expect(mail.sent.map((letter) => letter.to)).toEqual(["boss@example.test"])
    expect(await rowsOf(mail.sent[0].file)).toEqual([
      ["Sövdələşmə adı", "Mərhələ", "Məbləğ"], ["open-july", "Lid", 1000], ["open-past", "Lid", 400], ["open-usd", "Lid", 200],
    ])

    // Outside the morning nothing goes; the next morning it does.
    await mailing(new Date(tomorrow.getTime() + 86_400_000 + 8 * 3_600_000))
    expect(mail.sent).toHaveLength(1)
    mail.refuse = true
    await mailing(new Date(tomorrow.getTime() + 86_400_000))
    mail.refuse = false
    expect((await listed())[0].scheduleProblem).toBe("MAIL_FAILED")

    // Switched off by the window's empty choice.
    const off = await save({ id: shown.id, name: "New deals", config, scheduleFreq: null, scheduleEmails: ["boss@example.test"] })
    expect(off.body.data.mailing).toBe("off")
    await mailing(new Date(tomorrow.getTime() + 5 * 86_400_000))
    expect(mail.sent).toHaveLength(1)
  })

  it("mails with the rights of whoever saved it, and says when they are gone", async () => {
    mail.sent.length = 0
    as(SALES, "sales")
    const { body } = await save({ name: "Mine", config, scheduleFreq: "daily", scheduleEmails: ["me@example.test"] })
    await mailing(new Date(now.getTime() + 86_400_000))
    expect(await rowsOf(mail.sent[0].file)).toEqual([["Sövdələşmə adı", "Mərhələ", "Məbləğ"], ["open-july", "Lid", 1000]])
    await bypass(() => prisma.user.update({ where: { id: SALES }, data: { isActive: false } }))
    await mailing(new Date(now.getTime() + 2 * 86_400_000))
    expect(mail.sent).toHaveLength(1)
    expect(await bypass(() => prisma.savedReport.findUnique({ where: { id: body.data.id }, select: { scheduleProblem: true } }))).toEqual({ scheduleProblem: "OWNER_GONE" })
  })

  it("leaves a schedule from before the mailing alone until the report is saved again", async () => {
    mail.sent.length = 0
    as(ADMIN, "admin")
    // As the earlier screen stored it, and one of a kind this version cannot read.
    await bypass(async () => {
      await prisma.savedReport.create({ data: { id: "old", organizationId: ORG, name: "Old", createdBy: ADMIN, entityType: "deals", columns: ["name"], filters: [], scheduleFreq: "daily", scheduleEmails: ["old@example.test"] } })
      await prisma.savedReport.create({ data: { id: "strange", organizationId: ORG, name: "Strange", createdBy: ADMIN, entityType: "deals", columns: ["no-such"], filters: [] } })
    })
    await mailing(new Date(now.getTime() + 86_400_000))
    expect(mail.sent.filter((letter) => letter.to === "old@example.test")).toHaveLength(0)
    const reports = await listed()
    expect(reports.find((report) => report.id === "old")).toMatchObject({ mailing: "needs_saving", config: { columns: ["name"] } })
    expect(reports.find((report) => report.id === "strange")?.config).toBeNull()
    await save({ id: "old", name: "Old", config: { ...config, filters: [] }, scheduleFreq: "daily", scheduleEmails: ["old@example.test"] })
    await mailing(new Date(now.getTime() + 86_400_000))
    expect(mail.sent.filter((letter) => letter.to === "old@example.test")).toHaveLength(1)
  })
})
