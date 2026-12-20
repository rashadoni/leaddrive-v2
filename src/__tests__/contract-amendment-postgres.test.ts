/**
 * «Дополнительное соглашение» on a real Postgres, connected as an application role without BYPASSRLS, the
 * tables under the standard tenant policy and the CHECKs of the migration — the real routes, the real public
 * signing route and the real monthly invoicing; only the browser session, the mailer, the bell and the clock
 * are stood in (owner 2026-12-02, mock «Договор после подписи», «Доп. соглашение», «Давай»).
 *
 *  - An amendment is made only for a contract in force; of lines, it starts from the signed protocol whose
 *    prices hold today, from the 1st of next month.
 *  - It is not sent for signature while it changes nothing; amendment fields on a protocol are refused.
 *  - Signed by both sides through the links, it makes the next protocol from its day: the new prices, the old
 *    protocol's monthly day and payment term, the old protocol untouched, the contract's signed text untouched.
 *  - The monthly invoice: the month the old protocol already invoiced is not invoiced again at the new price;
 *    the next month is invoiced at the new price, once. «Выставить счёт» on the new protocol still leaves the
 *    one-time part to the base protocol's schedule.
 *  - An amendment of the term signed on paper: the scan is kept and not deleted, the last day moves, the
 *    renewal reminders follow it, the history says it.
 *  - Another organization's amendment is not there.
 *
 * Parties and sums are invented. Set CONTRACT_AMENDMENT_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_AMENDMENT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract amendment
 * database gate»), where `CONTRACT_AMENDMENT_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_AMENDMENT_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_AMENDMENT_DB_GATE === "required") {
  throw new Error("CONTRACT_AMENDMENT_TEST_DATABASE_URL is required by the contract amendment database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_AMENDMENT_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_amendment_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-amendment-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.ESIGN_SECRET = "contract-amendment-test-secret-at-least-32-chars" // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

// Uploads go to a scratch directory, never the checkout's.
vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePublicUploadDirectory: (subdir: string) => nodePath.join(process.env.AMENDMENT_UPLOAD_ROOT!, subdir) }
})
if (scratch) process.env.AMENDMENT_UPLOAD_ROOT = mkdtempSync(path.join(tmpdir(), "amendment-uploads-"))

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
// No number to send WhatsApp from on this host: the links go by e-mail, and a signer needs no code.
vi.mock("@/lib/mtm/whatsapp-login-code", async (original) => ({
  ...(await original<typeof import("@/lib/mtm/whatsapp-login-code")>()),
  loginCodeSender: vi.fn(async () => null),
}))
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; html: string }> }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (input: { to: string; html: string }) => void mail.sent.push(input)) }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => ({ id: "n" })) }))
vi.mock("@/lib/integrations/contract-alerts", () => ({ sendContractAlert: vi.fn(async () => undefined) }))
vi.mock("@/lib/integrations/erp/provider", () => ({ pushInvoiceToErp: vi.fn(async () => ({ skipped: true })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270112090000_contract_amendment"
/** The change kind's CHECK widened to several kinds at once (2026-12-20): applied whole, after the first. */
const SEVERAL_CHANGES = "20270226090000_contract_amendment_several_changes"
const RLS_TABLES = [
  "contracts",
  "invoices",
  "contract_documents",
  "contract_document_lines",
  "contract_payment_stages",
  "contract_files",
  "contract_renewal_alerts",
  "esign_envelopes",
  "esign_signers",
  "esign_audit_events",
  "audit_logs",
]

const ORG = "org-amend"
const OTHER = "org-amend-other"
const AUTHOR = "user-amend-author"
const CONTRACT = "ctr-amend-main"
const DRAFT_CONTRACT = "ctr-amend-draft"
const FOREIGN = "ctr-amend-foreign"
const FOREIGN_AMENDMENT = "am-amend-foreign"
const BASE = "pp-amend-1"
const SIGNATURE = { method: "typed", payload: { typedName: "Elçin Məmmədov", font: "dancing-script" } }
const PDF = Buffer.from("%PDF-1.4\n% a scan of the signed amendment\n%%EOF\n")

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
const refused = (url: string, statement: string) => {
  expect(() => sql(url, statement)).toThrow(/check constraint|violates/i)
}
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-amendment-schema-")), "schema.prisma")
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
/** The migration's CHECKs on top of `db push`, which knows none of them. */
function migrationChecks(): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  return text.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter((s) => /^ALTER TABLE[\s\S]*ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(s))
}

;(scratch ? describe : describe.skip)("«Дополнительное соглашение» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/contracts/[id]/documents/route")
  let document!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
  let esign!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/esign/route")
  let paper!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/paper-signature/route")
  let signRoute!: typeof import("@/app/api/v1/sign/[token]/route")
  let createInvoice!: typeof import("@/app/api/v1/contracts/[id]/create-invoice/route")
  let files!: typeof import("@/app/api/v1/contracts/[id]/files/[fileId]/route")
  let timeline!: typeof import("@/app/api/v1/contracts/[id]/timeline/route")
  let billing!: typeof import("@/lib/clm/contract-billing")
  let uploadsDir = ""
  let createdDb = false
  let createdRole = false
  let linesAmendment = ""
  let termAmendment = ""
  let secondLines = ""

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // The exported prisma is untyped (CLAUDE.md, «Память тайпчека»), so are the rows it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const req = (url: string, method: string, payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const create = (contractId: string, payload: Record<string, unknown>) =>
    call(documents.POST(req(`/api/v1/contracts/${contractId}/documents`, "POST", payload), { params: Promise.resolve({ id: contractId }) }))
  const put = (docId: string, payload: Record<string, unknown>, contractId = CONTRACT) =>
    call(document.PUT(req(`/api/v1/contracts/${contractId}/documents/${docId}`, "PUT", payload), { params: Promise.resolve({ id: contractId, docId }) }))
  const read = (docId: string, contractId = CONTRACT) =>
    call(document.GET(req(`/api/v1/contracts/${contractId}/documents/${docId}`, "GET"), { params: Promise.resolve({ id: contractId, docId }) }))
  const sendForSignature = (docId: string) =>
    call(esign.POST(
      req(`/api/v1/contracts/${CONTRACT}/documents/${docId}/esign`, "POST", { signers: [{ fullName: "Elçin Məmmədov", email: "elchin@kaspi.test" }], lang: "az" }),
      { params: Promise.resolve({ id: CONTRACT, docId }) },
    ))
  const onPaper = async (docId: string, signedAt: string, withFile = true, contractId = CONTRACT) => {
    const form = new FormData()
    form.set("signedAt", signedAt)
    if (withFile) form.set("file", new File([new Uint8Array(PDF)], "razilasma-2.pdf", { type: "application/pdf" }))
    return call(paper.POST(
      new NextRequest(`http://localhost:3000/api/v1/contracts/${contractId}/documents/${docId}/paper-signature`, { method: "POST", body: form, headers: { "user-agent": "vitest" } }),
      { params: Promise.resolve({ id: contractId, docId }) },
    ))
  }
  const protocols = () =>
    bypass(() => prisma.contractDocument.findMany({
      where: { contractId: CONTRACT, kind: "price_protocol" },
      orderBy: { number: "asc" },
      select: {
        id: true, number: true, status: true, signedAt: true, validFrom: true, validTo: true, billingDay: true, paymentDays: true, billedMonth: true,
        amendmentId: true, totalAmount: true, lines: { orderBy: { position: "asc" }, select: { name: true, unitPrice: true, quantity: true, section: true } },
      },
    }))
  const monthlyInvoices = () =>
    bypass(() => prisma.invoice.findMany({
      where: { contractId: CONTRACT, title: { contains: " — " } },
      orderBy: { createdAt: "asc" },
      select: { id: true, title: true, totalAmount: true, items: { select: { name: true, unitPrice: true } } },
    }))
  const clock = (iso: string) => vi.setSystemTime(new Date(iso))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-amendment-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    const checks = migrationChecks()
    expect(checks).toHaveLength(4) // kind, change kind, the protocol an amendment made, file purpose
    sql(scratch!.adminDb, checks.join(";\n"))
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations", SEVERAL_CHANGES, "migration.sql"), "utf8"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })
    vi.useFakeTimers({ toFake: ["Date"] })
    clock("2026-12-10T09:00:00Z")

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/contracts/[id]/documents/route")
    document = await import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
    esign = await import("@/app/api/v1/contracts/[id]/documents/[docId]/esign/route")
    paper = await import("@/app/api/v1/contracts/[id]/documents/[docId]/paper-signature/route")
    signRoute = await import("@/app/api/v1/sign/[token]/route")
    createInvoice = await import("@/app/api/v1/contracts/[id]/create-invoice/route")
    files = await import("@/app/api/v1/contracts/[id]/files/[fileId]/route")
    timeline = await import("@/app/api/v1/contracts/[id]/timeline/route")
    billing = await import("@/lib/clm/contract-billing")
    uploadsDir = (await import("@/lib/runtime-paths")).runtimePublicUploadDirectory("contracts")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true, contracts: true, invoices: true } } })
      }
      await prisma.user.create({ data: { id: AUTHOR, organizationId: ORG, email: "author@amend.test", name: "Leyla", passwordHash: "x", role: "manager" } })
      await prisma.company.create({ data: { id: "co-amend", organizationId: ORG, name: "Kaspi Logistika MMC" } })
      for (const [id, org, status, number] of [
        [CONTRACT, ORG, "active", "XS/2026-0042"],
        [DRAFT_CONTRACT, ORG, "draft", "XS/2026-0043"],
        [FOREIGN, OTHER, "active", "X-1"],
      ] as const) {
        await prisma.contract.create({
          data: {
            id, organizationId: org, contractNumber: number, title: "Xidmət müqaviləsi", status, currency: "AZN",
            companyId: org === ORG ? "co-amend" : undefined, createdBy: org === ORG ? AUTHOR : undefined,
            startDate: new Date("2026-10-03"), endDate: new Date("2027-10-02"), signedAt: status === "active" ? new Date("2026-10-03") : undefined,
          },
        })
      }
      // The protocol signed with the contract: set-up once (by a 100 % share), support and a report every month
      // on the 5th; December is already invoiced.
      await prisma.contractDocument.create({
        data: {
          id: BASE, organizationId: ORG, contractId: CONTRACT, kind: "price_protocol", number: 1, status: "signed", signedAt: new Date("2026-10-03"),
          // its prices run to the contract's last day, as the route makes a protocol
          documentDate: new Date("2026-10-03"), validFrom: new Date("2026-10-03"), validTo: new Date("2027-10-02"), currency: "AZN", vatRate: 0.18, billingDay: 5, paymentDays: 10,
          billedMonth: "2026-12", subtotal: 5920, vatAmount: 1065.6, totalAmount: 6985.6,
          lines: {
            create: [
              { id: "ln-setup", organizationId: ORG, position: 0, name: "Sistemin quraşdırılması", unit: "xidmət", quantity: 1, unitPrice: 4800, amount: 4800, section: "one_time" },
              { id: "ln-support", organizationId: ORG, position: 1, name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, amount: 970, section: "monthly" },
              { id: "ln-report", organizationId: ORG, position: 2, name: "Hesabat modulu", unit: "ay", quantity: 1, unitPrice: 150, amount: 150, section: "monthly" },
            ],
          },
          paymentStages: { create: [{ organizationId: ORG, contractId: CONTRACT, position: 0, percent: 100, trigger: "signed" }] },
        },
      })
      await prisma.contractDocument.create({
        data: {
          id: FOREIGN_AMENDMENT, organizationId: OTHER, contractId: FOREIGN, kind: "amendment", changeKind: "text", clauseText: "Özgə bənd.",
          number: 1, status: "draft", documentDate: new Date("2026-12-01"), currency: "AZN", vatRate: 0, subtotal: 0, vatAmount: 0, totalAmount: 0,
        },
      })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the migration's CHECKs refuse an amendment that does not say what it changes, and a protocol that says it", () => {
    const db = scratch!.adminDb
    const doc = (values: string) =>
      `INSERT INTO "contract_documents" ("id","organizationId","contractId","kind","changeKind","number","status","documentDate","currency","vatRate","subtotal","vatAmount","totalAmount","updatedAt") VALUES (${values}, now())`
    refused(db, doc(`'x1','${OTHER}','${FOREIGN}','amendment',NULL,9,'draft',now(),'AZN',0,0,0,0`))
    refused(db, doc(`'x2','${OTHER}','${FOREIGN}','amendment','price',9,'draft',now(),'AZN',0,0,0,0`))
    // several changes are spelled in one order only: «lines,term», never «term,lines»
    refused(db, doc(`'x4','${OTHER}','${FOREIGN}','amendment','term,lines',9,'draft',now(),'AZN',0,0,0,0`))
    refused(db, doc(`'x5','${OTHER}','${FOREIGN}','amendment','lines,lines',9,'draft',now(),'AZN',0,0,0,0`))
    refused(db, doc(`'x3','${OTHER}','${FOREIGN}','letter',NULL,9,'draft',now(),'AZN',0,0,0,0`))
    refused(db, `UPDATE "contract_documents" SET "changeKind" = 'lines' WHERE id = '${BASE}'`)
    // only a protocol is made by an amendment
    refused(db, `UPDATE "contract_documents" SET "amendmentId" = '${FOREIGN_AMENDMENT}' WHERE id = '${FOREIGN_AMENDMENT}'`)
    refused(
      db,
      `INSERT INTO "contract_files" ("id","organizationId","contractId","fileName","originalName","fileSize","mimeType","purpose") VALUES ('f1','${OTHER}','${FOREIGN}','a.pdf','a.pdf',1,'application/pdf','scan')`,
    )
  })

  it("an amendment is made only for a contract in force; of lines, it starts from the protocol whose prices hold, from the 1st of next month", async () => {
    as(AUTHOR, "manager")
    expect(await create(DRAFT_CONTRACT, { kind: "amendment" })).toMatchObject({ status: 409, body: { code: "CONTRACT_NOT_IN_FORCE" } })

    const made = await create(CONTRACT, { kind: "amendment" })
    expect(made.status).toBe(201)
    linesAmendment = made.body.data.id
    const view = (await read(linesAmendment)).body.data
    expect(view).toMatchObject({ kind: "amendment", number: 1, status: "draft", changeKind: "lines", baseDocumentId: BASE, validFrom: "2027-01-01T00:00:00.000Z" })
    expect(view.lines.map((l: { name: string; unitPrice: number; baseLineId: string }) => [l.name, l.unitPrice, l.baseLineId])).toEqual([
      ["Sistemin quraşdırılması", 4800, "ln-setup"], ["Texniki dəstək", 970, "ln-support"], ["Hesabat modulu", 150, "ln-report"],
    ])
    // a copy of the protocol changes nothing yet
    expect(view.amendmentView).toMatchObject({ base: { number: 1 }, problem: "NO_CHANGE" })
    expect(await sendForSignature(linesAmendment)).toMatchObject({ status: 400, body: { code: "NO_CHANGE" } })
    expect(await bypass(() => prisma.esignEnvelope.count({ where: { documentId: linesAmendment } }))).toBe(0)
  })

  it("the support price, a new line and a removed line are saved against the protocol's lines; amendment fields on a protocol are refused", async () => {
    as(AUTHOR, "manager")
    const saved = await put(linesAmendment, {
      lines: [
        { name: "Sistemin quraşdırılması", unit: "xidmət", quantity: 1, unitPrice: 4800, section: "one_time", baseLineId: "ln-setup" },
        { name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 1120, section: "monthly", baseLineId: "ln-support" },
        // a line pointing at another protocol's line is a new line, not a change of it
        { name: "Mobil tətbiq", unit: "ay", quantity: 2, unitPrice: 100, section: "monthly", baseLineId: "ln-foreign" },
      ],
    })
    expect(saved.status).toBe(200)
    const view = (await read(linesAmendment)).body.data
    expect(view.lines.map((l: { baseLineId: string | null }) => l.baseLineId)).toEqual(["ln-setup", "ln-support", null])
    expect(view.amendmentView.problem).toBeNull()

    const protocol = await create(CONTRACT, { kind: "price_protocol", source: "empty" })
    expect(await put(protocol.body.data.id, { changeKind: "term" })).toMatchObject({ status: 400, body: { code: "NOT_AMENDMENT" } })
    await bypass(() => prisma.contractDocument.delete({ where: { id: protocol.body.data.id } }))
  })

  it("signed by both sides through the links, it makes the next protocol from its day; the old protocol and the contract stay as signed", async () => {
    as(AUTHOR, "manager")
    const sent = await sendForSignature(linesAmendment)
    expect(sent.status).toBe(201)
    const token = String(sent.body.data.signingLinks[0].signingLink).split("/sign/")[1]
    expect(mail.sent.map((m) => m.to)).toContain("elchin@kaspi.test")
    const frozen = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: linesAmendment }, select: { status: true, signedBody: true, signedFacts: true } }))
    expect(frozen.status).toBe("in_signing")
    // the facts the text names are frozen with it (src/lib/clm/document-snapshot.ts)
    expect(frozen.signedFacts).toMatchObject({ v: 1, kind: "amendment", number: 1, contractNumber: "XS/2026-0042", our: { name: "Tenant org-amend" }, counterparty: { name: "Kaspi Logistika MMC" } })
    expect(frozen.signedBody).toContain("ƏLAVƏ RAZILAŞMA № 1")
    expect(frozen.signedBody).toContain("— «Texniki dəstək»: 1 ay × 1 120,00 AZN = 1 120,00 AZN (əvvəl: 1 ay × 970,00 AZN = 970,00 AZN);")
    expect(frozen.signedBody).toContain("— çıxarılır: «Hesabat modulu».")
    // while it is out for signing it is not edited
    expect(await put(linesAmendment, { clauseText: null })).toMatchObject({ status: 409, body: { code: "NOT_DRAFT" } })

    browser.current = null
    clock("2026-12-12T10:00:00Z")
    const signed = await signRoute.POST(req(`/api/v1/sign/${token}`, "POST", SIGNATURE), { params: Promise.resolve({ token }) })
    expect(signed.status).toBe(200)

    const amendment = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: linesAmendment }, select: { status: true, signedAt: true } }))
    expect(amendment.status).toBe("signed")
    const [old, next] = await protocols()
    expect(await protocols()).toHaveLength(2)
    expect(old).toMatchObject({ id: BASE, status: "signed", amendmentId: null, billedMonth: "2026-12" })
    expect(old.lines.map((l: { unitPrice: unknown }) => Number(l.unitPrice))).toEqual([4800, 970, 150])
    expect(next).toMatchObject({ number: 2, status: "signed", amendmentId: linesAmendment, billingDay: 5, paymentDays: 10, billedMonth: "2026-12" })
    expect(next.validTo.toISOString().slice(0, 10)).toBe("2027-10-02") // to the contract's last day, as the protocol it replaces
    expect(next.validFrom.toISOString()).toBe("2027-01-01T00:00:00.000Z")
    expect(next.signedAt.toISOString()).toBe("2026-12-12T10:00:00.000Z")
    expect(next.lines.map((l: { name: string; unitPrice: unknown; quantity: unknown; section: string }) => [l.name, Number(l.unitPrice), Number(l.quantity), l.section])).toEqual([
      ["Sistemin quraşdırılması", 4800, 1, "one_time"], ["Texniki dəstək", 1120, 1, "monthly"], ["Mobil tətbiq", 100, 2, "monthly"],
    ])
    expect(Number(next.totalAmount)).toBe(7221.6) // (4800 + 1120 + 200) × 1.18
    // born signed, it keeps the facts it names as of the signing: later requisites do not reprint it
    const born = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: next.id }, select: { signedFacts: true } }))
    expect(born.signedFacts).toMatchObject({
      v: 1, kind: "price_protocol", number: 2, contractNumber: "XS/2026-0042", contractDate: "2026-10-03T00:00:00.000Z",
      documentDate: "2026-12-12T00:00:00.000Z", validFrom: "2027-01-01T00:00:00.000Z", validTo: "2027-10-02T00:00:00.000Z",
      our: { name: "Tenant org-amend" }, counterparty: { name: "Kaspi Logistika MMC" }, invoiceNumber: null, vatRate: 0.18,
    })

    const contract = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: CONTRACT }, select: { status: true, endDate: true } }))
    expect(contract).toMatchObject({ status: "active" })
    expect(contract.endDate.toISOString().slice(0, 10)).toBe("2027-10-02")

    as(AUTHOR, "manager")
    const view = (await read(next.id)).body.data
    expect(view.amendment).toMatchObject({ id: linesAmendment, number: 1 })
    expect((await read(linesAmendment)).body.data.resultProtocol).toMatchObject({ id: next.id, number: 2 })
    const events = (await call(timeline.GET(req(`/api/v1/contracts/${CONTRACT}/timeline`, "GET"), { params: Promise.resolve({ id: CONTRACT }) }))).body.data
    expect(events).toContainEqual(expect.objectContaining({ kind: "protocol_from_amendment", amendment: 1, document: expect.objectContaining({ number: 2 }) }))
  })

  it("the month the old protocol invoiced is not invoiced again; the next month is invoiced at the new price, once", async () => {
    clock("2026-12-20T03:00:00Z")
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date()))).toBe(0)
    expect(await monthlyInvoices()).toHaveLength(0)

    clock("2027-01-05T03:00:00Z")
    const both = await Promise.all([
      bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date())),
      bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date())),
    ])
    expect(both.reduce((a: number, b: number) => a + b, 0)).toBe(1)
    const [january] = await monthlyInvoices()
    expect(await monthlyInvoices()).toHaveLength(1)
    expect(january.title).toBe("Xidmət müqaviləsi — 01.2027")
    expect(january.items.map((i: { name: string; unitPrice: unknown }) => [i.name, Number(i.unitPrice)])).toEqual([["Texniki dəstək", 1120], ["Mobil tətbiq", 100]])
    expect(Number(january.totalAmount)).toBe(1557.6) // (1120 + 200) × 1.18 — not 1321.60 at the old prices

    clock("2027-01-25T03:00:00Z")
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date()))).toBe(0)
  })

  it("«Выставить счёт» on the new protocol still leaves the one-time part to the base protocol's shares — and takes the month, so the job does not invoice it again", async () => {
    as(AUTHOR, "manager")
    const pressInvoice = () => call(createInvoice.POST(req(`/api/v1/contracts/${CONTRACT}/create-invoice`, "POST"), { params: Promise.resolve({ id: CONTRACT }) }))
    const invoices = () => bypass(() => prisma.invoice.count({ where: { contractId: CONTRACT } }))
    // 25 January: the job invoiced January on the 5th
    const before = await invoices()
    expect(await pressInvoice()).toMatchObject({ status: 409, body: { code: "MONTH_ALREADY_INVOICED" } })
    expect(await invoices()).toBe(before)

    // 2 February, before the protocol's day: the press invoices February…
    clock("2027-02-02T09:00:00Z")
    const res = await pressInvoice()
    expect(res.status).toBe(201)
    const invoice = await bypass(() => prisma.invoice.findUniqueOrThrow({ where: { id: res.body.data.id }, select: { id: true, totalAmount: true, items: { select: { name: true } } } }))
    expect(invoice.items.map((i: { name: string }) => i.name)).toEqual(["Texniki dəstək", "Mobil tətbiq"])
    expect(Number(invoice.totalAmount)).toBe(1557.6)
    expect((await protocols()).map((p: { billedMonth: string | null }) => p.billedMonth)).toEqual(["2026-12", "2027-02"])
    // …and on the 5th the job has nothing to add
    clock("2027-02-05T03:00:00Z")
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date()))).toBe(0)
    expect(await monthlyInvoices()).toHaveLength(1)
  })

  it("the term signed on paper: the scan is kept and not deleted, the last day moves, the reminders follow, the history says it", async () => {
    as(AUTHOR, "manager")
    const made = await create(CONTRACT, { kind: "amendment", changeKind: "term" })
    expect(made.status).toBe(201)
    termAmendment = made.body.data.id
    expect((await read(termAmendment)).body.data).toMatchObject({ number: 2, changeKind: "term", baseDocumentId: null })

    expect(await onPaper(termAmendment, "2027-01-04")).toMatchObject({ status: 400, body: { code: "END_DATE_REQUIRED" } })
    expect(await onPaper(termAmendment, "2027-01-04", false)).toMatchObject({ status: 400, body: { code: "FILE_REQUIRED" } })
    expect(await bypass(() => prisma.contractFile.count({ where: { contractId: CONTRACT } }))).toBe(0)

    expect((await put(termAmendment, { newEndDate: "2028-10-02" })).status).toBe(200)
    const done = await onPaper(termAmendment, "2027-01-04")
    expect(done.status).toBe(200)
    expect(done.body.data).toMatchObject({ status: "signed", signedAt: "2027-01-04", protocol: null })

    const doc = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: termAmendment }, select: { status: true, signedAt: true, signedBy: true, signedBody: true, contentHash: true } }))
    expect(doc).toMatchObject({ status: "signed", signedBy: `paper:${AUTHOR}` })
    expect(doc.signedAt.toISOString().slice(0, 10)).toBe("2027-01-04")
    // in the organization's language — Russian when it names none
    expect(doc.signedBody).toContain("1. Срок действия договора устанавливается до 02.10.2028.")
    expect(doc.contentHash).toMatch(/^[0-9a-f]{64}$/)

    const [scan] = await bypass(() => prisma.contractFile.findMany({ where: { contractId: CONTRACT } }))
    expect(scan).toMatchObject({ organizationId: ORG, purpose: "document_copy", documentId: termAmendment, uploadedBy: AUTHOR, mimeType: "application/pdf" })
    expect(existsSync(path.join(uploadsDir, scan.fileName))).toBe(true)
    // sealed with the organization's key, not the bytes as uploaded
    expect(readFileSync(path.join(uploadsDir, scan.fileName)).equals(PDF)).toBe(false)
    const removal = await call(files.DELETE(req(`/api/v1/contracts/${CONTRACT}/files/${scan.id}`, "DELETE"), { params: Promise.resolve({ id: CONTRACT, fileId: scan.id }) }))
    expect(removal).toMatchObject({ status: 409, body: { code: "SIGNED_COPY_LOCKED" } })

    const contract = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: CONTRACT }, select: { status: true, endDate: true } }))
    expect(contract.status).toBe("active")
    expect(contract.endDate.toISOString().slice(0, 10)).toBe("2028-10-02")
    const alerts = await bypass(() => prisma.contractRenewalAlert.findMany({ where: { contractId: CONTRACT, status: "pending" }, select: { dueAt: true } }))
    expect(alerts.length).toBeGreaterThan(0)
    for (const alert of alerts) expect(alert.dueAt.getUTCFullYear()).toBe(2028)

    // signed once
    expect(await onPaper(termAmendment, "2027-01-04")).toMatchObject({ status: 409, body: { code: "NOT_DRAFT" } })
    expect(await bypass(() => prisma.contractFile.count({ where: { contractId: CONTRACT } }))).toBe(1)

    const events = (await call(timeline.GET(req(`/api/v1/contracts/${CONTRACT}/timeline`, "GET"), { params: Promise.resolve({ id: CONTRACT }) }))).body.data
    expect(events).toContainEqual(expect.objectContaining({ kind: "document_signed_on_paper", who: "Leyla", document: expect.objectContaining({ kind: "amendment", number: 2 }) }))
  })

  it("the prices that ran to the old last day run on to the new one: the month after the old end is invoiced, and an amendment of lines finds its protocol", async () => {
    // both protocols ended with the contract on 02.10.2027; the term is now to 02.10.2028
    expect((await protocols()).map((p: { validTo: Date | null }) => p.validTo?.toISOString().slice(0, 10) ?? null)).toEqual(["2028-10-02", "2028-10-02"])

    // the job stood since February: the months it missed come as drafts too, one each, up to November
    clock("2027-11-05T03:00:00Z")
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date()))).toBe(9)
    const titles = (await monthlyInvoices()).map((i: { title: string }) => i.title)
    for (const month of ["03", "04", "05", "06", "07", "08", "09", "10", "11"]) {
      expect(titles.filter((t: string) => t === `Xidmət müqaviləsi — ${month}.2027`)).toHaveLength(1)
    }
    const november = (await monthlyInvoices()).find((i: { title: string }) => i.title === "Xidmət müqaviləsi — 11.2027")
    expect(november.title).toBe("Xidmət müqaviləsi — 11.2027")
    expect(Number(november.totalAmount)).toBe(1557.6)

    clock("2027-11-10T09:00:00Z")
    as(AUTHOR, "manager")
    const made = await create(CONTRACT, { kind: "amendment" })
    expect(made.status).toBe(201)
    secondLines = made.body.data.id
    const [, current] = await protocols()
    expect((await read(secondLines)).body.data).toMatchObject({ number: 3, changeKind: "lines", baseDocumentId: current.id, validFrom: "2027-12-01T00:00:00.000Z" })
  })

  it("one amendment of lines at a time: a second is refused while the first is not signed, and the next one starts from the first one's prices — even before their day", async () => {
    as(AUTHOR, "manager")
    const amendments = () => bypass(() => prisma.contractDocument.count({ where: { contractId: CONTRACT, kind: "amendment" } }))
    const before = await amendments()
    // asked for by name: refused, with the number of the one that is open
    expect(await create(CONTRACT, { kind: "amendment", changeKind: "lines" })).toMatchObject({ status: 409, body: { code: "AMENDMENT_OPEN", number: 3 } })
    expect(await amendments()).toBe(before)
    // the plain press still makes an amendment — of a clause, which the open one does not stand in the way of
    const clause = await create(CONTRACT, { kind: "amendment" })
    expect(clause.status).toBe(201)
    expect((await read(clause.body.data.id)).body.data).toMatchObject({ changeKind: "text", baseDocumentId: null })
    // …and it cannot be turned into a second amendment of lines
    expect(await put(clause.body.data.id, { changeKind: "lines" })).toMatchObject({ status: 409, body: { code: "AMENDMENT_OPEN", number: 3 } })
    expect((await read(clause.body.data.id)).body.data).toMatchObject({ changeKind: "text", baseDocumentId: null })
    await bypass(() => prisma.contractDocument.delete({ where: { id: clause.body.data.id } }))

    // the first: support at 1 300 from 1 March 2028, signed on paper today
    expect((await put(secondLines, {
      validFrom: "2028-03-01",
      lines: [
        ...(await read(secondLines)).body.data.lines.map((l: { name: string; unit: string; quantity: number; unitPrice: number; section: string; baseLineId: string }) =>
          ({ name: l.name, unit: l.unit, quantity: l.quantity, unitPrice: l.name === "Texniki dəstək" ? 1300 : l.unitPrice, section: l.section, baseLineId: l.baseLineId })),
      ],
    })).status).toBe(200)
    const done = await onPaper(secondLines, "2027-11-10")
    expect(done.status).toBe(200)
    const third = (await protocols()).at(-1)
    expect(third).toMatchObject({ number: 3, status: "signed", amendmentId: secondLines })
    expect(third.validFrom.toISOString().slice(0, 10)).toBe("2028-03-01")

    // Its prices hold from March. An amendment drafted in November is built on them all the same — built on the
    // protocol of today, it would put support back to 1 120 once signed — and does not start before they do.
    const next = await create(CONTRACT, { kind: "amendment" })
    expect(next.status).toBe(201)
    const view = (await read(next.body.data.id)).body.data
    expect(view).toMatchObject({ changeKind: "lines", baseDocumentId: third.id, validFrom: "2028-03-01T00:00:00.000Z" })
    expect(view.lines.find((l: { name: string }) => l.name === "Texniki dəstək").unitPrice).toBe(1300)
    // until then the job invoices the prices of today
    clock("2027-12-05T03:00:00Z")
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date()))).toBe(1)
    const december = (await monthlyInvoices()).at(-1)
    expect(december.items.map((i: { name: string; unitPrice: unknown }) => [i.name, Number(i.unitPrice)])).toEqual([["Texniki dəstək", 1120], ["Mobil tətbiq", 100]])
  })

  it("one amendment changes the prices, the term and a clause at once: signed on paper, all three hold, the new prices run to the new last day", async () => {
    as(AUTHOR, "manager")
    clock("2027-12-06T09:00:00Z")
    // the amendment of lines drafted above, turned into one that also moves the term and adds a clause
    const open = await bypass(() => prisma.contractDocument.findFirstOrThrow({
      where: { contractId: CONTRACT, kind: "amendment", status: "draft", changeKind: { contains: "lines" } },
      select: { id: true, number: true },
    }))
    const current = (await read(open.id)).body.data
    expect(await put(open.id, { changes: ["term", "lines", "text"] })).toMatchObject({ status: 200 })
    const view = (await read(open.id)).body.data
    // stored in one spelling whatever the order asked; the lines are still the protocol's — nothing to sign yet
    expect(view).toMatchObject({ changeKind: "lines,term,text", baseDocumentId: current.baseDocumentId })
    expect(view.amendmentView.problem).toBe("NO_CHANGE")
    expect(await onPaper(open.id, "2027-12-06")).toMatchObject({ status: 400, body: { code: "NO_CHANGE" } })

    expect((await put(open.id, {
      lines: current.lines.map((l: { name: string; unit: string; quantity: number; unitPrice: number; section: string; baseLineId: string }) =>
        ({ name: l.name, unit: l.unit, quantity: l.quantity, unitPrice: l.name === "Texniki dəstək" ? 1400 : l.unitPrice, section: l.section, baseLineId: l.baseLineId })),
    })).status).toBe(200)
    // each part is asked in turn: the prices are done, the term is not
    expect((await read(open.id)).body.data.amendmentView.problem).toBe("END_DATE_REQUIRED")
    expect((await put(open.id, { newEndDate: "2029-10-02" })).status).toBe(200)
    expect((await read(open.id)).body.data.amendmentView.problem).toBe("CLAUSE_REQUIRED")
    expect((await put(open.id, { clauseText: "Texniki dəstək iş günləri 09:00-dan 19:00-dək göstərilir." })).status).toBe(200)
    expect((await read(open.id)).body.data.amendmentView.problem).toBeNull()

    const done = await onPaper(open.id, "2027-12-06")
    expect(done.status).toBe(200)
    expect(done.body.data).toMatchObject({ status: "signed", protocol: { number: 4 } })

    const signed = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: open.id }, select: { signedBody: true } }))
    // a numbered paragraph for each change, in their order, then «the other terms stay»
    expect(signed.signedBody).toContain("1. С 01.03.2028 строки протокола согласования цен № 3 излагаются в следующей редакции:")
    expect(signed.signedBody).toContain("2. Срок действия договора устанавливается до 02.10.2029.")
    expect(signed.signedBody).toContain("3. Texniki dəstək iş günləri 09:00-dan 19:00-dək göstərilir.")
    expect(signed.signedBody).toContain("4. Остальные условия договора остаются без изменений.")

    const contract = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: CONTRACT }, select: { status: true, endDate: true } }))
    expect(contract.status).toBe("active")
    expect(contract.endDate.toISOString().slice(0, 10)).toBe("2029-10-02")
    // the term moved first, so the protocol the same amendment made runs to the new last day too
    const fourth = (await protocols()).at(-1)
    expect(fourth).toMatchObject({ number: 4, status: "signed", amendmentId: open.id })
    expect(fourth.validFrom.toISOString().slice(0, 10)).toBe("2028-03-01")
    expect(fourth.validTo.toISOString().slice(0, 10)).toBe("2029-10-02")
    expect(Number(fourth.lines.find((l: { name: string }) => l.name === "Texniki dəstək").unitPrice)).toBe(1400)
    const alerts = await bypass(() => prisma.contractRenewalAlert.findMany({ where: { contractId: CONTRACT, status: "pending" }, select: { dueAt: true } }))
    for (const alert of alerts) expect(alert.dueAt.getUTCFullYear()).toBe(2029)

    // the chain names every change of it
    const chain = (await call(documents.GET(req(`/api/v1/contracts/${CONTRACT}/documents`, "GET"), { params: Promise.resolve({ id: CONTRACT }) }))).body.data
    expect(chain.documents.find((d: { id: string }) => d.id === open.id)).toMatchObject({ kind: "amendment", changeKind: "lines,term,text" })
  })

  it("a clause that says nothing does not go for signature", async () => {
    as(AUTHOR, "manager")
    const made = await create(CONTRACT, { kind: "amendment", changeKind: "text" })
    expect(made.status).toBe(201)
    expect(await sendForSignature(made.body.data.id)).toMatchObject({ status: 400, body: { code: "CLAUSE_REQUIRED" } })
    expect((await put(made.body.data.id, { clauseText: "x".repeat(4001) })).status).toBe(400)
    expect(await bypass(() => prisma.esignEnvelope.count({ where: { documentId: made.body.data.id } }))).toBe(0)
  })

  it("another organization's amendment is not there", async () => {
    as(AUTHOR, "manager")
    expect((await read(FOREIGN_AMENDMENT, FOREIGN)).status).toBe(404)
    expect((await onPaper(FOREIGN_AMENDMENT, "2027-01-04", true, FOREIGN)).status).toBe(404)
    expect((await put(FOREIGN_AMENDMENT, { clauseText: "Mənim bəndim." }, FOREIGN)).status).toBe(404)
    const foreign = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: FOREIGN_AMENDMENT }, select: { status: true, clauseText: true } }))
    expect(foreign).toEqual({ status: "draft", clauseText: "Özgə bənd." })
  })
})
