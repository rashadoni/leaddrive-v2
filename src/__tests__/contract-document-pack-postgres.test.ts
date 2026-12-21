/**
 * «Создать документы» on a real Postgres, connected as an application role without BYPASSRLS, the tables under the
 * standard tenant policy — the real routes, only the browser session stubbed (owner 2026-12-04, mock «Проверка,
 * реквизиты, документы», «Давай»).
 *
 * Until then a contract got its documents in three goes: the protocol on the card, the invoice by its own button and
 * only for a contract in force, the act only from an invoice — the lines typed again each time.
 *
 *  - Right after the wizard, a draft gets the price protocol, a draft invoice on the same lines and the act from that
 *    invoice in one press; the deal's lines are what the pack starts from.
 *  - A second press makes nothing (409 DOCUMENTS_EXIST), and two presses at once make one set (the contract's lock).
 *  - Without the Finance module only the protocol is made; the invoice and the act are refused, nothing written.
 *  - Another organization's contract is not there; a closed one gets nothing.
 *  - Nothing reaches the client before the contract takes effect: the invoice is not e-mailed, gets no payment link,
 *    starts no reminder chain, and the act is not signed — the real invoice and document routes say so; once the
 *    contract is approved the same invoice and act go on as before.
 *  - Once the contract is in force, «Выставить счёт» makes no second invoice for the pack's lines — not one press,
 *    not two at once — and the chain tells the card to send the pack's draft instead (owner 2026-12-07: the card's
 *    main button made a second invoice for the same 18 000). A cancelled invoice frees the lines again.
 *  - A protocol signed on paper or sent by link keeps the facts its text was frozen with: after «Наши реквизиты»,
 *    the counterparty's card and the contract's number change, its PDF and its card still name the parties that
 *    signed; a draft names today's (owner 2026-12-07, «5. изменяй»; src/lib/clm/document-snapshot.ts).
 *
 * Set CONTRACT_DOCUMENT_PACK_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_DOCUMENT_PACK_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract document pack database
 * gate»), where `CONTRACT_DOCUMENT_PACK_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_DOCUMENT_PACK_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_DOCUMENT_PACK_DB_GATE === "required") {
  throw new Error("CONTRACT_DOCUMENT_PACK_TEST_DATABASE_URL is required by the contract document pack database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_DOCUMENT_PACK_TEST_DATABASE_URL
  if (!admin) return null
  const name = `document_pack_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "document-pack-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
// A signed act's scan goes to a scratch directory, never the checkout's (see contract-paper-signature-postgres).
vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePublicUploadDirectory: (subdir: string) => nodePath.join(process.env.DOCUMENT_PACK_UPLOAD_ROOT!, subdir) }
})
if (scratch) process.env.DOCUMENT_PACK_UPLOAD_ROOT = mkdtempSync(path.join(tmpdir(), "document-pack-uploads-"))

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
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))
// The real PDF is drawn; the facts it was drawn from are kept to be read.
const printed = vi.hoisted(() => ({ facts: [] as Array<{ contractNumber: string; contractDate: Date; our: { name: string; director: string | null }; counterparty: { name: string; director: string | null } }> }))
vi.mock("@/lib/clm/contract-document-pdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/clm/contract-document-pdf")>()
  return {
    ...actual,
    generateContractDocumentPdf: vi.fn((input: Parameters<typeof actual.generateContractDocumentPdf>[0]) => {
      printed.facts.push(input.facts)
      return actual.generateContractDocumentPdf(input)
    }),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["contracts", "invoices", "contract_documents", "contract_document_lines", "deals", "deal_line_items", "contract_files", "audit_logs"]

const ORG = "org-pack"
const NO_FINANCE = "org-pack-no-finance"
const MANAGER = "user-pack-manager"
const OUTSIDER = "user-pack-outsider"
const DEAL = "deal-pack"
const FRESH = "ctr-pack-fresh" // the wizard's draft, from a deal with two products
const RACE = "ctr-pack-race"
const CLOSED = "ctr-pack-closed"
const LONE = "ctr-pack-no-finance"
const PRICED = "ctr-pack-priced" // its protocol: when it may be signed, and whose products its lines name
const OWN_PRODUCT = "prod-pack-own"
const FOREIGN_PRODUCT = "prod-pack-foreign"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "document-pack-schema-")), "schema.prisma")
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

;(scratch ? describe : describe.skip)("«Создать документы» — a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let pack!: typeof import("@/app/api/v1/contracts/[id]/documents/pack/route")
  let send!: typeof import("@/app/api/v1/invoices/[id]/send/route")
  let payLink!: typeof import("@/app/api/v1/invoices/[id]/pay-link/route")
  let chain!: typeof import("@/app/api/v1/invoices/[id]/chain/route")
  let paper!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/paper-signature/route")
  let documentEsign!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/esign/route")
  let createInvoice!: typeof import("@/app/api/v1/contracts/[id]/create-invoice/route")
  let docs!: typeof import("@/app/api/v1/contracts/[id]/documents/route")
  let oneDocument!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
  let documentPdf!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/pdf/route")
  let packPdf!: typeof import("@/app/api/v1/contracts/[id]/documents/pack/pdf/route")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
  const LINES = [
    { name: "Внедрение CRM", quantity: 1, unitPrice: 2500 },
    { name: "Обучение сотрудников", unit: "день", quantity: 3, unitPrice: 400 },
  ]
  const ALL = { protocol: true, invoice: true, act: true }
  const press = async (id: string, body: Record<string, unknown>) => {
    const res = await pack.POST(
      new NextRequest(`http://localhost:3000/api/v1/contracts/${id}/documents/pack`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
      ctx(id),
    )
    return { status: res.status, body: await res.json() }
  }
  const startsFrom = async (id: string) => {
    const res = await pack.GET(new NextRequest(`http://localhost:3000/api/v1/contracts/${id}/documents/pack`), ctx(id))
    return { status: res.status, body: await res.json() }
  }
  const chainOf = (id: string) =>
    bypass(async () => ({
      documents: await prisma.contractDocument.findMany({
        where: { contractId: id },
        orderBy: [{ kind: "asc" }, { number: "asc" }],
        select: { kind: true, number: true, status: true, invoiceId: true, subtotal: true, vatAmount: true, totalAmount: true, documentDate: true, lines: { orderBy: { position: "asc" }, select: { name: true, unit: true, quantity: true, unitPrice: true } } },
      }),
      invoices: await prisma.invoice.findMany({
        where: { contractId: id },
        select: { id: true, status: true, subtotal: true, taxAmount: true, totalAmount: true, paymentTerms: true, paymentTermsDays: true, items: { orderBy: { sortOrder: "asc" }, select: { name: true, quantity: true, unitPrice: true } } },
      }),
    }))
  const asManager = (orgId = ORG) => { browser.current = { orgId, userId: MANAGER, role: "manager", email: "m@pack.test", name: "Menecer", principalType: "session" } }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'document-pack-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    pack = await import("@/app/api/v1/contracts/[id]/documents/pack/route")
    send = await import("@/app/api/v1/invoices/[id]/send/route")
    payLink = await import("@/app/api/v1/invoices/[id]/pay-link/route")
    chain = await import("@/app/api/v1/invoices/[id]/chain/route")
    paper = await import("@/app/api/v1/contracts/[id]/documents/[docId]/paper-signature/route")
    documentEsign = await import("@/app/api/v1/contracts/[id]/documents/[docId]/esign/route")
    createInvoice = await import("@/app/api/v1/contracts/[id]/create-invoice/route")
    docs = await import("@/app/api/v1/contracts/[id]/documents/route")
    oneDocument = await import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
    documentPdf = await import("@/app/api/v1/contracts/[id]/documents/[docId]/pdf/route")
    packPdf = await import("@/app/api/v1/contracts/[id]/documents/pack/pdf/route")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Nümunə Texnologiya", slug: ORG, modules: { crm: true, contracts: true, finance: true }, settings: { invoice: { companyName: "Nümunə Texnologiya MMC", defaultTaxRate: 0.18 } } } })
      await prisma.organization.create({ data: { id: NO_FINANCE, name: "Yalnız müqavilə", slug: NO_FINANCE, modules: { crm: true, contracts: true, finance: false } } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "m@pack.test", name: "Menecer", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: OUTSIDER, organizationId: NO_FINANCE, email: "o@pack.test", name: "Digər", passwordHash: "x", role: "manager" } })
      await prisma.product.create({ data: { id: OWN_PRODUCT, organizationId: ORG, name: "Внедрение CRM", price: 2500 } })
      await prisma.product.create({ data: { id: FOREIGN_PRODUCT, organizationId: NO_FINANCE, name: "Чужой товар", price: 1 } })
      await prisma.deal.create({ data: { id: DEAL, organizationId: ORG, name: "CRM üçün sövdələşmə", stage: "PROPOSAL", valueAmount: 3700, currency: "AZN" } })
      for (const [i, item] of [["Внедрение CRM", 1, 2500, 0], ["Обучение сотрудников", 3, 500, 20]].entries()) {
        await prisma.dealLineItem.create({ data: { organizationId: ORG, dealId: DEAL, name: item[0] as string, quantity: item[1] as number, unitPrice: item[2] as number, discountPct: item[3] as number, sortOrder: i } })
      }
      for (const [id, org, status, dealId] of [
        [FRESH, ORG, "draft", DEAL], [RACE, ORG, "draft", null], [CLOSED, ORG, "cancelled", null], [LONE, NO_FINANCE, "draft", null],
        [PRICED, ORG, "draft", null],
      ] as const) {
        await prisma.contract.create({
          data: { id, organizationId: org, contractNumber: id, title: `Xidmət müqaviləsi ${id}`, status, valueAmount: 3700, currency: "AZN", dealId, endDate: new Date("2027-12-31T00:00:00Z") },
        })
      }
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the pack starts from the deal's lines, the organization's VAT and the end of the month", async () => {
    asManager()
    const { status, body } = await startsFrom(FRESH)
    expect(status).toBe(200)
    expect(body.data).toMatchObject({
      refusal: null,
      exists: { protocol: false, invoice: false },
      lines: [
        { name: "Внедрение CRM", quantity: 1, unitPrice: 2500 },
        // the deal's 20 % discount is in the price agreed
        { name: "Обучение сотрудников", quantity: 3, unitPrice: 400 },
      ],
      vatRate: 0.18,
      paymentDays: 10,
      finance: "ok",
    })
    // the dialog holds the invoice against the contract's amount, VAT included
    expect(body.data.contract.amount).toBe(3700)
    expect(body.data.actDate).toMatch(/^\d{4}-\d{2}-(28|29|30|31)$/)
  })

  it("one press on the wizard's draft: the protocol, a draft invoice on the same lines and the act from it", async () => {
    asManager()
    const res = await press(FRESH, { ...ALL, lines: LINES, actDate: "2026-12-31" })
    expect(res.status).toBe(201)
    const { documents, invoices } = await chainOf(FRESH)
    expect(invoices).toHaveLength(1)
    const [invoice] = invoices
    expect(invoice).toMatchObject({ status: "draft", paymentTerms: "custom", paymentTermsDays: 10 })
    expect([Number(invoice.subtotal), Number(invoice.taxAmount), Number(invoice.totalAmount)]).toEqual([3700, 666, 4366])
    expect(invoice.items.map((i: { name: string; quantity: number; unitPrice: unknown }) => [i.name, i.quantity, Number(i.unitPrice)])).toEqual([["Внедрение CRM", 1, 2500], ["Обучение сотрудников", 3, 400]])

    expect(documents.map((d: { kind: string; number: number; status: string }) => [d.kind, d.number, d.status])).toEqual([["acceptance_act", 1, "draft"], ["price_protocol", 1, "draft"]])
    const act = documents.find((d: { kind: string }) => d.kind === "acceptance_act")
    const protocol = documents.find((d: { kind: string }) => d.kind === "price_protocol")
    expect(act.invoiceId).toBe(invoice.id)
    expect(act.documentDate.toISOString().slice(0, 10)).toBe("2026-12-31")
    for (const doc of [act, protocol]) {
      expect([Number(doc.subtotal), Number(doc.vatAmount), Number(doc.totalAmount)]).toEqual([3700, 666, 4366])
      expect(doc.lines.map((l: { name: string; unit: string | null; quantity: unknown; unitPrice: unknown }) => [l.name, l.unit, Number(l.quantity), Number(l.unitPrice)])).toEqual([
        ["Внедрение CRM", null, 1, 2500],
        ["Обучение сотрудников", "день", 3, 400],
      ])
    }
    expect(res.body.data).toMatchObject({ protocol: { id: protocol.id ?? expect.any(String) }, invoice: { id: invoice.id, totalAmount: 4366 }, act: { invoiceId: invoice.id } })
    // the contract's own value is a term of the contract, not the pack's: it stays
    expect(Number((await bypass(() => prisma.contract.findFirst({ where: { id: FRESH }, select: { valueAmount: true } }))).valueAmount)).toBe(3700)
  })

  it("a second press makes nothing, and the pack is no longer offered", async () => {
    asManager()
    const before = await chainOf(FRESH)
    expect(await press(FRESH, { ...ALL, lines: LINES })).toMatchObject({ status: 409, body: { code: "DOCUMENTS_EXIST", exists: { protocol: true, invoice: true } } })
    expect(await chainOf(FRESH)).toEqual(before)
    expect((await startsFrom(FRESH)).body.data.exists).toEqual({ protocol: true, invoice: true })
  })

  it("two presses at once on one contract make one set, not two", async () => {
    asManager()
    const results = await Promise.all([press(RACE, { ...ALL, lines: LINES }), press(RACE, { ...ALL, lines: LINES })])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    const { documents, invoices } = await chainOf(RACE)
    expect(invoices).toHaveLength(1)
    expect(documents).toHaveLength(2)
  })

  it("nothing reaches the client before the contract takes effect, then the same invoice and act go on", async () => {
    asManager()
    const { invoices, documents } = await chainOf(FRESH)
    const invoiceId = invoices[0].id
    const act = documents.find((d: { kind: string }) => d.kind === "acceptance_act")

    const mailed = await send.POST(
      new NextRequest(`http://localhost:3000/api/v1/invoices/${invoiceId}/send`, { method: "POST", body: JSON.stringify({ recipientEmail: "client@example.az" }) }),
      ctx(invoiceId),
    )
    expect(mailed.status).toBe(409)
    expect(await mailed.json()).toMatchObject({ code: "CONTRACT_NOT_SIGNED", contractNumber: FRESH })

    const link = await payLink.GET(new NextRequest(`http://localhost:3000/api/v1/invoices/${invoiceId}/pay-link`), ctx(invoiceId))
    expect((await link.json()).data).toEqual({ url: null, held: { contractNumber: FRESH } })

    const started = await chain.POST(
      new NextRequest(`http://localhost:3000/api/v1/invoices/${invoiceId}/chain`, { method: "POST", body: JSON.stringify({ action: "start" }) }),
      ctx(invoiceId),
    )
    expect(started.status).toBe(409)
    expect((await started.json()).code).toBe("CONTRACT_NOT_SIGNED")

    const signOnPaper = async () => {
      const form = new FormData()
      form.set("signedAt", "2026-12-01")
      form.set("file", new File([new Uint8Array(Buffer.from("%PDF-1.7\n%%EOF"))], "akt.pdf", { type: "application/pdf" }))
      const res = await paper.POST(
        new NextRequest(`http://localhost:3000/api/v1/contracts/${FRESH}/documents/${act.id}/paper-signature`, { method: "POST", body: form }),
        { params: Promise.resolve({ id: FRESH, docId: act.id }) },
      )
      return { status: res.status, body: await res.json() }
    }
    expect(await signOnPaper()).toMatchObject({ status: 409, body: { code: "CONTRACT_NOT_SIGNED" } })
    expect((await chainOf(FRESH)).documents.find((d: { kind: string }) => d.kind === "acceptance_act").status).toBe("draft")

    // the contract is agreed: «Выставить счёт» would invoice it now, and the pack's invoice and act go on as any
    await bypass(() => prisma.contract.update({ where: { id: FRESH }, data: { status: "approved" } }))
    const linkNow = await payLink.GET(new NextRequest(`http://localhost:3000/api/v1/invoices/${invoiceId}/pay-link`), ctx(invoiceId))
    expect((await linkNow.json()).data.url).toEqual(expect.any(String))
    const mailedNow = await send.POST(
      new NextRequest(`http://localhost:3000/api/v1/invoices/${invoiceId}/send`, { method: "POST", body: JSON.stringify({ recipientEmail: "client@example.az" }) }),
      ctx(invoiceId),
    )
    // past the hold: the organization simply has no mail server
    expect(await mailedNow.json()).toMatchObject({ error: "SMTP not configured" })
    expect(await signOnPaper()).toMatchObject({ status: 200 })
    expect((await chainOf(FRESH)).documents.find((d: { kind: string }) => d.kind === "acceptance_act").status).toBe("signed")
  })

  it("once in force, «Выставить счёт» makes no second invoice for the pack's lines, and the card is told to send the draft", async () => {
    asManager()
    await bypass(() => prisma.contract.update({ where: { id: FRESH }, data: { status: "active", signedAt: new Date("2026-12-01T00:00:00Z") } }))
    const [packInvoice] = (await chainOf(FRESH)).invoices
    const nextInvoice = async () => {
      const res = await docs.GET(new NextRequest(`http://localhost:3000/api/v1/contracts/${FRESH}/documents`), ctx(FRESH))
      return (await res.json()).data.nextInvoice
    }
    const issue = async () => {
      const res = await createInvoice.POST(new NextRequest(`http://localhost:3000/api/v1/contracts/${FRESH}/create-invoice`, { method: "POST" }), ctx(FRESH))
      return { status: res.status, body: await res.json() }
    }

    // the pack's draft holds the protocol: the card asks to send that one
    expect(await nextInvoice()).toEqual({ draft: { id: packInvoice.id, invoiceNumber: expect.any(String) }, refusal: "FULLY_INVOICED" })
    expect(await issue()).toMatchObject({ status: 409, body: { code: "FULLY_INVOICED" } })
    const twice = await Promise.all([issue(), issue()])
    expect(twice.map((r) => r.status)).toEqual([409, 409])
    expect((await chainOf(FRESH)).invoices.map((i: { id: string }) => i.id)).toEqual([packInvoice.id])

    // sent: nothing waits, and still nothing is left to invoice
    await bypass(() => prisma.invoice.update({ where: { id: packInvoice.id }, data: { status: "sent" } }))
    expect(await nextInvoice()).toEqual({ draft: null, refusal: "FULLY_INVOICED" })
    expect((await issue()).status).toBe(409)

    // cancelled: the protocol's lines are free to invoice again — once
    await bypass(() => prisma.invoice.update({ where: { id: packInvoice.id }, data: { status: "cancelled" } }))
    expect(await nextInvoice()).toEqual({ draft: null, refusal: null })
    const again = await issue()
    expect(again.status).toBe(201)
    expect(again.body.data).toMatchObject({ status: "draft", totalAmount: 4366 })
    expect(await nextInvoice()).toEqual({ draft: { id: again.body.data.id, invoiceNumber: again.body.data.invoiceNumber }, refusal: "FULLY_INVOICED" })
    expect((await issue()).status).toBe(409)
    expect((await chainOf(FRESH)).invoices).toHaveLength(2)
  })

  it("without «Finance» only the protocol is made; the invoice and the act are refused and nothing is written", async () => {
    browser.current = { orgId: NO_FINANCE, userId: OUTSIDER, role: "manager", email: "o@pack.test", name: "Digər", principalType: "session" }
    expect((await startsFrom(LONE)).body.data.finance).toBe("FINANCE_MODULE_OFF")
    expect(await press(LONE, { ...ALL, lines: LINES })).toMatchObject({ status: 403, body: { code: "FINANCE_MODULE_OFF" } })
    expect(await chainOf(LONE)).toEqual({ documents: [], invoices: [] })
    expect((await press(LONE, { protocol: true, lines: LINES })).status).toBe(201)
    expect((await chainOf(LONE)).documents.map((d: { kind: string }) => d.kind)).toEqual(["price_protocol"])
  })

  it("another organization's contract is not there, a closed one gets nothing, a bad line is refused", async () => {
    browser.current = { orgId: NO_FINANCE, userId: OUTSIDER, role: "manager", email: "o@pack.test", name: "Digər", principalType: "session" }
    expect((await press(RACE, { protocol: true, lines: LINES })).status).toBe(404)
    expect((await startsFrom(RACE)).status).toBe(404)
    asManager()
    // without a deal the pack starts from the contract's amount, which includes VAT: 3 135,59 + 18 % = 3 700,00
    expect((await startsFrom(CLOSED)).body.data.lines).toEqual([{ productId: null, name: `Xidmət müqaviləsi ${CLOSED}`, unit: null, quantity: 1, unitPrice: 3135.59 }])
    expect(await press(CLOSED, { ...ALL, lines: LINES })).toMatchObject({ status: 409, body: { code: "CONTRACT_CLOSED" } })
    expect(await press(CLOSED, { ...ALL, lines: [{ name: "X", quantity: 0, unitPrice: 1 }] })).toMatchObject({ status: 400, body: { code: "LINE_QUANTITY", line: 0 } })
    expect(await chainOf(CLOSED)).toEqual({ documents: [], invoices: [] })
  })

  it("a line keeps the product it names only when the product is this organization's", async () => {
    asManager()
    const res = await press(PRICED, {
      protocol: true,
      lines: [
        { productId: OWN_PRODUCT, name: "Внедрение CRM", quantity: 1, unitPrice: 2500 },
        { productId: FOREIGN_PRODUCT, name: "Обучение сотрудников", quantity: 3, unitPrice: 400 },
        { productId: "prod-that-is-not-there", name: "Поддержка", quantity: 1, unitPrice: 100 },
      ],
    })
    expect(res.status).toBe(201)
    const lines = await bypass(() => prisma.contractDocumentLine.findMany({ where: { document: { contractId: PRICED } }, orderBy: { position: "asc" }, select: { name: true, productId: true } }))
    // another organization's product, and one that does not exist, are not written into our document
    expect(lines).toEqual([
      { name: "Внедрение CRM", productId: OWN_PRODUCT },
      { name: "Обучение сотрудников", productId: null },
      { name: "Поддержка", productId: null },
    ])
  })

  it("a price protocol is signed — by link or on paper — only under an agreed contract or one in force", async () => {
    asManager()
    process.env.ESIGN_SECRET = "document-pack-test-secret-at-least-32-chars" // gitleaks:allow — synthetic test key
    const protocol = (await chainOf(PRICED)).documents.find((d: { kind: string }) => d.kind === "price_protocol")
    const protocolId = (await bypass(() => prisma.contractDocument.findFirstOrThrow({ where: { contractId: PRICED, kind: "price_protocol" }, select: { id: true } }))).id as string
    expect(protocol.status).toBe("draft")
    const params = { params: Promise.resolve({ id: PRICED, docId: protocolId }) }
    const byLink = async () => {
      const res = await documentEsign.POST(
        new NextRequest(`http://localhost:3000/api/v1/contracts/${PRICED}/documents/${protocolId}/esign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ signers: [{ fullName: "Elçin Məmmədov", email: "elchin@example.az" }] }),
        }),
        params,
      )
      return { status: res.status, code: (await res.json()).code }
    }
    const onPaper = async () => {
      const form = new FormData()
      form.set("signedAt", "2026-12-01")
      form.set("file", new File([new Uint8Array(Buffer.from("%PDF-1.7\n%%EOF"))], "protokol.pdf", { type: "application/pdf" }))
      const res = await paper.POST(new NextRequest(`http://localhost:3000/api/v1/contracts/${PRICED}/documents/${protocolId}/paper-signature`, { method: "POST", body: form }), params)
      return { status: res.status, code: (await res.json()).code }
    }
    const under = (status: string) => bypass(() => prisma.contract.update({ where: { id: PRICED }, data: { status } }))
    const untouched = async () => {
      const row = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: protocolId }, select: { status: true, signedAt: true } }))
      const envelopes = await bypass(() => prisma.esignEnvelope.count({ where: { documentId: protocolId } }))
      return { ...row, envelopes }
    }

    // being written or agreed: not signed yet — the prices of a draft are nobody's agreement
    for (const status of ["draft", "pending_approval"]) {
      await under(status)
      expect(await byLink()).toEqual({ status: 409, code: "CONTRACT_NOT_SIGNED" })
      expect(await onPaper()).toEqual({ status: 409, code: "CONTRACT_NOT_SIGNED" })
    }
    // over, whichever way: closed
    for (const status of ["cancelled", "rejected", "terminated", "expired"]) {
      await under(status)
      expect(await byLink()).toEqual({ status: 409, code: "CONTRACT_CLOSED" })
      expect(await onPaper()).toEqual({ status: 409, code: "CONTRACT_CLOSED" })
    }
    expect(await untouched()).toEqual({ status: "draft", signedAt: null, envelopes: 0 })

    // agreed: the protocol is signed like any other
    await under("approved")
    expect((await onPaper()).status).toBe(200)
    expect((await untouched()).status).toBe("signed")
  })

  it("a signed or sent protocol prints the parties and the contract it was signed with, not today's requisites; a draft prints today's", async () => {
    asManager()
    process.env.ESIGN_SECRET = "document-pack-test-secret-at-least-32-chars" // gitleaks:allow — synthetic test key
    const SNAP = "ctr-pack-snapshot"
    const ids = { paper: "pp-snap-paper", link: "pp-snap-link", draft: "pp-snap-draft" }
    const settingsBefore = (await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))).settings
    await bypass(async () => {
      await prisma.company.create({ data: { id: "co-pack-snapshot", organizationId: ORG, name: "Kaspi Logistika MMC", director: "Elçin Məmmədov" } })
      await prisma.contract.create({
        data: {
          id: SNAP, organizationId: ORG, contractNumber: "XS/2026-0042", title: "Xidmət müqaviləsi", status: "active", companyId: "co-pack-snapshot",
          currency: "AZN", signedAt: new Date("2026-11-20T00:00:00Z"), endDate: new Date("2027-12-31T00:00:00Z"),
        },
      })
      for (const [i, id] of Object.values(ids).entries()) {
        await prisma.contractDocument.create({
          data: {
            id, organizationId: ORG, contractId: SNAP, kind: "price_protocol", number: i + 1, status: "draft", documentDate: new Date("2026-12-01T00:00:00Z"),
            currency: "AZN", vatRate: 0.18, subtotal: 970, vatAmount: 174.6, totalAmount: 1144.6,
            lines: { create: [{ organizationId: ORG, position: 0, name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, amount: 970 }] },
          },
        })
      }
    })
    const params = (docId: string) => ({ params: Promise.resolve({ id: SNAP, docId }) })
    const url = (docId: string, tail = "") => `http://localhost:3000/api/v1/contracts/${SNAP}/documents/${docId}${tail}`

    // one signed on paper, one out for signing by link, one left a draft
    const form = new FormData()
    form.set("signedAt", "2026-12-01")
    form.set("file", new File([new Uint8Array(Buffer.from("%PDF-1.7\n%%EOF"))], "protokol.pdf", { type: "application/pdf" }))
    expect((await paper.POST(new NextRequest(url(ids.paper, "/paper-signature"), { method: "POST", body: form }), params(ids.paper))).status).toBe(200)
    const sent = await documentEsign.POST(
      new NextRequest(url(ids.link, "/esign"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signers: [{ fullName: "Elçin Məmmədov", email: "elchin@example.az" }] }),
      }),
      params(ids.link),
    )
    expect(sent.status).toBe(201)

    const frozen = await bypass(() => prisma.contractDocument.findMany({ where: { contractId: SNAP }, orderBy: { number: "asc" }, select: { id: true, status: true, signedBody: true, signedFacts: true } }))
    expect(frozen.map((d: { status: string }) => d.status)).toEqual(["signed", "in_signing", "draft"])
    for (const doc of frozen.slice(0, 2)) {
      // the snapshot is written with the text, and the text names what the snapshot keeps
      expect(doc.signedFacts).toMatchObject({ v: 1, contractNumber: "XS/2026-0042", our: { name: "Nümunə Texnologiya MMC" }, counterparty: { name: "Kaspi Logistika MMC", director: "Elçin Məmmədov" } })
      expect(doc.signedBody).toContain("Nümunə Texnologiya MMC")
      expect(doc.signedBody).toContain("Kaspi Logistika MMC")
    }
    expect(frozen[2].signedFacts).toBeNull()

    // after signing: our requisites, the counterparty's card and the contract's number change
    await bypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { invoice: { companyName: "Yeni Ad MMC", defaultTaxRate: 0.18 } } } })
      await prisma.company.update({ where: { id: "co-pack-snapshot" }, data: { name: "Kaspi Logistics LLC", director: "Yeni Direktor" } })
      await prisma.contract.update({ where: { id: SNAP }, data: { contractNumber: "XS/2026-0042-A" } })
    })

    const print = async (docId: string, signed: boolean) => {
      printed.facts.length = 0
      const res = await documentPdf.GET(new NextRequest(url(docId, `/pdf${signed ? "?signed=1" : ""}`)), params(docId))
      expect(res.status).toBe(200)
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF")
      expect(printed.facts).toHaveLength(1)
      const [facts] = printed.facts
      return { contractNumber: facts.contractNumber, contractDate: facts.contractDate.toISOString().slice(0, 10), our: facts.our.name, counterparty: facts.counterparty }
    }
    const asSigned = { contractNumber: "XS/2026-0042", contractDate: "2026-11-20", our: "Nümunə Texnologiya MMC", counterparty: { name: "Kaspi Logistika MMC", director: "Elçin Məmmədov" } }
    expect(await print(ids.paper, true)).toEqual(asSigned)
    expect(await print(ids.link, false)).toEqual(asSigned)
    expect(await print(ids.draft, false)).toEqual({
      contractNumber: "XS/2026-0042-A", contractDate: "2026-11-20", our: "Yeni Ad MMC", counterparty: { name: "Kaspi Logistics LLC", director: "Yeni Direktor" },
    })

    // the card reads the same facts, and does not hand out the stored snapshot itself
    const card = async (docId: string) => (await (await oneDocument.GET(new NextRequest(url(docId)), params(docId))).json()).data
    const signedCard = await card(ids.paper)
    expect(signedCard.facts).toMatchObject({ contractNumber: "XS/2026-0042", our: { name: "Nümunə Texnologiya MMC" }, counterparty: { name: "Kaspi Logistika MMC" } })
    expect(signedCard).not.toHaveProperty("signedFacts")
    expect((await card(ids.draft)).facts).toMatchObject({ contractNumber: "XS/2026-0042-A", our: { name: "Yeni Ad MMC" }, counterparty: { name: "Kaspi Logistics LLC" } })

    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: settingsBefore } }))
  })

  /** Every page's text, read by the very pdf.js the browser uses. */
  async function pagesOf(bytes: Uint8Array): Promise<string[]> {
    const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
    const lib = (await import(/* @vite-ignore */ address)) as {
      GlobalWorkerOptions: { workerSrc: string }
      getDocument: (o: unknown) => { promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: Array<{ str: string }> }> }> }> }
    }
    lib.GlobalWorkerOptions.workerSrc = address.replace("pdf.min.mjs", "pdf.worker.min.mjs")
    const pdf = await lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
    const pages: string[] = []
    for (let n = 1; n <= pdf.numPages; n++) pages.push((await (await pdf.getPage(n)).getTextContent()).items.map((i) => i.str).join(" "))
    return pages
  }
  const packFile = async (id: string) => {
    const res = await packPdf.GET(new NextRequest(`http://localhost:3000/api/v1/contracts/${id}/documents/pack/pdf?download=1&lang=az`), ctx(id))
    return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) }
  }

  it("«Всё одним PDF»: the contract, then its documents, then its invoices — each the file its own button gives (2026-12-20)", async () => {
    asManager()
    printed.facts.length = 0
    const file = await packFile(FRESH)
    expect(file.status).toBe(200)
    expect(file.headers.get("content-disposition")).toContain(`${FRESH}-documents.pdf`)
    const pages = await pagesOf(file.bytes)
    // the protocol and the act were drawn by the documents' own printer
    expect(printed.facts).toHaveLength(2)
    // the pack's own invoice was cancelled and issued again above: only the one that counts is in the file
    const invoices = await bypass(() => prisma.invoice.findMany({ where: { contractId: FRESH }, select: { invoiceNumber: true, status: true } }))
    expect(invoices.map((i: { status: string }) => i.status).sort()).toEqual(["cancelled", "draft"])
    const number = invoices.find((i: { status: string }) => i.status === "draft").invoiceNumber
    const cancelled = invoices.find((i: { status: string }) => i.status === "cancelled").invoiceNumber
    const at = (needle: string) => pages.findIndex((page) => page.includes(needle))
    // the contract first, the invoice last, the lines of the pack in between
    expect(at(`Xidmət müqaviləsi ${FRESH}`)).toBe(0)
    expect(at(number)).toBe(pages.length - 1)
    expect(pages.filter((page) => page.includes("Внедрение CRM")).length).toBeGreaterThanOrEqual(3)
    expect(pages.at(-1)).toContain("Nümunə Texnologiya MMC")
    expect(pages.at(-1)).toContain("4 366,00 AZN")
    if (cancelled !== number) expect(pages.some((page) => page.includes(`# ${cancelled}`))).toBe(false)
  })

  it("without «Finance» the file has no invoice; another organization's contract is not there", async () => {
    // an invoice on the contract, which nobody there may see without «Finance»
    await bypass(() => prisma.invoice.create({ data: { organizationId: NO_FINANCE, contractId: LONE, invoiceNumber: "INV-LONE-0001", title: "Hesab", status: "draft", currency: "AZN", totalAmount: 10 } }))
    browser.current = { orgId: NO_FINANCE, userId: OUTSIDER, role: "manager", email: "o@pack.test", name: "Digər", principalType: "session" }
    const lone = await packFile(LONE)
    expect(lone.status).toBe(200)
    const pages = await pagesOf(lone.bytes)
    expect(pages.some((page) => page.includes("INV-LONE-0001"))).toBe(false)
    expect(pages[0]).toContain(LONE)
    expect((await packFile(FRESH)).status).toBe(404)
  })
})
