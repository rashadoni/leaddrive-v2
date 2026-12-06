/**
 * A contract with a private person by FİN on a real Postgres, connected as an application role without BYPASSRLS,
 * the tables under the standard tenant policy — the real routes; only the browser session and the clock are stood
 * in (owner 2026-12-02, mock «Договор с физлицом по FİN», «Давай»).
 *
 *  - The wizard makes the contract on the person's contact card — a new card, or the one with that whole FİN — and
 *    no company card at all; the contract's text names the person with their FİN and document.
 *  - The FİN and the document are not in the database as text: the row holds the document sealed with the
 *    organization's key and a blind index of the FİN, and another organization finds nothing by the same FİN.
 *  - «Найти в CRM» finds a person by all seven signs of the FİN, never by part of it, and shows «••••P7Q».
 *  - The contact card shows the document whole to someone who may change contacts, masked to a reader; a reader
 *    cannot change it.
 *  - The contracts list and the debt filter by the contact; the supply agreement and a bad FİN are refused.
 *  - «Договоры → Контрагенты» lists the organization's own company and person only; a field the role may not change is
 *    refused by name; debt shows only with Finance (owner 2026-12-03, mock «Контрагенты в договорах»).
 *
 * People and numbers are invented. Set CONTRACT_PERSON_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_PERSON_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract with a person database
 * gate»), where `CONTRACT_PERSON_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_PERSON_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_PERSON_DB_GATE === "required") {
  throw new Error("CONTRACT_PERSON_TEST_DATABASE_URL is required by the contract with a person database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_PERSON_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_person_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-person-fixture-only"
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
    // the role's own permissions, as the real gate reads them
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
// What follows a new contact outside this test's question: the notification, workflows, the unified profile, loyalty, webhooks.
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => ({ id: "n" })) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => undefined) }))
vi.mock("@/lib/unified-profile/profile-builder", () => ({ refreshProfileForSource: vi.fn(async () => undefined) }))
vi.mock("@/lib/loyalty", () => ({ applyAutoEarn: vi.fn(async () => undefined) }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => undefined) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["contacts", "contracts", "contract_versions", "companies", "contact_identity_documents", "audit_logs", "invoices"]

const ORG = "org-person"
const OTHER = "org-person-other"
const MANAGER = "user-person-manager"
const VIEWER = "user-person-viewer"
const STRANGER = "user-person-stranger"

const FIN = "5JK2P7Q"
const KAMRAN = {
  legalName: "Əliyev Kamran Rauf oğlu",
  kind: "id_card",
  fin: "5jk 2p7q",
  number: "AA 1234567",
  issuedAt: "2022-03-14",
  issuedBy: "ASAN xidmət",
  address: "Bakı şəh., Nəsimi r-nu, Nümunə küç. 12, m. 45",
}

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-person-schema-")), "schema.prisma")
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

;(scratch ? describe : describe.skip)("a contract with a private person by FİN on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let wizard!: typeof import("@/app/api/v1/contracts/wizard/route")
  let people!: typeof import("@/app/api/v1/contracts/wizard/people/route")
  let identity!: typeof import("@/app/api/v1/contacts/[id]/identity/route")
  let contracts!: typeof import("@/app/api/v1/contracts/route")
  let debt!: typeof import("@/app/api/v1/contracts/debt/route")
  let timeline!: typeof import("@/app/api/v1/contracts/[id]/timeline/route")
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
  const make = (body: Record<string, unknown>) => call(wizard.POST(req("/api/v1/contracts/wizard", "POST", body)))
  const find = (q: string) => call(people.GET(req(`/api/v1/contracts/wizard/people?q=${encodeURIComponent(q)}`, "GET")))
  const card = (contactId: string) => call(identity.GET(req(`/api/v1/contacts/${contactId}/identity`, "GET"), { params: Promise.resolve({ id: contactId }) }))
  /** Who the journal names for the last change of this record made from the place given. */
  const journalActor = async (entityType: string, entityId: string, via: string) => {
    const rows = await bypass(() => prisma.auditLog.findMany({ where: { organizationId: ORG, entityType, entityId }, orderBy: { createdAt: "desc" }, select: { userId: true, newValue: true } }))
    const row = (rows as Array<{ userId: string | null; newValue: { via?: string } | null }>).find((r) => r.newValue?.via === via)
    return row ? row.userId : undefined
  }
  const personBody = (extra: Record<string, unknown> = {}) => ({
    preview: false,
    starter: "lease",
    terms: { number: null, date: "2026-12-02", endDate: "2027-12-01", amount: 7800, currency: "AZN" },
    counterparty: { kind: "person", name: KAMRAN.legalName, person: KAMRAN, phone: "+994 50 123 45 67", email: "kamran@example.test", saveDocument: true },
    typed: { we_let: true, property: "Bakı, Nəsimi r., Nümunə küç. 7, m. 3", monthly_rent: 650 },
    lang: "az",
    ...extra,
  })

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-person-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    wizard = await import("@/app/api/v1/contracts/wizard/route")
    people = await import("@/app/api/v1/contracts/wizard/people/route")
    identity = await import("@/app/api/v1/contacts/[id]/identity/route")
    contracts = await import("@/app/api/v1/contracts/route")
    debt = await import("@/app/api/v1/contracts/debt/route")
    timeline = await import("@/app/api/v1/contracts/[id]/timeline/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({
          data: {
            id, name: `Tenant ${id}`, slug: id, modules: { crm: true, contracts: true }, maxContacts: -1,
            settings: { language: "az", invoice: { companyName: "«Nümunə Daşınmaz Əmlak» MMC", companyVoen: "1700000001", signerName: "Aytən Quliyeva" } },
          },
        })
      }
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@person.test", name: "Leyla", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: VIEWER, organizationId: ORG, email: "viewer@person.test", name: "Nigar", passwordHash: "x", role: "viewer" } })
      await prisma.user.create({ data: { id: STRANGER, organizationId: OTHER, email: "admin@other.test", name: "Orxan", passwordHash: "x", role: "admin" } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  let contactId = ""
  let contractId = ""

  it("the wizard shows the person as the text will name them, and says it makes a contact, not a company", async () => {
    as(MANAGER, "manager")
    const preview = await make({ ...personBody(), preview: true })
    expect(preview.status).toBe(200)
    expect(preview.body.data.company).toBeNull()
    expect(preview.body.data.contact).toEqual({ action: "create", id: null, name: KAMRAN.legalName, fields: ["document"] })
    expect(preview.body.data.warnings).toEqual([])
    const text: string = preview.body.data.renderedBody
    expect(text).toContain(
      `fiziki şəxs Əliyev Kamran Rauf oğlu (FİN: ${FIN}, şəxsiyyət vəsiqəsi: AA 1234567, 14.03.2022 tarixində ASAN xidmət tərəfindən verilib) (bundan sonra — «İcarəçi»), digər tərəfdən`,
    )
    expect(text).toContain("«Nümunə Daşınmaz Əmlak» MMC, səlahiyyətli nümayəndəsi Aytən Quliyeva şəxsində (bundan sonra — «İcarəyə verən»), bir tərəfdən")
    expect(text).toContain("Telefon: +994 50 123 45 67")
    expect(text).not.toContain("______")
    // nothing was written by looking
    expect(await bypass(() => prisma.contact.count())).toBe(0)
  })

  it("makes the contract on a new contact card, with no company card, and keeps the document sealed", async () => {
    as(MANAGER, "manager")
    const made = await make(personBody())
    expect(made.status).toBe(201)
    expect(made.body.data.company).toBeNull()
    expect(made.body.data.contact).toMatchObject({ name: KAMRAN.legalName, created: true })
    contactId = made.body.data.contact.id
    contractId = made.body.data.contract.id

    const contract = await bypass(() => prisma.contract.findUnique({ where: { id: contractId } }))
    expect(contract).toMatchObject({ organizationId: ORG, contactId, companyId: null, status: "draft", title: `İcarə müqaviləsi — ${KAMRAN.legalName}` })
    expect(await bypass(() => prisma.company.count())).toBe(0)
    const contact = await bypass(() => prisma.contact.findUnique({ where: { id: contactId } }))
    expect(contact).toMatchObject({ organizationId: ORG, fullName: KAMRAN.legalName, phone: "+994 50 123 45 67", email: "kamran@example.test", source: "contract" })

    // the row, read past the application: the document and the FİN are not there as text
    const row = await bypass(() => prisma.contactIdentityDocument.findUnique({ where: { contactId } }))
    expect(row).toMatchObject({ organizationId: ORG, updatedBy: MANAGER })
    // The FİN as typed («5jk 2p7q») rather than a three-letter piece of it: «5jk» turns up in random base64
    // ciphertext about once in a thousand runs, and the deploy of 2026-12-03 (run 47163300248) stopped on it.
    for (const secret of [FIN, "5jk 2p7q", "AA 1234567", "Əliyev", "Nümunə küç. 12", "ASAN"]) expect(`${row.document} ${row.finBlindIndex}`).not.toContain(secret)
    expect(row.finBlindIndex).toMatch(/\S{16,}/)
  })

  it("finds the person by all seven signs of the FİN — written any way — but never by part of it, and shows only the last three", async () => {
    as(MANAGER, "manager")
    for (const q of [FIN, "5jk2p7q", "5JK 2P7Q"]) {
      const hit = await find(q)
      expect(hit.status).toBe(200)
      expect(hit.body.data).toEqual([expect.objectContaining({ id: contactId, fin: "••••P7Q", finMatch: true, hasDocument: true })])
      expect(JSON.stringify(hit.body)).not.toContain(FIN)
    }
    expect((await find("5JK2P7")).body.data).toEqual([])
    expect((await find("P7Q")).body.data).toEqual([])
    // by name and by phone, as the contacts list finds them
    expect((await find("Kamran")).body.data.map((h: { id: string }) => h.id)).toEqual([contactId])
    expect((await find("050 123 45 67")).body.data.map((h: { id: string }) => h.id)).toEqual([contactId])
    // the picked card fills the form: the whole document
    const picked = await call(people.GET(req(`/api/v1/contracts/wizard/people?id=${contactId}`, "GET")))
    expect(picked.body.data.document).toMatchObject({ legalName: KAMRAN.legalName, fin: FIN, number: "AA 1234567", issuedAt: "2022-03-14" })
  })

  it("another organization finds nobody by the same FİN, cannot read the card, and its own person with that FİN is another index", async () => {
    as(STRANGER, "admin", OTHER)
    expect((await find(FIN)).body.data).toEqual([])
    expect((await card(contactId)).status).toBe(404)
    expect((await call(people.GET(req(`/api/v1/contracts/wizard/people?id=${contactId}`, "GET")))).status).toBe(404)
    const theirs = await make(personBody())
    expect(theirs.status).toBe(201)
    expect(theirs.body.data.contact.created).toBe(true)
    const [mine, other] = await bypass(() =>
      Promise.all([
        prisma.contactIdentityDocument.findUnique({ where: { contactId } }),
        prisma.contactIdentityDocument.findUnique({ where: { contactId: theirs.body.data.contact.id } }),
      ]),
    )
    expect(other.finBlindIndex).not.toBe(mine.finBlindIndex)
    expect(other.document).not.toBe(mine.document)
    // and the first organization still sees only its own
    as(MANAGER, "manager")
    expect((await find(FIN)).body.data.map((h: { id: string }) => h.id)).toEqual([contactId])
  })

  it("the next contract with the same FİN lands on the same card, which only gains what it lacked", async () => {
    as(MANAGER, "manager")
    await bypass(() => prisma.contact.update({ where: { id: contactId }, data: { email: null } }))
    const preview = await make({ ...personBody({ starter: "loan", typed: { we_lend: true } }), preview: true })
    expect(preview.body.data.contact).toEqual({ action: "update", id: contactId, name: KAMRAN.legalName, fields: ["email", "document"] })
    const again = await make(personBody({ starter: "loan", typed: { we_lend: true } }))
    expect(again.status).toBe(201)
    expect(again.body.data.contact).toMatchObject({ id: contactId, created: false })
    expect(await bypass(() => prisma.contact.count({ where: { organizationId: ORG } }))).toBe(1)
    expect((await bypass(() => prisma.contact.findUnique({ where: { id: contactId } }))).email).toBe("kamran@example.test")
    // the journal says who filled the card in from the wizard — the row used to name nobody
    await vi.waitFor(async () => expect(await journalActor("contact", contactId, "contract-wizard")).toBe(MANAGER), { timeout: 10_000, interval: 100 })
  })

  it("the contact card shows the document whole to who may change contacts, masked to a reader who cannot change it", async () => {
    as(MANAGER, "manager")
    const full = await card(contactId)
    expect(full.body).toMatchObject({ canEdit: true, data: { masked: false, document: { fin: FIN, number: "AA 1234567", address: KAMRAN.address } } })
    as(VIEWER, "viewer")
    const masked = await card(contactId)
    expect(masked.body).toEqual({ success: true, canEdit: false, data: { masked: true, document: { legalName: KAMRAN.legalName, kind: "id_card", fin: "••••P7Q" } } })
    const put = await call(identity.PUT(req(`/api/v1/contacts/${contactId}/identity`, "PUT", { document: null }), { params: Promise.resolve({ id: contactId }) }))
    expect(put.status).toBe(403)
    expect(await bypass(() => prisma.contactIdentityDocument.count({ where: { contactId } }))).toBe(1)
    // a reader of contacts is not one who makes contracts: «Найти в CRM» is not theirs
    expect((await find(FIN)).status).toBe(403)

    as(MANAGER, "manager")
    const bad = await call(identity.PUT(req(`/api/v1/contacts/${contactId}/identity`, "PUT", { document: { ...KAMRAN, fin: "5JK2P7" } }), { params: Promise.resolve({ id: contactId }) }))
    expect(bad).toMatchObject({ status: 400, body: { code: "PERSON_FIN_INVALID" } })
    const moved = await call(identity.PUT(req(`/api/v1/contacts/${contactId}/identity`, "PUT", { document: { ...KAMRAN, address: "Bakı, Yasamal r., Nümunə küç. 3" } }), { params: Promise.resolve({ id: contactId }) }))
    expect(moved.status).toBe(200)
    expect((await card(contactId)).body.data.document.address).toBe("Bakı, Yasamal r., Nümunə küç. 3")
  })

  it("the contracts list and the debt filter by the person; the supply agreement and a FİN of six signs are refused", async () => {
    as(MANAGER, "manager")
    const list = await call(contracts.GET(req(`/api/v1/contracts?contactId=${contactId}`, "GET")))
    expect(list.status).toBe(200)
    expect(list.body.data.contracts.map((c: { contactId: string }) => c.contactId)).toEqual([contactId, contactId])
    const byName = await call(contracts.GET(req(`/api/v1/contracts?search=${encodeURIComponent("Kamran")}`, "GET")))
    expect(byName.body.data.contracts).toHaveLength(2)
    // «Финансы» is not among this organization's modules: no figure at all, not a zero. The right to
    // invoices alone used to be enough — and every role's matrix carries it.
    const owed = await call(debt.GET(req(`/api/v1/contracts/debt?contactId=${contactId}`, "GET")))
    expect(owed.body.data).toEqual({ debt: null })

    expect(await make(personBody({ starter: "supply", typed: {} }))).toMatchObject({ status: 400, body: { code: "PERSON_NOT_FOR_TEMPLATE" } })
    const sixSigns = personBody()
    ;(sixSigns.counterparty as { person: { fin: string } }).person = { ...KAMRAN, fin: "5JK2P7" }
    expect(await make(sixSigns)).toMatchObject({ status: 400, body: { code: "PERSON_FIN_INVALID" } })
    const noFin = personBody()
    ;(noFin.counterparty as { person: Record<string, unknown> }).person = { ...KAMRAN, fin: null }
    expect(await make(noFin)).toMatchObject({ status: 400, body: { code: "PERSON_FIN_REQUIRED" } })
    expect(await bypass(() => prisma.contract.count({ where: { organizationId: ORG } }))).toBe(2)
  })

  it("an own template written for a company is warned about, and the wizard opened from the person starts with their document", async () => {
    as(MANAGER, "manager")
    const template = await bypass(() =>
      prisma.contractTemplate.create({
        data: {
          organizationId: ORG, slug: "xidmet-bizim", name: "Xidmət (bizim)", defaultContractType: "service_agreement", isActive: true,
          clauses: [{ id: "c1", title: "Giriş", body: "{{our_name}} və {{counterparty_name}}, səlahiyyətli nümayəndəsi {{counterparty_director}} şəxsində" }],
          variables: [
            { name: "our_name", type: "string", required: true },
            { name: "counterparty_name", type: "string", required: true },
            { name: "counterparty_director", type: "string", required: true },
          ],
        },
      }),
    )
    const warned = await make({ ...personBody({ starter: null, templateId: template.id, typed: {} }), preview: true })
    expect(warned.status).toBe(200)
    expect(warned.body.data.warnings).toEqual(["TEMPLATE_NAMES_COMPANY_SIGNER"])

    const start = await call(wizard.GET(req(`/api/v1/contracts/wizard?contact=${contactId}`, "GET")))
    expect(start.body.data.person).toMatchObject({ id: contactId, fullName: KAMRAN.legalName, document: { fin: FIN } })
    const starters = start.body.data.starters as Array<{ key: string; forPeople: boolean }>
    expect(starters.filter((s) => !s.forPeople).map((s) => s.key)).toEqual(["supply"])
  })

  it("a deal with a person and no company opens the wizard on that person, and its contract is made from the deal", async () => {
    // The deal row knows its person only by `contactId`: reading it as a relation answered 500 on prod (2026-12-03).
    const dealId = "deal-person-kitchen"
    await bypass(() => prisma.deal.create({ data: { id: dealId, organizationId: ORG, name: "Mətbəx dəsti", contactId, valueAmount: 4300, currency: "AZN" } }))
    as(MANAGER, "manager")
    const start = await call(wizard.GET(req(`/api/v1/contracts/wizard?deal=${dealId}`, "GET")))
    expect(start.status).toBe(200)
    expect(start.body.data.deal).toMatchObject({ id: dealId, valueAmount: 4300, company: null })
    expect(start.body.data.person).toMatchObject({ id: contactId, fullName: KAMRAN.legalName, document: { fin: FIN } })

    const made = await make({ ...personBody({ contactId }), dealId })
    expect(made.status).toBe(201)
    const row = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: made.body.data.contract.id }, select: { dealId: true, contactId: true, companyId: true } }))
    expect(row).toEqual({ dealId, contactId, companyId: null })

    // another organization's deal is not there at all
    as(STRANGER, "admin", OTHER)
    expect((await call(wizard.GET(req(`/api/v1/contracts/wizard?deal=${dealId}`, "GET")))).body.data.deal).toBeNull()
  })

  it("«Контрагенты»: its own company and person only, requisites by field permissions, debt only with Finance", async () => {
    // Owner 2026-12-03, mock «Контрагенты в договорах», «Давай»: the contracts module's list of whom it has contracts with.
    const counterparties = await import("@/app/api/v1/contracts/counterparties/route")
    const companyCard = await import("@/app/api/v1/contracts/counterparties/companies/[id]/route")
    const personDocument = await import("@/app/api/v1/contracts/counterparties/people/[id]/identity/route")
    const COMPANY = "co-counterparty-xezer"
    const CONTRACT = "contract-counterparty-xezer"
    await bypass(async () => {
      // before any read of the company: field permissions are cached for a minute
      await prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "company", fieldName: "director", access: "visible" } })
      await prisma.company.create({ data: { id: COMPANY, organizationId: ORG, name: "«Xəzər Nümunə» MMC", voen: "1400000123", director: "Rəna Məmmədova", address: "Bakı, Nümunə pr. 21" } })
      await prisma.contract.create({
        data: {
          id: CONTRACT, organizationId: ORG, companyId: COMPANY, contractNumber: "2026-CP-1", title: "Xidmət", status: "active",
          valueAmount: 12000, currency: "AZN", startDate: new Date("2026-01-01T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z"),
        },
      })
      // a company with no contract is the CRM's, not a counterparty
      await prisma.company.create({ data: { id: "co-no-contract", organizationId: ORG, name: "«Heç bir» MMC" } })
      await prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, contracts: true, finance: false } } })
    })
    const list = async (q = "") => call(counterparties.GET(req(`/api/v1/contracts/counterparties${q ? `?q=${encodeURIComponent(q)}` : ""}`, "GET")))
    const company = (method: "GET" | "PATCH", payload?: unknown) =>
      call(companyCard[method](req(`/api/v1/contracts/counterparties/companies/${COMPANY}`, method, payload), { params: Promise.resolve({ id: COMPANY }) }))

    as(MANAGER, "manager")
    const all = await list()
    expect(all.status).toBe(200)
    expect(all.body.data.debtShown).toBe(false)
    const lines = all.body.data.counterparties as Array<Record<string, unknown>>
    expect(lines.map((l) => `${l.kind}:${l.id}`).sort()).toEqual([`company:${COMPANY}`, `person:${contactId}`])
    expect(lines.find((l) => l.id === COMPANY)).toMatchObject({ name: "«Xəzər Nümunə» MMC", voen: "1400000123", live: 1, total: 1, debt: null })
    expect(lines.find((l) => l.id === contactId)).toMatchObject({ name: KAMRAN.legalName, finTail: "••••P7Q", live: 0, total: 3, pending: 3, debt: null })
    expect(JSON.stringify(all.body)).not.toContain(FIN)
    // a whole FİN finds the person, part of it nobody; VÖEN digits find the company
    expect((await list("5jk 2p7q")).body.data.counterparties.map((l: { id: string }) => l.id)).toEqual([contactId])
    expect((await list("5JK2P7")).body.data.counterparties).toEqual([])
    expect((await list("000012")).body.data.counterparties.map((l: { id: string }) => l.id)).toEqual([COMPANY])

    // the card: the director is visible to a manager, not theirs to change — refused by name, nothing written
    const card = await company("GET")
    expect(card.body.data).toMatchObject({ canEdit: true, company: { director: "Rəna Məmmədova" } })
    expect(card.body.data.locked).toEqual(["director"])
    expect(await company("PATCH", { director: "Elnur Həsənov" })).toMatchObject({ status: 403, body: { code: "FIELD_LOCKED", fields: ["director"] } })
    expect(await company("PATCH", { address: "Bakı, Nümunə pr. 25" })).toMatchObject({ status: 200, body: { data: { changed: ["address"] } } })
    expect(await bypass(() => prisma.company.findUnique({ where: { id: COMPANY }, select: { address: true, director: true } }))).toEqual({ address: "Bakı, Nümunə pr. 25", director: "Rəna Məmmədova" })
    // the journal: what changed, and who changed it
    await vi.waitFor(async () => {
      const row = await bypass(() => prisma.auditLog.findFirst({ where: { organizationId: ORG, entityType: "company", entityId: COMPANY, action: "update" }, orderBy: { createdAt: "desc" }, select: { userId: true } }))
      expect(row).toEqual({ userId: MANAGER })
    }, { timeout: 10_000, interval: 100 })
    // the person's document saved from «Контрагенты» names its author too
    const document = (payload: unknown) =>
      call(personDocument.PUT(req(`/api/v1/contracts/counterparties/people/${contactId}/identity`, "PUT", payload), { params: Promise.resolve({ id: contactId }) }))
    expect((await document({ document: { ...KAMRAN, address: "Bakı, Nəsimi r., Nümunə küç. 9" } })).status).toBe(200)
    await vi.waitFor(async () => expect(await journalActor("contact", contactId, "contracts.counterparties")).toBe(MANAGER), { timeout: 10_000, interval: 100 })
    // a reader of contracts sees, and changes nothing
    as(VIEWER, "viewer")
    expect((await company("GET")).body.data).toMatchObject({ canEdit: false })
    expect((await company("PATCH", { address: "x" })).status).toBe(403)
    expect((await call(personDocument.GET(req(`/api/v1/contracts/counterparties/people/${contactId}/identity`, "GET"), { params: Promise.resolve({ id: contactId }) }))).body)
      .toMatchObject({ canEdit: false, data: { masked: true, document: { fin: "••••P7Q" } } })

    // another organization: its own person only; this company and this person are not there
    as(STRANGER, "admin", OTHER)
    const theirs = (await list()).body.data.counterparties as Array<{ id: string; kind: string }>
    expect(theirs.map((l) => l.kind)).toEqual(["person"])
    expect(theirs.map((l) => l.id)).not.toContain(contactId)
    expect((await company("GET")).status).toBe(404)
    expect((await company("PATCH", { address: "Bakı" })).status).toBe(404)
    expect((await call(personDocument.GET(req(`/api/v1/contracts/counterparties/people/${contactId}/identity`, "GET"), { params: Promise.resolve({ id: contactId }) }))).status).toBe(404)

    // Finance on: the unpaid invoice is the company's debt; a draft owes nothing
    await bypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, contracts: true, finance: true } } })
      await prisma.invoice.create({ data: { organizationId: ORG, invoiceNumber: "INV-CP-1", title: "Noyabr", status: "overdue", companyId: COMPANY, contractId: CONTRACT, totalAmount: 1000, balanceDue: 450, currency: "AZN" } })
      await prisma.invoice.create({ data: { organizationId: ORG, invoiceNumber: "INV-CP-2", title: "Dekabr", status: "draft", companyId: COMPANY, contractId: CONTRACT, totalAmount: 1000, balanceDue: 1000, currency: "AZN" } })
    })
    as(MANAGER, "manager")
    const withFinance = await list()
    expect(withFinance.body.data.debtShown).toBe(true)
    expect(withFinance.body.data.counterparties.find((l: { id: string }) => l.id === COMPANY).debt).toEqual([{ currency: "AZN", debt: 450 }])
    expect(withFinance.body.data.counterparties.find((l: { id: string }) => l.id === contactId).debt).toEqual([])

    // The debt figure and the contract's history ask the same two things: the right to invoices AND «Финансы».
    const owedBy = async (query: string) => (await call(debt.GET(req(`/api/v1/contracts/debt?${query}`, "GET")))).body.data.debt
    const invoiceEvents = async () => {
      const res = await call(timeline.GET(req(`/api/v1/contracts/${CONTRACT}/timeline`, "GET"), { params: Promise.resolve({ id: CONTRACT }) }))
      expect(res.status).toBe(200)
      return (res.body.data as Array<{ kind: string; number?: string }>).filter((event) => event.kind.startsWith("invoice_")).map((event) => event.number)
    }
    expect(await owedBy(`companyId=${COMPANY}`)).toEqual([{ currency: "AZN", debt: 450 }])
    expect(await owedBy(`contactId=${contactId}`)).toEqual([])
    expect(await invoiceEvents()).toEqual(["INV-CP-1"])
    // «Финансы» hidden on this person's card: neither the figure nor the invoice
    browser.current = { ...browser.current!, hiddenModules: ["finance"] } as typeof browser.current
    expect(await owedBy(`companyId=${COMPANY}`)).toBeNull()
    expect(await invoiceEvents()).toEqual([])
    // the organization without the module: the same, whoever asks
    as(MANAGER, "manager")
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, contracts: true, finance: false } } }))
    expect(await owedBy(`companyId=${COMPANY}`)).toBeNull()
    expect(await invoiceEvents()).toEqual([])
  })
})
