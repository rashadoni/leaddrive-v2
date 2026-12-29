/**
 * A contract signed through the organization's own DocuSign, on a real Postgres under the tenant policy and
 * the CHECKs of the e-sign migrations — the real routes, webhook and minute task. DocuSign itself is `fetch`:
 * a small account that keeps envelopes as theirs does, checks our key's signature, and can be told to refuse,
 * to stay silent or to have everybody sign.
 *
 *  - Credentials DocuSign refuses are not stored; the key is sealed and never comes back out.
 *  - What DocuSign gets: the contract's PDF with a signature page, a place for every signer, our id on it.
 *  - The webhook is believed in nothing but «look»: a forged address is 404, a call about an unsigned
 *    envelope changes nothing.
 *  - Signed there — the contract is in force here, exactly as after our own signature, with DocuSign's PDF
 *    among its files; twice over, it is still one signature and one file.
 *  - Withdrawn here — withdrawn there; no answer to a sending — no contract left out that nobody knows of.
 *  - No link of ours exists for such an envelope: the reminder task and the portal leave it alone.
 *
 * Set DOCUSIGN_TEST_DATABASE_URL to an admin connection; without it the suite is skipped. CI runs it in
 * `static-checks` and in the deploy («DocuSign contracts database gate», DOCUSIGN_DB_GATE=required).
 */
import { spawnSync } from "node:child_process"
import { createPublicKey, createVerify, generateKeyPairSync, randomUUID } from "node:crypto"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.DOCUSIGN_TEST_DATABASE_URL
if (!adminUrl && process.env.DOCUSIGN_DB_GATE === "required") throw new Error("DOCUSIGN_TEST_DATABASE_URL is required by the DocuSign database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.DOCUSIGN_TEST_DATABASE_URL
  if (!admin) return null
  const name = `docusign_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "docusign-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.ESIGN_SECRET = "docusign-test-secret-at-least-32-chars" // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.CRON_SECRET = "docusign-cron-secret" // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const files = vi.hoisted(() => ({ dir: "" }))
vi.mock("@/lib/runtime-paths", async (original) => ({ ...(await original<typeof import("@/lib/runtime-paths")>()), runtimePublicUploadDirectory: () => files.dir }))

const browser = vi.hoisted(() => ({ current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" } }))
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
const mail = vi.hoisted(() => ({ sent: [] as string[] }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (input: { to: string }) => void mail.sent.push(input.to)) }))
const bell = vi.hoisted(() => ({ sent: [] as Array<Record<string, unknown>> }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async (input: Record<string, unknown>) => void bell.sent.push(input)) }))
vi.mock("@/lib/integrations/contract-alerts", () => ({ sendContractAlert: vi.fn(async () => undefined) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["contracts", "contract_versions", "contract_files", "esign_envelopes", "esign_signers", "esign_audit_events", "esign_provider_configs", "contract_renewal_alerts"]
const ORG = "org-ds"
const OTHER = "org-ds-other"
const ADMIN = "user-ds-admin"
const BODY = "XİDMƏT MÜQAVİLƏSİ\n\n1. İcraçı xidmət göstərir.\n2. Qiymət: 1 200,00 AZN."

const KEYS = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } })
const INTEGRATION = randomUUID()
const USER = randomUUID()
const ACCOUNT = randomUUID()
const CREDS = { integrationKey: INTEGRATION, userId: USER, privateKey: KEYS.privateKey, accountId: "", environment: "demo" }

/** DocuSign, as much of it as we use. */
interface Theirs { id: string; status: string; definition: Record<string, any>; people: Map<string, Record<string, unknown>>; voidedReason?: string; completedDateTime?: string; resent: number } // eslint-disable-line @typescript-eslint/no-explicit-any
const ds = {
  consent: true,
  envelopes: new Map<string, Theirs>(),
  /** "refuse" — 400 before anything is made; "silent" — made, and the answer lost; "connect" — a plan without notifications. */
  create: "ok" as "ok" | "refuse" | "silent" | "connect",
  voids: "ok" as "ok" | "down",
  onCreate: null as null | (() => Promise<void>),
  tokens: 0,
  reads: 0,
}
const there = (id: string) => [...ds.envelopes.values()].find((e) => e.definition.transactionId === id)!
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
let signedPdf: Uint8Array

async function docuSign(url: URL, init: RequestInit | undefined): Promise<Response> {
  if (url.hostname === "account-d.docusign.com" && url.pathname === "/oauth/token") {
    const form = new URLSearchParams(String(init?.body))
    const [head, body, mark] = form.get("assertion")!.split(".")
    const claims = JSON.parse(Buffer.from(body, "base64url").toString())
    const good = createVerify("RSA-SHA256").update(`${head}.${body}`).verify(createPublicKey(KEYS.publicKey), Buffer.from(mark, "base64url"))
    if (!good || claims.iss !== INTEGRATION || claims.sub !== USER || claims.aud !== "account-d.docusign.com") return reply({ error: "invalid_grant" }, 400)
    if (!ds.consent) return reply({ error: "consent_required" }, 400)
    ds.tokens++
    return reply({ access_token: "ds-token", token_type: "Bearer", expires_in: 3600 })
  }
  if (new Headers(init?.headers).get("authorization") !== "Bearer ds-token") return reply({ errorCode: "AUTHORIZATION_INVALID_TOKEN" }, 401)
  if (url.pathname === "/oauth/userinfo") return reply({ accounts: [{ account_id: randomUUID(), is_default: false, account_name: "Köhnə", base_uri: "https://eu.docusign.net" }, { account_id: ACCOUNT, is_default: true, account_name: "Bakı Servis", base_uri: "https://demo.docusign.net" }] })
  const base = `/restapi/v2.1/accounts/${ACCOUNT}/envelopes`
  if (url.hostname !== "demo.docusign.net" || !url.pathname.startsWith(base)) return reply({ errorCode: "NOT_FOUND" }, 404)
  const rest = url.pathname.slice(base.length)
  const method = init?.method ?? "GET"
  if (!rest && method === "POST") {
    const definition = JSON.parse(String(init!.body))
    if (ds.create === "refuse") return reply({ errorCode: "ENVELOPE_ALLOWANCE_EXCEEDED", message: "The envelope allowance has been exceeded." }, 400)
    if (ds.create === "connect" && definition.eventNotification) return reply({ errorCode: "ACCOUNT_LACKS_PERMISSIONS", message: "Connect is not enabled for this account." }, 400)
    const id = randomUUID()
    ds.envelopes.set(id, { id, status: "sent", definition, people: new Map(definition.recipients.signers.map((s: { recipientId: string }) => [s.recipientId, { recipientId: s.recipientId, status: "sent" }])), resent: 0 })
    await ds.onCreate?.()
    if (ds.create === "silent") throw new TypeError("fetch failed")
    return reply({ envelopeId: id, status: "sent" }, 201)
  }
  if (!rest) {
    if (ds.create === "silent") throw new TypeError("fetch failed")
    const found = there(url.searchParams.get("transaction_ids")!)
    return reply({ envelopes: found ? [{ envelopeId: found.id, status: found.status }] : [] })
  }
  const envelope = ds.envelopes.get(rest.split("/")[1])
  if (!envelope) return reply({ errorCode: "ENVELOPE_DOES_NOT_EXIST" }, 404)
  if (rest.endsWith("/documents/combined")) {
    expect(url.searchParams.get("certificate")).toBe("true")
    return new Response(Buffer.from(signedPdf), { status: 200 })
  }
  if (method === "PUT") {
    if (url.searchParams.get("resend_envelope") === "true") {
      envelope.resent++
      return reply({})
    }
    if (ds.voids === "down") return reply({}, 503)
    if (envelope.status !== "sent" && envelope.status !== "delivered") return reply({ errorCode: "ENVELOPE_CANNOT_VOID_INVALID_STATE" }, 400)
    envelope.status = "voided"
    return reply({ envelopeId: envelope.id })
  }
  ds.reads++
  return reply({ status: envelope.status, completedDateTime: envelope.completedDateTime, voidedReason: envelope.voidedReason, recipients: { signers: [...envelope.people.values()] } })
}

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "docusign-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
function statements(migration: string): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
  return text.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n").split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean)
}
const isCheck = (statement: string) => /ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(statement) && /"esign_(signers|envelopes|audit_events)"/.test(statement)

;(scratch ? describe : describe.skip)("contracts through DocuSign on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let provider!: typeof import("@/app/api/v1/integrations/esign-provider/route")
  let envelopes!: typeof import("@/app/api/v1/contracts/[id]/esign/route")
  let sendRoute!: typeof import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/send/route")
  let signerRoute!: typeof import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/signers/[signerId]/route")
  let pdfRoute!: typeof import("@/app/api/v1/contracts/[id]/pdf/route")
  let webhook!: typeof import("@/app/api/v1/webhooks/docusign/[token]/route")
  let reminders!: typeof import("@/app/api/cron/esign-reminders/route")
  let sync!: typeof import("@/lib/esign/docusign/sync")
  let voiding!: typeof import("@/lib/clm/void-open-envelopes")
  let createdDb = false
  let createdRole = false

  const as = (orgId = ORG, role = "admin") => {
    browser.current = { orgId, userId: ADMIN, role, email: "admin@ds.test", name: "Admin", principalType: "session" }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const request = (url: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
    new NextRequest(`http://localhost:3000${url}`, { method, headers: { "Content-Type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const noParams = { params: Promise.resolve({}) } as never
  const envelopeRow = (id: string) => bypass(() => prisma.esignEnvelope.findUniqueOrThrow({ where: { id }, include: { signers: { orderBy: { order: "asc" } } } }))
  const contractRow = (id: string) => bypass(() => prisma.contract.findUniqueOrThrow({ where: { id } }))
  let made = 0
  async function contract(data: Record<string, unknown> = {}) {
    const id = `ctr-ds-${++made}`
    await bypass(() => prisma.contract.create({ data: { id, organizationId: ORG, contractNumber: `2026-${100 + made}`, title: "Xidmət müqaviləsi", status: "approved", renderedBody: BODY, createdBy: ADMIN, ...data } }))
    return id
  }
  const TWO = [
    { fullName: "Elçin Məmmədov", email: "elcin@example.test", phone: null, role: "signer", order: 1 },
    { fullName: "Aysel Quliyeva", email: "aysel@example.test", phone: null, role: "signer", order: 2 },
  ]
  async function send(contractId: string, signers: Array<Record<string, unknown>> = TWO, via = "docusign") {
    as()
    const created = await (await envelopes.POST(request(`/x`, "POST", { signers }), { params: Promise.resolve({ id: contractId }) })).json()
    const envelopeId = created.data.envelope.id as string
    const res = await sendRoute.POST(request(`/x`, "POST", { provider: via }), { params: Promise.resolve({ id: contractId, envelopeId }) })
    return { status: res.status, body: await res.json(), envelopeId }
  }
  const call = async (envelopeId: string) => {
    const url = new URL(there(envelopeId).definition.eventNotification.url)
    const token = url.pathname.split("/").pop()!
    const res = await webhook.POST(request(url.pathname, "POST", { event: "envelope-completed" }), { params: Promise.resolve({ token }) })
    return res.status
  }
  const signThere = (envelopeId: string, recipientId: string, at = "2026-12-29T10:00:00Z") => {
    const envelope = there(envelopeId)
    envelope.people.set(recipientId, { recipientId, status: "completed", deliveredDateTime: "2026-12-29T09:55:00Z", signedDateTime: at })
    if ([...envelope.people.values()].every((p) => p.status === "completed")) Object.assign(envelope, { status: "completed", completedDateTime: at })
  }
  const old = (envelopeId: string, minutes: number) => bypass(() => prisma.$executeRawUnsafe(`UPDATE "esign_envelopes" SET "externalCheckedAt" = now() - interval '${minutes} minutes', "updatedAt" = now() - interval '${minutes} minutes' WHERE id = '${envelopeId}'`))

  beforeAll(async () => {
    files.dir = mkdtempSync(path.join(tmpdir(), "docusign-files-"))
    const pdf = await PDFDocument.create()
    pdf.addPage()
    signedPdf = await pdf.save()
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'docusign-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, statements("20260517300000_esign").filter(isCheck).join(";\n"))
    sql(scratch!.adminDb, statements("20270107090000_esign_signer_phone_code").filter((s) => /\b(ADD|DROP) CONSTRAINT\b/.test(s)).join(";\n"))
    // The migration of this change, whole: it can be run over what `db push` has made.
    sql(scratch!.adminDb, statements("20270502093000_docusign_envelopes").join(";\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => docuSign(new URL(String(url)), init)))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    provider = await import("@/app/api/v1/integrations/esign-provider/route")
    envelopes = await import("@/app/api/v1/contracts/[id]/esign/route")
    sendRoute = await import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/send/route")
    signerRoute = await import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/signers/[signerId]/route")
    pdfRoute = await import("@/app/api/v1/contracts/[id]/pdf/route")
    webhook = await import("@/app/api/v1/webhooks/docusign/[token]/route")
    reminders = await import("@/app/api/cron/esign-reminders/route")
    sync = await import("@/lib/esign/docusign/sync")
    voiding = await import("@/lib/clm/void-open-envelopes")
    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Bakı Servis MMC", slug: ORG, modules: { contracts: true }, settings: { language: "az" } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Başqa MMC", slug: OTHER, modules: { contracts: true } } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@ds.test", name: "Admin", passwordHash: "x", role: "admin" } })
    })
  }, 300_000)
  beforeEach(() => {
    Object.assign(ds, { create: "ok", voids: "ok", onCreate: null, consent: true })
    bell.sent.length = 0
    mail.sent.length = 0
  })
  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  const connectWith = async (body: Record<string, unknown>) => {
    const res = await provider.POST(request("/api/v1/integrations/esign-provider", "POST", body), noParams)
    return { status: res.status, body: await res.json() }
  }

  it("connects only with what DocuSign accepts, waits for the consent, and never gives the key back", async () => {
    as(ORG, "manager")
    expect((await connectWith({ provider: "docusign", creds: CREDS })).status).toBe(403)
    as()
    expect((await connectWith({ provider: "docusign", creds: { ...CREDS, userId: "admin@ds.test" } })).body).toMatchObject({ code: "FIELD", field: "userId" })
    expect((await connectWith({ provider: "docusign", creds: { ...CREDS, privateKey: "-----BEGIN RSA PRIVATE KEY-----\nabc" } })).body).toMatchObject({ code: "FIELD", field: "privateKey" })
    expect((await connectWith({ provider: "docusign", creds: { ...CREDS, userId: randomUUID() } })).body).toMatchObject({ code: "DOCUSIGN_ACCESS" })
    expect(await bypass(() => prisma.esignProviderConfig.count())).toBe(0)

    // Not connected: nothing is sent, and the contract is as it was.
    const early = await send(await contract())
    expect([early.status, early.body.code]).toEqual([409, "DOCUSIGN_NOT_CONNECTED"])

    ds.consent = false
    const waiting = await connectWith({ provider: "docusign", creds: { ...CREDS, privateKey: CREDS.privateKey.replace(/\n/g, "\\n") } })
    expect(waiting.body.data.state).toBe("consent")
    const consent = new URL(waiting.body.data.consentUrl)
    expect(consent.origin + consent.pathname).toBe("https://account-d.docusign.com/oauth/auth")
    expect(Object.fromEntries(consent.searchParams)).toEqual({ response_type: "code", scope: "signature impersonation", client_id: INTEGRATION, redirect_uri: "https://app.example.test/settings/integrations" })
    ds.consent = true
    expect((await connectWith({ provider: "docusign", recheck: true })).body.data).toEqual({ state: "connected", accountName: "Bakı Servis" })

    const shown = await (await provider.GET(request("/api/v1/integrations/esign-provider", "GET"), noParams)).text()
    expect(JSON.parse(shown).data.docusign).toEqual({ state: "connected", environment: "demo", accountName: "Bakı Servis" })
    expect(shown).not.toMatch(/PRIVATE KEY|integrationKey|privateKey/)
    const stored = await bypass(() => prisma.esignProviderConfig.findFirstOrThrow({ where: { organizationId: ORG } }))
    expect(stored.config).not.toContain("PRIVATE KEY")
    // Another organization has no DocuSign because this one has.
    as(OTHER)
    expect((await (await provider.GET(request("/api/v1/integrations/esign-provider", "GET"), noParams)).json()).data.docusign).toBeNull()
  })

  it("sends the contract's PDF with a place for every signer, and issues no link of ours", async () => {
    const id = await contract()
    const res = await send(id, [...TWO, { fullName: "Kopya Alan", email: "copy@example.test", role: "cc", order: 3 }])
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ envelope: { status: "sent", provider: "docusign" }, signingLinks: [] })

    const { definition } = there(res.envelopeId)
    expect(definition).toMatchObject({ status: "sent", transactionId: res.envelopeId, emailSubject: expect.stringContaining("Xidmət müqaviləsi") })
    expect(definition.recipients.signers.map((s: Record<string, unknown>) => [s.email, s.recipientId, s.routingOrder])).toEqual([["elcin@example.test", "1", "1"], ["aysel@example.test", "2", "2"]])
    expect(definition.recipients.carbonCopies).toEqual([{ email: "copy@example.test", name: "Kopya Alan", recipientId: "3", routingOrder: "3" }])
    const file = await PDFDocument.load(Buffer.from(definition.documents[0].documentBase64, "base64"))
    const places = definition.recipients.signers.map((s: { tabs: { signHereTabs: Array<{ pageNumber: string; xPosition: string; yPosition: string }> } }) => s.tabs.signHereTabs[0])
    for (const place of places) {
      // The page we added, and inside it.
      expect(Number(place.pageNumber)).toBe(file.getPageCount())
      expect(Number(place.xPosition)).toBeLessThan(file.getPage(file.getPageCount() - 1).getWidth() - 100)
      expect(Number(place.yPosition)).toBeLessThan(file.getPage(file.getPageCount() - 1).getHeight() - 40)
    }
    expect(places[0].yPosition).not.toBe(places[1].yPosition)

    const row = await envelopeRow(res.envelopeId)
    expect(row).toMatchObject({ status: "sent", provider: "docusign", externalEnvelopeId: there(res.envelopeId).id, externalClosedAt: null })
    expect(row.signers.map((s: { status: string; tokenHash: string | null }) => [s.status, s.tokenHash])).toEqual([["sent", null], ["sent", null], ["sent", null]])
    expect(mail.sent).toEqual([])

    // Three days later our own reminder leaves it to DocuSign: no letter, and still no link.
    await bypass(() => prisma.$executeRawUnsafe(`UPDATE "esign_envelopes" SET "sentAt" = now() - interval '4 days' WHERE id = '${res.envelopeId}'`))
    await reminders.POST(request("/api/cron/esign-reminders", "POST", undefined, { "x-cron-secret": process.env.CRON_SECRET! }))
    expect((await envelopeRow(res.envelopeId)).signers.every((s: { tokenHash: string | null; remindersSent: number }) => s.tokenHash === null && s.remindersSent === 0)).toBe(true)
    expect(mail.sent).toEqual([])

    // «Напомнить» is DocuSign's letter; the address cannot be changed under it.
    const signerId = row.signers[0].id
    const ctx = { params: Promise.resolve({ id, envelopeId: res.envelopeId, signerId }) }
    expect((await signerRoute.POST(request("/x", "POST"), ctx)).status).toBe(200)
    expect(there(res.envelopeId).resent).toBe(1)
    expect((await signerRoute.POST(request("/x", "POST"), ctx)).status).toBe(429)
    const changed = await signerRoute.PATCH(request("/x", "PATCH", { email: "new@example.test" }), ctx)
    expect((await changed.json()).code).toBe("DOCUSIGN_CONTACT")
  })

  it("signed there, in force here — once, however often it is told — with DocuSign's own PDF", async () => {
    const id = await contract({ endDate: new Date(Date.now() + 400 * 86_400_000) })
    const { envelopeId } = await send(id)

    // A call about nothing changes nothing, and an address that is not ours is nobody's.
    expect(await call(envelopeId)).toBe(200)
    expect((await contractRow(id)).status).toBe("approved")
    const forged = await webhook.POST(request("/x", "POST", {}), { params: Promise.resolve({ token: `${envelopeId}.AAAA` }) })
    expect(forged.status).toBe(404)

    signThere(envelopeId, "1")
    expect(await call(envelopeId)).toBe(200)
    let row = await envelopeRow(envelopeId)
    expect([row.status, row.signers[0].status, row.signers[1].status]).toEqual(["in_progress", "signed", "sent"])
    expect(row.signers[0]).toMatchObject({ signatureMethod: "external", signedAt: new Date("2026-12-29T10:00:00Z"), viewedAt: new Date("2026-12-29T09:55:00Z") })
    expect((await contractRow(id)).status).toBe("approved")

    // The last signature, told twice in the same instant.
    signThere(envelopeId, "2", "2026-12-29T11:00:00Z")
    expect(await Promise.all([call(envelopeId), call(envelopeId)])).toEqual([200, 200])
    row = await envelopeRow(envelopeId)
    expect(row).toMatchObject({ status: "completed", completedAt: new Date("2026-12-29T11:00:00Z"), externalStatus: "completed" })
    expect(await contractRow(id)).toMatchObject({ status: "active", signedBy: `esign:${envelopeId}`, signedAt: new Date("2026-12-29T11:00:00Z") })
    const versions = await bypass(() => prisma.contractVersion.findMany({ where: { contractId: id, source: "signed" } }))
    expect(versions.map((v: { isCanonicalSigned: boolean; renderedBody: string }) => [v.isCanonicalSigned, v.renderedBody])).toEqual([[true, BODY]])
    expect(await bypass(() => prisma.contractRenewalAlert.count({ where: { contractId: id } }))).toBeGreaterThan(0)
    expect(bell.sent.filter((n) => n.entityId === id).map((n) => n.kind)).toEqual(["contract.signed"])
    // DocuSign writes to the signers itself.
    expect(mail.sent).toEqual([])

    const kept = await bypass(() => prisma.contractFile.findMany({ where: { contractId: id } }))
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ purpose: "signed_copy", mimeType: "application/pdf" })
    expect(readdirSync(files.dir).filter((name) => name === kept[0].fileName)).toHaveLength(1)
    // Sealed on the disk, DocuSign's bytes for the reader.
    expect(readFileSync(path.join(files.dir, kept[0].fileName)).subarray(0, 5).toString()).not.toBe("%PDF-")
    as()
    const pdf = await pdfRoute.GET(request(`/api/v1/contracts/${id}/pdf?signed=1&envelope=${envelopeId}`, "GET"), { params: Promise.resolve({ id }) })
    expect(Buffer.from(await pdf.arrayBuffer()).equals(Buffer.from(signedPdf))).toBe(true)
    const listed = await (await envelopes.GET(request("/x", "GET"), { params: Promise.resolve({ id }) })).json()
    expect(listed).toMatchObject({ providers: { docusign: true }, data: [{ provider: "docusign", external: { fileReady: true, problem: null } }] })
  })

  it("without a call from DocuSign the minute task finds it — and not oftener than DocuSign allows", async () => {
    ds.create = "connect"
    const id = await contract()
    const { envelopeId, status } = await send(id)
    expect(status).toBe(200)
    expect(there(envelopeId).definition.eventNotification).toBeUndefined()
    signThere(envelopeId, "1")
    signThere(envelopeId, "2")
    const before = ds.reads
    await sync.runDocuSign(new Date())
    expect(ds.reads).toBe(before)
    await old(envelopeId, 21)
    await sync.docuSignTick(new Date())
    expect((await contractRow(id)).status).toBe("active")
    expect((await envelopeRow(envelopeId)).externalFileId).toBeTruthy()
  })

  it("a refusal there is a refusal here, with who and why; an address that bounced is said", async () => {
    const id = await contract()
    const { envelopeId } = await send(id)
    there(envelopeId).people.set("1", { recipientId: "1", status: "autoresponded" })
    await call(envelopeId)
    expect((await envelopeRow(envelopeId)).externalError).toBe("address_bounced")
    there(envelopeId).people.set("1", { recipientId: "1", status: "declined", declinedDateTime: "2026-12-29T10:00:00Z", declinedReason: "Qiymət uyğun deyil" })
    there(envelopeId).status = "declined"
    await call(envelopeId)
    const row = await envelopeRow(envelopeId)
    expect(row).toMatchObject({ status: "declined", externalError: null })
    expect(row.signers[0]).toMatchObject({ status: "declined", declineReason: "Qiymət uyğun deyil" })
    expect((await contractRow(id)).status).toBe("approved")
    expect(bell.sent.map((n) => n.kind)).toEqual(["contract.declined"])
    expect(String(bell.sent[0].message)).toContain("Elçin Məmmədov")
  })

  it("withdrawn here — withdrawn there, also when DocuSign was down at first; signed meanwhile is said and changes nothing", async () => {
    const id = await contract()
    const first = await send(id)
    // Sent again: the first invitation must not stay signable.
    const second = await send(id)
    expect((await envelopeRow(first.envelopeId)).status).toBe("voided")
    expect(there(first.envelopeId).status).toBe("sent")
    ds.voids = "down"
    await sync.runDocuSign(new Date())
    expect((await envelopeRow(first.envelopeId)).externalError).toBe("withdraw_failed")
    ds.voids = "ok"
    await old(first.envelopeId, 21)
    await sync.runDocuSign(new Date())
    expect(there(first.envelopeId).status).toBe("voided")
    expect(await envelopeRow(first.envelopeId)).toMatchObject({ externalStatus: "voided", externalError: null, externalClosedAt: expect.any(Date) })
    expect(there(second.envelopeId).status).toBe("sent")

    signThere(second.envelopeId, "1")
    signThere(second.envelopeId, "2")
    await bypass(() => prisma.$transaction((tx: never) => voiding.voidOpenEnvelopes(tx, { orgId: ORG, contractId: id, scope: "all", reason: "contract_cancelled", actorUserId: ADMIN, at: new Date() })))
    expect(await call(second.envelopeId)).toBe(200)
    await sync.runDocuSign(new Date())
    expect(await envelopeRow(second.envelopeId)).toMatchObject({ status: "voided", externalStatus: "completed", externalError: "signed_after_withdrawal" })
    expect((await contractRow(id)).status).toBe("approved")
  })

  it("a refused or lost sending leaves nothing out there that nobody knows of", async () => {
    const noMail = await send(await contract(), [{ fullName: "Nömrə Var", phone: "+994505550147", email: null, role: "signer", order: 1 }])
    expect([noMail.status, noMail.body.code]).toEqual([400, "DOCUSIGN_EMAIL_REQUIRED"])

    ds.create = "refuse"
    const refused = await send(await contract())
    expect([refused.status, refused.body.code]).toEqual([422, "DOCUSIGN_REFUSED"])
    expect(await envelopeRow(refused.envelopeId)).toMatchObject({ status: "created", externalError: "ENVELOPE_ALLOWANCE_EXCEEDED", externalClosedAt: expect.any(Date) })

    // Made there, and no answer reached us.
    ds.create = "silent"
    const lost = await send(await contract())
    expect([lost.status, lost.body.code]).toEqual([503, "DOCUSIGN_UNAVAILABLE"])
    expect(there(lost.envelopeId).status).toBe("sent")
    ds.create = "ok"
    await sync.runDocuSign(new Date())
    expect(there(lost.envelopeId).status).toBe("sent") // a sending that may still be running is left alone
    await old(lost.envelopeId, 11)
    await sync.runDocuSign(new Date())
    expect(there(lost.envelopeId).status).toBe("voided")

    // The text changed while DocuSign was making the envelope.
    const id = await contract()
    ds.onCreate = async () => void (await bypass(() => prisma.contract.update({ where: { id }, data: { renderedBody: `${BODY}\n3. Yeni bənd.` } })))
    const changed = await send(id)
    expect([changed.status, changed.body.code]).toEqual([409, "CONTRACT_CHANGED"])
    expect(there(changed.envelopeId).status).toBe("voided")
    expect((await envelopeRow(changed.envelopeId)).status).toBe("created")
  })

  it("the CRM's own link still sends, and DocuSign is not disconnected from under a contract", async () => {
    const native = await send(await contract(), TWO, "native")
    expect(native.body.data.signingLinks).toHaveLength(2)
    expect((await envelopeRow(native.envelopeId)).provider).toBe("native")

    const out = await send(await contract())
    const remove = async () => {
      as()
      const res = await provider.DELETE(request("/api/v1/integrations/esign-provider", "DELETE"), noParams)
      return { status: res.status, body: await res.json() }
    }
    expect((await remove()).body.code).toBe("DOCUSIGN_IN_USE")
    await bypass(() => prisma.esignEnvelope.updateMany({ where: { provider: "docusign", id: { not: out.envelopeId } }, data: { externalClosedAt: new Date() } }))
    there(out.envelopeId).status = "voided"
    there(out.envelopeId).voidedReason = "Envelope has expired"
    await call(out.envelopeId)
    expect((await envelopeRow(out.envelopeId)).status).toBe("expired")
    expect((await remove()).status).toBe(200)
    expect(await bypass(() => prisma.esignProviderConfig.count({ where: { organizationId: ORG } }))).toBe(0)
  })
})
