/**
 * The wages of a month in the books, on a real Postgres (ERP card 047d; rules D-11.1–D-11.9): a month approved in «Кадры» is written by one press, through the
 * real routes of both sections, stands on the accounts the program writes it on, leaves the books when the month is opened again, and is closed by the payments
 * of the bank. People and sums are invented. The application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { ERP_BOOK_TABLES, erpMigrations } from "./helpers/erp-books"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { Movements } from "@/lib/erp/movements-store"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { OutputView } from "@/lib/erp/output-view-store"
import type { OperationCard } from "@/lib/erp/operations-store"
import type { WageMonth } from "@/lib/erp/wages-store"
import type { PayrollEntryView } from "@/lib/mtm/payroll-to-books"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_wages_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "erp-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const WAREHOUSE = "http://localhost:3000/api/v1/warehouse"
const ACCOUNTING = "http://localhost:3000/api/v1/accounting"
const PAYROLL = "http://localhost:3000/api/v1/mtm/attendance/payroll"
const ORG = "erp-wages-tenant"
const OTHER = "erp-wages-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("the wages of a month in the books, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let home!: typeof import("@/app/api/v1/warehouse/production/route")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let output!: typeof import("@/app/api/v1/accounting/month/output/route")
  let operation!: typeof import("@/app/api/v1/accounting/operations/[id]/route")
  let marking!: typeof import("@/app/api/v1/accounting/operations/[id]/mark/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let wages!: typeof import("@/app/api/v1/accounting/wages/route")
  let wagesOne!: typeof import("@/app/api/v1/accounting/wages/[month]/route")
  let entry!: typeof import("@/app/api/v1/mtm/attendance/payroll/books/entry/route")
  let units!: typeof import("@/app/api/v1/mtm/attendance/payroll/books/route")
  let reopen!: typeof import("@/app/api/v1/mtm/attendance/payroll/reopen/route")
  let seal!: (organizationId: string, slip: object) => string
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  const as = (who: string, orgId = ORG) => {
    const role = who === "admin" ? "admin" : "sales"
    session.current = { user: { id: `${who}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${who}@${orgId}.example`, name: who, ...(who === "admin" ? {} : { erpProfile: who }) } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const good = <T>(answer: { status: number; body: { data: T } }): T => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data }
  const refused = (answer: { status: number; body: { code?: string } }) => { expect(answer.status >= 400, JSON.stringify(answer.body)).toBe(true); return answer.body.code }

  // The months are counted from today: «Кадры» take no month that has not begun, and none older than two years.
  const today = new Date()
  const back = (months: number) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - months, 1)).toISOString().slice(0, 7)
  const last = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)

  let count = 0
  const firm = async () => {
    const id = `firm-${++count}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `LD TEST ${count} MMC`, prefix: "L3", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: id, validFrom: new Date(`${back(23)}-01T00:00:00Z`), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    return id
  }
  /** One frozen slip: sums in kopecks; `held` is alimony by a writ. */
  const slip = (unit: string, name: string, gross: number, tax: [number, number, number, number], company: [number, number, number], held = 0, given = 0) => {
    const [incomeTax, social, unemployment, medical] = tax
    return {
      person: { name, unit, position: "" }, currency: "AZN", answers: {}, facts: { held: held ? [{ id: "writ", kind: "alimony" }] : [] },
      result: {
        gross, held, given, pay: gross - incomeTax - social - unemployment - medical - held - given, employer: { social: company[0], unemployment: company[1], medical: company[2] },
        lines: [{ section: "paid", key: "salary", cents: gross }, { section: "withheld", key: "incomeTax", cents: incomeTax }, { section: "withheld", key: "social", cents: social }, { section: "withheld", key: "unemployment", cents: unemployment },
          { section: "withheld", key: "medical", cents: medical }, ...(held ? [{ section: "held", key: "held.writ", cents: held }] : [])],
      },
    }
  }
  const people = () => [
    slip("Satış", "Misal Satıcı", 320_000, [3_000, 29_000, 1_600, 6_400], [50_000, 1_600, 6_400]),
    slip("Sex", "Misal Usta", 110_000, [2_700, 10_000, 550, 2_200], [18_500, 550, 2_200], 20_000, 20_000),
    slip("Ofis", "Misal Mühasib", 250_000, [2_500, 22_000, 1_250, 5_000], [40_000, 1_250, 5_000]),
  ]
  /** The month as «Кадры» leave it when it is approved. */
  const approve = (month: string, slips: ReturnType<typeof people>) => rls.runWithRlsBypass(async () => {
    const data = { approvedAt: new Date(), approvedBy: `admin-${ORG}` }
    const run = await prisma.mtmPayrollRun.upsert({ where: { organizationId_month_kind: { organizationId: ORG, month: new Date(`${month}-01T00:00:00Z`), kind: "month" } }, create: { organizationId: ORG, month: new Date(`${month}-01T00:00:00Z`), kind: "month", paidOn: new Date(`${last(month)}T00:00:00Z`), createdBy: `admin-${ORG}`, ...data }, update: data }) as { id: string }
    for (const [index, one] of slips.entries()) {
      const agentId = `person-${index}`, sealed = seal(ORG, one)
      await prisma.mtmPayrollSlip.upsert({ where: { organizationId_runId_agentId: { organizationId: ORG, runId: run.id, agentId } }, create: { organizationId: ORG, runId: run.id, agentId, slip: sealed, updatedBy: `admin-${ORG}` }, update: { slip: sealed } })
    }
  })
  /** «Bu şöbə nə edir?»: answered once for the company. */
  const does = async (answers: Record<string, "sales" | "making" | "office"> = { "Satış": "sales", Sex: "making", Ofis: "office" }) => { good(await call(units.PUT(req(`${PAYROLL}/books`, "PUT", { units: answers }), ctx({})))) }
  const press = (month: string, legalEntityId?: string) => call(entry.POST(req(`${PAYROLL}/books/entry`, "POST", { month, ...(legalEntityId ? { legalEntityId } : {}) }), ctx({})))
  const stands = async (month: string) => good<PayrollEntryView>(await call(entry.GET(req(`${PAYROLL}/books/entry?month=${month}`), ctx({}))))
  const again = (month: string) => call(reopen.POST(req(`${PAYROLL}/reopen`, "POST", { month, reason: "Səhv düzəldilir" }), ctx({})))
  const listed = async (legalEntityId: string) => good<{ months: WageMonth[]; mayPay: boolean }>(await call(wages.GET(req(`${ACCOUNTING}/wages?organization=${legalEntityId}`))))
  const read = async (month: string) => good<{ wages: WageMonth; lines: OperationCard["lines"] }>(await call(wagesOne.GET(req(`${ACCOUNTING}/wages/${month}`), ctx({ month }))))
  const entries = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements.entries.map((one) => [one.debit.code, one.credit.code, one.amount])
  const pay = async (legalEntityId: string, kind: "other_out" | "tax", costAccount: string, amount: string, day: string) => {
    const [bank] = await rls.runWithRlsBypass(() => prisma.bankAccount.findMany({ where: { organizationId: ORG, legalEntityId }, take: 1 })) as { id: string }[]
    good(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_out`, "POST", { legalEntityId, bankAccountId: bank.id, operation: kind, amount, costAccount, date: `${day}T10:00:00`, post: true }), ctx({ kind: "bank_out" }))))
  }
  const ask = (body: object) => call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", body)))
  const close = async (legalEntityId: string, month: string) => {
    for (let turn = 0; turn < 30; turn += 1) if (good<MonthProgress>(await ask({ action: "close", legalEntityId, month })).closed) return
    throw new Error("The month does not close")
  }

  beforeAll(async () => {
    runtime = mkdtempSync(path.join(homedir(), ".erp-runtime-test-"))
    logs = mkdtempSync(path.join(homedir(), ".erp-logs-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(databaseUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'erp-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(databaseUrl!, `CREATE DATABASE "${scratch!.name}"`)
    schemaFolder = mkdtempSync(path.join(tmpdir(), "erp-schema-"))
    const schema = path.join(schemaFolder, "schema.prisma")
    writeFileSync(schema, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter((one) => !/Unsupported\("vector/.test(one)).join("\n"))
    cli(["db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb, DIRECT_URL: scratch!.adminDb })
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `DROP TABLE ${ERP_BOOK_TABLES.map((one) => `"${one}"`).join(", ")};
DROP INDEX "products_organizationId_id_key";
DROP INDEX "companies_organizationId_id_key";
DROP INDEX "e_qaime_invoices_organizationId_id_key";
DROP INDEX "bank_statement_lines_org_id_account_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
ALTER TABLE "users" DROP COLUMN "erpProfile";
ALTER TABLE "bank_accounts" DROP COLUMN "legalEntityId", DROP COLUMN "accountKind", DROP COLUMN "openedOn", DROP COLUMN "closedOn";
ALTER TABLE "companies" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "erpContactPersonId";
ALTER TABLE "invoice_payments" DROP COLUMN "erpDocumentId";
${erpMigrations()}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    home = await import("@/app/api/v1/warehouse/production/route")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    output = await import("@/app/api/v1/accounting/month/output/route")
    operation = await import("@/app/api/v1/accounting/operations/[id]/route")
    marking = await import("@/app/api/v1/accounting/operations/[id]/mark/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    wages = await import("@/app/api/v1/accounting/wages/route")
    wagesOne = await import("@/app/api/v1/accounting/wages/[month]/route")
    entry = await import("@/app/api/v1/mtm/attendance/payroll/books/entry/route")
    units = await import("@/app/api/v1/mtm/attendance/payroll/books/route")
    reopen = await import("@/app/api/v1/mtm/attendance/payroll/reopen/route")
    const { encryptForTenantBound } = await import("@/lib/crypto/tenant-pii-encryption")
    seal = (organizationId, one) => encryptForTenantBound(organizationId, "mtm_payroll_slips", "slip", JSON.stringify(one)) as string
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true, manufacturing: true, procurement: true, personnel: true, mtm: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
        await prisma.mtmSetting.create({ data: { organizationId: id, key: "attendanceEnabled", value: true } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      for (const index of [0, 1, 2]) await prisma.mtmAgent.create({ data: { organizationId: ORG, id: `person-${index}`, name: `Misal ${index}`, role: "EMPLOYEE", status: "ACTIVE" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpPostingSettings.create({ data: { organizationId: ORG, costFrom: new Date(`${back(23)}-01T00:00:00Z`), updatedById: `admin-${ORG}` } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("u4-D-11.1 u4-D-11.2 u4-D-11.3 u4-D-11.4 u4-D-11.5 one press writes the approved month by one document of its last day: whose expense it is, the company's insurance, what is held — and no names", async () => {
    as("admin")
    const legalEntityId = await firm(), month = back(5)
    await approve(month, people())
    expect(await stands(month)).toMatchObject({ available: true, written: false, changed: false, closed: null })
    // Nobody has said yet what the units do.
    expect(refused(await press(month))).toBe("MTM_ATTENDANCE_PAYROLL_BOOKS_UNITS")
    await does()
    good(await press(month))
    const { wages: written, lines } = await read(month)
    const booked = (await entries(written.documentId)).map((one) => one.join(" "))
    for (const line of [
      ["711.02", "533.01", "3200.00"], ["711.02", "522.01", "500.00"], ["711.02", "522.04", "16.00"], ["711.02", "522.06", "64.00"],
      ["202.03.1", "533.01", "1100.00"], ["202.03.1", "522.01", "185.00"], ["721.04", "533.01", "2500.00"], ["721.04", "522.01", "400.00"],
      ["533.01", "521.01", "82.00"], ["533.01", "522.02", "610.00"], ["533.01", "522.03", "34.00"], ["533.01", "522.05", "136.00"], ["533.01", "538.41", "200.00"],
    ]) expect(booked).toContain(line.join(" "))
    expect(lines).toHaveLength(17)
    expect(lines.find((one) => one.debit === "711.02" && one.credit === "533.01")?.debitAbout).toMatchObject([{ kind: "costItems", text: "Əmək haqqı" }])
    expect(lines.find((one) => one.debit === "711.02" && one.credit === "522.01")?.debitAbout).toMatchObject([{ kind: "costItems", text: "Sığorta xərcləri" }])
    expect(written).toMatchObject({ month, legalEntityId, people: 3, expense: "8055.00", toPeople: "5738.00", toState: "2117.00", toOthers: "200.00", peopleLeft: "5738.00", stateLeft: "2117.00", sentByName: "admin" })
    expect(written.units).toEqual([{ name: "Ofis", kind: "office", people: 1, pay: "2500.00", company: "462.50" }, { name: "Satış", kind: "sales", people: 1, pay: "3200.00", company: "580.00" }, { name: "Sex", kind: "making", people: 1, pay: "1100.00", company: "212.50" }])
    const card = good<{ operation: OperationCard }>(await call(operation.GET(req(`${ACCOUNTING}/operations/${written.documentId}`), ctx({ id: written.documentId })))).operation
    expect([card.date.slice(0, 10), card.state, card.wages]).toEqual([last(month), "posted", month])
    // Names and salaries stay in «Кадры».
    expect(JSON.stringify([written, lines, card])).not.toContain("Misal")
    // Pressed twice, and twice at once: the same document.
    good(await press(month)); await Promise.all([press(month), press(month)])
    expect((await listed(legalEntityId)).months.map((one) => one.number)).toEqual([written.number])
    expect(await stands(month)).toMatchObject({ written: true, changed: false })
  })

  it("u4-D-11.5 the organization is asked where there are several, and only whoever approves the pay writes it", async () => {
    as("admin")
    const legalEntityId = await firm(), month = back(6)
    await does()
    await approve(month, people())
    expect(refused(await press(month))).toBe("MTM_ATTENDANCE_PAYROLL_BOOKS_ENTITY")
    expect(refused(await press(month, "other-ld"))).toBe("MTM_ATTENDANCE_PAYROLL_BOOKS_ENTITY")
    as("accountant"); expect((await press(month, legalEntityId)).status).toBe(403)
    as("admin", OTHER); expect((await press(month)).status).toBe(409)
    as("admin"); good(await press(month, legalEntityId))
    as("admin", OTHER); expect((await call(wagesOne.GET(req(`${ACCOUNTING}/wages/${month}`), ctx({ month })))).status).toBe(404)
    as("storekeeper"); expect((await call(wages.GET(req(`${ACCOUNTING}/wages`)))).status).toBe(403)
    as("admin")
  })

  it("u4-D-11.6 the month opened again leaves the books by itself and comes back in the same document; by hand the entry is only read, and a closed month waits for the accountant", async () => {
    as("admin")
    const legalEntityId = await firm(), month = back(7), slips = people()
    await does()
    await approve(month, slips); good(await press(month, legalEntityId))
    const first = (await read(month)).wages
    const byHand = { updatedAt: new Date().toISOString(), legalEntityId, date: `${last(month)}T12:00:00`, content: "x", comment: "", lines: [{ debit: "721.05", credit: "533.01", amount: "1", content: "", debitAbout: [], creditAbout: [] }] }
    expect(refused(await call(operation.PATCH(req(`${ACCOUNTING}/operations/${first.documentId}`, "PATCH", byHand), ctx({ id: first.documentId }))))).toBe("WAGES_OWNED")
    expect(refused(await call(marking.POST(req(`${ACCOUNTING}/operations/${first.documentId}/mark`, "POST", { marked: true }), ctx({ id: first.documentId }))))).toBe("WAGES_OWNED")
    // «Bu şöbə nə edir?» was answered anew: the books are told of it by the same button.
    await does({ Ofis: "sales" })
    expect(await stands(month)).toMatchObject({ written: true, changed: true })
    good(await press(month))
    expect((await entries(first.documentId)).filter(([debit]) => debit === "721.04")).toEqual([])
    expect(await stands(month)).toMatchObject({ written: true, changed: false })
    await does()
    good(await again(month))
    expect((await listed(legalEntityId)).months).toEqual([])
    expect(good<{ operation: OperationCard }>(await call(operation.GET(req(`${ACCOUNTING}/operations/${first.documentId}`), ctx({ id: first.documentId })))).operation.state).toBe("marked")
    await approve(month, [slip("Satış", "Misal Satıcı", 300_000, [2_000, 27_000, 1_500, 6_000], [48_000, 1_500, 6_000]), slips[1], slips[2]]); good(await press(month, legalEntityId))
    const second = (await read(month)).wages
    expect([second.documentId, second.number]).toEqual([first.documentId, first.number])
    expect((await entries(second.documentId)).filter(([debit, credit]) => debit === "711.02" && credit === "533.01")).toEqual([["711.02", "533.01", "3000.00"]])
    // The accountant has closed the month for changes: «Кадры» cannot open theirs.
    await rls.runWithTenant(ORG, () => prisma.erpChangeBan.create({ data: { organizationId: ORG, legalEntityId, scope: "all", until: new Date(`${last(month)}T00:00:00Z`), setById: `admin-${ORG}` } }))
    expect(await stands(month)).toMatchObject({ written: true, closed: last(month) })
    expect(refused(await again(month))).toBe("MTM_ATTENDANCE_PAYROLL_BOOKS_CLOSED")
    expect((await listed(legalEntityId)).months).toHaveLength(1)
  })

  it("u4-D-11.7 u4-D-11.9 the payments of the bank lower what is owed, the earliest month first", async () => {
    as("admin")
    const legalEntityId = await firm(), older = back(9), newer = back(8)
    await does()
    await rls.runWithRlsBypass(() => prisma.bankAccount.create({ data: { organizationId: ORG, id: `bank-${count}`, legalEntityId, bankName: "Nümunə Bank", accountName: "Əsas hesab", accountNumber: `AZ${count}`, currency: "AZN" } }))
    for (const month of [older, newer]) { await approve(month, people()); good(await press(month, legalEntityId)) }
    expect((await listed(legalEntityId)).months.map((one) => [one.month, one.peopleLeft, one.stateLeft])).toEqual([[newer, "5738.00", "2117.00"], [older, "5738.00", "2117.00"]])
    await pay(legalEntityId, "other_out", "533.01", "6000", last(newer))
    await pay(legalEntityId, "tax", "521.01", "82", last(newer)); await pay(legalEntityId, "tax", "522.01", "1085", last(newer))
    expect((await listed(legalEntityId)).months.map((one) => [one.month, one.peopleLeft, one.stateLeft])).toEqual([[newer, "5476.00", "2117.00"], [older, "0.00", "950.00"]])
    expect((await read(older)).wages.state).toContainEqual({ account: "522.01", sum: "1085.00", left: "0.00" })
  })

  it("u4-D-11.8 the pay of the workshop goes into the cost of what it made, and a month of pay written late asks to close anew", async () => {
    as("admin")
    const legalEntityId = await firm(), month = back(10), supplier = `party-${count}`, day = `${month}-10T12:00:00`
    await does()
    await rls.runWithRlsBypass(async () => {
      await prisma.company.create({ data: { organizationId: ORG, id: supplier, name: "LD Təchizatçı MMC" } })
      for (const [id, erpKind] of [["steel", "goods"], ["shelf", null]] as const) await prisma.product.create({ data: { organizationId: ORG, id, name: id === "steel" ? "Polad" : "Metal rəf", unit: "ədəd", erpKind, price: 1 } })
    })
    const contractId = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId, counterpartyId: supplier, number: "1" })))).contract.id
    good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId, warehouseId: "main", priceMode: "on_top", counterpartyId: supplier, contractId, date: `${month}-05T12:00:00`, post: true, lines: [{ itemId: "steel", quantity: "10", price: "10", vatRate: "18" }] }), ctx({ kind: "receipt" }))))
    good(await call(home.POST(req(`${WAREHOUSE}/production`, "POST", { legalEntityId, warehouseId: "main", comment: "", date: day, post: true, products: [{ itemId: "shelf", quantity: "5", amount: "50" }], materials: [{ itemId: "steel", quantity: "10" }] }))))
    await close(legalEntityId, month)
    const state = async () => good<{ month: MonthClose }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${legalEntityId}&month=${month}`)))).month.state
    expect(await state()).toBe("done")
    await approve(month, people()); good(await press(month, legalEntityId))
    expect(await state()).toBe("repeat")
    await close(legalEntityId, month)
    // 100,00 of steel and 1 312,50 of the workshop's pay and insurance: five shelves at 282,50.
    const view = good<{ view: OutputView }>(await call(output.GET(req(`${ACCOUNTING}/month/output?organization=${legalEntityId}&month=${month}`)))).view
    expect(JSON.stringify(view)).toContain("1412.50")
  })
})
