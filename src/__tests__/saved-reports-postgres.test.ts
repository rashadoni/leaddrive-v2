/**
 * «Hesabatlar» and the report builder on a real Postgres under the tenant policy (owner 2026-12-25, «Исправь»):
 * the page's money by currency and by the month a deal was won; a report that shows its reader only what their own lists
 * do; and the mailing — what the screen saves is what arrives, once a period, with today's rights of whoever saved it.
 * And the promised callbacks of the Leads page (analytics/late-callbacks), which answered 500 on every real database
 * while a mocked Prisma took its filter.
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
    new NextRequest(`http://localhost${path}`, { method, headers: { cookie: "NEXT_LOCALE=az", "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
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

  // ── «Şirkətin göstəriciləri» (owner 2026-12-25, mock-up docs/mockups/analytics — «Давай») ──
  const HOME = "org-home"
  const home = async (query = "period=month") => {
    const { GET } = await import("@/app/api/v1/reports/home/route")
    const res = await GET(request(`/api/v1/reports/home?${query}`, "GET"))
    return { status: res.status, body: await res.json() }
  }
  const behind = async (query: string) => {
    const { GET } = await import("@/app/api/v1/reports/home/records/route")
    const res = await GET(request(`/api/v1/reports/home/records?${query}`, "GET"))
    return { status: res.status, records: (await res.json()).records as Array<{ id: string; title: string | null; amount: number | null; href: string; on: string | null }> }
  }
  const at = (id: string, role: string, extra: Record<string, unknown> = {}) => { session.current = { user: { id, organizationId: HOME, role, email: `${id}@example.test`, name: id, ...extra } } }

  it("counts every section the company has, and opens exactly the records behind each figure", async () => {
    const june = (date: number) => new Date(Date.UTC(year, 5, date, 8))
    const may = (date: number) => new Date(Date.UTC(year, 4, date, 8))
    await bypass(async () => {
      const modules = Object.fromEntries(["crm", "sales", "support", "analytics", "contracts", "finance", "omnichannel", "voip", "pos", "mtm", "boards", "ai"].map((id) => [id, true]))
      for (const [id, on] of [[HOME, modules], ["org-crm", { ...Object.fromEntries(Object.keys(modules).map((key) => [key, false])), crm: true, analytics: true }]] as const) {
        await prisma.organization.create({ data: { id, name: id, slug: id, settings: { language: "az", invoice: { defaultCurrency: "AZN" } }, modules: on } })
      }
      for (const [id, role] of [["boss", "admin"], ["lala", "sales"]]) await prisma.user.create({ data: { id, organizationId: HOME, email: `${id}@example.test`, name: id, passwordHash: "x", role } })
      const own = { organizationId: HOME }
      await prisma.pipelineStage.createMany({ data: [["NEW", false], ["WON", true]].map(([name, isWon], sortOrder) => ({ ...own, name: name as string, displayName: name as string, isWon: isWon as boolean, sortOrder })) })
      await prisma.company.createMany({ data: [{ id: "h-nur", ...own, name: "Nur" }, { id: "h-ay", ...own, name: "Ay" }] })
      const deal = (id: string, data: Record<string, unknown>) => prisma.deal.create({ data: { id, ...own, name: id, currency: "AZN", stage: "WON", assignedTo: "boss", ...data } as never })
      await deal("h-1", { valueAmount: 1000, stageChangedAt: june(2) })
      await deal("h-2", { valueAmount: 700, stageChangedAt: june(3), assignedTo: "lala" })
      await deal("h-usd", { valueAmount: 40, currency: "USD", stageChangedAt: june(4) })
      await deal("h-may", { valueAmount: 500, stageChangedAt: may(10) })
      // After the same day of last month: it is not part of the comparison.
      await deal("h-may-late", { valueAmount: 9999, stageChangedAt: may(28) })
      await deal("h-open", { stage: "NEW", valueAmount: 800, probability: 25, expectedClose: day(7, 1) })
      const invoice = (id: string, data: Record<string, unknown>) => prisma.invoice.create({ data: { id, ...own, invoiceNumber: id, title: id, currency: "AZN", issueDate: may(1), companyId: "h-nur", createdBy: "boss", ...data } as never })
      await invoice("i-paid", { status: "partially_paid", totalAmount: 900, paidAmount: 300, balanceDue: 600, dueDate: day(6, 1) })
      await invoice("i-late", { status: "sent", totalAmount: 100, balanceDue: 100, dueDate: day(6, 10), companyId: "h-ay" })
      await invoice("i-intime", { status: "sent", totalAmount: 5000, balanceDue: 5000, dueDate: day(6, 15) })
      await prisma.invoicePayment.create({ data: { ...own, invoiceId: "i-paid", amount: 300, currency: "AZN", paymentDate: day(6, 5) } })
      const quote = (id: string, status: string, sentAt: Date) => prisma.quote.create({ data: { id, ...own, quoteNumber: id, status, sentAt, currency: "AZN", totalAmount: 50, createdBy: "boss" } })
      await quote("q-silent", "sent", june(3))
      await quote("q-fresh", "viewed", june(14))
      await quote("q-yes", "accepted", may(4))
      await prisma.contact.createMany({ data: [{ id: "p-1", ...own, fullName: "Aysel", source: "instagram", createdAt: june(1) }, { id: "p-2", ...own, fullName: "Orxan", source: "instagram", createdAt: june(2) }, { id: "p-old", ...own, fullName: "Nigar", source: "website", createdAt: may(2) }] })
      for (const id of ["page-open", "page-hidden"]) await prisma.channelConfig.create({ data: { id, ...own, channelType: "instagram", configName: id } })
      const talk = async (id: string, channelConfigId: string, wrote: Date, replied: Date | null, imported = false) => {
        await prisma.socialConversation.create({ data: { id, ...own, platform: "instagram", externalId: id, contactName: id, channelConfigId, createdAt: wrote } })
        const message = (direction: string, createdAt: Date) => prisma.channelMessage.create({ data: { ...own, channelConfigId, channelType: "instagram", conversationId: id, direction, from: "a", to: "b", body: "x", createdAt, ...(imported ? { historyImportedAt: now } : {}) } })
        await message("inbound", wrote)
        if (replied) await message("outbound", replied)
      }
      await talk("t-quick", "page-open", june(5), new Date(june(5).getTime() + 10 * 60_000))
      await talk("t-slow", "page-hidden", june(6), new Date(june(6).getTime() + 30 * 60_000))
      await talk("t-import", "page-open", june(7), null, true)
      await prisma.ticket.create({ data: { ...own, ticketNumber: "T-1", subject: "Kömək", category: "general", createdAt: june(4) } })
      const task = (id: string, data: Record<string, unknown>) => prisma.task.create({ data: { id, ...own, title: id, assignedTo: "boss", ...data } as never })
      await task("w-done", { status: "completed", completedAt: june(3) })
      await task("w-cancelled", { status: "cancelled", completedAt: june(3) })
      await task("w-late", { status: "todo", dueDate: june(1) })
      await prisma.taskTimeEntry.create({ data: { ...own, taskId: "w-done", userId: "boss", source: "manual", startedAt: june(3), endedAt: june(3), minutes: 90 } })
      const call = (id: string, consentAudit?: object) => prisma.callLog.create({ data: { id, ...own, direction: "inbound", fromNumber: "1", toNumber: "2", status: "completed", createdAt: june(4), ...(consentAudit ? { consentAudit } : {}) } })
      await call("z-1"); await call("z-demo", { via: "demo_center" })
      const quality = await prisma.callQuality.create({ data: { ...own, callLogId: "z-1", status: "analysed", result: {} } as never })
      await prisma.callQualitySignal.create({ data: { ...own, callLogId: "z-1", qualityId: quality.id, kind: "left_upset", area: "customer", severity: "warning" } })
      const shiftRow = await prisma.posShift.create({ data: { ...own, number: 1, openedById: "boss", openedByName: "boss", openingCash: 0, currency: "AZN", openedAt: may(1) } as never })
      const sale = (number: number, kind: string, total: number, createdAt: Date, contactId: string | null = null) => prisma.posSale.create({ data: { ...own, shiftId: shiftRow.id, number, kind, lines: [], currency: "AZN", total, vatPct: 18, vatAmount: 0, cashAmount: total, cardAmount: 0, contactId, cashierId: "boss", cashierName: "boss", requestKey: `r-${number}`, createdAt } as never })
      await sale(1, "sale", 20, may(20), "p-1"); await sale(2, "sale", 30, june(8), "p-1"); await sale(3, "sale", 50, june(9), "p-2"); await sale(4, "refund", 10, june(9))
      const agent = await prisma.mtmAgent.create({ data: { ...own, name: "Agent" } as never })
      const customer = await prisma.mtmCustomer.create({ data: { ...own, name: "Klinika" } as never })
      await prisma.mtmVisit.create({ data: { ...own, agentId: agent.id, customerId: customer.id, status: "CHECKED_OUT", checkInAt: june(5) } as never })
      await prisma.mtmVisit.create({ data: { ...own, agentId: agent.id, customerId: customer.id, status: "CANCELLED", checkInAt: june(6) } as never })
      await prisma.contract.create({ data: { ...own, contractNumber: "K-1", title: "Xidmət", status: "active", signedAt: june(5), companyId: "h-nur", valueAmount: 10, currency: "AZN" } })
    })

    at("boss", "admin")
    const { status, body } = await home()
    expect(status).toBe(200)
    expect(body.range).toEqual({ now: { from: `${year}-06-01`, to: `${year}-06-15` }, before: { from: `${year}-05-01`, to: `${year}-05-15` } })
    expect(body.currencies).toEqual(["AZN", "USD"])
    const now_ = Object.fromEntries(body.figures.map((figure: { key: string; now: number | null }) => [figure.key, figure.now]))
    expect(now_).toEqual({
      received: 300, paid: 0, overdueDebt: 700, wonDeals: 3, wonSum: 1700, quotesSent: 2, quotesSilent: 1, newCustomers: 2, customersWrote: 2, firstReply: 20,
      newTickets: 1, tasksDone: 1, tasksLate: 1, hoursLogged: 1.5, calls: 1, callsUpset: 1, receipts: 2, tillSum: 70, boughtAgain: 1, visits: 1, contractsSigned: 1,
    })
    const figure = (key: string) => body.figures.find((row: { key: string }) => row.key === key)
    expect(figure("wonSum")).toMatchObject({ before: 500, why: { kind: "moved", name: "lala", by: 700 } })
    expect(figure("overdueDebt")).toMatchObject({ before: null, standing: true, why: { kind: "held", names: ["Nur"], percent: 86 } })
    expect(body.sales.months.find((month: { month: string }) => month.month === `${year}-05`).won).toBe(10499)
    expect(body.sales.months.find((month: { month: string }) => month.month === `${year}-07`).expected).toBe(200)

    // The list of every figure is the figure.
    for (const { key, kind, now: value } of body.figures as Array<{ key: string; kind: string; now: number }>) {
      const { status: opened, records } = await behind(`figure=${key}&period=month`)
      expect(opened, key).toBe(200)
      if (kind === "count") expect(records.length, key).toBe(value)
      if (kind === "money" || kind === "hours") expect(records.reduce((sum, record) => sum + (record.amount ?? 0), 0), key).toBeCloseTo(value)
      for (const record of records) expect(record.href, key).toMatch(/^\//)
    }
    expect((await behind(`figure=wonSum&period=month&month=${year}-05`)).records.map((record) => record.id)).toEqual(["h-may-late", "h-may"])
    const usd = (await home("period=year&currency=USD")).body
    expect(usd.figures.find((row: { key: string }) => row.key === "wonSum").now).toBe(40)

    // A page of the inbox hidden from a person is in none of their figures; a salesperson counts their own deals and sees no finances.
    at("lala", "sales", { hiddenChannelConfigIds: ["page-hidden"] })
    const hers = (await home()).body
    const herNow = Object.fromEntries(hers.figures.map((row: { key: string; now: number | null }) => [row.key, row.now]))
    expect(herNow).toMatchObject({ wonDeals: 1, wonSum: 700, customersWrote: 1, firstReply: 10 })
    expect(herNow).not.toHaveProperty("received")
    expect((await behind("figure=received&period=month")).status).toBe(404)
    await bypass(() => prisma.fieldPermission.create({ data: { organizationId: HOME, roleId: "sales", entityType: "deal", fieldName: "valueAmount", access: "hidden" } }))
    ;(await import("@/lib/field-filter") as { clearFieldPermissionCache?: () => void }).clearFieldPermissionCache?.()

    // A company with the CRM alone has its blocks alone.
    session.current = { user: { id: "boss", organizationId: "org-crm", role: "admin", email: "x@example.test", name: "x" } }
    const small = (await home()).body
    expect([...new Set(small.figures.map((row: { block: string }) => row.block))].filter((block) => ["money", "calls", "till", "field", "contracts"].includes(block as string))).toEqual([])
    expect(small.figures.find((row: { key: string }) => row.key === "newCustomers")).toMatchObject({ now: 0, before: 0 })
  })

  it("answers a ready question with a report, without AI", async () => {
    at("boss", "admin")
    const { GET } = await import("@/app/api/v1/reports/ask/route")
    const ask = async (query: string) => { const res = await GET(request(`/api/v1/reports/ask?${query}`, "GET")); return { status: res.status, body: await res.json() } }
    const managers = await ask("ready=managers")
    expect(managers.status).toBe(200)
    expect(managers.body.rows).toEqual([
      { assignedTo: "boss", currency: "AZN", _count: 1, valueAmount: 1000 }, { assignedTo: "lala", currency: "AZN", _count: 1, valueAmount: 700 }, { assignedTo: "boss", currency: "USD", _count: 1, valueAmount: 40 },
    ])
    expect((await ask("ready=sources")).body.rows).toEqual([{ source: "Instagram", _count: 2 }])
    expect((await ask("ready=everything")).status).toBe(400)
    expect((await ask("q=")).status).toBe(400)
  })

  // ── More sections and the company's own fields (owner 2026-12-25: «Всё хорошо, займись конструктором») ──
  const rowsBy = (body: { rows: Array<Record<string, unknown>> }, key: string) => Object.fromEntries(body.rows.map((row) => [String(row[key]), row]))
  const sectionsOf = async () => {
    const { GET } = await import("@/app/api/v1/reports/builder/sections/route")
    return (await (await GET(request("/api/v1/reports/builder/sections", "GET"))).json()).sections as Array<{ entity: string; hidden: string[]; own: Array<{ name: string; label: string; values: string[] | null }> }>
  }

  it("runs a report of every section, with every field it offers, by rows and in groups", async () => {
    at("boss", "admin")
    const { REPORT_ENTITIES } = await import("@/lib/reports/fields")
    // The builder is opened to salespeople here, as for the first company above.
    ;(await import("@/lib/role-access-server")).rememberRoleAccess(HOME, { roleAccess: { sales: { reports: "edit" }, support: { reports: "edit" } } })
    const offered = await sectionsOf()
    expect(offered.map((section) => section.entity)).toEqual(Object.keys(REPORT_ENTITIES))
    for (const [entity, def] of Object.entries(REPORT_ENTITIES)) {
      const columns = def.fields.map((field) => field.name)
      expect((await preview({ entity, columns })).status, entity).toBe(200)
      for (const field of columns) {
        expect((await preview({ entity, columns, groupBy: field })).status, `${entity} by ${field}`).toBe(200)
        expect((await preview({ entity, columns: [field], sortBy: field })).status, `${entity} sorted by ${field}`).toBe(200)
      }
      for (const field of def.fields.filter((row) => row.values)) {
        for (const value of field.values!) expect((await preview({ entity, columns: [field.name], filters: [{ field: field.name, op: "eq", value }] })).status, `${entity} ${field.name} ${value}`).toBe(200)
      }
    }
    // The same records the sections show, said in words.
    const debts = await preview({ entity: "invoices", columns: ["balanceDue"], groupBy: "status" })
    expect(debts.body.rows).toEqual(expect.arrayContaining([{ status: "Qismən ödənilib", currency: "AZN", _count: 1, balanceDue: 600 }, { status: "Göndərilib", currency: "AZN", _count: 2, balanceDue: 5100 }]))
    expect((await preview({ entity: "receipts", columns: ["total"], groupBy: "cashierName" })).body.rows).toEqual([{ cashierName: "boss", currency: "AZN", _count: 3, total: 100 }])
    expect((await preview({ entity: "calls", columns: ["direction", "status"] })).body).toMatchObject({ total: 1, rows: [{ direction: "Gələn", status: "Tamamlandı" }] })
    expect((await preview({ entity: "visits", columns: ["agent.name", "customer.name", "status"], filters: [{ field: "status", op: "eq", value: "CHECKED_OUT" }] })).body.rows).toEqual([{ "agent.name": "Agent", "customer.name": "Klinika", status: "Bitib" }])
    expect((await preview({ entity: "visits", columns: ["status"], filters: [{ field: "status", op: "contains", value: "x" }] })).body.code).toBe("BAD_FILTER")
    expect((await preview({ entity: "contracts", columns: ["contractNumber", "signedAt"], filters: [{ field: "signedAt", op: "date_range", value: "this_month" }] })).body.total).toBe(1)

    at("lala", "sales")
    const hers = (await sectionsOf()).map((section) => section.entity)
    expect(hers).not.toContain("bills")
    expect((await preview({ entity: "bills", columns: ["vendorName"] })).body.code).toBe("FORBIDDEN")
  })

  it("shows, filters, sorts and groups by the company's own fields", async () => {
    await bypass(async () => {
      const field = (fieldName: string, fieldLabel: string, fieldType: string, options: string[] = [], organizationId = HOME) => prisma.customField.create({ data: { organizationId, entityType: "deal", fieldName, fieldLabel, fieldType, options } })
      await field("area", "Sahə, m²", "number"); await field("until", "Təhvil", "date"); await field("city", "Şəhər", "select", ["Bakı", "Gəncə"])
      await field("goods", "Məhsul", "multiselect", ["CRM", "Kassa"]); await field("vip", "VIP", "boolean"); await field("note", "Qeyd", "text")
      await field("secret", "Özgə", "text", [], "org-crm")
      const own = (id: string, customFields: object) => prisma.deal.update({ where: { id }, data: { customFields } })
      await own("h-1", { area: 120, until: "2027-03-05", city: "Bakı", goods: ["CRM", "Kassa"], vip: true, note: "Dəniz mənzərəli" })
      await own("h-2", { area: 45.5, until: "2027-04-01", city: "Gəncə", goods: "CRM", vip: false })
      await own("h-usd", { area: 300, city: "Bakı" })
    })
    at("boss", "admin")
    const deals = (await sectionsOf()).find((section) => section.entity === "deals")!
    expect(deals.own.map((field) => field.label).sort()).toEqual(["Məhsul", "Qeyd", "Sahə, m²", "Təhvil", "VIP", "Şəhər"].sort())

    const all = ["name", "own:area", "own:until", "own:city", "own:goods", "own:vip"]
    const listed_ = await preview({ entity: "deals", columns: all, sortBy: "own:area", sortOrder: "desc" })
    expect(listed_.status).toBe(200)
    expect(listed_.body.columns[1]).toEqual({ key: "own:area", type: "number", label: "Sahə, m²" })
    expect(listed_.body.rows.slice(0, 3).map((row: { name: string }) => row.name)).toEqual(["h-usd", "h-1", "h-2"])
    expect(listed_.body.rows[1]).toEqual({ name: "h-1", "own:area": 120, "own:until": "2027-03-05T00:00:00.000Z", "own:city": "Bakı", "own:goods": "CRM, Kassa", "own:vip": "Bəli" })
    expect(listed_.body.total).toBe(6)

    const found = async (field: string, op: string, value: string) => (await preview({ entity: "deals", columns: ["name"], filters: [{ field, op, value }], sortBy: "name", sortOrder: "asc" })).body.rows.map((row: { name: string }) => row.name)
    expect(await found("own:area", "gt", "100")).toEqual(["h-1", "h-usd"])
    expect((await preview({ entity: "deals", columns: ["name"], filters: [{ field: "own:area", op: "between", value: "100" }] })).body.code).toBe("BAD_FILTER")
    expect(await found("own:until", "between", "01.03.2027, 31.03.2027")).toEqual(["h-1"])
    expect(await found("own:city", "eq", "Bakı")).toEqual(["h-1", "h-usd"])
    expect(await found("own:city", "neq", "Bakı")).toEqual(["h-2", "h-may", "h-may-late", "h-open"])
    expect(await found("own:goods", "eq", "CRM")).toEqual(["h-1", "h-2"])
    expect(await found("own:goods", "neq", "Kassa")).toEqual(["h-2", "h-may", "h-may-late", "h-open", "h-usd"])
    expect(await found("own:goods", "in", "Kassa, CRM")).toEqual(["h-1", "h-2"])
    expect(await found("own:vip", "eq", "false")).toEqual(["h-2", "h-may", "h-may-late", "h-open", "h-usd"])
    expect(await found("own:note", "contains", "dəniz")).toEqual(["h-1"])

    // A deal of two goods is in both groups; the number of deals stays the number of deals.
    const goods = await preview({ entity: "deals", columns: ["valueAmount"], groupBy: "own:goods", filters: [{ field: "currency", op: "eq", value: "AZN" }] })
    expect(goods.body.total).toBe(5)
    expect(rowsBy(goods.body, "own:goods")).toMatchObject({ CRM: { _count: 2, valueAmount: 1700 }, Kassa: { _count: 1, valueAmount: 1000 }, null: { _count: 3 } })
    const area = await preview({ entity: "deals", columns: ["own:area", "valueAmount"], groupBy: "assignedTo", filters: [{ field: "currency", op: "eq", value: "AZN" }] })
    expect(rowsBy(area.body, "assignedTo")).toMatchObject({ lala: { "own:area": 45.5, valueAmount: 700 }, boss: { "own:area": 120 } })
    expect(rowsBy((await preview({ entity: "deals", columns: ["own:area"], groupBy: "own:until" })).body, "own:until")).toMatchObject({ "2027-03": { "own:area": 120 }, "2027-04": { "own:area": 45.5 } })

    // A field of another company, and one that is gone.
    expect((await preview({ entity: "deals", columns: ["own:secret"] })).body).toMatchObject({ code: "UNKNOWN_FIELD", field: "own:secret" })
    expect((await preview({ entity: "invoices", columns: ["own:area"] })).body.code).toBe("UNKNOWN_FIELD")

    // The letter carries them under their own names; removed later, it says why it did not go.
    mail.sent.length = 0
    const saved = await save({ name: "Sahələr", config: { entity: "deals", columns: ["name", "own:area"], filters: [{ field: "own:vip", operator: "eq", value: "true" }] }, scheduleFreq: "daily", scheduleEmails: ["boss@example.test"] })
    await mailing(new Date(now.getTime() + 86_400_000))
    expect(await rowsOf(mail.sent.find((letter) => letter.subject.includes("Sahələr"))!.file)).toEqual([["Sövdələşmə adı", "Sahə, m²"], ["h-1", 120]])
    await bypass(() => prisma.customField.updateMany({ where: { organizationId: HOME, fieldName: "area" }, data: { isActive: false } }))
    await mailing(new Date(now.getTime() + 2 * 86_400_000))
    expect(await bypass(() => prisma.savedReport.findUnique({ where: { id: saved.body.data.id }, select: { scheduleProblem: true } }))).toEqual({ scheduleProblem: "UNKNOWN_FIELD" })

    // The block hidden from a role: neither offered nor run.
    await bypass(() => prisma.fieldPermission.create({ data: { organizationId: HOME, roleId: "support", entityType: "deal", fieldName: "customFields", access: "hidden" } }))
    at("lala", "support")
    const theirs = (await sectionsOf()).find((section) => section.entity === "deals")
    expect(theirs?.own ?? []).toEqual([])
    const refused = await preview({ entity: "deals", columns: ["own:city"] })
    expect(refused.status).toBe(403)
    // The rule itself, past the builder's own door: the mailing runs through it too.
    const { runReport } = await import("@/lib/reports/run-report")
    const { readReportDefinition } = await import("@/lib/reports/fields")
    const run = (columns: string[]) => rls.runWithTenant(HOME, () => runReport({ orgId: HOME, userId: "boss", role: "support" }, readReportDefinition({ entity: "deals", columns }), { limit: 5, locale: "az", now }))
    await expect(run(["own:city"])).rejects.toMatchObject({ code: "FIELD_HIDDEN" })
    expect((await run(["name"])).total).toBeGreaterThan(0)
  })

  it("builds by steps: every choice of every section runs, and a saved one opens in the steps again", async () => {
    at("boss", "admin")
    const steps = await import("@/lib/reports/steps")
    const { readReportDefinition } = await import("@/lib/reports/fields")
    const sections = await sectionsOf() as unknown as import("@/lib/reports/sections").ReportSection[]
    const deals = sections.find((section) => section.entity === "deals")!
    expect(deals.stages.filter((stage) => stage.won)).toEqual([{ label: "Qazanıldı", names: ["WON"], won: true }])
    const runs = async (choice: import("@/lib/reports/steps").StepChoice, section: typeof deals) => {
      const definition = steps.definitionOfSteps(choice, section)
      const answer = await preview(definition)
      expect(answer.status, JSON.stringify(choice)).toBe(200)
      expect(steps.stepsOf(readReportDefinition({ ...definition }), section), JSON.stringify(choice)).toEqual(choice.period || choice.by === steps.MONTH ? choice : { ...choice, day: steps.stepFields(section).days[0]?.name ?? "" })
      return answer.body
    }
    for (const section of sections) {
      const fields = steps.stepFields(section)
      const first = steps.firstChoice(section)
      for (const measure of fields.measures) for (const by of fields.by) await runs({ ...first, measure: measure.name, by: by.name }, section)
      for (const day of fields.days) await runs({ ...first, day: day.name, period: "this_year" }, section)
      for (const condition of fields.conditions) for (const option of condition.options) await runs({ ...first, conditions: { [condition.name]: option.value } }, section)
    }
    // The ready questions: this month's sales by manager, the debts, the sources, the months.
    const ready = async (key: (typeof steps.READY)[number]) => { const choice = steps.readyChoice(key, sections)!; return (await runs(choice, sections.find((section) => section.entity === choice.entity)!)).rows }
    expect((await ready("bestSeller")).filter((row: { currency: string }) => row.currency === "AZN").map((row: { assignedTo: string; valueAmount: number }) => [row.assignedTo, row.valueAmount])).toEqual([["boss", 1000], ["lala", 700]])
    expect((await ready("biggestDebt"))[0]).toMatchObject({ "company.name": "Nur", balanceDue: 5600 })
    expect((await ready("whereFrom"))[0]).toMatchObject({ source: "Instagram", _count: 2 })
    // A source is a word on the screen and in the file, and is found by the word, in any language, and by its code.
    for (const value of ["Sayt", "Сайт", "website"]) expect((await preview({ entity: "contacts", columns: ["fullName", "source"], filters: [{ field: "source", op: "eq", value }], groupBy: "", sortBy: "", sortOrder: "asc" })).body.rows).toEqual([{ fullName: "Nigar", source: "Sayt" }])
    expect((await ready("salesByMonth")).filter((row: { currency: string }) => row.currency === "AZN").map((row: { stageChangedAt: string; valueAmount: number }) => [row.stageChangedAt, row.valueAmount])).toEqual([[`${year}-05`, 10499], [`${year}-06`, 1700]])
  }, 120_000)

  it("counts the callbacks promised on a call, and no other task", async () => {
    as(ADMIN, "admin")
    const { GET } = await import("@/app/api/v1/analytics/late-callbacks/route")
    const read = async () => {
      const res = await GET(request("/api/v1/analytics/late-callbacks?days=7", "GET"))
      expect(res.status).toBe(200)
      return (await res.json()).data
    }
    const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000)
    const task = (id: string, data: Record<string, unknown>) => prisma.task.create({ data: { id, organizationId: ORG, title: id, status: "todo", assignedTo: ADMIN, relatedType: "lead", relatedId: "lead-kept", createdAt: hoursAgo(30), dueDate: hoursAgo(20), ...data } as never })
    await bypass(async () => {
      for (const id of ["lead-kept", "lead-late", "lead-missed"]) await prisma.lead.create({ data: { id, organizationId: ORG, contactName: id } })
      await task("plain-no-fields", {})
      await task("plain-other-field", { customFields: { color: "red" } })
      await task("plain-null-field", { customFields: { commitmentCallId: null } })
    })
    // Tasks of the same days that carry no promise: an empty report, not an error.
    expect(await read()).toMatchObject({ rows: [], totals: { promises: 0, onTime: 0, late: 0, missed: 0 } })

    await bypass(async () => {
      const promise = (id: string, relatedId: string, data: Record<string, unknown> = {}) => task(id, { relatedId, customFields: { commitmentCallId: `call-${id}` }, ...data })
      await promise("promise-kept", "lead-kept")
      await promise("promise-late", "lead-late", { dueDate: hoursAgo(19) })
      await promise("promise-missed", "lead-missed", { dueDate: hoursAgo(18) })
      await promise("promise-old", "lead-missed", { dueDate: hoursAgo(24 * 8) })
      await promise("promise-foreign", "lead-missed", { organizationId: OTHER, assignedTo: null })
      const called = (leadId: string, at: Date) => prisma.callLog.create({ data: { organizationId: ORG, leadId, direction: "outbound", fromNumber: "100", toNumber: "200", startedAt: at, createdAt: at } })
      await called("lead-kept", hoursAgo(21))
      await called("lead-late", hoursAgo(17))
    })
    const report = await read()
    expect(report.rows.map((row: { taskId: string; leadName: string; status: string; lateByMinutes: number | null }) => [row.taskId, row.leadName, row.status, row.lateByMinutes])).toEqual([
      ["promise-kept", "lead-kept", "on_time", 0], ["promise-late", "lead-late", "late", 120], ["promise-missed", "lead-missed", "missed", null],
    ])
    expect(report.totals).toEqual({ promises: 3, onTime: 1, late: 1, missed: 1 })
  })
})
