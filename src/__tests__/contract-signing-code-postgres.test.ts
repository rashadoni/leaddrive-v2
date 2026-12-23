/**
 * «Подпись с кодом в WhatsApp» on a real Postgres, connected as an application role without
 * BYPASSRLS, the e-sign tables under the standard tenant policy and under the CHECKs of their
 * migrations — the real routes; only the browser session, the mailer and Meta are stubbed
 * (Meta is `fetch`: every request it would have received is read back).
 *
 * Until 2026-12-01 a signer was a name and an e-mail: the link went by e-mail alone, and whoever
 * opened it signed. Owner, on the mock: «Давай».
 *
 *  - A signer given a mobile number is reached by WhatsApp from LeadDrive's own number, and signs
 *    only with the six digits sent to that number: no code — nothing is signed, by the route or by
 *    the database itself; a wrong code costs a try and signs nothing; five spend the code.
 *  - The code is never stored or written to the audit trail — only its hash.
 *  - A signer with an address alone signs by the link, as before, and the sheet says «no code».
 *  - Whoever signed downloads their copy with a token that only reads; when the last signature
 *    lands everybody gets the final PDF.
 *  - «Напомнить» and a corrected number re-issue the link (the old one dies), inside the signer's
 *    own organization only.
 *  - A host that cannot send a code does not ask for one.
 *  - (audit 2026-12-05) The link that signed keeps reading — how things stand and the signer's copy —
 *    and writes nothing twice; every refusal of the link carries a code the page has words for.
 *    Sending the contract again supersedes the first invitation; two signers finishing in the same
 *    instant complete the envelope; whoever is left to hear of a signature when the author is gone
 *    is the organization's administrators and managers.
 *
 * Set CONTRACT_SIGNING_CODE_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_SIGNING_CODE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract
 * signing code database gate»), where `CONTRACT_SIGNING_CODE_DB_GATE=required` turns a missing
 * URL into a failure.
 */
import { issueCopyToken } from "@/lib/esign/copy-token"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_SIGNING_CODE_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_SIGNING_CODE_DB_GATE === "required") {
  throw new Error("CONTRACT_SIGNING_CODE_TEST_DATABASE_URL is required by the contract signing code database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_SIGNING_CODE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `sign_code_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "signing-code-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.ESIGN_SECRET = "signing-code-test-secret-at-least-32-chars" // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

/** The browser session the CRM routes see. */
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

/** The number the signing messages go from on this host; `null` — the host has none. */
const sender = vi.hoisted(() => ({
  current: {
    id: "cfg-leaddrive",
    organizationId: "org-leaddrive",
    accessToken: "meta-token-fixture",
    phoneNumberId: "100200300",
    businessAccountId: "400500600",
    verifyToken: null,
    appSecret: null,
    displayName: "LeadDrive",
  } as null | Record<string, unknown>,
}))
vi.mock("@/lib/mtm/whatsapp-login-code", async (original) => ({
  ...(await original<typeof import("@/lib/mtm/whatsapp-login-code")>()),
  loginCodeSender: vi.fn(async () => sender.current),
}))

/** Every e-mail the mailer was handed, and whether its attachment was a real file at that moment. */
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; html: string; attached: boolean[] }> }))
vi.mock("@/lib/email", async () => {
  const fs = await import("node:fs")
  return {
    sendEmail: vi.fn(async (input: { to: string; subject: string; html: string; attachments?: Array<{ path: string }> }) => {
      mail.sent.push({ to: input.to, subject: input.subject, html: input.html, attached: (input.attachments ?? []).map((a) => fs.existsSync(a.path)) })
    }),
  }
})
const bell = vi.hoisted(() => ({ sent: [] as Array<Record<string, unknown>> }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async (input: Record<string, unknown>) => void bell.sent.push(input)) }))
vi.mock("@/lib/integrations/contract-alerts", () => ({ sendContractAlert: vi.fn(async () => undefined) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["contracts", "contract_versions", "esign_envelopes", "esign_signers", "esign_audit_events", "contract_renewal_alerts"]

const ORG = "org-sign"
const OTHER = "org-sign-other"
const ADMIN = "user-sign-admin"
const MANAGER = "user-sign-manager"
const LEFT = "user-sign-left" // wrote a contract and no longer works here
const OTHER_ADMIN = "user-sign-other-admin"
const CONTRACT = "ctr-sign-1" // counterparty with a number, our signer with an address
const CONTRACT_2 = "ctr-sign-2" // reminders, a corrected number, a spent and an expired code
const CONTRACT_3 = "ctr-sign-3" // a host that cannot send a code; a declined envelope
const CONTRACT_4 = "ctr-sign-4" // sent twice; two signers finishing together
const CONTRACT_5 = "ctr-sign-5" // its author has left
const CONTRACT_6 = "ctr-sign-6" // no author was ever recorded
const CONTRACT_7 = "ctr-sign-7" // signed and sent again in the same moment
const BODY = "XİDMƏT MÜQAVİLƏSİ\n\n1. İcraçı Sifarişçiyə avadanlığa xidmət göstərir.\n2. Qiymət: 48 000,00 AZN."
const SIGNATURE = { method: "typed", payload: { typedName: "Elçin Məmmədov", font: "dancing-script" } }

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "sign-code-schema-")), "schema.prisma")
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

/** The statements of a migration, comments dropped. `db push` builds the tables; these are what it leaves out. */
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
const isCheck = (statement: string) => /ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(statement) && /"esign_(signers|envelopes|audit_events)"/.test(statement)

;(scratch ? describe : describe.skip)("«Подпись с кодом в WhatsApp» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let envelopes!: typeof import("@/app/api/v1/contracts/[id]/esign/route")
  let sendRoute!: typeof import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/send/route")
  let signerRoute!: typeof import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/signers/[signerId]/route")
  let signRoute!: typeof import("@/app/api/v1/sign/[token]/route")
  let declineRoute!: typeof import("@/app/api/v1/sign/[token]/decline/route")
  let codeRoute!: typeof import("@/app/api/v1/sign/[token]/code/route")
  let copyRoute!: typeof import("@/app/api/v1/sign/copy/[token]/route")
  let delivery!: typeof import("@/lib/esign/invitation-delivery")
  let whatsapp!: typeof import("@/lib/esign/whatsapp-delivery")
  let copies!: typeof import("@/lib/esign/signed-copy")
  let tokens!: typeof import("@/lib/esign/token-issuer")
  let guards!: typeof import("@/lib/clm/envelope-guards")
  let createdDb = false
  let createdRole = false

  /** What Meta was asked to do, in order; `refuse` makes it answer an error for a template. */
  const meta: Array<{ url: string; template: string | null; to: string | null; body: Record<string, unknown> | null }> = []
  const refuse = new Map<string, number>()

  const as = (userId: string, orgId = ORG) => {
    browser.current = { orgId, userId, role: "admin", email: `${userId}@example.test`, name: "Admin Adminov", principalType: "session" }
  }
  // The exported prisma is untyped (CLAUDE.md, «Память тайпчека»), so are the rows it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const json = (url: string, method: string, body?: unknown) =>
    new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "Content-Type": "application/json", "user-agent": "vitest", "x-forwarded-for": "185.81.80.12" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const signer = (id: string) => bypass(() => prisma.esignSigner.findUniqueOrThrow({ where: { id } }))
  const events = (signerId: string) =>
    bypass(() => prisma.esignAuditEvent.findMany({ where: { signerId }, orderBy: { createdAt: "asc" }, select: { eventType: true, metadata: true, actorType: true } }))
  const tokenOf = (link: string) => link.split("/sign/")[1]
  const codeSentTo = (to: string) => {
    const call = [...meta].reverse().find((m) => m.template === "leaddrive_login_code" && m.to === to)
    const template = call?.body?.template as { components: Array<{ parameters: Array<{ text: string }> }> } | undefined
    return template?.components[0].parameters[0].text ?? null
  }

  /** Creates and sends an envelope through the two real routes, as the card does. */
  async function sendForSignature(contractId: string, signers: Array<Record<string, unknown>>) {
    as(ADMIN)
    const created = await envelopes.POST(json(`/api/v1/contracts/${contractId}/esign`, "POST", { signers }), { params: Promise.resolve({ id: contractId }) })
    const createdBody = await created.json()
    if (created.status !== 201) return { status: created.status, body: createdBody, links: [] as Array<{ signerId: string; signingLink: string }> }
    const envelopeId = createdBody.data.envelope.id as string
    const sent = await sendRoute.POST(json(`/api/v1/contracts/${contractId}/esign/${envelopeId}/send`, "POST", {}), {
      params: Promise.resolve({ id: contractId, envelopeId }),
    })
    const body = await sent.json()
    return { status: sent.status, body, envelopeId, links: (body.data?.signingLinks ?? []) as Array<{ signerId: string; signingLink: string }> }
  }
  const sign = async (token: string, body: Record<string, unknown>) => {
    const res = await signRoute.POST(json(`/api/v1/sign/${token}`, "POST", body), { params: Promise.resolve({ token }) })
    return { status: res.status, body: await res.json() }
  }
  const open = async (token: string) => {
    const res = await signRoute.GET(json(`/api/v1/sign/${token}`, "GET"), { params: Promise.resolve({ token }) })
    return { status: res.status, body: await res.json() }
  }
  const decline = async (token: string, reason = "Şərtlər uyğun deyil") => {
    const res = await declineRoute.POST(json(`/api/v1/sign/${token}/decline`, "POST", { reason }), { params: Promise.resolve({ token }) })
    return { status: res.status, body: await res.json() }
  }
  /** Who was rung about this contract since `from`, sorted. */
  const rung = (contractId: string, from = 0) =>
    bell.sent.slice(from).filter((n) => n.entityId === contractId).map((n) => String(n.userId)).sort()
  const envelopeRow = (id: string) =>
    bypass(() => prisma.esignEnvelope.findUniqueOrThrow({ where: { id }, select: { status: true, voidReason: true, voidedBy: true } }))
  const askCode = async (token: string) => {
    const res = await codeRoute.POST(json(`/api/v1/sign/${token}/code`, "POST"), { params: Promise.resolve({ token }) })
    return { status: res.status, body: await res.json() }
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'signing-code-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The CHECKs the e-sign tables were created with — `db push` knows none of them.
    sql(scratch!.adminDb, statements("20260517300000_esign").filter(isCheck).join(";\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const address = String(url)
        if (address.endsWith("/media")) {
          meta.push({ url: address, template: null, to: null, body: null })
          return new Response(JSON.stringify({ id: `media-${meta.length}` }), { status: 200 })
        }
        const body = JSON.parse(String(init?.body)) as { to: string; template: { name: string } }
        meta.push({ url: address, template: body.template.name, to: body.to, body: body as unknown as Record<string, unknown> })
        const error = refuse.get(body.template.name)
        if (error) return new Response(JSON.stringify({ error: { code: error } }), { status: 400 })
        return new Response(JSON.stringify({ messages: [{ id: `wamid.${meta.length}` }] }), { status: 200 })
      }),
    )

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    envelopes = await import("@/app/api/v1/contracts/[id]/esign/route")
    sendRoute = await import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/send/route")
    signerRoute = await import("@/app/api/v1/contracts/[id]/esign/[envelopeId]/signers/[signerId]/route")
    signRoute = await import("@/app/api/v1/sign/[token]/route")
    declineRoute = await import("@/app/api/v1/sign/[token]/decline/route")
    codeRoute = await import("@/app/api/v1/sign/[token]/code/route")
    copyRoute = await import("@/app/api/v1/sign/copy/[token]/route")
    delivery = await import("@/lib/esign/invitation-delivery")
    whatsapp = await import("@/lib/esign/whatsapp-delivery")
    copies = await import("@/lib/esign/signed-copy")
    tokens = await import("@/lib/esign/token-issuer")
    guards = await import("@/lib/clm/envelope-guards")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Bakı Servis MMC", slug: ORG, modules: { crm: true, contracts: true }, settings: { language: "az" } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Başqa MMC", slug: OTHER, modules: { crm: true, contracts: true } } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@sign.test", name: "Admin Adminov", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: OTHER_ADMIN, organizationId: OTHER, email: "admin@other.test", name: "Other Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@sign.test", name: "Menecer Menecerov", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: LEFT, organizationId: ORG, email: "left@sign.test", name: "Getmiş İşçi", passwordHash: "x", role: "manager", isActive: false } })
      for (const [id, number, author] of [
        [CONTRACT, "2026-014", ADMIN], [CONTRACT_2, "2026-015", ADMIN], [CONTRACT_3, "2026-016", ADMIN],
        [CONTRACT_4, "2026-017", ADMIN], [CONTRACT_5, "2026-018", LEFT], [CONTRACT_6, "2026-019", null], [CONTRACT_7, "2026-020", ADMIN],
      ] as const) {
        await prisma.contract.create({
          data: { id, organizationId: ORG, contractNumber: number, title: "Xidmət müqaviləsi", status: "approved", renderedBody: BODY, createdBy: author },
        })
      }
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  // ── the migration itself ────────────────────────────────────────────────────────────────────

  it("before the migration the audit trail refused «envelope_declined», the event a signer's decline writes", async () => {
    const insert = (id: string) =>
      bypass(() => prisma.$executeRawUnsafe(
        `INSERT INTO "esign_audit_events" ("id","organizationId","envelopeId","eventType","actorType","metadata","createdAt")
         SELECT '${id}', '${ORG}', e.id, 'envelope_declined', 'system', '{}', now() FROM "esign_envelopes" e WHERE e.id = 'env-probe'`,
      ))
    await bypass(() => prisma.esignEnvelope.create({ data: { id: "env-probe", organizationId: ORG, contractId: CONTRACT_3, subject: "probe", status: "created" } }))
    await expect(insert("evt-probe-1")).rejects.toThrow(/esign_audit_events_event_type_check/)

    // The migration: every constraint statement of it, in its own order (the columns come from `db push`).
    const migration = statements("20270107090000_esign_signer_phone_code").filter((s) => /\b(ADD|DROP) CONSTRAINT\b/.test(s))
    expect(migration).toHaveLength(7)
    sql(scratch!.adminDb, migration.join(";\n"))

    expect(await insert("evt-probe-2")).toBe(1)
    await bypass(() => prisma.esignEnvelope.delete({ where: { id: "env-probe" } }))
  })

  it("the database holds the rule: a signer reached by nothing is not stored, a code is not required of one without a number", async () => {
    const envelope = await bypass(() => prisma.esignEnvelope.create({ data: { id: "env-rules", organizationId: ORG, contractId: CONTRACT_3, subject: "rules", status: "created" } }))
    const create = (data: Record<string, unknown>) =>
      bypass(() => prisma.esignSigner.create({ data: { organizationId: ORG, envelopeId: envelope.id, fullName: "X", order: 1, role: "signer", status: "pending", ...data } }))
    await expect(create({ id: "sg-none" })).rejects.toThrow(/esign_signers_contact_check/)
    await expect(create({ id: "sg-code", email: "x@example.test", codeRequired: true })).rejects.toThrow(/esign_signers_code_phone_check/)
    await bypass(() => prisma.esignEnvelope.delete({ where: { id: envelope.id } }))
  })

  // ── sending ──────────────────────────────────────────────────────────────────────────────────

  let counterparty = { id: "", token: "" }
  let counterpartyLink = "" // the signing link itself, kept after it has signed
  let ours = { id: "", token: "" }
  let envelopeId = ""

  it("a number that cannot be read stops the envelope: nothing is created", async () => {
    const res = await sendForSignature(CONTRACT, [{ fullName: "Elçin Məmmədov", phone: "05O 555", email: null }])
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: "SIGNER_CONTACT", problem: "bad_phone", index: 0 })
    const nobody = await sendForSignature(CONTRACT, [{ fullName: "Elçin Məmmədov" }])
    expect(nobody.body).toMatchObject({ code: "SIGNER_CONTACT", problem: "no_contact" })
    expect(await bypass(() => prisma.esignEnvelope.count({ where: { contractId: CONTRACT } }))).toBe(0)
    expect(meta).toHaveLength(0)
  })

  it("a signer with a number gets the link in WhatsApp and must confirm by code; one with an address gets the e-mail and need not", async () => {
    const res = await sendForSignature(CONTRACT, [
      { fullName: "Elçin Məmmədov", phone: "050 555 01 47", email: null, role: "signer", order: 1 },
      { fullName: "Aysel Quliyeva", phone: null, email: "aysel@bakiservis.test", role: "signer", order: 2 },
    ])
    expect(res.status).toBe(200)
    envelopeId = res.envelopeId!
    counterparty = { id: res.links[0].signerId, token: tokenOf(res.links[0].signingLink) }
    ours = { id: res.links[1].signerId, token: tokenOf(res.links[1].signingLink) }

    // What Meta was asked: the invitation template, to the number as written by a person, made international.
    expect(meta.map((m) => [m.template, m.to])).toEqual([["contract_sign_request", "994505550147"]])
    const template = meta[0].body!.template as { language: { code: string }; components: Array<{ type: string; parameters: Array<{ text: string }> }> }
    expect(template.language.code).toBe("az")
    expect(template.components[0].parameters.map((p) => p.text).slice(0, 2)).toEqual(["Bakı Servis MMC", "Xidmət müqaviləsi № 2026-014"])
    expect(template.components[0].parameters[2].text).toMatch(/^\d{2}\.\d{2}\.\d{4}$/)
    // the button's address ends with this signer's own token
    expect(template.components[1]).toMatchObject({ type: "button", parameters: [{ text: counterparty.token }] })
    expect(meta[0].url).toBe("https://graph.facebook.com/v21.0/100200300/messages")

    expect(await signer(counterparty.id)).toMatchObject({
      phone: "+994505550147", email: null, codeRequired: true, whatsappStatus: "sent", whatsappMessageId: "wamid.1", whatsappError: null, emailSentAt: null,
    })
    expect(await signer(ours.id)).toMatchObject({ phone: null, email: "aysel@bakiservis.test", codeRequired: false, whatsappStatus: null })
    expect((await signer(ours.id)).emailSentAt).toBeInstanceOf(Date)
    expect(mail.sent.map((m) => m.to)).toEqual(["aysel@bakiservis.test"])
    expect(mail.sent[0].html).toContain(`https://app.example.test/sign/${ours.token}`)

    // The card is told who was sent what — and never a hash.
    const first = res.body.data.signers[0]
    expect(first).toMatchObject({ phone: "+994505550147", codeRequired: true, whatsapp: { status: "sent", error: null }, code: null })
    expect(JSON.stringify(res.body)).not.toMatch(/tokenHash|codeHash/)
  })

  it("the signing page is told a code is needed and where it will go — masked", async () => {
    const res = await signRoute.GET(json(`/api/v1/sign/${counterparty.token}`, "GET"), { params: Promise.resolve({ token: counterparty.token }) })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.code).toEqual({ required: true, phoneMasked: "+994 50 ••• •• 47" })
    expect(JSON.stringify(body)).not.toContain("5550147")
    const plain = await signRoute.GET(json(`/api/v1/sign/${ours.token}`, "GET"), { params: Promise.resolve({ token: ours.token }) })
    expect((await plain.json()).data.code).toEqual({ required: false, phoneMasked: null })
  })

  // ── the code ─────────────────────────────────────────────────────────────────────────────────

  it("without the code nothing is signed — not by the route, and not by the database", async () => {
    const res = await sign(counterparty.token, SIGNATURE)
    expect(res.status).toBe(428)
    expect(res.body.code).toBe("CODE_REQUIRED")
    expect((await signer(counterparty.id)).status).toBe("viewed")

    // A code path that forgot the code would still be stopped here.
    await expect(
      bypass(() => prisma.esignSigner.update({
        where: { id: counterparty.id },
        data: { status: "signed", signedAt: new Date(), signatureMethod: "typed", signaturePayload: SIGNATURE.payload },
      })),
    ).rejects.toThrow(/esign_signers_code_before_signed_check/)
    expect((await signer(counterparty.id)).status).toBe("viewed")
  })

  it("the code goes to the number the sender named, once a minute, and only its hash is kept", async () => {
    const before = meta.length
    const res = await askCode(counterparty.token)
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ phoneMasked: "+994 50 ••• •• 47", expiresInSeconds: 600, resendAfterSeconds: 60 })
    expect(meta.slice(before).map((m) => [m.template, m.to])).toEqual([["leaddrive_login_code", "994505550147"]])
    const code = codeSentTo("994505550147")!
    expect(code).toMatch(/^\d{6}$/)

    const row = await signer(counterparty.id)
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(row.codeHash).not.toContain(code)
    expect(row.codeExpiresAt.getTime() - row.codeSentAt.getTime()).toBe(600_000)
    expect(row).toMatchObject({ codeAttempts: 0, codeSendCount: 1 })
    // nowhere in the trail
    expect(JSON.stringify(await events(counterparty.id))).not.toContain(code)
    expect((await events(counterparty.id)).at(-1)).toMatchObject({ eventType: "signer_code_sent", metadata: { channel: "whatsapp", phone: "+994 50 ••• •• 47" } })

    // a second tap does not send a second message
    const again = await askCode(counterparty.token)
    expect(again.status).toBe(429)
    expect(again.body.code).toBe("CODE_TOO_SOON")
    expect(meta.length).toBe(before + 1)
    expect((await signer(counterparty.id)).codeHash).toBe(row.codeHash)
  })

  it("a signer who needs no code cannot ask for one", async () => {
    const res = await askCode(ours.token)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe("CODE_NOT_REQUIRED")
  })

  it("a wrong code costs a try and signs nothing", async () => {
    const right = codeSentTo("994505550147")!
    const wrong = right === "000000" ? "111111" : "000000"
    const res = await sign(counterparty.token, { ...SIGNATURE, code: wrong })
    expect(res.status).toBe(422)
    expect(res.body).toMatchObject({ code: "CODE_WRONG", attemptsLeft: 4 })
    expect(await signer(counterparty.id)).toMatchObject({ status: "viewed", codeAttempts: 1, codeVerifiedAt: null, signedAt: null })
    expect((await events(counterparty.id)).at(-1)).toMatchObject({ eventType: "signer_code_failed", metadata: { attemptsLeft: 4 } })
  })

  it("the right code signs: confirmed, by which number, and the code is spent", async () => {
    const res = await sign(counterparty.token, { ...SIGNATURE, code: codeSentTo("994505550147") })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ envelopeCompleted: false, finalCopy: { whatsapp: true, email: false } })
    expect(typeof res.body.data.copyToken).toBe("string")
    const row = await signer(counterparty.id)
    expect(row).toMatchObject({ status: "signed", codeChannel: "whatsapp", codePhone: "+994505550147", codeHash: null, codeExpiresAt: null, signedIpAddress: "185.81.80.12" })
    // the row keeps a mark of the link that signed — not a hash a signing link could match
    expect(row.tokenHash).toBe(`signed:${counterparty.token.split(".")[1]}`)
    expect(row.codeVerifiedAt).toEqual(row.signedAt)
    const trail = await events(counterparty.id)
    expect(trail.slice(-2).map((e: { eventType: string }) => e.eventType)).toEqual(["signer_code_verified", "signer_signed"])
    expect(trail.at(-1).metadata).toMatchObject({ confirmedBy: "whatsapp_code" })
    counterpartyLink = counterparty.token
    counterparty.token = res.body.data.copyToken // the signing token no longer signs; this one only reads
  })

  it("the link that signed only reads: how things stand and the signer's copy — it signs, declines and asks for a code no more", async () => {
    const before = await signer(counterparty.id)
    const page = await open(counterpartyLink)
    expect(page.status).toBe(200)
    expect(page.body.data.signer).toMatchObject({ status: "signed" })
    // the right to the signer's own copy, issued as the POST issued it
    const copy = await copyRoute.GET(json(`/api/v1/sign/copy/${page.body.data.copyToken}`, "GET"), { params: Promise.resolve({ token: page.body.data.copyToken }) })
    expect(copy.status).toBe(200)
    expect(copy.headers.get("content-type")).toBe("application/pdf")
    // a signer who has not signed is handed none
    const waiting = await open(ours.token)
    expect(waiting.status).toBe(200)
    expect(waiting.body.data.copyToken).toBeUndefined()

    const again = await sign(counterpartyLink, { ...SIGNATURE, code: "123456" })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe("ALREADY_SIGNED")
    const refused = await decline(counterpartyLink)
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe("ALREADY_SIGNED")
    const code = await askCode(counterpartyLink)
    expect(code.status).toBe(409)
    expect(code.body.code).toBe("ALREADY_SIGNED")
    // nothing moved: the same signature, the same moment, the same mark
    expect(await signer(counterparty.id)).toEqual(before)
  })

  it("a link that is not ours, and one past its day, are told apart", async () => {
    const bogus = await open(`${ours.token.split(".")[0]}.${"A".repeat(43)}`)
    expect(bogus.status).toBe(401)
    expect(bogus.body.code).toBe("LINK_INVALID")
    const stale = tokens.issueToken({ claims: { eid: envelopeId, sid: ours.id, exp: Math.floor(Date.now() / 1000) - 60 }, secret: process.env.ESIGN_SECRET! })
    const expired = await open(stale.token)
    expect(expired.status).toBe(410)
    expect(expired.body.code).toBe("LINK_EXPIRED")
    expect((await sign(stale.token, SIGNATURE)).body.code).toBe("LINK_EXPIRED")
    expect((await decline(stale.token)).body.code).toBe("LINK_EXPIRED")
  })

  // ── the signer's copy ────────────────────────────────────────────────────────────────────────

  it("whoever signed downloads their copy at once; a signing link, or a signer who has not signed, opens nothing", async () => {
    const copy = (token: string) => copyRoute.GET(json(`/api/v1/sign/copy/${token}?tz=Asia/Baku&lang=az`, "GET"), { params: Promise.resolve({ token }) })
    const mine = await copy(counterparty.token)
    expect(mine.status).toBe(200)
    expect(mine.headers.get("content-type")).toBe("application/pdf")
    expect(mine.headers.get("content-disposition")).toContain('filename="2026-014.pdf"') // not «-signed»: one signature is still missing
    expect(Buffer.from(await mine.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF")

    // the other signer's signing link is not a copy link…
    expect((await copy(ours.token)).status).toBe(401)
    // …and a copy token made for a signer who has not signed finds nothing
    const early = issueCopyToken(process.env.ESIGN_SECRET!, { eid: envelopeId, sid: ours.id })
    expect((await copy(early)).status).toBe(404)
    // while the copy token does not sign
    expect((await sign(counterparty.token, SIGNATURE)).status).toBe(401)
  })

  it("the second signer signs by the link alone, the contract takes effect, and everybody gets the final PDF", async () => {
    const before = meta.length
    const mailed = mail.sent.length
    const res = await sign(ours.token, { method: "typed", payload: { typedName: "Aysel Quliyeva", font: "dancing-script" } })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ envelopeCompleted: true, finalCopy: { whatsapp: false, email: true } })
    expect(await signer(ours.id)).toMatchObject({ status: "signed", codeVerifiedAt: null, codeRequired: false })
    expect(await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: CONTRACT }, select: { status: true } }))).toEqual({ status: "active" })

    // The copies go after the response; wait for both to have gone.
    await vi.waitFor(() => {
      expect(meta.slice(before).map((m) => m.template)).toEqual([null, "contract_signed_copy"])
      expect(mail.sent.length).toBe(mailed + 1)
    }, { timeout: 30_000, interval: 100 })
    // WhatsApp: the PDF uploaded to Meta, then the template with that file to the signer who has a number.
    const [upload, message] = meta.slice(before)
    expect(upload.url).toBe("https://graph.facebook.com/v21.0/100200300/media")
    expect(message.to).toBe("994505550147")
    const template = message.body!.template as { components: Array<{ type: string; parameters: Array<Record<string, unknown>> }> }
    expect(template.components[0]).toMatchObject({ type: "header", parameters: [{ type: "document", document: { filename: "2026-014-signed.pdf" } }] })
    // e-mail: to the signer who has an address, with the file really there when the mailer was handed it
    expect(mail.sent.at(-1)).toMatchObject({ to: "aysel@bakiservis.test", attached: [true] })
    expect(mail.sent.at(-1)!.subject).toContain("Xidmət müqaviləsi № 2026-014")
    await vi.waitFor(async () => {
      const sent = await bypass(() => prisma.esignAuditEvent.count({ where: { envelopeId, eventType: "signer_copy_sent" } }))
      expect(sent).toBe(2)
    }, { timeout: 15_000, interval: 100 })
  })

  it("once everybody signed, each signer's link says so and hands over the final copy; the author is told", async () => {
    for (const link of [counterpartyLink, ours.token]) {
      const page = await open(link)
      expect(page.status).toBe(410)
      expect(page.body.code).toBe("ENVELOPE_COMPLETED")
      const copy = await copyRoute.GET(json(`/api/v1/sign/copy/${page.body.copyToken}`, "GET"), { params: Promise.resolve({ token: page.body.copyToken }) })
      expect(copy.headers.get("content-disposition")).toContain('filename="2026-014-signed.pdf"')
      // nothing of the document in the refusal
      expect(JSON.stringify(page.body)).not.toContain("XİDMƏT")
      const late = await sign(link, SIGNATURE)
      expect(late.status).toBe(410)
      expect(late.body.code).toBe("ENVELOPE_COMPLETED")
    }
    // the contract has an author who works here: the author, and nobody else
    await vi.waitFor(() => expect(rung(CONTRACT)).toEqual([ADMIN]), { timeout: 15_000, interval: 100 })
  })

  it("the card's sheet says who confirmed by code and who signed by the link alone", async () => {
    as(ADMIN)
    const res = await envelopes.GET(json(`/api/v1/contracts/${CONTRACT}/esign`, "GET"), { params: Promise.resolve({ id: CONTRACT }) })
    const [envelope] = (await res.json()).data
    expect(envelope.status).toBe("completed")
    expect(envelope.signers[0].code).toMatchObject({ channel: "whatsapp", phoneMasked: "+994 50 ••• •• 47" })
    expect(envelope.signers[1].code).toBeNull()
    // the final copy now prints «-signed», for the signer too
    const final = await copyRoute.GET(json(`/api/v1/sign/copy/${counterparty.token}`, "GET"), { params: Promise.resolve({ token: counterparty.token }) })
    expect(final.headers.get("content-disposition")).toContain('filename="2026-014-signed.pdf"')
  })

  // ── delivery reports ─────────────────────────────────────────────────────────────────────────

  it("what WhatsApp later reports lands on the signer the invitation went to — forward only", async () => {
    const record = (id: string, status: "sent" | "delivered" | "read" | "failed", error?: number) =>
      bypass(() => delivery.recordSigningMessageStatus(prisma, id, status, error))
    expect(await record("wamid.1", "delivered")).toBe(1)
    expect(await signer(counterparty.id)).toMatchObject({ whatsappStatus: "delivered" })
    expect(await record("wamid.1", "read")).toBe(1)
    expect(await record("wamid.1", "delivered")).toBe(0) // a late «delivered» does not undo «read»
    expect(await record("wamid.unknown", "failed", 131026)).toBe(0)
    expect(await signer(counterparty.id)).toMatchObject({ whatsappStatus: "read", whatsappError: null })
  })

  // ── reminders and a corrected number ─────────────────────────────────────────────────────────

  let second = { envelopeId: "", id: "", token: "" }

  it("«Напомнить» sends the link again and the old one dies; not again within three hours; never across organizations", async () => {
    const res = await sendForSignature(CONTRACT_2, [{ fullName: "Elçin Məmmədov", phone: "+994 50 555 01 47", email: "elchin@xezer.test" }])
    second = { envelopeId: res.envelopeId!, id: res.links[0].signerId, token: tokenOf(res.links[0].signingLink) }
    const url = `/api/v1/contracts/${CONTRACT_2}/esign/${second.envelopeId}/signers/${second.id}`
    const ctx = () => ({ params: Promise.resolve({ id: CONTRACT_2, envelopeId: second.envelopeId, signerId: second.id }) })

    // another organization's administrator finds no such signer, and nothing is sent
    const before = meta.length
    as(OTHER_ADMIN, OTHER)
    expect((await signerRoute.POST(json(url, "POST"), ctx())).status).toBe(404)
    expect(meta.length).toBe(before)

    as(ADMIN)
    const reminded = await signerRoute.POST(json(url, "POST"), ctx())
    const body = await reminded.json()
    expect(reminded.status).toBe(200)
    expect(body.data.delivery).toMatchObject({ whatsapp: "sent", email: "sent" })
    expect(meta.slice(before).map((m) => [m.template, m.to])).toEqual([["contract_sign_request", "994505550147"]])
    expect(mail.sent.at(-1)!.subject).toMatch(/^Xatırlatma:/)
    const fresh = tokenOf(body.data.signingLink)
    expect(fresh).not.toBe(second.token)
    const first = await open(second.token) // the link that went first no longer works
    expect(first.status).toBe(401)
    expect(first.body.code).toBe("LINK_INVALID")
    expect((await open(fresh)).status).toBe(200)
    second.token = fresh
    expect((await events(second.id)).some((e: { eventType: string; actorType: string }) => e.eventType === "signer_reminded" && e.actorType === "user")).toBe(true)

    const again = await signerRoute.POST(json(url, "POST"), ctx())
    expect(again.status).toBe(429)
    expect((await again.json()).code).toBe("REMINDED_RECENTLY")
    expect(meta.length).toBe(before + 1)
  })

  it("five wrong codes spend the code: the right one no longer signs", async () => {
    expect((await askCode(second.token)).status).toBe(200)
    const right = codeSentTo("994505550147")!
    const wrong = right === "000000" ? "111111" : "000000"
    const tries: Array<number | undefined> = []
    for (let i = 0; i < 5; i++) tries.push((await sign(second.token, { ...SIGNATURE, code: wrong })).body.attemptsLeft)
    expect(tries).toEqual([4, 3, 2, 1, 0])
    const res = await sign(second.token, { ...SIGNATURE, code: right })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe("CODE_LOCKED")
    expect(await signer(second.id)).toMatchObject({ status: "viewed", codeAttempts: 5, signedAt: null })
  })

  it("a code older than ten minutes does not sign", async () => {
    // a fresh code, as if the minute had passed…
    await bypass(() => prisma.esignSigner.update({ where: { id: second.id }, data: { codeSentAt: new Date(Date.now() - 61_000) } }))
    expect((await askCode(second.token)).status).toBe(200)
    const code = codeSentTo("994505550147")!
    // …and then left lying for eleven
    await bypass(() => prisma.esignSigner.update({ where: { id: second.id }, data: { codeExpiresAt: new Date(Date.now() - 60_000) } }))
    const res = await sign(second.token, { ...SIGNATURE, code })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe("CODE_EXPIRED")
    expect((await signer(second.id)).status).toBe("viewed")
  })

  // Owner 2026-12-07: five codes an hour without an end let whoever holds the link guess on for weeks.
  it("ten codes in all, then the page asks for a fresh link — and the sender's «Напомнить» starts the count again", async () => {
    const quietHour = { codeSentAt: new Date(Date.now() - 61_000), codeWindowStartedAt: null, codeSendCount: 0 }
    await bypass(() => prisma.esignSigner.update({ where: { id: second.id }, data: { ...quietHour, codeSendTotal: 9 } }))
    expect((await askCode(second.token)).status).toBe(200)
    expect(await signer(second.id)).toMatchObject({ codeSendTotal: 10 })
    await bypass(() => prisma.esignSigner.update({ where: { id: second.id }, data: quietHour }))
    const sentBefore = meta.length
    const spent = await askCode(second.token)
    expect(spent.status).toBe(429)
    expect(spent.body.code).toBe("CODE_LIMIT_REACHED")
    expect(meta.length).toBe(sentBefore) // no eleventh message to anybody's phone

    // «Напомнить» (allowed again after three hours): a fresh link, and codes again
    await bypass(() => prisma.esignSigner.update({ where: { id: second.id }, data: { manualRemindedAt: new Date(Date.now() - 4 * 3_600_000) } }))
    as(ADMIN)
    const url = `/api/v1/contracts/${CONTRACT_2}/esign/${second.envelopeId}/signers/${second.id}`
    const reminded = await signerRoute.POST(json(url, "POST"), { params: Promise.resolve({ id: CONTRACT_2, envelopeId: second.envelopeId, signerId: second.id }) })
    expect(reminded.status).toBe(200)
    second.token = tokenOf((await reminded.json()).data.signingLink)
    expect(await signer(second.id)).toMatchObject({ codeSendTotal: 0 })
    await bypass(() => prisma.esignSigner.update({ where: { id: second.id }, data: quietHour }))
    expect((await askCode(second.token)).status).toBe(200)
  })

  it("a corrected number takes the code with it; a signer left with no number signs by the link alone", async () => {
    const url = `/api/v1/contracts/${CONTRACT_2}/esign/${second.envelopeId}/signers/${second.id}`
    const ctx = () => ({ params: Promise.resolve({ id: CONTRACT_2, envelopeId: second.envelopeId, signerId: second.id }) })
    as(ADMIN)
    const nothing = await signerRoute.PATCH(json(url, "PATCH", { phone: null, email: null }), ctx())
    expect(nothing.status).toBe(400)
    expect((await nothing.json()).code).toBe("SIGNER_CONTACT")

    const before = meta.length
    const moved = await signerRoute.PATCH(json(url, "PATCH", { phone: "055 555 02 19", email: "elchin@xezer.test" }), ctx())
    const movedBody = await moved.json()
    expect(moved.status).toBe(200)
    expect(meta.slice(before).map((m) => [m.template, m.to])).toEqual([["contract_sign_request", "994555550219"]])
    expect(await signer(second.id)).toMatchObject({ phone: "+994555550219", codeRequired: true, codeHash: null, codeAttempts: 0, whatsappStatus: "sent" })
    expect((await events(second.id)).at(-1)).toMatchObject({
      eventType: "signer_contact_changed",
      metadata: { phoneFrom: "+994 50 ••• •• 47", phoneTo: "+994 55 ••• •• 19", emailChanged: false, codeRequired: true },
    })
    // the code now goes to the new number
    const fresh = tokenOf(movedBody.data.signingLink)
    await bypass(() => prisma.esignSigner.update({ where: { id: second.id }, data: { codeSentAt: null } }))
    expect((await askCode(fresh)).body.data.phoneMasked).toBe("+994 55 ••• •• 19")
    expect(meta.at(-1)).toMatchObject({ template: "leaddrive_login_code", to: "994555550219" })

    // the sender takes the number away: their decision, and the signature is by the link alone
    const cleared = await signerRoute.PATCH(json(url, "PATCH", { phone: null, email: "elchin@xezer.test" }), ctx())
    const link = tokenOf((await cleared.json()).data.signingLink)
    expect(await signer(second.id)).toMatchObject({ phone: null, codeRequired: false, whatsappStatus: null })
    const mailed = mail.sent.length
    const res = await sign(link, SIGNATURE)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ envelopeCompleted: true, finalCopy: { whatsapp: false, email: true } })
    expect(await signer(second.id)).toMatchObject({ status: "signed", codeVerifiedAt: null })
    // let the final copy go before the next case reads the mailbox
    await vi.waitFor(() => expect(mail.sent.length).toBe(mailed + 1), { timeout: 30_000, interval: 100 })
  })

  // ── a host that cannot send, a template not yet approved, and a decline ──────────────────────

  it("where the code cannot be delivered the signer is told so, the code does not stay valid, and the sender hears of it", async () => {
    await bypass(() => prisma.esignEnvelope.updateMany({ where: { contractId: CONTRACT_3 }, data: { status: "voided", voidedAt: new Date(), voidedBy: ADMIN } }))
    const res = await sendForSignature(CONTRACT_3, [{ fullName: "Nigar Əliyeva", phone: "+994 70 555 03 31" }])
    const token = tokenOf(res.links[0].signingLink)
    refuse.set("leaddrive_login_code", 131026) // the number is not on WhatsApp
    const before = bell.sent.length
    const asked = await askCode(token)
    refuse.clear()
    expect(asked.status).toBe(502)
    expect(asked.body.code).toBe("CODE_NOT_SENT")
    expect(await signer(res.links[0].signerId)).toMatchObject({ codeHash: null, codeExpiresAt: null, status: "sent" })
    expect((await events(res.links[0].signerId)).at(-1)).toMatchObject({ eventType: "signer_code_failed", metadata: { stage: "delivery", reason: "meta_131026" } })
    // The page is answered first and the sender told after it, so the notice is waited for, not read at once.
    await vi.waitFor(() => expect(rung(CONTRACT_3, before)).toEqual([ADMIN]), { timeout: 15_000, interval: 100 })
    expect(bell.sent.at(-1)).toMatchObject({ organizationId: ORG, userId: ADMIN, entityType: "contract", entityId: CONTRACT_3 })
    expect(String(bell.sent.at(-1)!.title)).toContain("Nigar Əliyeva")

    // The signer declines instead: the envelope closes, with the event the old CHECK refused.
    const rang = bell.sent.length
    const declined = await decline(token)
    expect(declined.status).toBe(200)
    const envelope = await bypass(() => prisma.esignEnvelope.findUniqueOrThrow({ where: { id: res.envelopeId! }, select: { status: true } }))
    expect(envelope.status).toBe("declined")
    expect(await bypass(() => prisma.esignAuditEvent.count({ where: { envelopeId: res.envelopeId!, eventType: "envelope_declined" } }))).toBe(1)
    await vi.waitFor(() => expect(rung(CONTRACT_3, rang)).toEqual([ADMIN]), { timeout: 15_000, interval: 100 })

    // A declined envelope is over for the page too, and the link that declined says which way.
    const page = await open(token)
    expect(page.status).toBe(410)
    expect(page.body.code).toBe("ENVELOPE_DECLINED")
    expect(page.body.copyToken).toBeUndefined()
    const again = await decline(token)
    expect(again.status).toBe(409)
    expect(again.body.code).toBe("ALREADY_DECLINED")
    const signed = await sign(token, SIGNATURE)
    expect(signed.status).toBe(410)
    expect(signed.body.code).toBe("ENVELOPE_DECLINED")
    expect(await bypass(() => prisma.esignAuditEvent.count({ where: { envelopeId: res.envelopeId!, eventType: "envelope_declined" } }))).toBe(1)
  })

  it("while the invitation template is not approved the link still goes by e-mail, and the card says WhatsApp is not available", async () => {
    refuse.set("contract_sign_request", 132001)
    const before = meta.length
    const res = await sendForSignature(CONTRACT_3, [{ fullName: "Nigar Əliyeva", phone: "+994 70 555 03 31", email: "nigar@example.test" }])
    refuse.clear()
    whatsapp.resetSigningTemplateAvailability()
    // every language was tried once, and then no more
    expect(meta.slice(before).map((m) => m.template)).toEqual(["contract_sign_request", "contract_sign_request", "contract_sign_request", "contract_sign_request"])
    expect(await signer(res.links[0].signerId)).toMatchObject({ whatsappStatus: "unavailable", whatsappError: "template_missing", whatsappMessageId: null, codeRequired: true })
    expect(mail.sent.at(-1)).toMatchObject({ to: "nigar@example.test" })
    expect(res.body.data.delivery[0]).toMatchObject({ whatsapp: "unavailable", email: "sent" })
  })

  it("a host with no number to send from asks nobody for a code", async () => {
    await bypass(() => prisma.esignEnvelope.updateMany({ where: { contractId: CONTRACT_3, status: { in: ["sent", "in_progress"] } }, data: { status: "voided", voidedAt: new Date(), voidedBy: ADMIN } }))
    sender.current = null
    const before = meta.length
    const res = await sendForSignature(CONTRACT_3, [{ fullName: "Nigar Əliyeva", phone: "+994 70 555 03 31", email: "nigar@example.test" }])
    expect(await signer(res.links[0].signerId)).toMatchObject({ phone: "+994705550331", codeRequired: false, whatsappStatus: "unavailable", whatsappError: "no_sender" })
    expect(meta.length).toBe(before)
    // …so the contract is signed by the link, not left unsignable
    const mailed = mail.sent.length
    const signed = await sign(tokenOf(res.links[0].signingLink), SIGNATURE)
    expect(signed.status).toBe(200)
    // the final copy still goes by e-mail; WhatsApp is simply not tried
    await vi.waitFor(() => expect(mail.sent.length).toBe(mailed + 1), { timeout: 30_000, interval: 100 })
    expect(mail.sent.at(-1)).toMatchObject({ to: "nigar@example.test", attached: [true] })
    expect(meta.length).toBe(before)
  })

  // ── the contract's own envelopes: one invitation at a time, one signature per press ──────────

  let fourth = { envelopeId: "", a: "", b: "", aId: "", bId: "" }

  it("sending the contract again supersedes the first invitation: its link dies and says the document was withdrawn", async () => {
    const first = await sendForSignature(CONTRACT_4, [{ fullName: "Elçin Məmmədov", email: "elchin@xezer.test" }])
    expect(first.status).toBe(200)
    const firstLink = tokenOf(first.links[0].signingLink)
    expect((await open(firstLink)).status).toBe(200)

    const again = await sendForSignature(CONTRACT_4, [
      { fullName: "Elçin Məmmədov", email: "elchin@xezer.test", role: "signer", order: 1 },
      { fullName: "Aysel Quliyeva", email: "aysel@bakiservis.test", role: "signer", order: 2 },
    ])
    expect(again.status).toBe(200)
    fourth = { envelopeId: again.envelopeId!, a: tokenOf(again.links[0].signingLink), b: tokenOf(again.links[1].signingLink), aId: again.links[0].signerId, bId: again.links[1].signerId }

    expect(await envelopeRow(first.envelopeId!)).toEqual({ status: "voided", voidReason: "superseded", voidedBy: ADMIN })
    const trail = await bypass(() => prisma.esignAuditEvent.findMany({ where: { envelopeId: first.envelopeId!, eventType: "envelope_voided" }, select: { actorType: true, actorId: true, metadata: true } }))
    expect(trail).toEqual([{ actorType: "user", actorId: ADMIN, metadata: { reason: "superseded", keptEnvelopeId: fourth.envelopeId } }])
    // the first link: gone, and the page is told why — not «invalid link»
    const page = await open(firstLink)
    expect(page.status).toBe(410)
    expect(page.body.code).toBe("ENVELOPE_VOIDED")
    expect(JSON.stringify(page.body)).not.toContain("XİDMƏT")
    const signed = await sign(firstLink, SIGNATURE)
    expect(signed.status).toBe(410)
    expect(signed.body.code).toBe("ENVELOPE_VOIDED")
    expect((await signer(first.links[0].signerId)).status).not.toBe("signed")
    // the second invitation is the one that can be signed, in its order
    expect((await open(fourth.a)).status).toBe(200)
    expect(await envelopeRow(fourth.envelopeId)).toMatchObject({ status: "in_progress" })
    const early = await sign(fourth.b, SIGNATURE)
    expect(early.status).toBe(409)
    expect(early.body.code).toBe("NOT_YOUR_TURN")
  })

  it("a link pressed twice at once signs once; the signature that makes the contract active closes an envelope made and never sent", async () => {
    // somebody prepared one more envelope and never sent it: until now it stayed «created» for ever
    as(ADMIN)
    const spare = await envelopes.POST(json(`/api/v1/contracts/${CONTRACT_4}/esign`, "POST", { signers: [{ fullName: "Nigar Əliyeva", email: "nigar@example.test" }] }), { params: Promise.resolve({ id: CONTRACT_4 }) })
    const spareId = (await spare.json()).data.envelope.id as string
    // it holds nobody's text — only the envelope out for signature does
    expect(await bypass(() => guards.countInFlightEnvelopes(ORG, CONTRACT_4))).toBe(1)
    expect(await envelopeRow(spareId)).toMatchObject({ status: "created" })

    const signedEvents = (signerId: string) => bypass(() => prisma.esignAuditEvent.count({ where: { signerId, eventType: "signer_signed" } }))
    const firstPair = await Promise.all([sign(fourth.a, SIGNATURE), sign(fourth.a, SIGNATURE)])
    expect(firstPair.map((r) => r.status).sort()).toEqual([200, 409])
    expect(firstPair.find((r) => r.status === 409)!.body.code).toBe("ALREADY_SIGNED")
    expect(await signedEvents(fourth.aId)).toBe(1)
    expect(await envelopeRow(fourth.envelopeId)).toMatchObject({ status: "in_progress" })

    const mailed = mail.sent.length
    const other = { method: "typed", payload: { typedName: "Aysel Quliyeva", font: "dancing-script" } }
    const lastPair = await Promise.all([sign(fourth.b, other), sign(fourth.b, other)])
    const won = lastPair.filter((r) => r.status === 200)
    const lost = lastPair.filter((r) => r.status !== 200)
    expect(won).toHaveLength(1)
    expect(won[0].body.data.envelopeCompleted).toBe(true)
    // the other press: this signer has signed, or — a moment later — the envelope is complete
    expect([409, 410]).toContain(lost[0].status)
    expect(["ALREADY_SIGNED", "ENVELOPE_COMPLETED"]).toContain(lost[0].body.code)
    expect(await signedEvents(fourth.bId)).toBe(1)
    expect(await envelopeRow(fourth.envelopeId)).toMatchObject({ status: "completed" })
    expect(await bypass(() => prisma.esignAuditEvent.count({ where: { envelopeId: fourth.envelopeId, eventType: "envelope_completed" } }))).toBe(1)
    expect(await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: CONTRACT_4 }, select: { status: true } }))).toEqual({ status: "active" })

    // the envelope that was never sent is closed with it: the text is no longer held by it
    expect(await envelopeRow(spareId)).toEqual({ status: "voided", voidReason: "contract_signed", voidedBy: "system" })
    expect(await bypass(() => guards.countInFlightEnvelopes(ORG, CONTRACT_4))).toBe(0)
    await vi.waitFor(() => expect(mail.sent.length).toBe(mailed + 2), { timeout: 30_000, interval: 100 })
  })

  it("a signature and a second sending at the same moment: one of them wins whole — never a signed contract beside a live second invitation", async () => {
    const first = await sendForSignature(CONTRACT_7, [{ fullName: "Elçin Məmmədov", email: "elchin@xezer.test" }])
    const firstLink = tokenOf(first.links[0].signingLink)
    as(ADMIN)
    const created = await envelopes.POST(json(`/api/v1/contracts/${CONTRACT_7}/esign`, "POST", { signers: [{ fullName: "Elçin Məmmədov", email: "elchin@xezer.test" }] }), { params: Promise.resolve({ id: CONTRACT_7 }) })
    const secondId = (await created.json()).data.envelope.id as string
    const mailed = mail.sent.length

    const [signed, sent] = await Promise.all([
      sign(firstLink, SIGNATURE),
      sendRoute.POST(json(`/api/v1/contracts/${CONTRACT_7}/esign/${secondId}/send`, "POST", {}), { params: Promise.resolve({ id: CONTRACT_7, envelopeId: secondId }) }),
    ])
    const contract = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: CONTRACT_7 }, select: { status: true } }))
    const one = await envelopeRow(first.envelopeId!)
    const two = await envelopeRow(secondId)
    if (signed.status === 200) {
      // the signature landed first: the contract is in force and the second invitation never went out
      expect(sent.status).toBe(409)
      expect(contract.status).toBe("active")
      expect(one.status).toBe("completed")
      expect(two).toEqual({ status: "voided", voidReason: "contract_signed", voidedBy: "system" })
      await vi.waitFor(() => expect(mail.sent.length).toBe(mailed + 1), { timeout: 30_000, interval: 100 })
    } else {
      // the second sending landed first: the first invitation is withdrawn and nothing was signed
      expect(sent.status).toBe(200)
      expect([409, 410]).toContain(signed.status)
      expect(signed.body.code).toBe("ENVELOPE_VOIDED")
      expect(contract.status).toBe("approved")
      expect(one).toEqual({ status: "voided", voidReason: "superseded", voidedBy: ADMIN })
      expect(two.status).toBe("sent")
      expect((await signer(first.links[0].signerId)).status).not.toBe("signed")
    }
    expect(await bypass(() => guards.countInFlightEnvelopes(ORG, CONTRACT_7))).toBe(signed.status === 200 ? 0 : 1)
  })

  // ── who hears of it when the author is gone ──────────────────────────────────────────────────

  it("a contract whose author has left, or never had one: the signature and the refusal reach the administrators and managers", async () => {
    const rang = bell.sent.length
    const mailed = mail.sent.length
    const left = await sendForSignature(CONTRACT_5, [{ fullName: "Elçin Məmmədov", email: "elchin@xezer.test" }])
    expect((await sign(tokenOf(left.links[0].signingLink), SIGNATURE)).status).toBe(200)
    await vi.waitFor(() => expect(rung(CONTRACT_5, rang)).toEqual([ADMIN, MANAGER].sort()), { timeout: 15_000, interval: 100 })
    await vi.waitFor(() => expect(mail.sent.length).toBe(mailed + 2), { timeout: 30_000, interval: 100 }) // the invitation and the final copy

    const nobody = await sendForSignature(CONTRACT_6, [{ fullName: "Elçin Məmmədov", email: "elchin@xezer.test" }])
    expect((await decline(tokenOf(nobody.links[0].signingLink))).status).toBe(200)
    await vi.waitFor(() => expect(rung(CONTRACT_6, rang)).toEqual([ADMIN, MANAGER].sort()), { timeout: 15_000, interval: 100 })
    // never the one who left, and nobody of another organization
    expect(bell.sent.slice(rang).some((n) => n.userId === LEFT || n.userId === OTHER_ADMIN)).toBe(false)
  })

  // ── the reminder job ─────────────────────────────────────────────────────────────────────────

  it("the reminder job reminds who has to sign, never a copy recipient, and finds the one who is due behind five hundred who are not", async () => {
    const cron = await import("@/app/api/cron/esign-reminders/route")
    process.env.CRON_SECRET = "signing-code-cron-secret"
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
    const soon = new Date(Date.now() + 20 * 86_400_000)
    await bypass(async () => {
      await prisma.contract.create({ data: { id: "ctr-sign-remind", organizationId: ORG, contractNumber: "2026-030", title: "Xidmət müqaviləsi", status: "approved", renderedBody: BODY, createdBy: ADMIN } })
      // An envelope sent a fortnight ago to five hundred signers, every one reminded an hour ago: none is due.
      await prisma.esignEnvelope.create({ data: { id: "env-remind-crowd", organizationId: ORG, contractId: "ctr-sign-remind", subject: "Kütləvi", status: "sent", sentAt: daysAgo(14), expiresAt: soon } })
      await prisma.esignSigner.createMany({
        data: Array.from({ length: 500 }, (_, i) => ({
          id: `sg-crowd-${i}`, organizationId: ORG, envelopeId: "env-remind-crowd", order: i + 1, fullName: `İmzalayan ${i}`, email: `crowd${i}@xezer.test`,
          role: "signer", status: "sent", remindersSent: 1, lastRemindedAt: new Date(Date.now() - 3_600_000), createdAt: daysAgo(14),
        })),
      })
      // Created after them, sent five days ago and never reminded: a signer who is due, and a copy recipient beside him.
      await prisma.esignEnvelope.create({ data: { id: "env-remind-due", organizationId: ORG, contractId: "ctr-sign-remind", subject: "Müqavilə 2026-030", status: "sent", sentAt: daysAgo(5), expiresAt: soon } })
      await prisma.esignSigner.create({ data: { id: "sg-due", organizationId: ORG, envelopeId: "env-remind-due", order: 1, fullName: "Elçin Məmmədov", email: "due@xezer.test", role: "signer", status: "sent", tokenHash: "old-hash-signer", createdAt: daysAgo(5) } })
      await prisma.esignSigner.create({ data: { id: "sg-copy", organizationId: ORG, envelopeId: "env-remind-due", order: 2, fullName: "Mühasib", email: "copy@xezer.test", role: "cc", status: "sent", tokenHash: "old-hash-copy", createdAt: daysAgo(5) } })
    })
    const mailed = mail.sent.length

    const res = await cron.POST(new NextRequest("http://localhost:3000/api/cron/esign-reminders", { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET! } }))
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ remindersSent: 1, errors: 0 })

    const due = await signer("sg-due")
    expect(due.remindersSent).toBe(1)
    expect(due.lastRemindedAt).not.toBeNull()
    expect(due.tokenHash).not.toBe("old-hash-signer")
    // the copy recipient has nothing to sign: no reminder, and the link he was sent still works
    expect(await signer("sg-copy")).toMatchObject({ remindersSent: 0, lastRemindedAt: null, tokenHash: "old-hash-copy" })
    expect(mail.sent.slice(mailed).map((m) => m.to)).toEqual(["due@xezer.test"])
    expect(await bypass(() => prisma.esignSigner.count({ where: { envelopeId: "env-remind-crowd", remindersSent: 1 } }))).toBe(500)
  })
})
