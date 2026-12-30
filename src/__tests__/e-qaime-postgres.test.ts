/**
 * Finance → «E-qaimə» on a real Postgres under row-level security: what the
 * Chrome extension brings in from e-Taxes, read back off the table and through
 * the tab's own handlers.
 *
 *  - An invoice is filed under the signed-in company only when that company is
 *    its buyer (incoming) or its seller (outgoing); a batch with one foreign
 *    invoice writes nothing.
 *  - Totals are summed here from the lines, six decimals kept, and the VAT is
 *    18 % of the portal's 18 % base — not 18 % of the whole.
 *  - Reading the same invoice again updates its status and keeps its PDF; the
 *    PDF is stored sealed and comes back as the same bytes.
 *  - The counterparty is linked to the CRM company with its VÖEN, in this
 *    organization only.
 *  - Another organization sees none of it, with the app connected as a role
 *    that cannot bypass row-level security.
 *  - The Excel file has a row per product with the same sums.
 *  - «Analysis» and «Tax risks» read the same rows; the registry is asked about one party of ours on a press, and the
 *    check of today is not asked again.
 *  - A bill made from an invoice is one draft whoever presses and however often; a likely bill already entered is
 *    asked about, and nothing is written meanwhile.
 *  - The list stands by what there is to do; «Ödənişə yaz» with a day makes a payment that can be taken back, a tied bill
 *    is only untied, and the invoice's page knows the price of the last time.
 *  - An e-qaimə from an invoice: one living draft however many press, the portal's number kept before the draft is written,
 *    «sent» only once the portal shows it, and closed to a company it is not switched on for.
 *  - Read by itself: one reading however many tabs ask, only of a company of ours, the new ones counted here and told once
 *    to the people chosen, and a silence in its hours told once to whoever signed in last.
 *
 * The real handlers run with the real `requireAuth` (role matrix, Finance
 * module gate), the real RLS wrappers and the real Prisma client. Only the
 * session cookie is a stand-in.
 *
 * Set E_QAIME_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55497:5432 postgres:16
 *   E_QAIME_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55497/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and again in
 * the deploy («E-qaimə database gate»), where `E_QAIME_DB_GATE=required` turns
 * a missing URL into a failure so the gate cannot go quietly green.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import type { EQaimeBoard, EQaimeCard } from "@/lib/finance/e-qaime-board-store"
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

const adminUrl = process.env.E_QAIME_TEST_DATABASE_URL
if (!adminUrl && process.env.E_QAIME_DB_GATE === "required") {
  throw new Error("E_QAIME_TEST_DATABASE_URL is required by the e-qaimə database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.E_QAIME_TEST_DATABASE_URL
  if (!admin) return null
  const name = `e_qaime_${process.pid}`
  const role = `e_qaime_app_${process.pid}`
  const password = `pw${process.pid}x${Date.now()}`
  const adminScratch = new URL(admin)
  adminScratch.pathname = `/${name}`
  const app = new URL(adminScratch)
  app.username = role
  app.password = password
  // `@/lib/prisma` builds its client from DATABASE_URL on first import, which
  // happens after the scratch database and the role exist (dynamic imports below).
  process.env.DATABASE_URL = app.toString()
  return { name, role, password, adminScratch: adminScratch.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

// The registry's public answers come through the station in Baku: only that call is a stand-in.
const registry = vi.hoisted(() => ({ asked: [] as string[], answer: (() => null) as (voen: string) => unknown }))
vi.mock("@/lib/companies/az-taxpayer-check", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/companies/az-taxpayer-check")>()),
  checkTaxpayer: async (voen: string) => { registry.asked.push(voen); return registry.answer(voen) },
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = path.join(ROOT, "prisma/migrations/20261106100000_e_qaime_invoices/migration.sql")
const ORG = "org-eqaime"
const OTHER = "org-eqaime-other"
const OURS = "1400000000"
const SUPPLIER = "1700000011"
const BUYER = "1900000049"

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) {
    throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
  }
}
const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

/** The schema as `db push` can build it on any Postgres (no pgvector columns). */
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "e-qaime-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

/** The migration's own row-level security and CHECK, applied over the pushed table. */
function migrationGuards(): string {
  const text = readFileSync(MIGRATION, "utf8")
  const check = text.match(/CONSTRAINT "e_qaime_invoices_direction_check" CHECK \([^;]*?\)\)/)?.[0]
  const rls = text.slice(text.indexOf(`ALTER TABLE "e_qaime_invoices" ENABLE ROW LEVEL SECURITY;`))
  if (!check || !rls.includes("FORCE ROW LEVEL SECURITY") || !rls.includes("CREATE POLICY tenant_isolation")) {
    throw new Error("row-level security or the direction CHECK not found in the migration")
  }
  // The generic isolation migration above puts its own policy on every table
  // with organizationId; what is tested here is this migration's.
  return `DROP POLICY IF EXISTS tenant_isolation ON "e_qaime_invoices";\nALTER TABLE "e_qaime_invoices" ADD ${check};\n${rls}`
}

function signIn(role: string, organizationId = ORG) {
  session.current = { user: { id: `user-${role}`, organizationId, role, email: `${role}@example.com`, name: `Name ${role}` } }
}

const json = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method,
  ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
})
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n")

function incoming(over: Record<string, unknown> = {}) {
  return {
    portalId: "5001",
    direction: "inbox",
    serialNumber: "MT261024318807",
    kind: "defaultInvoice",
    docType: "current",
    status: "onApproval",
    issuedAt: "2026-10-24T06:15:00.000Z",
    sender: { voen: SUPPLIER, name: "Gəncə Kərpic ASC" },
    receiver: { voen: OURS, name: "Nümunə MMC" },
    comment: "34 nömrəli 21.09.2026 tarixli müqavilə",
    items: [
      { name: "Kərpic", code: "6904100000", unit: "ədəd", quantity: 1000, price: 0.222711876, cost: 222.711876, vat18: 222.711876 },
      { name: "Daşınma", code: "4900000000", unit: "xidmət", quantity: 1, price: 50, cost: 50, vatFree: 50, roadTax: 1.5 },
    ],
    ...over,
  }
}
function outgoing(over: Record<string, unknown> = {}) {
  return {
    portalId: "7001",
    direction: "outbox",
    serialNumber: "MT261020275311",
    kind: "defaultInvoice",
    status: "approved",
    issuedAt: "2026-10-20T08:00:00.000Z",
    sender: { voen: OURS, name: "Nümunə MMC" },
    receiver: { voen: BUYER, name: "Ağ Şəhər Tikinti MMC" },
    items: [{ name: "Xidmət", code: "4900000000", unit: "xidmət", quantity: 2, price: 600, cost: 1200, vat18: 1200 }],
    ...over,
  }
}
const own = { voen: OURS, name: "Nümunə MMC" }

describe.skipIf(!scratch)("e-qaimə on a real Postgres under row-level security", () => {
  type App = typeof import("@/lib/prisma").prisma
  let app!: App
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let importPost!: typeof import("@/app/api/finance/e-qaime/import/route").POST
  let knownPost!: typeof import("@/app/api/finance/e-qaime/known/route").POST
  let list!: typeof import("@/app/api/finance/e-qaime/route").GET
  let pdf!: typeof import("@/app/api/finance/e-qaime/[id]/pdf/route")
  let exportGet!: typeof import("@/app/api/finance/e-qaime/export/route").GET
  let analysis!: typeof import("@/app/api/finance/e-qaime/analysis/route").GET
  let risks!: typeof import("@/app/api/finance/e-qaime/risks/route").GET
  let riskCheck!: typeof import("@/app/api/finance/e-qaime/risks/check/route").POST
  let makeBill!: typeof import("@/app/api/finance/e-qaime/[id]/bill/route").POST
  let undoBill!: typeof import("@/app/api/finance/e-qaime/[id]/bill/undo/route").POST
  let cardGet!: typeof import("@/app/api/finance/e-qaime/[id]/route").GET
  let runtimeDir = ""
  let logDir = ""

  beforeAll(async () => {
    const control = adminUrl!
    sql(control, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(control, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminScratch })
    // Production's isolation on the other tenant tables (companies among them),
    // then this table's own, exactly as its migration writes it.
    prismaCli(["db", "execute", "--url", scratch!.adminScratch, "--file", path.join(ROOT, "prisma/migrations/20260825170000_tenant_isolation_from_migrations/migration.sql")], process.env)
    sql(scratch!.adminScratch, migrationGuards())
    // The bill's link exactly as its migration writes it, over what `db push` made of the schema.
    sql(scratch!.adminScratch, `ALTER TABLE "e_qaime_invoices" DROP COLUMN "billId";\n${readFileSync(path.join(ROOT, "prisma/migrations/20270320090000_e_qaime_bill/migration.sql"), "utf8")}`)
    sql(scratch!.adminScratch, `DROP TABLE "e_qaime_sends", "e_qaime_codes" CASCADE;\n${readFileSync(path.join(ROOT, "prisma/migrations/20270505090000_e_qaime_sends/migration.sql"), "utf8")}`)
    sql(scratch!.adminScratch, `DROP TABLE "e_qaime_readings" CASCADE;\n${readFileSync(path.join(ROOT, "prisma/migrations/20270513090000_e_qaime_readings/migration.sql"), "utf8")}`)
    sql(control, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(control, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminScratch, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)

    // The real external-runtime guard rejects /tmp, as it should in production;
    // a configured runtime root asks for a log root outside the checkout too.
    runtimeDir = mkdtempSync(path.join(homedir(), ".e-qaime-runtime-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtimeDir
    logDir = mkdtempSync(path.join(homedir(), ".e-qaime-logs-test-"))
    process.env.LEADDRIVE_LOG_DIR = logDir

    app = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    importPost = (await import("@/app/api/finance/e-qaime/import/route")).POST
    knownPost = (await import("@/app/api/finance/e-qaime/known/route")).POST
    list = (await import("@/app/api/finance/e-qaime/route")).GET
    pdf = await import("@/app/api/finance/e-qaime/[id]/pdf/route")
    exportGet = (await import("@/app/api/finance/e-qaime/export/route")).GET
    analysis = (await import("@/app/api/finance/e-qaime/analysis/route")).GET
    risks = (await import("@/app/api/finance/e-qaime/risks/route")).GET
    riskCheck = (await import("@/app/api/finance/e-qaime/risks/check/route")).POST
    makeBill = (await import("@/app/api/finance/e-qaime/[id]/bill/route")).POST
    undoBill = (await import("@/app/api/finance/e-qaime/[id]/bill/undo/route")).POST
    cardGet = (await import("@/app/api/finance/e-qaime/[id]/route")).GET

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await app.organization.create({ data: { id, name: id, slug: id, modules: { crm: true, finance: true } } })
      }
      await app.company.create({ data: { id: "co-supplier", organizationId: ORG, name: "Gəncə Kərpic (CRM)", voen: SUPPLIER } })
      // The same VÖEN in another organization: never linked from ours.
      await app.company.create({ data: { id: "co-elsewhere", organizationId: OTHER, name: "Elsewhere", voen: BUYER } })
    })
  }, 300_000)

  afterAll(async () => {
    await app?.$disconnect()
    for (const dir of [runtimeDir, logDir]) if (dir) rmSync(dir, { recursive: true, force: true })
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)

  beforeEach(() => signIn("manager"))

  async function rows(organizationId = ORG) {
    return bypass(() => app.eQaimeInvoice.findMany({ where: { organizationId }, orderBy: { serialNumber: "asc" } }))
  }

  it("files incoming and outgoing invoices, summed from their lines", async () => {
    const res = await importPost(json("POST", "/api/finance/e-qaime/import", { own, invoices: [incoming(), outgoing()] }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.map((r: { portalId: string; hasPdf: boolean }) => [r.portalId, r.hasPdf])).toEqual([["5001", false], ["7001", false]])

    const [out, inc] = await rows()
    expect([inc.direction, inc.counterpartyVoen, inc.counterpartyName, inc.counterpartyCompanyId]).toEqual(["inbox", SUPPLIER, "Gəncə Kərpic ASC", "co-supplier"])
    // 18 % of the 18 % base only; the transport line is not taxed.
    expect(inc.vatAmount.toString()).toBe("40.088138")
    expect(inc.netAmount.toString()).toBe("272.711876")
    expect(inc.roadTaxAmount.toString()).toBe("1.5")
    expect(inc.totalAmount.toString()).toBe("314.300014")
    expect(inc.importedByUserId).toBe("user-manager")
    // The buyer's VÖEN belongs to a company of another organization: no link.
    expect([out.direction, out.counterpartyVoen, out.counterpartyCompanyId, out.vatAmount.toString()]).toEqual(["outbox", BUYER, null, "216"])
  })

  it("refuses the whole batch when one invoice is not the signed-in company's", async () => {
    const before = await rows()
    const stranger = incoming({ portalId: "5999", serialNumber: "MT261024999999", receiver: { voen: "1111111111", name: "Somebody" } })
    const res = await importPost(json("POST", "/api/finance/e-qaime/import", { own, invoices: [incoming({ portalId: "5002", serialNumber: "MT261024000002" }), stranger] }))
    expect(res.status).toBe(422)
    expect((await res.json()).serialNumbers).toEqual(["MT261024999999"])
    expect(await rows()).toEqual(before)
  })

  it("keeps the PDF sealed on disk and gives back the same bytes", async () => {
    const [, inc] = await rows()
    const put = await pdf.PUT(new NextRequest(`http://localhost:3000/api/finance/e-qaime/${inc.id}/pdf`, { method: "PUT", body: PDF }), params(inc.id))
    expect(put.status).toBe(200)

    const stored = readdirSync(path.join(runtimeDir, "uploads", "e-qaime"))
    expect(stored).toHaveLength(1)
    const onDisk = readFileSync(path.join(runtimeDir, "uploads", "e-qaime", stored[0]))
    expect(onDisk.includes(PDF)).toBe(false)

    const got = await pdf.GET(json("GET", `/api/finance/e-qaime/${inc.id}/pdf`), params(inc.id))
    expect(got.status).toBe(200)
    expect(Buffer.from(await got.arrayBuffer()).equals(PDF)).toBe(true)

    const notPdf = await pdf.PUT(new NextRequest(`http://localhost:3000/api/finance/e-qaime/${inc.id}/pdf`, { method: "PUT", body: Buffer.from("<html>") }), params(inc.id))
    expect(notPdf.status).toBe(400)
  })

  it("a second reading updates the status and keeps the PDF", async () => {
    const known = await knownPost(json("POST", "/api/finance/e-qaime/known", {
      ownVoen: OURS,
      keys: [{ portalId: "5001", direction: "inbox" }, { portalId: "7001", direction: "outbox" }, { portalId: "9999", direction: "inbox" }],
    }))
    expect((await known.json()).data.map((k: { portalId: string; status: string; hasPdf: boolean }) => [k.portalId, k.status, k.hasPdf]).sort())
      .toEqual([["5001", "onApproval", true], ["7001", "approved", false]])

    const res = await importPost(json("POST", "/api/finance/e-qaime/import", { own, invoices: [incoming({ status: "approved" })] }))
    expect((await res.json()).data).toMatchObject([{ portalId: "5001", hasPdf: true }])
    const all = await rows()
    expect(all).toHaveLength(2)
    const first = all.find((r: { portalId: string }) => r.portalId === "5001")
    expect(first).toMatchObject({ status: "approved" })
    expect(first?.pdfFile).toBeTruthy()
  })

  const board = async (query: string): Promise<EQaimeBoard> => {
    const res = await list(json("GET", `/api/finance/e-qaime?${query}`))
    expect(res.status).toBe(200)
    return (await res.json()).data
  }
  const rowOf = (found: EQaimeBoard, number: string) => found.groups.flatMap((group) => group.rows).find((row) => row.number === number)

  it("the list of a month: one direction by what there is to do, both counted", async () => {
    const found = await board("direction=inbox&period=2026-10")
    expect(found.groups).toMatchObject([{ id: "pay", count: 1, sum: 314.3, rows: [{ number: "MT261024318807", day: "2026-10-24", party: { companyId: "co-supplier", voen: SUPPLIER }, what: "Kərpic +1", total: 314.3, vat: 40.09, pay: null }] }])
    expect([found.period, found.counts]).toEqual(["2026-10", { inbox: 1, outbox: 1 }])
    expect(found.lastSync).toMatchObject({ ownVoen: OURS, by: null })
    expect((await board("direction=outbox&period=2026-10")).groups).toMatchObject([{ id: "agreed", count: 1, sum: 1416 }])
    // A search looks through every month; a VÖEN of another company of ours finds nothing.
    expect(rowOf(await board("direction=inbox&q=318807"), "MT261024318807")).toBeTruthy()
    expect((await board("direction=inbox&period=2026-10&own=9999999999")).groups).toEqual([])
  })

  it("another organization sees none of it, even naming the row", async () => {
    signIn("admin", OTHER)
    const theirs = await board("direction=inbox&period=2026-10")
    expect([theirs.groups, theirs.counts, theirs.waiting.count, theirs.companies, theirs.lastSync]).toEqual([[], { inbox: 0, outbox: 0 }, 0, [], null])
    const [, inc] = await rows()
    expect((await pdf.GET(json("GET", `/api/finance/e-qaime/${inc.id}/pdf`), params(inc.id))).status).toBe(404)
    expect((await cardGet(json("GET", `/api/finance/e-qaime/${inc.id}`), params(inc.id))).status).toBe(404)
    // And the table itself, read as the app role inside the other tenant's context.
    const { runWithTenant } = await import("@/lib/rls-context")
    expect(await runWithTenant(OTHER, () => app.eQaimeInvoice.count())).toBe(0)
    expect(await runWithTenant(ORG, () => app.eQaimeInvoice.count())).toBe(2)
  })

  it("a viewer reads the tab but cannot bring invoices in", async () => {
    signIn("viewer")
    expect((await list(json("GET", "/api/finance/e-qaime"))).status).toBe(200)
    const res = await importPost(json("POST", "/api/finance/e-qaime/import", { own, invoices: [outgoing({ portalId: "7002", serialNumber: "MT261020000002" })] }))
    expect(res.status).toBe(403)
    expect(await rows()).toHaveLength(2)
  })

  it("the Excel file has a row per product, with the same sums", async () => {
    const res = await exportGet(new NextRequest("http://localhost:3000/api/finance/e-qaime/export?from=2026-10-01&to=2026-10-31", { headers: { cookie: "NEXT_LOCALE=ru" } }))
    expect(res.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer)
    const sheet = workbook.worksheets[0]
    const header = (sheet.getRow(1).values as unknown[]).slice(1)
    expect(header.slice(0, 4)).toEqual(["Направление", "Вид", "Статус", "Номер"])
    const data = sheet.getSheetValues().slice(2).filter(Boolean) as unknown[][]
    expect(data).toHaveLength(3)
    const col = (name: string) => header.indexOf(name) + 1
    const brick = data.find((row) => row[col("Товар / услуга")] === "Kərpic")!
    expect([brick[col("НДС 18%")], brick[col("Итого по строке")], brick[col("VÖEN продавца")], brick[col("VÖEN покупателя")]])
      .toEqual([40.088138, 262.800014, SUPPLIER, OURS])
  })

  // ─── Analysis, risks, a bill (2026-12-24) ───────────────────────────────────

  const recent = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  const bringIn = async (...invoices: unknown[]) => expect((await importPost(json("POST", "/api/finance/e-qaime/import", { own, invoices }))).status).toBe(200)
  const bills = (organizationId = ORG) => bypass(() => app.bill.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, include: { eQaime: true } }))
  const idOf = async (portalId: string) => (await rows()).find((row: { portalId: string }) => row.portalId === portalId)!.id as string
  const press = async (id: string, body: unknown = {}) => {
    const res = await makeBill(json("POST", `/api/finance/e-qaime/${id}/bill`, body), params(id))
    return { status: res.status, ...(await res.json()) }
  }

  const undo = async (id: string, body: unknown = {}) => {
    const res = await undoBill(json("POST", `/api/finance/e-qaime/${id}/bill/undo`, body), params(id))
    return { status: res.status, ...(await res.json()) }
  }
  const timber = (portalId: string, price: number, over: object = {}, name = "Taxta") => incoming({
    portalId, serialNumber: `MT26120000${portalId}`, status: "approved", issuedAt: recent(0), items: [{ name, unit: "m³", quantity: 2, price, cost: price * 2, vat18: price * 2 }], ...over,
  })

  it("the analysis reads this organization's invoices, and another's reads none", async () => {
    // The 15th at noon: the invoice and the route's own clock cannot fall on two sides of a month.
    const now = new Date()
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 12) })
    onTestFinished(() => { vi.useRealTimers() })
    await bringIn(incoming({ portalId: "6001", serialNumber: "MT261200000001", status: "approved", issuedAt: recent(0) }))
    const body = await (await analysis(json("GET", "/api/finance/e-qaime/analysis"))).json()
    expect(body.data.bought).toMatchObject({ net: 272.71, vat: 40.09, count: 1 })
    expect(body.data.suppliers).toMatchObject([{ voen: SUPPLIER, share: 100 }])
    expect(body.data.boughtProducts.map((one: { name: string }) => one.name)).toEqual(["Kərpic", "Daşınma"])
    signIn("admin", OTHER)
    expect((await (await analysis(json("GET", "/api/finance/e-qaime/analysis"))).json()).data.bought.count).toBe(0)
    expect((await (await risks(json("GET", "/api/finance/e-qaime/risks"))).json()).data).toMatchObject({ parties: [], own: [] })
  })

  it("asks the registry about a party of ours once a day, and keeps the answer for this organization", async () => {
    const facts = (voen: string) => ({ voen, card: { active: true, vatPayer: true, director: "Əli Əliyev" }, risky: { listed: true, since: "2026-11-02" }, changes: [], debt: { amount: 0, asOf: "2026-12-20" } })
    registry.asked = []
    registry.answer = facts
    const check = (voen: string) => riskCheck(json("POST", "/api/finance/e-qaime/risks/check", { voen }))
    expect((await check(SUPPLIER)).status).toBe(200)
    expect((await (await check(SUPPLIER)).json()).data.asked).toBe(false)
    expect(registry.asked).toEqual([SUPPLIER])
    const view = (await (await risks(json("GET", "/api/finance/e-qaime/risks"))).json()).data
    expect(view.parties.find((one: { voen: string }) => one.voen === SUPPLIER)).toMatchObject({ state: "bad", reasons: ["risky"] })
    expect(view.badBought).toBeGreaterThan(0)

    // Somebody we have no invoice with, a reader, and another organization ask nothing.
    expect((await check("9999999999")).status).toBe(404)
    signIn("viewer")
    expect((await check(BUYER)).status).toBe(403)
    signIn("admin", OTHER)
    expect((await check(SUPPLIER)).status).toBe(404)
    expect(registry.asked).toEqual([SUPPLIER])
    // An answer with a gap is asked again; no such taxpayer keeps nothing.
    signIn("manager")
    registry.answer = (voen) => ({ ...facts(voen), debt: null })
    await check(BUYER)
    registry.answer = () => null
    expect((await check(BUYER)).status).toBe(404)
    expect(registry.asked).toEqual([SUPPLIER, BUYER, BUYER])
  })

  it("two presses at once make one draft bill, tied to the invoice", async () => {
    const id = await idOf("6001")
    const answers = await Promise.all([press(id), press(id)])
    expect(answers.map((one) => one.status).sort()).toEqual([201, 409])
    expect(answers.find((one) => one.status === 409)?.code).toBe("BILL_EXISTS")
    const all = await bills()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ billNumber: "MT261200000001", status: "draft", vendorId: "co-supplier", vendorName: "Gəncə Kərpic (CRM)", title: "Kərpic +1", currency: "AZN", createdBy: "user-manager" })
    expect(all[0].totalAmount.toString()).toBe("314.3")
    expect(all[0].eQaime?.id).toBe(id)
    expect(rowOf(await board("direction=inbox&q=MT261200000001"), "MT261200000001")).toMatchObject({ group: "done", pay: { key: `bill-${all[0].id}`, number: "MT261200000001", group: "new" } })
  })

  it("asks about a bill already entered by hand, and ties it instead of writing the debt twice", async () => {
    await bringIn(incoming({ portalId: "6002", serialNumber: "MT261200000002", status: "approved", issuedAt: recent(1) }))
    const id = await idOf("6002")
    const byHand = await bypass(() => app.bill.create({ data: { organizationId: ORG, billNumber: "15", vendorName: "gəncə kərpic asc", title: "Kərpic", totalAmount: "314.30", balanceDue: "314.30", currency: "AZN", status: "pending", issueDate: new Date(recent(3)) } }))
    const asked = await press(id)
    expect([asked.status, asked.code, asked.details.bills.map((one: { id: string }) => one.id)]).toEqual([409, "SIMILAR_BILL", [byHand.id]])
    expect(await bills()).toHaveLength(2)

    expect((await press(id, { billId: byHand.id })).status).toBe(200)
    const tied = (await bills()).find((one: { id: string }) => one.id === byHand.id)!
    expect([tied.eQaime?.id, tied.status, tied.billNumber]).toEqual([id, "pending", "15"])

    // The next invoice for the same sum: that bill is taken, and so is the first one.
    await bringIn(incoming({ portalId: "6003", serialNumber: "MT261200000003", status: "approved", issuedAt: recent(0) }))
    const next = await idOf("6003")
    expect(await press(next, { billId: byHand.id })).toMatchObject({ status: 409, code: "BILL_TIED" })
    expect((await press(next)).status).toBe(201)
  })

  it("«another purchase» makes its own bill; a deleted bill frees the invoice", async () => {
    await bypass(() => app.bill.create({ data: { organizationId: ORG, billNumber: "16", vendorId: "co-supplier", vendorName: "Gəncə Kərpic (CRM)", title: "x", totalAmount: "314.30", currency: "AZN", status: "pending", issueDate: new Date(recent(2)) } }))
    await bringIn(incoming({ portalId: "6004", serialNumber: "MT261200000004", status: "approved", issuedAt: recent(0) }))
    const id = await idOf("6004")
    expect((await press(id)).code).toBe("SIMILAR_BILL")
    const made = await press(id, { evenIfSimilar: true })
    expect(made.status).toBe(201)
    await bypass(() => app.bill.delete({ where: { id: made.data.billId } }))
    expect((await rows()).find((row: { id: string }) => row.id === id)?.billId).toBeNull()
  })

  it("makes no bill of a sale, a return, an advance or a cancelled invoice, nor for a reader or a stranger", async () => {
    await bringIn(
      incoming({ portalId: "6010", serialNumber: "MT261200000010", kind: "returnInvoice", issuedAt: recent(0) }),
      incoming({ portalId: "6011", serialNumber: "MT261200000011", kind: "advanceInvoice", issuedAt: recent(0) }),
      incoming({ portalId: "6012", serialNumber: "MT261200000012", status: "canceled", issuedAt: recent(0) }),
    )
    const before = (await bills()).length
    for (const [portalId, code] of [["7001", "NOT_A_PURCHASE"], ["6010", "NOT_A_PURCHASE"], ["6011", "NOT_A_PURCHASE"], ["6012", "INVOICE_DEAD"]]) {
      expect(await press(await idOf(portalId), { evenIfSimilar: true }), portalId).toMatchObject({ status: 409, code })
    }
    const free = await idOf("6004")
    signIn("viewer")
    expect((await press(free)).status).toBe(403)
    signIn("admin", OTHER)
    expect((await press(free)).status).toBe(404)
    expect(await bills()).toHaveLength(before)
    expect(await bills(OTHER)).toEqual([])
    expect((await undo(free)).status).toBe(404)
    // The database itself refuses a bill on a sale.
    await expect(bypass(async () => app.eQaimeInvoice.update({ where: { id: await idOf("7001") }, data: { billId: (await bills())[0].id } }))).rejects.toThrow()
  })

  it("«Ödənişə yaz» with a day makes the payment at once; the one who wrote it takes it back while it is untouched", async () => {
    await bringIn(timber("8001", 100, {}, "Şalban"))
    const id = await idOf("8001")
    const made = await press(id, { dueDate: "2027-03-15" })
    expect([made.status, made.data.key]).toEqual([201, expect.stringMatching(/^bill-/)])
    const bill = (await bills()).find((one: { eQaime: { id: string } | null }) => one.eQaime?.id === id)!
    expect(bill).toMatchObject({ billNumber: "MT261200008001", status: "pending", createdBy: "user-manager", currency: "AZN" })
    expect([bill.totalAmount.toString(), bill.dueDate?.toISOString().slice(0, 10)]).toEqual(["236", "2027-03-15"])
    expect(await press(id, { dueDate: "2027-03-15" })).toMatchObject({ status: 409, code: "BILL_EXISTS" })
    expect(rowOf(await board("direction=inbox&q=MT261200008001"), "MT261200008001")).toMatchObject({ group: "done", pay: { dueDate: "2027-03-15" } })

    // Somebody else's entry, and one already paid, stay.
    signIn("admin")
    expect(await undo(id)).toMatchObject({ status: 409, code: "UNDO_LATE" })
    signIn("viewer")
    expect((await undo(id)).status).toBe(403)
    signIn("manager")
    const payment = await bypass(() => app.billPayment.create({ data: { organizationId: ORG, billId: bill.id, amount: "1", currency: "AZN", paymentDate: new Date() } }))
    expect(await undo(id)).toMatchObject({ status: 409, code: "UNDO_LATE" })
    await bypass(() => app.billPayment.delete({ where: { id: payment.id } }))
    expect((await undo(id)).status).toBe(200)
    expect((await bills()).some((one: { id: string }) => one.id === bill.id)).toBe(false)
    expect(rowOf(await board("direction=inbox&q=MT261200008001"), "MT261200008001")).toMatchObject({ group: "pay", pay: null })
    expect(await undo(id)).toMatchObject({ status: 409, code: "MOVED" })
  })

  it("a bill that was there before is only untied, even under the invoice's own number", async () => {
    await bringIn(timber("8002", 150, {}, "Şalban"))
    const id = await idOf("8002")
    const there = await bypass(() => app.bill.create({ data: { organizationId: ORG, billNumber: "MT261200008002", vendorId: "co-supplier", vendorName: "Gəncə Kərpic (CRM)", title: "Taxta", totalAmount: "354", balanceDue: "354", currency: "AZN", status: "pending", issueDate: new Date(), createdBy: "user-manager" } }))
    const seen = rowOf(await board("direction=inbox&q=MT261200008002"), "MT261200008002")
    expect(seen).toMatchObject({ group: "pay", similar: { id: there.id, number: "MT261200008002" } })
    expect((await press(id, { dueDate: null })).status).toBe(409)
    expect((await press(id, { billId: there.id })).status).toBe(200)
    expect((await undo(id, { keep: true })).status).toBe(200)
    expect((await bills()).find((one: { id: string }) => one.id === there.id)).toMatchObject({ status: "pending", eQaime: null })
  })

  it("what waits stays in this month's list however old; the invoice's page knows the last price", async () => {
    // Noon of the 15th: the invoices and the route's own clock cannot fall on two sides of a day.
    const now = new Date()
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 8) })
    onTestFinished(() => { vi.useRealTimers() })
    await bringIn(
      timber("8010", 10, { status: "onApproval", issuedAt: recent(50) }), timber("8011", 90, { issuedAt: recent(45) }), timber("8012", 70, { status: "canceled", issuedAt: recent(3) }), timber("8013", 99, { issuedAt: recent(0) }),
      outgoing({ portalId: "8014", serialNumber: "MT261200008014", status: "rejected", issuedAt: recent(2) }),
    )
    const mine = await board("direction=inbox")
    expect(mine.groups.map((group) => group.id)).toEqual(expect.arrayContaining(["answer", "pay", "off"]))
    expect(rowOf(mine, "MT261200008010")).toMatchObject({ group: "answer", days: 50 })
    expect([mine.waiting.days, mine.groups[0].rows[0].number]).toEqual([50, "MT261200008010"])
    // Approved a month and a half ago and never written: it belongs to its own month.
    expect(rowOf(mine, "MT261200008011")).toBeUndefined()
    expect(rowOf(mine, "MT261200008012")).toMatchObject({ group: "off" })
    expect(rowOf(await board("direction=outbox"), "MT261200008014")).toMatchObject({ group: "refused" })

    const page = async (portalId: string): Promise<EQaimeCard> => { const id = await idOf(portalId); return (await (await cardGet(json("GET", `/api/finance/e-qaime/${id}`), params(id))).json()).data }
    const card = await page("8013")
    expect(card.prices).toMatchObject([{ product: "Taxta", unit: "m³", before: 90, now: 99, change: 10 }])
    expect(card).toMatchObject({ goods: true, tied: false, sheet: { buyer: "Nümunə MMC", net: 198, total: 233.64, lines: [{ name: "Taxta", price: 99, amount: 198 }] } })
    expect((await page("8014")).prices).toEqual([])
  })

  describe("an e-qaimə from an invoice", () => {
    const CLIENT = "1701100021"
    let send!: typeof import("@/app/api/finance/e-qaime/send/route")
    let code!: typeof import("@/app/api/finance/e-qaime/send/code/route")
    let queue!: typeof import("@/app/api/finance/e-qaime/send/queue/route")
    let said!: typeof import("@/app/api/finance/e-qaime/send/queue/[id]/route")
    const url = "/api/finance/e-qaime/send"
    const answer = async (res: Response) => { const body = await res.json(); return { status: res.status, code: body.code, data: body.data } }
    const cards = async (...ids: string[]) => answer(await send.GET(json("GET", `${url}?ids=${ids.join(",")}`)))
    const load = async (...invoiceIds: string[]) => answer(await send.POST(json("POST", url, { invoiceIds })))
    const drop = async (invoiceId: string) => answer(await send.PUT(json("PUT", url, { invoiceId })))
    const jobs = async () => (await answer(await queue.GET(json("GET", `${url}/queue`)))).data
    const tell = async (id: string, body: unknown) => answer(await said.POST(json("POST", `${url}/queue/${id}`, body), params(id)))
    const sends = (invoiceId: string) => bypass(() => app.eQaimeSend.findMany({ where: { invoiceId }, orderBy: { createdAt: "asc" } }))
    const sale = (id: string, net: number, over: Record<string, unknown> = {}, items: Record<string, unknown>[] = [{ name: "Bannerlərin quraşdırılması", quantity: 1, unitPrice: net, total: net }]) => bypass(() => app.invoice.create({ data: {
      id, organizationId: ORG, invoiceNumber: `INV-${id}`, title: id, status: "sent", companyId: "co-client", currency: "AZN", includeVat: true, taxRate: 0.18, subtotal: net, taxAmount: Math.round(net * 18) / 100, totalAmount: Math.round(net * 118) / 100, balanceDue: Math.round(net * 118) / 100,
      items: { create: items as never }, ...over,
    } as never }))
    const signed = (serial: string, net: number, over: Record<string, unknown> = {}) => importPost(json("POST", "/api/finance/e-qaime/import", { own, invoices: [outgoing({ portalId: `p-${serial}`, serialNumber: serial, status: "onApproval", issuedAt: new Date().toISOString(), receiver: { voen: CLIENT, name: "Bərəkət Market" }, items: [{ name: "Xidmət", code: "9959121100", quantity: 1, price: net, cost: net, vat18: net }], ...over })] }))

    beforeAll(async () => {
      send = await import("@/app/api/finance/e-qaime/send/route")
      code = await import("@/app/api/finance/e-qaime/send/code/route")
      queue = await import("@/app/api/finance/e-qaime/send/queue/route")
      said = await import("@/app/api/finance/e-qaime/send/queue/[id]/route")
      await bypass(async () => {
        await app.company.create({ data: { id: "co-client", organizationId: ORG, name: "«Bərəkət Market» MMC", voen: CLIENT } })
        await app.company.create({ data: { id: "co-bare", organizationId: ORG, name: "VÖEN-siz" } })
        await app.product.create({ data: { id: "pr-banner", organizationId: ORG, name: "Banner", vatCode: "4911109000", unit: "ədəd" } })
      })
      await sale("s1", 3400, {}, [{ name: "Bayram bannerləri", productId: "pr-banner", quantity: 24, unitPrice: 125, total: 3000 }, { name: "Bannerlərin quraşdırılması", quantity: 1, unitPrice: 400, total: 400, sortOrder: 1 }])
    })

    it("is closed until the superadmin switches it on", async () => {
      signIn("manager")
      expect(await cards("s1")).toMatchObject({ status: 404, code: "SEND_OFF" })
      expect(await load("s1")).toMatchObject({ status: 404, code: "SEND_OFF" })
      await bypass(() => app.organization.update({ where: { id: ORG }, data: { features: ["e_qaime_send"], settings: { invoice: { companyName: "Nümunə MMC", companyVoen: OURS } } } }))
      expect((await cards("s1")).status).toBe(200)
    })

    it("asks only for the code the catalogue does not know, remembers it, and says what the draft will be", async () => {
      const [card] = (await cards("s1")).data.rows
      expect(card).toMatchObject({ stage: "none", net: 3400, vat: 612, total: 4012, customer: { voen: CLIENT }, gaps: [{ kind: "code", name: "Bannerlərin quraşdırılması" }] })
      expect(await load("s1")).toMatchObject({ status: 409, code: "NOT_READY" })
      expect((await code.PUT(json("PUT", `${url}/code`, { name: "Bannerlərin quraşdırılması", code: "99591" }))).status).toBe(400)
      signIn("viewer")
      expect((await code.PUT(json("PUT", `${url}/code`, { name: "Bannerlərin quraşdırılması", code: "9959121100" }))).status).toBe(403)
      signIn("manager")
      expect((await code.PUT(json("PUT", `${url}/code`, { name: " bannerlərin  QURAŞDIRILMASI", code: "9959121100", codeName: "Montaj" }))).status).toBe(200)
      expect((await cards("s1")).data.rows[0]).toMatchObject({ gaps: [], lines: [{ code: "4911109000", unitCode: "666", net: 3000 }, { code: "9959121100", unit: "xidmət", net: 400 }] })
    })

    it("two presses make one; the number is kept first, and only the portal's own list makes it sent", async () => {
      const pressed = await Promise.all([load("s1"), load("s1")])
      expect(pressed.map((one) => one.status)).toEqual([200, 200])
      expect(await sends("s1")).toHaveLength(1)
      const { own: whose, jobs: [job] } = await jobs()
      expect([whose.voen, job.state, job.serial]).toEqual([OURS, "ready", null])
      expect(job.draft).toMatchObject({ receiver: { tin: CLIENT }, items: [{ quantity: 24, pricePerUnit: 125 }, { cost: 400 }] })
      // A draft without a number cannot be called loaded.
      await tell(job.id, { step: "loaded", portalId: "d-1" })
      expect((await sends("s1"))[0].state).toBe("ready")
      expect((await tell(job.id, { step: "number", serial: "MT261200461377" })).data.serial).toBe("MT261200461377")
      // The page broke here: the next try is told the number it had.
      expect((await tell(job.id, { step: "number", serial: "MT261200999999" })).data.serial).toBe("MT261200461377")
      await tell(job.id, { step: "loaded", portalId: "d-1" })
      expect((await cards("s1")).data.rows[0]).toMatchObject({ stage: "loaded", serial: "MT261200461377", changed: false })
      expect((await jobs()).jobs).toMatchObject([{ state: "loaded", portalId: "d-1", draft: {} }])
      // Corrected after the draft was written: said, not signed blindly.
      await bypass(() => app.invoice.update({ where: { id: "s1" }, data: { totalAmount: "4000" } }))
      expect((await cards("s1")).data.rows[0].changed).toBe(true)
      await bypass(() => app.invoice.update({ where: { id: "s1" }, data: { totalAmount: "4012" } }))

      expect((await signed("MT261200461377", 3400)).status).toBe(200)
      const [card] = (await cards("s1")).data.rows
      expect(card).toMatchObject({ stage: "waits", serial: "MT261200461377", eQaimeId: expect.any(String) })
      expect((await jobs()).jobs).toEqual([])
      expect(await load("s1")).toMatchObject({ status: 409, code: "ALREADY_SENT" })
      expect(await drop("s1")).toMatchObject({ status: 409, code: "ALREADY_SENT" })
      await signed("MT261200461377", 3400, { status: "approved" })
      expect((await cards("s1")).data.rows[0].stage).toBe("agreed")
    })

    it("one the customer refused goes again under a new number, once", async () => {
      await signed("MT261200461377", 3400, { status: "rejected" })
      expect((await cards("s1")).data.rows[0]).toMatchObject({ stage: "returned", gaps: [] })
      expect((await Promise.all([load("s1"), load("s1")])).map((one) => one.status)).toEqual([200, 200])
      expect((await sends("s1")).map((row: { state: string; closedAt: Date | null }) => [row.state, !!row.closedAt])).toEqual([["sent", true], ["ready", false]])
      expect(await drop("s1")).toMatchObject({ status: 200, data: { draftLeft: false } })
      expect((await cards("s1")).data.rows[0].stage).toBe("none")
    })

    it("a refusal of the portal is kept in its words; a dropped draft signed there all the same is sent", async () => {
      await sale("s2", 500)
      await load("s2")
      const [job] = (await jobs()).jobs
      await tell(job.id, { step: "refused", reason: "Malın kodu düzgün deyil" })
      expect((await cards("s2")).data.rows[0]).toMatchObject({ stage: "refused", refusal: "Malın kodu düzgün deyil", serial: null })
      await load("s2")
      const [again] = (await jobs()).jobs
      await tell(again.id, { step: "number", serial: "MT261200461390" })
      await tell(again.id, { step: "loaded", portalId: "d-2" })
      expect((await drop("s2")).data.draftLeft).toBe(true)
      await signed("MT261200461390", 500)
      expect((await cards("s2")).data.rows[0]).toMatchObject({ stage: "waits", serial: "MT261200461390" })
    })

    it("the list holds what has no e-qaimə: not one written on the portal by hand, not a draft, not another currency", async () => {
      await sale("s3", 700)
      await sale("s4", 900)
      await sale("s5", 100, { status: "draft" })
      await sale("s6", 100, { currency: "USD" })
      await sale("s7", 60, { companyId: "co-bare" })
      await signed("MT261200461400", 900)
      const { data } = await answer(await send.GET(json("GET", url)))
      expect(Object.fromEntries(data.rows.map((row: { id: string; gaps: { kind: string }[] }) => [row.id, row.gaps.map((gap) => gap.kind)]))).toEqual({ s1: [], s3: [], s7: ["voen"] })
    })

    it("another organization reaches none of it, and the table itself keeps one living row an invoice", async () => {
      await load("s3")
      const [mine] = await sends("s3")
      await bypass(() => app.organization.update({ where: { id: OTHER }, data: { features: ["e_qaime_send"] } }))
      signIn("manager", OTHER)
      expect(await cards("s3")).toMatchObject({ status: 404, code: "INVOICE_NOT_FOUND" })
      expect((await jobs()).jobs).toEqual([])
      expect(await tell(mine.id, { step: "number", serial: "MT261200000001" })).toMatchObject({ status: 404 })
      signIn("manager")
      await expect(bypass(() => app.eQaimeSend.create({ data: { organizationId: ORG, invoiceId: "s3", ownVoen: OURS, total: 1 } }))).rejects.toThrow()
      await expect(bypass(() => app.eQaimeSend.update({ where: { id: mine.id }, data: { state: "loaded" } }))).rejects.toThrow()
    })
  })

  describe("read by itself", () => {
    // Thursday, a quarter to noon in Baku; the rows of the database are stamped by the same moment.
    const NOON = new Date("2026-12-31T07:45:00Z")
    let auto!: typeof import("@/app/api/finance/e-qaime/auto/route")
    let reading!: typeof import("@/app/api/finance/e-qaime/auto/reading/route").POST
    let store!: typeof import("@/lib/finance/e-qaime-auto/store")
    const url = "/api/finance/e-qaime/auto"
    const chosen = { on: true, every: 15, from: 9, to: 18, days: "work", people: ["user-manager"], push: false }
    const answer = async (res: Response) => ({ status: res.status, ...(await res.json()) })
    const save = async (body: unknown) => answer(await auto.PUT(json("PUT", url, body)))
    const view = async () => (await answer(await auto.GET(json("GET", url)))).data
    const tell = async (body: unknown) => answer(await reading(json("POST", `${url}/reading`, body)))
    const bell = async (userId: string) => (await bypass(() => app.notification.findMany({ where: { organizationId: ORG, userId, entityType: "e_qaime" }, orderBy: { createdAt: "asc" } }))) as { title: string; message: string }[]
    const later = (minutes: number) => vi.setSystemTime(new Date(NOON.getTime() + minutes * 60_000))
    const fresh = (portalId: string, over: Record<string, unknown> = {}) => incoming({ portalId, serialNumber: `MT2612310000${portalId}`, issuedAt: "2026-12-31T06:00:00.000Z", ...over })

    beforeAll(async () => {
      auto = await import("@/app/api/finance/e-qaime/auto/route")
      reading = (await import("@/app/api/finance/e-qaime/auto/reading/route")).POST
      store = await import("@/lib/finance/e-qaime-auto/store")
      await bypass(async () => {
        for (const [id, role, organizationId] of [["user-manager", "manager", ORG], ["user-admin", "admin", ORG], ["user-sales", "sales", ORG], ["user-other", "manager", OTHER]] as const) {
          await app.user.create({ data: { id, organizationId, role, email: `${id}@example.com`, name: id, passwordHash: "x" } })
        }
      })
    })
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOON }) })
    afterAll(() => { vi.useRealTimers() })

    it("is off until chosen, and can be told only to people who open «Maliyyə»", async () => {
      expect(await view()).toMatchObject({ state: "off", settings: { on: false }, people: [{ id: "user-admin" }, { id: "user-manager" }] })
      expect((await tell({ step: "ask", ownVoen: OURS })).data).toMatchObject({ on: false, due: false, keep: false })
      expect(await save({ ...chosen, people: ["user-sales"] })).toMatchObject({ status: 400, code: "PERSON_UNKNOWN" })
      expect(await save({ ...chosen, people: ["user-other"] })).toMatchObject({ status: 400, code: "PERSON_UNKNOWN" })
      expect(await save({ ...chosen, from: 18 })).toMatchObject({ status: 400, code: "BAD_REQUEST" })
      await bypass(() => app.organization.update({ where: { id: ORG }, data: { settings: { kept: 1 } } }))
      expect((await save(chosen)).data).toMatchObject({ state: "signin", settings: chosen })
      const org = await bypass(() => app.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
      expect(org!.settings).toMatchObject({ kept: 1, eQaimeAuto: chosen })
    })

    it("a firm the accountant also signs in for never comes here by itself", async () => {
      expect((await tell({ step: "ask", ownVoen: "1555555551" })).data).toMatchObject({ on: false, due: false, keep: false })
      expect((await tell({ step: "begin", ownVoen: "1555555551", byItself: true })).data).toBeNull()
    })

    it("two tabs ask in one second: one reads; the new are counted here and told once", async () => {
      expect((await tell({ step: "ask", ownVoen: OURS })).data).toMatchObject({ due: true, keep: true })
      const both = await Promise.all([1, 2].map(() => tell({ step: "begin", ownVoen: OURS, byItself: true })))
      const [mine] = both.map((one) => one.data).filter(Boolean)
      expect(both.filter((one) => one.data)).toHaveLength(1)
      later(1)
      // One that was here only changed its status; an old one somebody loads now is no news; a cancelled one neither.
      await importPost(json("POST", "/api/finance/e-qaime/import", { own, invoices: [fresh("61"), fresh("62"), fresh("63", { issuedAt: "2026-01-10T06:00:00.000Z" }), fresh("64", { status: "cancelled" }), incoming({ status: "approved" })] }))
      // The database stamps a row by the real clock, whatever this suite's is: each row gets the moment it has in the story.
      const brought = { organizationId: ORG, portalId: { in: ["61", "62", "63", "64"] } }
      await bypass(async () => {
        await app.eQaimeInvoice.updateMany({ where: { organizationId: ORG }, data: { createdAt: new Date("2026-11-01T00:00:00Z") } })
        expect((await app.eQaimeInvoice.updateMany({ where: brought, data: { createdAt: new Date() } })).count).toBe(4)
      })
      expect((await tell({ step: "end", id: mine.id, outcome: "done" })).data).toEqual({ fresh: 2 })
      expect((await tell({ step: "end", id: mine.id, outcome: "done" })).data).toEqual({ fresh: 0 })
      expect((await bell("user-manager")).map((one) => one.title)).toEqual([expect.stringContaining("2")])
      expect(await bell("user-admin")).toEqual([])
      const now = await view()
      expect(now).toMatchObject({ state: "reading", last: { day: "2026-12-31", minute: 705 }, next: { day: "2026-12-31", minute: 720 }, ribbon: { marks: [{ at: 705, count: 2 }] } })
      expect(now.fresh.map((one: { minute: number }) => one.minute)).toEqual([706, 706, 706])
      expect((await tell({ step: "ask", ownVoen: OURS })).data).toMatchObject({ due: false, keep: true })
    })

    it("a silence in its hours is told once to whoever signed in last", async () => {
      const org = async () => (await bypass(() => app.organization.findUnique({ where: { id: ORG }, select: { id: true, settings: true } })))! as { id: string; settings: unknown }
      const before = (await bell("user-manager")).length
      const call = async (minutes: number) => { later(minutes); return bypass(async () => store.callForSignIn(await org(), new Date())) }
      expect(await call(40)).toBe(0)
      expect(await call(60)).toBe(1)
      expect(await call(70)).toBe(0)
      expect((await bell("user-manager")).slice(before).map((one) => one.message)).toEqual([expect.stringContaining("11:45")])
      // Signed in again: read at once, and quiet.
      expect((await tell({ step: "ask", ownVoen: OURS })).data.due).toBe(true)
      const { data } = await tell({ step: "begin", ownVoen: OURS, byItself: true })
      await tell({ step: "end", id: data.id, outcome: "done" })
      expect(await call(80)).toBe(0)
    })

    it("another organization reaches none of it, a reader changes nothing, and the table keeps its rules", async () => {
      const [row] = await bypass(() => app.eQaimeReading.findMany({ where: { organizationId: ORG } }))
      signIn("manager", OTHER)
      expect(await tell({ step: "end", id: row.id, outcome: "done" })).toMatchObject({ status: 404 })
      expect(await view()).toMatchObject({ state: "off", last: null, fresh: [] })
      signIn("viewer")
      expect((await save(chosen)).status).toBe(403)
      expect((await tell({ step: "ask", ownVoen: OURS })).status).toBe(403)
      await expect(bypass(() => app.eQaimeReading.update({ where: { id: row.id }, data: { outcome: "running" } }))).rejects.toThrow()
    })
  })
})
