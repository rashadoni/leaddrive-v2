/**
 * A contract in two parts on a real Postgres — what is paid once and what every month (owner 2026-12-08, mock
 * «Договор из разовой и ежемесячной части», «Давай»), connected as an application role without BYPASSRLS, the tables
 * under the standard tenant policy and the migration's CHECK — the real routes, only the browser session stubbed.
 *
 * Until then such a contract could not be entered without counting by hand: the wizard asked one amount, the lines were
 * typed again into the price protocol, the discount of each part went into the prices, and «Создать документы» put the
 * monthly lines into one invoice with the one-time ones.
 *
 *  - The wizard counts the amount from the two parts the way the server saves it (one-time + month × the term's
 *    invoices) and makes Əlavə №1 at once: a draft in two sections, each with its discount, the VAT, the payment order
 *    and the monthly invoice's day. Parts that do not add up are refused, nothing written.
 *  - «Деньги по договору» says what the amount is made of; «Создать документы» makes only the advance — the share due
 *    at signing — as a draft linked to its share, and refuses the usual pack's invoice of every line (USE_ADVANCE).
 *    Two presses at once make one advance; another organization's contract is not there.
 *  - The finance job's monthly invoice carries the monthly section's discount and comes to the month's total to the
 *    cent; an act made from it comes to what it charged.
 *  - The protocol's own page changes a section's discount, and the totals follow; the CHECK keeps a discount on a
 *    price protocol only, and within 0–100.
 *  - Our other bank accounts (2026-12-20): kept on «Наши реквизиты» by an administrator, offered in «Наш банк» with
 *    their correspondent account and the bank's VÖEN; one account once, whoever presses; an account Finance loads
 *    statements into is not taken out from here; another organization's is not there.
 *
 * Prices are made up. Set CONTRACT_PARTS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_PARTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract parts database gate»),
 * where `CONTRACT_PARTS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_PARTS_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_PARTS_DB_GATE === "required") {
  throw new Error("CONTRACT_PARTS_TEST_DATABASE_URL is required by the contract parts database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_PARTS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_parts_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-parts-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", async () => {
  const { checkPermission } = await import("@/lib/permissions")
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async (_req: unknown, module?: string, action?: "read" | "write") => {
      if (!browser.current) return unauthorized()
      if (module && action && !checkPermission(browser.current.role as Parameters<typeof checkPermission>[0], module, action)) {
        return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
      }
      return browser.current
    }),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => ({ id: "n" })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270203090000_contract_section_discounts"
const RLS_TABLES = ["contracts", "contract_versions", "companies", "invoices", "contract_documents", "contract_document_lines", "contract_payment_stages", "audit_logs", "bank_accounts", "bank_statements"]

const ORG = "org-parts"
const OTHER = "org-parts-other"
const MANAGER = "user-parts-manager"
const STRANGER = "user-parts-stranger"
const ADMIN = "user-parts-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
  return result.stdout
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-parts-schema-")), "schema.prisma")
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
/** The migration's CHECK on top of `db push`, as it is written there. */
function migrationChecks(): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  return text.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter((s) => /^ALTER TABLE[\s\S]*ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(s))
}

/** Implementation once — 10 % off; three licences and support every month — 4 % off; VAT 18 %; 60 % at signing, 40 % after the act. */
const PARTS = {
  vatRate: 0.18,
  oneTime: { lines: [{ name: "Quraşdırma və tətbiq", quantity: 1, unitPrice: 6000 }], discountPct: 10, stages: [{ percent: 60, trigger: "signed" }, { percent: 40, trigger: "act" }] },
  monthly: { lines: [{ name: "Lisenziya", unit: "istifadəçi", quantity: 3, unitPrice: 250 }, { name: "Dəstək", quantity: 1, unitPrice: 450 }], discountPct: 4, billingDay: 10, paymentDays: 10 },
}

;(scratch ? describe : describe.skip)("a contract in two parts on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let wizard!: typeof import("@/app/api/v1/contracts/wizard/route")
  let docs!: typeof import("@/app/api/v1/contracts/[id]/documents/route")
  let oneDocument!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
  let pack!: typeof import("@/app/api/v1/contracts/[id]/documents/pack/route")
  let billing!: typeof import("@/lib/clm/contract-billing")
  let banks!: typeof import("@/app/api/v1/contracts/requisites/banks/route")
  let oneBank!: typeof import("@/app/api/v1/contracts/requisites/banks/[id]/route")
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const req = (url: string, method: string, payload?: unknown) =>
    new NextRequest(`http://localhost:3000${url}`, {
      method,
      ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
    })
  const call = async (res: Promise<Response>) => {
    const r = await res
    return { status: r.status, body: await r.json() }
  }
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
  const body = (extra: { number: string; parts?: unknown; endDate?: string | null; preview?: boolean; name?: string }) => ({
    preview: extra.preview ?? false,
    templateId: null,
    starter: null,
    terms: { number: extra.number, date: "2026-12-10", endDate: extra.endDate === undefined ? "2027-12-09" : extra.endDate, amount: 999, currency: "AZN", parts: extra.parts ?? PARTS },
    counterparty: { kind: "company", voen: null, name: extra.name ?? "Müştəri MMC", address: "Bakı", director: "Rəşid Məmmədov" },
    typed: {},
    lang: "az",
  })
  const make = (extra: Parameters<typeof body>[0]) => call(wizard.POST(req("/api/v1/contracts/wizard", "POST", body(extra))))
  const press = (id: string, payload: Record<string, unknown>) => call(pack.POST(req(`/api/v1/contracts/${id}/documents/pack`, "POST", payload), ctx(id)))
  const chainOf = (id: string) => call(docs.GET(req(`/api/v1/contracts/${id}/documents`, "GET"), ctx(id)))
  const invoicesOf = (id: string) =>
    bypass(() =>
      prisma.invoice.findMany({
        where: { contractId: id },
        orderBy: { createdAt: "asc" },
        select: { id: true, status: true, title: true, subtotal: true, discountType: true, discountValue: true, discountAmount: true, taxAmount: true, totalAmount: true, billingMonth: true, items: { orderBy: { sortOrder: "asc" }, select: { name: true, quantity: true, unitPrice: true } } },
      }),
    )
  const money = (row: Record<string, unknown>, ...keys: string[]) => keys.map((k) => Number(row[k]))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-parts-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((s) => `${s};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    wizard = await import("@/app/api/v1/contracts/wizard/route")
    docs = await import("@/app/api/v1/contracts/[id]/documents/route")
    oneDocument = await import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
    pack = await import("@/app/api/v1/contracts/[id]/documents/pack/route")
    billing = await import("@/lib/clm/contract-billing")
    banks = await import("@/app/api/v1/contracts/requisites/banks/route")
    oneBank = await import("@/app/api/v1/contracts/requisites/banks/[id]/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({
          data: {
            id, name: `Tenant ${id}`, slug: id, modules: { crm: true, contracts: true, finance: true }, maxContacts: -1,
            settings: { language: "az", invoice: { companyName: "«Nümunə Proqram» MMC", companyVoen: "1700000001", signerName: "Aytən Quliyeva", defaultTaxRate: 0.18 } },
          },
        })
      }
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@parts.test", name: "Leyla", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@parts.test", name: "Aytən", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: STRANGER, organizationId: OTHER, email: "admin@parts-other.test", name: "Orxan", passwordHash: "x", role: "admin" } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  let contractId = ""
  let protocolId = ""

  it("the wizard's preview counts the amount from the two parts, not from the amount typed", async () => {
    as(MANAGER, "manager")
    const { status, body: res } = await make({ number: "2026-P1", preview: true })
    expect(status).toBe(200)
    // 6 000 − 10 % = 5 400, + 18 % = 6 372; a month: 1 200 − 4 % = 1 152, + 18 % = 1 359,36 — twelve invoices
    expect(res.data.terms.amount).toBe(22684.32)
    expect(res.data.terms.parts).toMatchObject({
      oneTime: { gross: 6000, discount: 600, totalAmount: 6372 },
      monthly: { gross: 1200, discount: 48, totalAmount: 1359.36 },
      invoices: { count: 12, open: false, first: "2026-12-10", last: "2027-11-10" },
      shares: [3823.2, 2548.8],
      problem: null,
    })
    // a contract with no end counts the first twelve months, and says so
    const open = await make({ number: "2026-P1", preview: true, endDate: null })
    expect(open.body.data.terms.parts.invoices).toMatchObject({ count: 12, open: true })
    expect(await bypass(() => prisma.contract.count())).toBe(0)
  })

  it("parts that do not add up are refused, and nothing is written", async () => {
    as(MANAGER, "manager")
    const short = { ...PARTS, oneTime: { ...PARTS.oneTime, stages: [{ percent: 60, trigger: "signed" }] } }
    expect((await make({ number: "2026-P0", preview: true, parts: short })).body.data.terms.parts.problem).toMatchObject({ code: "STAGES_SUM", section: "one_time" })
    expect(await make({ number: "2026-P0", parts: short })).toMatchObject({ status: 400, body: { code: "PARTS_STAGES_SUM" } })
    // a term that ends before the first monthly invoice's day has none to count
    const tooShort = await make({ number: "2026-P0", endDate: "2026-12-15", parts: { ...PARTS, monthly: { ...PARTS.monthly, billingDay: 20 } } })
    expect(tooShort).toMatchObject({ status: 400, body: { code: "PARTS_NO_MONTHLY_INVOICE" } })
    expect(await bypass(() => prisma.contract.count())).toBe(0)
    expect(await bypass(() => prisma.contractDocument.count())).toBe(0)
  })

  it("the contract is made with its amount and Əlavə №1 in two sections, typed once", async () => {
    as(MANAGER, "manager")
    const { status, body: res } = await make({ number: "2026-P1" })
    expect(status).toBe(201)
    contractId = res.data.contract.id
    protocolId = res.data.protocol.id
    const contract = await bypass(() => prisma.contract.findFirst({ where: { id: contractId }, select: { valueAmount: true, startDate: true, endDate: true, status: true } }))
    expect(Number(contract.valueAmount)).toBe(22684.32)
    expect(contract.status).toBe("draft")
    const protocol = await bypass(() =>
      prisma.contractDocument.findFirst({
        where: { id: protocolId },
        select: {
          kind: true, number: true, status: true, validFrom: true, validTo: true, vatRate: true, subtotal: true, vatAmount: true, totalAmount: true,
          oneTimeDiscountPct: true, monthlyDiscountPct: true, billingDay: true, paymentDays: true,
          lines: { orderBy: { position: "asc" }, select: { name: true, unit: true, quantity: true, unitPrice: true, amount: true, section: true } },
          paymentStages: { orderBy: { position: "asc" }, select: { percent: true, trigger: true } },
        },
      }),
    )
    expect(protocol).toMatchObject({ kind: "price_protocol", number: 1, status: "draft", billingDay: 10, paymentDays: 10 })
    expect(protocol.validFrom.toISOString().slice(0, 10)).toBe("2026-12-10")
    expect(protocol.validTo.toISOString().slice(0, 10)).toBe("2027-12-09")
    expect([Number(protocol.oneTimeDiscountPct), Number(protocol.monthlyDiscountPct)]).toEqual([10, 4])
    // both sections after their discounts: 5 400 + 1 152 = 6 552, VAT 1 179,36
    expect(money(protocol, "subtotal", "vatAmount", "totalAmount")).toEqual([6552, 1179.36, 7731.36])
    expect(protocol.lines.map((l: { name: string; unit: string | null; quantity: unknown; unitPrice: unknown; section: string }) => [l.name, l.unit, Number(l.quantity), Number(l.unitPrice), l.section])).toEqual([
      ["Quraşdırma və tətbiq", null, 1, 6000, "one_time"],
      ["Lisenziya", "istifadəçi", 3, 250, "monthly"],
      ["Dəstək", null, 1, 450, "monthly"],
    ])
    expect(protocol.paymentStages.map((s: { percent: unknown; trigger: string }) => [Number(s.percent), s.trigger])).toEqual([[60, "signed"], [40, "act"]])
  })

  it("«Деньги по договору» says what the amount is made of, and the advance is still to invoice", async () => {
    as(MANAGER, "manager")
    const { status, body: res } = await chainOf(contractId)
    expect(status).toBe(200)
    expect(res.data.money.value).toBe(22684.32)
    expect(res.data.parts).toMatchObject({
      protocol: { id: protocolId, number: 1, status: "draft" },
      oneTime: 6372,
      monthly: 1359.36,
      months: 12,
      open: false,
      billingDay: 10,
      advance: { percent: 60, amount: 3823.2, invoiced: false },
      rest: [{ percent: 40, trigger: "act", amount: 2548.8 }],
    })
  })

  it("«Создать документы» makes only the advance, linked to its share — never one invoice of every line", async () => {
    as(MANAGER, "manager")
    const start = await call(pack.GET(req(`/api/v1/contracts/${contractId}/documents/pack`, "GET"), ctx(contractId)))
    expect(start.body.data.parts.advance).toMatchObject({ percent: 60, amount: 3823.2, invoiced: false })
    // the usual pack's invoice of every line would mix the monthly lines with the one-time ones
    expect(await press(contractId, { protocol: false, invoice: true, act: false, lines: [{ name: "Hamısı", quantity: 1, unitPrice: 100 }] })).toMatchObject({ status: 409, body: { code: "USE_ADVANCE" } })
    expect(await invoicesOf(contractId)).toHaveLength(0)

    const made = await press(contractId, { advance: true })
    expect(made.status).toBe(201)
    expect(made.body.data.invoice.totalAmount).toBe(3823.2)
    const [invoice] = await invoicesOf(contractId)
    expect(invoice.status).toBe("draft")
    expect(money(invoice, "subtotal", "taxAmount", "totalAmount")).toEqual([3240, 583.2, 3823.2])
    expect(invoice.items.map((i: { name: string }) => i.name)).toEqual(["2026-P1: 60 %"])
    const stage = await bypass(() => prisma.contractPaymentStage.findFirst({ where: { documentId: protocolId, position: 0 }, select: { invoiceId: true } }))
    expect(stage.invoiceId).toBe(invoice.id)
    // a second press makes none; the card no longer offers it
    expect(await press(contractId, { advance: true })).toMatchObject({ status: 409, body: { code: "DOCUMENTS_EXIST" } })
    expect(await invoicesOf(contractId)).toHaveLength(1)
    expect((await chainOf(contractId)).body.data.parts.advance.invoiced).toBe(true)
  })

  it("two presses at once make one advance; another organization's contract is not there", async () => {
    as(MANAGER, "manager")
    const other = await make({ number: "2026-P2", name: "İkinci Müştəri MMC" })
    expect(other.status).toBe(201)
    const id = other.body.data.contract.id
    const results = await Promise.all([press(id, { advance: true }), press(id, { advance: true })])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await invoicesOf(id)).toHaveLength(1)

    as(STRANGER, "admin", OTHER)
    expect((await press(contractId, { advance: true })).status).toBe(404)
    expect((await chainOf(contractId)).status).toBe(404)
  })

  it("the protocol's page changes a section's discount, and its totals follow", async () => {
    as(MANAGER, "manager")
    const put = (payload: Record<string, unknown>) =>
      call(oneDocument.PUT(req(`/api/v1/contracts/${contractId}/documents/${protocolId}`, "PUT", payload), { params: Promise.resolve({ id: contractId, docId: protocolId }) }))
    expect((await put({ discounts: { one_time: 101, monthly: 4 } })).status).toBe(400)
    const changed = await put({ discounts: { one_time: 0, monthly: 4 } })
    expect(changed.status).toBe(200)
    const protocol = await bypass(() => prisma.contractDocument.findFirst({ where: { id: protocolId }, select: { oneTimeDiscountPct: true, monthlyDiscountPct: true, subtotal: true, vatAmount: true, totalAmount: true } }))
    expect(protocol.oneTimeDiscountPct).toBeNull()
    expect(Number(protocol.monthlyDiscountPct)).toBe(4)
    // 6 000 + 1 152 = 7 152, VAT 1 287,36
    expect(money(protocol, "subtotal", "vatAmount", "totalAmount")).toEqual([7152, 1287.36, 8439.36])
    // and back, as agreed
    expect((await put({ discounts: { one_time: 10, monthly: 4 } })).status).toBe(200)
    const back = await bypass(() => prisma.contractDocument.findFirst({ where: { id: protocolId }, select: { totalAmount: true } }))
    expect(Number(back.totalAmount)).toBe(7731.36)
  })

  it("the finance job's monthly invoice carries the section's discount, and an act from it comes to what it charged", async () => {
    await bypass(async () => {
      await prisma.contract.update({ where: { id: contractId }, data: { status: "active", signedAt: new Date("2026-12-10T00:00:00Z") } })
      await prisma.contractDocument.update({ where: { id: protocolId }, data: { status: "signed", signedAt: new Date("2026-12-10T00:00:00Z") } })
    })
    const made = await bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date("2026-12-10T08:00:00Z")))
    expect(made).toBe(1)
    const monthly = (await invoicesOf(contractId)).find((i: { billingMonth: string | null }) => i.billingMonth === "2026-12")
    expect(monthly).toBeTruthy()
    expect(monthly.discountType).toBe("fixed")
    expect(money(monthly, "subtotal", "discountAmount", "taxAmount", "totalAmount")).toEqual([1200, 48, 207.36, 1359.36])
    expect(monthly.items.map((i: { name: string; quantity: unknown; unitPrice: unknown }) => [i.name, Number(i.quantity), Number(i.unitPrice)])).toEqual([["Lisenziya", 3, 250], ["Dəstək", 1, 450]])

    as(MANAGER, "manager")
    const act = await call(docs.POST(req(`/api/v1/contracts/${contractId}/documents`, "POST", { kind: "acceptance_act", invoiceId: monthly.id }), ctx(contractId)))
    expect(act.status).toBe(201)
    const row = await bypass(() => prisma.contractDocument.findFirst({ where: { contractId, kind: "acceptance_act" }, select: { subtotal: true, vatAmount: true, totalAmount: true } }))
    expect(money(row, "subtotal", "vatAmount", "totalAmount")).toEqual([1152, 207.36, 1359.36])
  })

  it("the CHECK keeps a discount on a price protocol only, and within 0–100", async () => {
    const actId = (await bypass(() => prisma.contractDocument.findFirst({ where: { contractId, kind: "acceptance_act" }, select: { id: true } }))).id
    const db = scratch!.adminDb
    const refused = (statement: string) => expect(() => sql(db, statement)).toThrow(/contract_documents_section_discount_check/)
    refused(`UPDATE "contract_documents" SET "monthlyDiscountPct" = 5 WHERE id = '${actId}'`)
    refused(`UPDATE "contract_documents" SET "oneTimeDiscountPct" = 120 WHERE id = '${protocolId}'`)
    refused(`UPDATE "contract_documents" SET "oneTimeDiscountPct" = 0 WHERE id = '${protocolId}'`)
    // and what the screens send passes
    expect(() => sql(db, `UPDATE "contract_documents" SET "oneTimeDiscountPct" = 12.5 WHERE id = '${protocolId}'`)).not.toThrow()
  })

  // ── Editing is the same steps (owner 2026-12-09, src/lib/clm/contract-wizard-edit.ts) ──────────────────────────
  let editId = ""
  let editCompany = ""
  let editTemplate = ""
  let editProtocol = ""
  let openedAt = ""
  const editBody = (over: Record<string, unknown> = {}, terms: Record<string, unknown> = {}) => ({
    preview: false,
    templateId: editTemplate,
    starter: null,
    terms: { number: "2026-E1", date: "2026-12-10", endDate: "2027-12-09", amount: null, currency: "AZN", parts: PARTS, ...terms },
    ...(editCompany ? { companyId: editCompany } : {}),
    counterparty: { kind: "company", voen: null, name: "Redaktə MMC", address: "Bakı", director: "Nigar Əliyeva" },
    typed: { xidmet: "Quraşdırma" },
    lang: "az",
    ...over,
  })
  const wizardCall = (payload: unknown) => call(wizard.POST(req("/api/v1/contracts/wizard", "POST", payload)))
  const opened = (id: string) => call(wizard.GET(req(`/api/v1/contracts/wizard?contract=${id}&lang=az`, "GET")))

  it("a signed contract's pencil does not open the steps: its terms change by a supplementary agreement", async () => {
    as(MANAGER, "manager")
    const { status, body: res } = await opened(contractId)
    expect(status).toBe(200)
    expect(res.data.edit.refusal).toBe("SIGNED_USE_AMENDMENT")
    const save = await wizardCall({ ...body({ number: "2026-P1" }), contractId })
    expect(save).toMatchObject({ status: 409, body: { code: "SIGNED_USE_AMENDMENT" } })
  })

  it("the steps open with everything the contract has — its template's answers kept with it", async () => {
    as(MANAGER, "manager")
    editTemplate = (
      await bypass(() =>
        prisma.contractTemplate.create({
          data: {
            organizationId: ORG,
            slug: "redakte",
            name: "Xidmət (redaktə)",
            clauses: [{ id: "c1", title: "Predmet", body: "Müqavilə № {{contract_number}}: {{xidmet}}." }],
            variables: [
              { name: "contract_number", type: "string", required: true },
              { name: "xidmet", type: "string", required: true },
            ],
          },
          select: { id: true },
        }),
      )
    ).id
    const made = await wizardCall(editBody())
    expect(made.status).toBe(201)
    editId = made.body.data.contract.id
    editProtocol = made.body.data.protocol.id
    editCompany = made.body.data.company.id

    const { status, body: res } = await opened(editId)
    expect(status).toBe(200)
    expect(res.data.company.id).toBe(editCompany)
    expect(res.data.edit).toMatchObject({
      number: "2026-E1",
      date: "2026-12-10",
      endDate: "2027-12-09",
      amount: 22684.32,
      currency: "AZN",
      refusal: null,
      returnsToDraft: false,
      source: { kind: "template", id: editTemplate },
      answersKnown: true,
      typed: { xidmet: "Quraşdırma" },
      counterparty: { name: "Redaktə MMC", director: "Nigar Əliyeva" },
      handEdited: false,
      parts: { locked: null, input: { vatRate: 0.18, oneTime: { discountPct: 10 }, monthly: { discountPct: 4, billingDay: 10, paymentDays: 10 } } },
    })
    // Əlavə №1's lines and payment order come back as they were typed
    expect(res.data.edit.parts.input.monthly.lines.map((l: { name: string; quantity: number; unitPrice: number }) => [l.name, l.quantity, l.unitPrice])).toEqual([["Lisenziya", 3, 250], ["Dəstək", 1, 450]])
    expect(res.data.edit.parts.input.oneTime.stages).toEqual([{ percent: 60, trigger: "signed", eventText: null }, { percent: 40, trigger: "act", eventText: null }])
    openedAt = res.data.edit.updatedAt
    // its own number is not «taken» by itself
    const same = await wizardCall({ ...editBody({ preview: true, contractId: editId }) })
    expect(same.body.data.terms.numberTaken).toBe(false)
    expect(same.body.data.edit).toMatchObject({ changes: [], textChanged: false })
  })

  it("a save writes into the same contract: the new text a version, Əlavə №1 rewritten in place, the answers kept", async () => {
    as(MANAGER, "manager")
    const parts = { ...PARTS, oneTime: { ...PARTS.oneTime, discountPct: 20, lines: [...PARTS.oneTime.lines, { name: "Təlim", quantity: 2, unitPrice: 300 }] } }
    const change = editBody({ contractId: editId, expectedUpdatedAt: openedAt, typed: { xidmet: "Quraşdırma və təlim" }, title: "Redaktə — yeni ad" }, { number: "2026-E2", parts })
    const preview = await wizardCall({ ...change, preview: true })
    expect(preview.status).toBe(200)
    expect(preview.body.data.edit.changes.map((c: { field: string }) => c.field)).toEqual(["number", "amount", "parts", "title"])
    expect(preview.body.data.edit).toMatchObject({ textChanged: true, handEdited: false, returnsToDraft: false })
    expect(await bypass(() => prisma.contract.findFirst({ where: { id: editId }, select: { contractNumber: true } }))).toMatchObject({ contractNumber: "2026-E1" })

    const saved = await wizardCall(change)
    expect(saved).toMatchObject({ status: 200, body: { data: { changed: true, returnedToDraft: false, versionNo: 2 } } })
    const row = await bypass(() => prisma.contract.findFirst({ where: { id: editId }, select: { contractNumber: true, title: true, valueAmount: true, renderedBody: true, companyId: true, wizardAnswers: true, status: true } }))
    expect(row).toMatchObject({ contractNumber: "2026-E2", title: "Redaktə — yeni ad", companyId: editCompany, status: "draft" })
    expect(row.renderedBody).toContain("Müqavilə № 2026-E2: Quraşdırma və təlim.")
    expect(row.wizardAnswers).toMatchObject({ v: 1, source: { kind: "template", id: editTemplate }, typed: { xidmet: "Quraşdırma və təlim" } })
    // 6 600 − 20 % = 5 280, + 18 % = 6 230,40; the month as before, 1 359,36 × 12
    expect(Number(row.valueAmount)).toBe(22542.72)
    const versions = await bypass(() => prisma.contractVersion.findMany({ where: { contractId: editId }, orderBy: { versionNo: "asc" }, select: { versionNo: true, source: true, renderedBody: true } }))
    expect(versions.map((v: { versionNo: number; source: string }) => [v.versionNo, v.source])).toEqual([[1, "draft"], [2, "wizard"]])
    expect(versions[0].renderedBody).toContain("Müqavilə № 2026-E1: Quraşdırma.")
    const protocols = await bypass(() =>
      prisma.contractDocument.findMany({
        where: { contractId: editId, kind: "price_protocol" },
        select: { id: true, status: true, oneTimeDiscountPct: true, lines: { orderBy: { position: "asc" }, select: { name: true } }, paymentStages: { select: { percent: true } } },
      }),
    )
    expect(protocols).toHaveLength(1)
    expect(protocols[0]).toMatchObject({ id: editProtocol, status: "draft" })
    expect(Number(protocols[0].oneTimeDiscountPct)).toBe(20)
    expect(protocols[0].lines.map((l: { name: string }) => l.name)).toEqual(["Quraşdırma və tətbiq", "Təlim", "Lisenziya", "Dəstək"])
    expect(protocols[0].paymentStages).toHaveLength(2)

    // a save from the steps as they were opened before it is refused, and nothing is written
    const stale = await wizardCall(editBody({ contractId: editId, expectedUpdatedAt: openedAt }, { number: "2026-E3" }))
    expect(stale).toMatchObject({ status: 409, body: { code: "STALE_CONTRACT" } })
    expect(await bypass(() => prisma.contract.findFirst({ where: { id: editId }, select: { contractNumber: true } }))).toMatchObject({ contractNumber: "2026-E2" })
  })

  it("in approval it goes back to draft; a text written by hand is kept when asked, and warned of otherwise", async () => {
    as(MANAGER, "manager")
    await bypass(() => prisma.contract.update({ where: { id: editId }, data: { status: "pending_approval" } }))
    const open = (await opened(editId)).body.data.edit
    expect(open.returnsToDraft).toBe(true)
    const parts = { ...PARTS, oneTime: { ...PARTS.oneTime, discountPct: 20, lines: [...PARTS.oneTime.lines, { name: "Təlim", quantity: 2, unitPrice: 300 }] } }
    const base = { contractId: editId, typed: { xidmet: "Quraşdırma və təlim" }, title: "Redaktə — yeni ad" }
    const back = await wizardCall(editBody({ ...base, expectedUpdatedAt: open.updatedAt, notes: "Müştəri endirim istədi" }, { number: "2026-E2", parts }))
    expect(back).toMatchObject({ status: 200, body: { data: { returnedToDraft: true } } })
    expect(await bypass(() => prisma.contract.findFirst({ where: { id: editId }, select: { status: true, notes: true } }))).toMatchObject({ status: "draft", notes: "Müştəri endirim istədi" })

    // the text is then written by hand in the editor
    await bypass(async () => {
      await prisma.contract.update({ where: { id: editId }, data: { renderedBody: "Əl ilə yazılmış mətn." } })
      await prisma.contractVersion.create({ data: { organizationId: ORG, contractId: editId, versionNo: 3, renderedBody: "Əl ilə yazılmış mətn.", contentHash: "h", source: "editor" } })
    })
    const handOpen = (await opened(editId)).body.data.edit
    expect(handOpen.handEdited).toBe(true)
    const rebuilt = await wizardCall({ ...editBody({ ...base, expectedUpdatedAt: handOpen.updatedAt }, { number: "2026-E2", parts }), preview: true })
    expect(rebuilt.body.data.edit).toMatchObject({ textChanged: true, handEdited: true })
    // «Hazırkı mətn»: one amount now, the text as it is — Əlavə №1 in two parts is cancelled, the words stay
    const kept = await wizardCall(editBody({ ...base, templateId: null, keepText: true, expectedUpdatedAt: handOpen.updatedAt }, { number: "2026-E2", parts: null, amount: 5000 }))
    expect(kept).toMatchObject({ status: 200, body: { data: { changed: true, versionNo: null } } })
    const row = await bypass(() => prisma.contract.findFirst({ where: { id: editId }, select: { renderedBody: true, valueAmount: true, templateId: true, wizardAnswers: true } }))
    expect(row).toMatchObject({ renderedBody: "Əl ilə yazılmış mətn.", templateId: editTemplate, wizardAnswers: { source: { kind: "keep" } } })
    expect(Number(row.valueAmount)).toBe(5000)
    expect(await bypass(() => prisma.contractDocument.findFirst({ where: { id: editProtocol }, select: { status: true } }))).toMatchObject({ status: "cancelled" })
  })

  it("Əlavə №1 out for signature keeps its prices; another organization's contract is not there", async () => {
    as(MANAGER, "manager")
    const made = await wizardCall(editBody({ companyId: undefined }, { number: "2026-E9" }))
    expect(made.status).toBe(201)
    const id = made.body.data.contract.id
    await bypass(() => prisma.contractDocument.update({ where: { id: made.body.data.protocol.id }, data: { status: "in_signing" } }))
    const open = (await opened(id)).body.data.edit
    expect(open.parts.locked).toBe("SIGNING")
    const company = made.body.data.company.id
    const changed = { ...PARTS, monthly: { ...PARTS.monthly, discountPct: 9 } }
    expect(await wizardCall(editBody({ contractId: id, companyId: company, expectedUpdatedAt: open.updatedAt }, { number: "2026-E9", parts: changed }))).toMatchObject({
      status: 409,
      body: { code: "PARTS_LOCKED" },
    })
    // the same parts, another name: saved, and the protocol is not touched
    const renamed = await wizardCall(editBody({ contractId: id, companyId: company, expectedUpdatedAt: open.updatedAt, title: "Başqa ad" }, { number: "2026-E9" }))
    expect(renamed).toMatchObject({ status: 200, body: { data: { changed: true, protocol: null } } })

    as(STRANGER, "admin", OTHER)
    expect((await opened(id)).status).toBe(404)
    expect(await wizardCall(editBody({ contractId: id }, { number: "2026-E9" }))).toMatchObject({ status: 404 })
    expect(await bypass(() => prisma.contract.findFirst({ where: { id }, select: { title: true } }))).toMatchObject({ title: "Başqa ad" })
  })

  describe("our other bank accounts (2026-12-20)", () => {
    const USD = { bankName: "Kapital Bank ASC", accountNumber: "AZ86 AIIB 0000 0000 0000 0000 0001", currency: "usd", swiftCode: "AIIBAZ2X", bankCode: "200004", corrAccount: "AZ66AIIB38060000000000000002", bankVoen: "9900003611" }
    const list = () => call(banks.GET(req("/api/v1/contracts/requisites/banks", "GET")))
    const add = (account: Record<string, unknown>) => call(banks.POST(req("/api/v1/contracts/requisites/banks", "POST", account)))
    const change = (id: string, account: Record<string, unknown>) => call(oneBank.PUT(req(`/api/v1/contracts/requisites/banks/${id}`, "PUT", account), ctx(id)))
    const takeOut = (id: string) => call(oneBank.DELETE(req(`/api/v1/contracts/requisites/banks/${id}`, "DELETE"), ctx(id)))
    const offered = async () => (await call(wizard.GET(req("/api/v1/contracts/wizard", "GET")))).body.data.ourBanks as Array<{ id: string; bank: Record<string, string | null> }>
    let usd = ""

    it("an administrator adds one; the wizard offers it with its correspondent account and the bank's VÖEN", async () => {
      as(ADMIN, "admin")
      const added = await add(USD)
      expect(added.status).toBe(201)
      usd = added.body.data.id
      // stored as a contract prints it: numbers without spaces, the currency in capitals
      expect(added.body.data).toMatchObject({ bankName: "Kapital Bank ASC", accountNumber: "AZ86AIIB00000000000000000001", currency: "USD", corrAccount: "AZ66AIIB38060000000000000002", bankVoen: "9900003611" })
      expect((await list()).body.data.accounts.map((a: { id: string }) => a.id)).toEqual([usd])
      const bank = (await offered()).find((b) => b.id === usd)!
      expect(bank.bank).toMatchObject({ bankName: "Kapital Bank ASC", bankAccount: "AZ86AIIB00000000000000000001", bankSwift: "AIIBAZ2X", bankCorrAccount: "AZ66AIIB38060000000000000002", bankVoen: "9900003611" })
      // the journal names who added it
      expect(await bypass(() => prisma.auditLog.count({ where: { entityType: "bank_account", entityId: usd, action: "create", userId: ADMIN } }))).toBe(1)
    })

    it("a manager reads the list but does not change it", async () => {
      as(MANAGER, "manager")
      expect((await list()).body.data.accounts).toHaveLength(1)
      expect((await add({ ...USD, accountNumber: "AZ37NABZ01350100000000001944" })).status).toBe(403)
      expect((await change(usd, { ...USD, bankName: "Başqa" })).status).toBe(403)
      expect((await takeOut(usd)).status).toBe(403)
    })

    it("a wrong number is refused by its field; the main account and one already listed are not added twice — even at once", async () => {
      as(ADMIN, "admin")
      expect(await add({ ...USD, accountNumber: "AZ87AIIB00000000000000000001" })).toMatchObject({ status: 400, body: { code: "ACCOUNT_INVALID", field: "accountNumber", problem: "account" } })
      expect(await add({ ...USD, bankName: " " })).toMatchObject({ status: 400, body: { field: "bankName", problem: "required" } })
      expect(await add({ ...USD, accountNumber: "AZ86AIIB00000000000000000001" })).toMatchObject({ status: 409, body: { code: "ACCOUNT_EXISTS" } })
      await bypass(() =>
        prisma.organization.update({
          where: { id: ORG },
          data: { settings: { language: "az", invoice: { companyName: "«Nümunə Proqram» MMC", companyVoen: "1700000001", signerName: "Aytən Quliyeva", defaultTaxRate: 0.18, bankName: "ABB", bankAccount: "AZ21 NABZ 0000 0000 1370 1000 1944" } } },
        }),
      )
      expect(await add({ ...USD, accountNumber: "AZ21NABZ00000000137010001944" })).toMatchObject({ status: 409, body: { code: "ACCOUNT_EXISTS" } })
      const both = await Promise.all([add({ ...USD, accountNumber: "AZ37NABZ01350100000000001944", currency: "EUR" }), add({ ...USD, accountNumber: "AZ37 NABZ 0135 0100 0000 0000 1944", currency: "EUR" })])
      expect(both.map((r) => r.status).sort()).toEqual([201, 409])
      expect((await list()).body.data.accounts).toHaveLength(2)
      // the main account stays first in the wizard, then the others
      const ids = (await offered()).map((b) => b.id)
      expect(ids[1]).toBe(usd)
      expect(ids).toHaveLength(3)
    })

    it("an edit corrects the account; another organization's account is not there", async () => {
      as(ADMIN, "admin")
      const edited = await change(usd, { ...USD, bankName: "Kapital Bank", corrAccount: "" })
      expect(edited).toMatchObject({ status: 200, body: { data: { bankName: "Kapital Bank", corrAccount: null } } })
      expect(await bypass(() => prisma.auditLog.count({ where: { entityType: "bank_account", entityId: usd, action: "update" } }))).toBe(1)

      as(STRANGER, "admin", OTHER)
      expect((await list()).body.data.accounts).toEqual([])
      expect((await change(usd, USD)).status).toBe(404)
      expect((await takeOut(usd)).status).toBe(404)
      as(ADMIN, "admin")
      expect((await list()).body.data.accounts.find((a: { id: string }) => a.id === usd)).toMatchObject({ bankName: "Kapital Bank" })
    })

    it("taking one out leaves the row for what was printed; one Finance loads statements into stays", async () => {
      as(ADMIN, "admin")
      const eur = (await list()).body.data.accounts.find((a: { currency: string }) => a.currency === "EUR").id
      await bypass(() =>
        prisma.bankStatement.create({ data: { organizationId: ORG, bankAccountId: eur, fileName: "x.sta", fileKey: "k", format: "mt940", currency: "EUR", lineCount: 0, addedCount: 0 } }),
      )
      expect(await takeOut(eur)).toMatchObject({ status: 409, body: { code: "USED_BY_FINANCE" } })
      expect(await takeOut(usd)).toMatchObject({ status: 200 })
      expect((await list()).body.data.accounts.map((a: { id: string }) => a.id)).toEqual([eur])
      expect((await offered()).some((b) => b.id === usd)).toBe(false)
      expect(await bypass(() => prisma.bankAccount.findFirst({ where: { id: usd }, select: { isActive: true } }))).toEqual({ isActive: false })
      // gone means gone: it is not edited back to life
      expect((await change(usd, USD)).status).toBe(404)
    })
  })
})
