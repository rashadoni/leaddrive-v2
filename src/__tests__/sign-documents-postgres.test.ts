/**
 * «İmzalar» — any PDF sent for signature (docs/module-plans/sign-approvals.md, owner 2026-12-13,
 * «Давай») — on a real Postgres, connected as an application role without BYPASSRLS, the tables
 * under the tenant policy and under everything the migrations add beside them. The routes, the
 * permission and module gate, the notices and the files on disk are the real ones; the browser
 * session, the mailer, the browser push and Meta (`fetch`) are stand-ins that are read back.
 *
 *  - A file that cannot be signed here — not a PDF, with a password, already carrying a qualified
 *    signature — is refused and leaves nothing behind; one that can lies sealed on disk.
 *  - The next person gets the link only after the one before has signed; nobody signs without the
 *    code sent to their number; nobody signs twice.
 *  - The bytes signed are the bytes uploaded: a file swapped on disk is neither shown nor signed.
 *  - The finished PDF keeps the original's pages and adds the signature sheet; the original and the
 *    finished file never change.
 *  - A document is seen by its sender, its colleagues who sign and administrators; not by another
 *    colleague and not by another organization; not at all without the module.
 *  - An envelope signs one thing: a contract or a PDF (the database refuses both and neither).
 *
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   SIGN_DOCUMENTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped; CI and the deploy run it with SIGN_DOCUMENTS_DB_GATE=required.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.SIGN_DOCUMENTS_TEST_DATABASE_URL
if (!adminUrl && process.env.SIGN_DOCUMENTS_DB_GATE === "required") {
  throw new Error("SIGN_DOCUMENTS_TEST_DATABASE_URL is required by the sign documents database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.SIGN_DOCUMENTS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `sign_docs_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "sign-docs-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.ESIGN_SECRET = "sign-documents-test-secret-at-least-32-chars" // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async (original) => {
  const actual = await original<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

const sender = vi.hoisted(() => ({
  current: {
    id: "cfg-leaddrive", organizationId: "org-leaddrive", accessToken: "meta-token-fixture", phoneNumberId: "100200300",
    businessAccountId: "400500600", verifyToken: null, appSecret: null, displayName: "LeadDrive",
  } as null | Record<string, unknown>,
}))
vi.mock("@/lib/mtm/whatsapp-login-code", async (original) => ({
  ...(await original<typeof import("@/lib/mtm/whatsapp-login-code")>()),
  loginCodeSender: vi.fn(async () => sender.current),
}))

const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; html: string; pdf: Buffer | null }> }))
vi.mock("@/lib/email", async () => {
  const fs = await import("node:fs")
  return {
    sendEmail: vi.fn(async (input: { to: string; html: string; attachments?: Array<{ path: string }> }) => {
      mail.sent.push({ to: input.to, html: input.html, pdf: input.attachments?.[0] ? fs.readFileSync(input.attachments[0].path) : null })
      return { success: true }
    }),
  }
})
const pushes = vi.hoisted(() => ({ sent: [] as Array<{ userId: string | null; url?: string }> }))
vi.mock("@/lib/push-send", async (original) => ({
  ...(await original<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async (_orgId: string, userId: string | null, payload: { url?: string }) => {
    pushes.sent.push({ userId, url: payload.url })
    return { sent: 1, removed: 0 }
  }),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-papers"
const OTHER = "org-papers-other"
const NO_MODULE = "org-papers-none"
const USERS = { admin: "u-admin", sender: "u-sender", colleague: "u-colleague", bystander: "u-bystander" } as const
const TYPED = (name: string) => ({ method: "typed", payload: { typedName: name, font: "dancing-script" } })
const RLS_TABLES = ["contracts", "esign_envelopes", "esign_signers", "esign_audit_events", "notifications"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "sign-docs-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const migration = (name: string) => readFileSync(path.join(ROOT, "prisma/migrations", name, "migration.sql"), "utf8").split("\n").filter((line) => !line.trim().startsWith("--")).join("\n")

/** What `db push` leaves out of this migration: its CHECKs, the trigger and the tenant policy. */
function leftovers(text: string): string {
  const functions = text.match(/CREATE OR REPLACE FUNCTION[\s\S]*?LANGUAGE plpgsql;/g) ?? []
  const rest = text.replace(/CREATE OR REPLACE FUNCTION[\s\S]*?LANGUAGE plpgsql;/g, "").split(/;\s*(?:\n|$)/).map((s) => s.trim())
  return [...functions, ...rest.filter((s) => /\bCHECK\b/.test(s) && /ADD CONSTRAINT/.test(s) || /^CREATE TRIGGER/.test(s) || /ROW LEVEL SECURITY/.test(s) || /^CREATE POLICY/.test(s)).map((s) => `${s};`)].join("\n")
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

async function paper(opts: { pages?: number; turned?: boolean; mark?: string } = {}): Promise<Buffer> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < (opts.pages ?? 1); i++) {
    const page = pdf.addPage([595.28, 841.89])
    page.drawText(`${opts.mark ?? "Handover act No. 14"} / page ${i + 1}`, { x: 60, y: 760, size: 14, font })
    if (opts.turned) page.setRotation(degrees(90))
  }
  return Buffer.from(await pdf.save())
}
async function qualifiedPaper(): Promise<Buffer> {
  const pdf = await PDFDocument.create()
  pdf.addPage()
  const value = pdf.context.register(pdf.context.obj({ Type: "Sig", Filter: "Adobe.PPKLite", Contents: PDFString.of("x") }))
  const field = pdf.context.register(pdf.context.obj({ FT: "Sig", T: PDFString.of("Signature1"), V: value }))
  pdf.catalog.set(PDFName.of("AcroForm"), pdf.context.obj({ Fields: [field], SigFlags: 3 }))
  return Buffer.from(await pdf.save())
}

;(scratch ? describe : describe.skip)("«İmzalar» on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let list!: typeof import("@/app/api/v1/signatures/route")
  let one!: typeof import("@/app/api/v1/signatures/[id]/route")
  let fileRoute!: typeof import("@/app/api/v1/signatures/[id]/file/route")
  let sendRoute!: typeof import("@/app/api/v1/signatures/[id]/send/route")
  let recallRoute!: typeof import("@/app/api/v1/signatures/[id]/recall/route")
  let linkRoute!: typeof import("@/app/api/v1/signatures/[id]/my-link/route")
  let signerRoute!: typeof import("@/app/api/v1/signatures/[id]/signers/[signerId]/route")
  let countRoute!: typeof import("@/app/api/v1/signatures/count/route")
  let signRoute!: typeof import("@/app/api/v1/sign/[token]/route")
  let signFile!: typeof import("@/app/api/v1/sign/[token]/file/route")
  let declineRoute!: typeof import("@/app/api/v1/sign/[token]/decline/route")
  let codeRoute!: typeof import("@/app/api/v1/sign/[token]/code/route")
  let copyRoute!: typeof import("@/app/api/v1/sign/copy/[token]/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let linksRoute!: typeof import("@/app/api/v1/signatures/links/route")
  let templates!: typeof import("@/app/api/v1/signatures/templates/route")
  let template!: typeof import("@/app/api/v1/signatures/templates/[id]/route")
  let useTemplate!: typeof import("@/app/api/v1/signatures/templates/[id]/use/route")
  let batchRoute!: typeof import("@/app/api/v1/signatures/batch/[id]/route")
  let batchRemind!: typeof import("@/app/api/v1/signatures/batch/[id]/remind/route")
  let batchRecall!: typeof import("@/app/api/v1/signatures/batch/[id]/recall/route")
  let createdDb = false
  let createdRole = false
  const meta: Array<{ template: string | null; to: string | null; body: Record<string, unknown> | null }> = []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (who: keyof typeof USERS | "other" | "none", role?: string) => {
    const orgId = who === "other" ? OTHER : who === "none" ? NO_MODULE : ORG
    const id = who === "other" ? "u-other" : who === "none" ? "u-none" : USERS[who]
    session.current = { user: { id, organizationId: orgId, role: role ?? (who === "admin" || who === "other" || who === "none" ? "admin" : "sales"), email: `${id}@papers.test`, name: id } }
  }
  const req = (url: string, method = "GET", body?: unknown) =>
    new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "user-agent": "vitest", "x-forwarded-for": "203.0.113.20", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const read = async (res: Response) => ({ status: res.status, body: await res.json() })
  const p = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) })

  async function upload(bytes: Buffer, name = "Tehvil-teslim akti 14.pdf", extra: Record<string, string> = {}) {
    const form = new FormData()
    form.set("file", new File([new Uint8Array(bytes)], name, { type: "application/pdf" }))
    for (const [key, value] of Object.entries(extra)) form.set(key, value)
    return read(await list.POST(new NextRequest("http://localhost:3000/api/v1/signatures", { method: "POST", body: form })))
  }
  const place = (id: string, signer: number, kind: "signature" | "date" | "text" = "signature", page = 1) => ({ id, signer, kind, page, x: signer === 1 ? 0.1 : 0.55, y: kind === "signature" ? 0.8 : kind === "date" ? 0.9 : 0.94, w: 0.3, h: kind === "signature" ? 0.06 : 0.022 })
  const person = (fullName: string, contact: { phone?: string; email?: string; userId?: string }) => ({ fullName, phone: contact.phone ?? "", email: contact.email ?? "", userId: contact.userId ?? null })
  const save = async (id: string, body: Record<string, unknown>) => read(await one.PATCH(req(`/api/v1/signatures/${id}`, "PATCH", body), p({ id })))
  const send = async (id: string) => read(await sendRoute.POST(req(`/api/v1/signatures/${id}/send`, "POST", {}), p({ id })))
  const get = async (id: string) => read(await one.GET(req(`/api/v1/signatures/${id}`), p({ id })))
  const open = async (token: string) => read(await signRoute.GET(req(`/api/v1/sign/${token}`), p({ token })))
  const sign = async (token: string, body: Record<string, unknown>) => read(await signRoute.POST(req(`/api/v1/sign/${token}`, "POST", body), p({ token })))
  const askCode = async (token: string) => read(await codeRoute.POST(req(`/api/v1/sign/${token}/code`, "POST"), p({ token })))
  const tokenTo = (phone: string) => {
    const call = [...meta].reverse().find((m) => m.template === "contract_sign_request" && m.to === phone)
    const template = call?.body?.template as { components: Array<{ type: string; parameters: Array<{ text: string }> }> } | undefined
    return template?.components.find((c) => c.type === "button")?.parameters[0].text ?? null
  }
  const codeTo = (phone: string) => {
    const call = [...meta].reverse().find((m) => m.template === "leaddrive_login_code" && m.to === phone)
    const template = call?.body?.template as { components: Array<{ parameters: Array<{ text: string }> }> } | undefined
    return template?.components[0].parameters[0].text ?? null
  }
  const invitations = () => meta.filter((m) => m.template === "contract_sign_request").map((m) => m.to)
  const stored = () => readdirSync(path.join(uploads.root, "sign-documents", ORG))
  async function signedByCode(token: string, phone: string, name: string, extra: Record<string, unknown> = {}) {
    expect((await askCode(token)).status).toBe(200)
    return sign(token, { ...TYPED(name), code: codeTo(phone), ...extra })
  }
  /** A draft with two people: our colleague first, then the client. */
  async function ready(title: string, opts: { colleague?: boolean } = {}) {
    as("sender")
    const made = await upload(await paper({ pages: 2 }), `${title}.pdf`)
    const id = made.body.data.id as string
    const draft = {
      signers: [
        opts.colleague ? person("Aysel Məmmədova", { phone: "055 000 00 11", userId: USERS.colleague }) : person("Aysel Məmmədova", { phone: "055 000 00 11" }),
        person("Кенан Гулиев", { phone: "+994 50 000 00 00" }),
      ],
      copies: [{ fullName: "Mühasib", phone: "", email: "muhasib@papers.test" }],
      expiresInDays: 14,
      message: "",
    }
    expect(await save(id, { title, draft, places: [place("a", 1), place("b", 2), place("c", 2, "date")] })).toMatchObject({ status: 200 })
    return id
  }

  beforeAll(async () => {
    uploads.root = mkdtempSync(path.join(tmpdir(), "sign-docs-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'sign-docs-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    const esign = migration("20260517300000_esign").split(/;\s*(?:\n|$)/).filter((s) => /ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(s) && /"esign_/.test(s))
    sql(scratch!.adminDb, esign.join(";\n"))
    sql(scratch!.adminDb, migration("20270107090000_esign_signer_phone_code").split(/;\s*(?:\n|$)/).filter((s) => /\b(ADD|DROP) CONSTRAINT\b/.test(s)).join(";\n"))
    sql(scratch!.adminDb, leftovers(migration("20270207090000_sign_documents")))
    sql(scratch!.adminDb, leftovers(migration("20270211090000_sign_templates_batches")))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      const address = String(url)
      if (address.endsWith("/media")) return new Response(JSON.stringify({ id: `media-${meta.length}` }), { status: 200 })
      const body = JSON.parse(String(init?.body)) as { to: string; template: { name: string } }
      meta.push({ template: body.template.name, to: body.to, body: body as unknown as Record<string, unknown> })
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${meta.length}` }] }), { status: 200 })
    }))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    list = await import("@/app/api/v1/signatures/route")
    one = await import("@/app/api/v1/signatures/[id]/route")
    fileRoute = await import("@/app/api/v1/signatures/[id]/file/route")
    sendRoute = await import("@/app/api/v1/signatures/[id]/send/route")
    recallRoute = await import("@/app/api/v1/signatures/[id]/recall/route")
    linkRoute = await import("@/app/api/v1/signatures/[id]/my-link/route")
    signerRoute = await import("@/app/api/v1/signatures/[id]/signers/[signerId]/route")
    countRoute = await import("@/app/api/v1/signatures/count/route")
    signRoute = await import("@/app/api/v1/sign/[token]/route")
    signFile = await import("@/app/api/v1/sign/[token]/file/route")
    declineRoute = await import("@/app/api/v1/sign/[token]/decline/route")
    codeRoute = await import("@/app/api/v1/sign/[token]/code/route")
    copyRoute = await import("@/app/api/v1/sign/copy/[token]/route")
    bell = await import("@/app/api/v1/notifications/route")
    linksRoute = await import("@/app/api/v1/signatures/links/route")
    templates = await import("@/app/api/v1/signatures/templates/route")
    template = await import("@/app/api/v1/signatures/templates/[id]/route")
    useTemplate = await import("@/app/api/v1/signatures/templates/[id]/use/route")
    batchRoute = await import("@/app/api/v1/signatures/batch/[id]/route")
    batchRemind = await import("@/app/api/v1/signatures/batch/[id]/remind/route")
    batchRecall = await import("@/app/api/v1/signatures/batch/[id]/recall/route")

    await bypass(async () => {
      for (const [id, modules] of [[ORG, { approvals: true, contracts: true }], [OTHER, { approvals: true }], [NO_MODULE, { contracts: true }]] as const) {
        await prisma.organization.create({ data: { id, name: id === ORG ? "Nümunə MMC" : id, slug: id, modules, settings: { language: "az", timezone: "Asia/Baku" } } })
      }
      const user = (id: string, organizationId: string, role: string) => prisma.user.create({ data: { id, organizationId, email: `${id}@papers.test`, name: id, passwordHash: "x", role } })
      await user(USERS.admin, ORG, "admin")
      await user(USERS.sender, ORG, "sales")
      await user(USERS.colleague, ORG, "sales")
      await user(USERS.bystander, ORG, "manager")
      await user("u-other", OTHER, "admin")
      await user("u-none", NO_MODULE, "admin")
      await prisma.company.create({ data: { id: "cmp-1", organizationId: ORG, name: "Xəzər Ofis MMC" } })
      await prisma.company.create({ data: { id: "cmp-other", organizationId: OTHER, name: "Başqa" } })
      await prisma.contract.create({ data: { id: "ctr-1", organizationId: ORG, contractNumber: "2026-041", title: "Xidmət", status: "approved", renderedBody: "x" } })
      await prisma.esignEnvelope.create({
        data: { id: "env-contract", organizationId: ORG, contractId: "ctr-1", subject: "Xidmət № 2026-041", status: "sent", sentAt: new Date(), signers: { create: { organizationId: ORG, order: 1, fullName: "Ləman Abbasova", email: "leman@papers.test", role: "signer", status: "sent" } } },
      })
    })
  }, 300_000)

  afterAll(async () => {
    session.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("an envelope signs a contract or a PDF: the database refuses both and neither", async () => {
    await bypass(() => prisma.signDocument.create({ data: { id: "sd-probe", organizationId: ORG, title: "x", fileName: "x.pdf", fileKey: "x", fileHash: "0".repeat(64), fileSize: 1, pages: [] } }))
    const create = (data: Record<string, unknown>) => bypass(() => prisma.esignEnvelope.create({ data: { organizationId: ORG, subject: "x", ...data } }))
    await expect(create({})).rejects.toThrow(/esign_envelopes_owner_check/)
    await expect(create({ contractId: "ctr-1", signDocumentId: "sd-probe" })).rejects.toThrow(/esign_envelopes_owner_check/)
    await expect(bypass(() => prisma.signDocument.update({ where: { id: "sd-probe" }, data: { fileHash: "1".repeat(64) } }))).rejects.toThrow(/immutable/)
    await bypass(() => prisma.signDocument.delete({ where: { id: "sd-probe" } }))
  })

  it("a file that cannot be signed is refused by name and leaves nothing; a PDF is kept sealed", async () => {
    as("sender")
    expect((await upload(Buffer.from("PK\u0003\u0004 a Word file"), "akt.docx")).body.code).toBe("NOT_PDF")
    expect((await upload(await qualifiedPaper())).body.code).toBe("SIGNED")
    expect((await upload(Buffer.from("%PDF-1.7\nnothing here"))).body.code).toBe("BROKEN")
    expect((await upload(await paper(), "a.pdf", { companyId: "cmp-other" })).body.code).toBe("CARD_NOT_FOUND")
    expect(await bypass(() => prisma.signDocument.count({}))).toBe(0)

    const bytes = await paper()
    const made = await upload(bytes, "Tehvil_teslim_akti.pdf", { companyId: "cmp-1" })
    expect(made).toMatchObject({ status: 201, body: { data: { title: "Tehvil teslim akti" } } })
    const row = await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id: made.body.data.id } }))
    expect(row).toMatchObject({ fileHash: createHash("sha256").update(bytes).digest("hex"), companyId: "cmp-1", createdBy: USERS.sender })
    expect(stored()).toEqual([row.fileKey])
    const onDisk = readFileSync(path.join(uploads.root, "sign-documents", ORG, row.fileKey))
    expect(onDisk.subarray(0, 4).toString()).toBe("LDFE")
    expect(onDisk.includes("%PDF")).toBe(false)

    // a draft nobody was sent is deleted with its file
    expect((await one.DELETE(req(`/api/v1/signatures/${row.id}`, "DELETE"), p({ id: row.id }))).status).toBe(200)
    expect(stored()).toEqual([])
  })

  it("is not sent half-prepared: no signer, no place, a number that cannot be read", async () => {
    as("sender")
    const id = (await upload(await paper())).body.data.id as string
    expect((await send(id)).body).toMatchObject({ code: "NO_SIGNERS" })
    await save(id, { draft: { signers: [person("Aysel", { phone: "0550000011" })] } })
    expect((await send(id)).body).toMatchObject({ code: "NO_PLACE", signer: 0 })
    await save(id, { draft: { signers: [person("Aysel", { phone: "05O 00" })] }, places: [place("a", 1)] })
    expect((await send(id)).body).toMatchObject({ code: "SIGNER_CONTACT", problem: "bad_phone", signer: 0 })
    expect((await save(id, { places: [place("a", 3)] })).body.code).toBe("PLACES_INVALID")
    expect((await save(id, { places: [{ ...place("a", 1), page: 9 }] })).body.code).toBe("PLACES_INVALID")
    expect(await bypass(() => prisma.esignEnvelope.count({ where: { signDocumentId: id } }))).toBe(0)
    expect(meta).toHaveLength(0)
  })

  it("goes person by person, each confirming by code, and ends as one PDF everybody receives", async () => {
    const id = await ready("Təhvil-təslim aktı № 14")
    const sent = await send(id)
    expect(sent).toMatchObject({ status: 201, body: { data: { mine: false, signer: { fullName: "Aysel Məmmədova" }, delivery: { whatsapp: "sent" } } } })
    // only the first person was written to
    expect(invitations()).toEqual(["994550000011"])
    expect((await send(id)).body.code).toBe("ALREADY_SENT")
    expect((await save(id, { places: [] })).body.code).toBe("ALREADY_SENT")

    const first = tokenTo("994550000011")!
    const page = await open(first)
    expect(page.body.data).toMatchObject({
      canSignNow: true,
      code: { required: true, phoneMasked: "+994 55 ••• •• 11" },
      contract: { title: "Təhvil-təslim aktı № 14", renderedBody: null },
      file: { title: "Təhvil-təslim aktı № 14", organizationName: "Nümunə MMC", places: [{ id: "a", kind: "signature", page: 1 }] },
    })
    expect(JSON.stringify(page.body)).not.toMatch(/fileKey|fileHash|tokenHash|0000000|Кенан/)
    const shown = await signFile.GET(req(`/api/v1/sign/${first}/file`), p({ token: first }))
    expect(shown.headers.get("content-type")).toBe("application/pdf")
    expect((await PDFDocument.load(await shown.arrayBuffer())).getPageCount()).toBe(2)

    // without the code, with a wrong one — nothing
    expect((await sign(first, TYPED("Aysel Məmmədova"))).body.code).toBe("CODE_REQUIRED")
    await askCode(first)
    const right = codeTo("994550000011")!
    expect((await sign(first, { ...TYPED("Aysel Məmmədova"), code: right === "000000" ? "111111" : "000000" })).body.code).toBe("CODE_WRONG")
    expect(invitations()).toEqual(["994550000011"])
    expect(await sign(first, { ...TYPED("Aysel Məmmədova"), code: right })).toMatchObject({ status: 200, body: { data: { envelopeCompleted: false } } })

    // now — and only now — the second person has a link
    expect(invitations()).toEqual(["994550000011", "994500000000"])
    expect((await sign(first, { ...TYPED("Aysel Məmmədova"), code: right })).body.code).toBe("ALREADY_SIGNED")
    const second = tokenTo("994500000000")!
    const withFirst = Buffer.from(await (await signFile.GET(req(`/api/v1/sign/${second}/file`), p({ token: second }))).arrayBuffer())
    expect(withFirst.equals(await paper({ pages: 2 }))).toBe(false) // the first signature is on it
    const done = await signedByCode(second, "994500000000", "Кенан Гулиев")
    expect(done.body.data).toMatchObject({ envelopeCompleted: true })

    // the finished file: two pages of the document and the sheet; the copy recipient has it too
    await vi.waitFor(() => expect(mail.sent.find((m) => m.to === "muhasib@papers.test")?.pdf).toBeTruthy(), { timeout: 20_000 })
    const copy = mail.sent.find((m) => m.to === "muhasib@papers.test")!.pdf!
    expect((await PDFDocument.load(copy)).getPageCount()).toBe(3)
    expect(mail.sent.filter((m) => m.to === "muhasib@papers.test")).toHaveLength(1) // nothing before the end
    const row = await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id } }))
    expect(row.signedFileHash).toBe(createHash("sha256").update(copy).digest("hex"))
    await expect(bypass(() => prisma.signDocument.update({ where: { id }, data: { signedFileHash: "1".repeat(64) } }))).rejects.toThrow(/immutable/)

    // the signer's own copy and the CRM's download are that very file
    const mine = await copyRoute.GET(req(`/api/v1/sign/copy/${done.body.data.copyToken}`), p({ token: done.body.data.copyToken }))
    expect(Buffer.from(await mine.arrayBuffer()).equals(copy)).toBe(true)
    expect(mine.headers.get("content-disposition")).toContain("filename*=UTF-8''T%C9%99hvil")
    as("sender")
    const crm = await fileRoute.GET(req(`/api/v1/signatures/${id}/file?download=1`), p({ id }))
    expect(Buffer.from(await crm.arrayBuffer()).equals(copy)).toBe(true)
    expect((await get(id)).body.data).toMatchObject({ status: "signed", may: { edit: false, sign: false } })
    expect((await recallRoute.POST(req(`/api/v1/signatures/${id}/recall`, "POST"), p({ id }))).status).toBe(409)
    expect((await one.DELETE(req(`/api/v1/signatures/${id}`, "DELETE"), p({ id }))).status).toBe(409)

    // the sender is told, in the bell they really see
    await vi.waitFor(async () => {
      as("sender")
      const rows = (await read(await bell.GET(req("/api/v1/notifications")))).body.data.notifications as Array<{ title: string; url: string }>
      expect(rows.map((n) => [n.title, n.url])).toContainEqual(["İmzalandı: Təhvil-təslim aktı № 14", `/signatures/${id}`])
    }, { timeout: 10_000 })
  }, 60_000)

  it("a file swapped on disk is neither shown nor signed", async () => {
    const id = await ready("Dəyişdirilmiş fayl")
    await send(id)
    const token = tokenTo("994550000011")!
    const row = await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id } }))
    const { sealTenantFile } = await import("@/lib/crypto/tenant-file-encryption")
    const { preloadTenantDataKeys } = await import("@/lib/crypto/tenant-data-keys")
    await preloadTenantDataKeys(ORG)
    writeFileSync(path.join(uploads.root, "sign-documents", ORG, row.fileKey), sealTenantFile(ORG, await paper({ mark: "Another act" })))
    expect((await signFile.GET(req(`/api/v1/sign/${token}/file`), p({ token }))).status).toBe(503)
    await askCode(token)
    expect(await sign(token, { ...TYPED("Aysel Məmmədova"), code: codeTo("994550000011") })).toMatchObject({ status: 503, body: { code: "FILE_UNAVAILABLE" } })
    expect(await bypass(() => prisma.esignSigner.count({ where: { envelope: { signDocumentId: id }, status: "signed" } }))).toBe(0)
  })

  it("the colleague whose turn it is hears it in the bell, sees the number in the menu and signs from the CRM", async () => {
    const id = await ready("Daxili qayda", { colleague: true })
    await bypass(() => prisma.notification.deleteMany({}))
    await send(id)
    as("colleague")
    const rows = (await read(await bell.GET(req("/api/v1/notifications")))).body.data.notifications as Array<{ title: string; url: string }>
    expect(rows.map((n) => [n.title, n.url])).toEqual([["İmzanızı gözləyir: Daxili qayda", `/signatures/${id}`]])
    expect((await read(await countRoute.GET(req("/api/v1/signatures/count")))).body.data.count).toBe(1)
    const waiting = (await read(await list.GET(req("/api/v1/signatures?tab=waiting")))).body.data
    expect(waiting.rows[0]).toMatchObject({ id, action: { kind: "sign" }, signed: 0, total: 2 })
    expect(waiting.tiles.mine).toEqual({ count: 1, first: "Daxili qayda" })

    const sentLink = tokenTo("994550000011")!
    const link = await read(await linkRoute.POST(req(`/api/v1/signatures/${id}/my-link`, "POST"), p({ id })))
    const token = (link.body.data.path as string).split("/sign/")[1]
    expect((await open(sentLink)).status).toBe(401) // one link at a time
    expect((await sign(token, TYPED("Aysel"))).body.code).toBe("CODE_REQUIRED") // being signed in is not a signature
    await bypass(() => prisma.esignSigner.updateMany({ where: { envelope: { signDocumentId: id } }, data: { codeSentAt: null } }))
    expect((await signedByCode(token, "994550000011", "Aysel Məmmədova")).status).toBe(200)
    as("colleague")
    expect((await read(await countRoute.GET(req("/api/v1/signatures/count")))).body.data.count).toBe(0)
    // signing does not make it hers to change
    expect((await read(await recallRoute.POST(req(`/api/v1/signatures/${id}/recall`, "POST"), p({ id })))).body.code).toBe("NOT_YOURS")
  })

  it("a text asked of the signer must be written, and only theirs is asked", async () => {
    as("sender")
    const id = (await upload(await paper({ turned: true }))).body.data.id as string
    await save(id, { draft: { signers: [person("Elnur", { email: "elnur@papers.test" })] }, places: [place("s", 1), { ...place("t", 1, "text"), label: "Vəzifə" }] })
    const sent = await send(id)
    const token = (sent.body.data.signingLink as string).split("/sign/")[1]
    expect(mail.sent.at(-1)).toMatchObject({ to: "elnur@papers.test" })
    expect((await sign(token, TYPED("Elnur"))).body).toMatchObject({ code: "PLACES_REQUIRED", places: ["t"] })
    expect(await sign(token, { ...TYPED("Elnur"), placeValues: { t: "Direktor", other: "x" } })).toMatchObject({ status: 200, body: { data: { envelopeCompleted: true } } })
    expect((await bypass(() => prisma.esignSigner.findFirstOrThrow({ where: { envelope: { signDocumentId: id } } }))).placeValues).toEqual({ t: "Direktor" })
  })

  it("refused, it tells the sender why, and can be prepared and sent again; recalled, its links die", async () => {
    const id = await ready("İmtina")
    await send(id)
    const token = tokenTo("994550000011")!
    expect((await declineRoute.POST(req(`/api/v1/sign/${token}/decline`, "POST", { reason: "Rəqəmlər səhvdir" }), p({ token }))).status).toBe(200)
    as("sender")
    const after = await get(id)
    expect(after.body.data).toMatchObject({ status: "declined", may: { edit: true } })
    expect(after.body.data.envelope.signers[0]).toMatchObject({ state: "declined", declineReason: "Rəqəmlər səhvdir" })
    await vi.waitFor(async () => {
      as("sender")
      const rows = (await read(await bell.GET(req("/api/v1/notifications")))).body.data.notifications as Array<{ title: string }>
      expect(rows.map((n) => n.title)).toContain("İmtina edildi: İmtina")
    })
    expect((await send(id)).status).toBe(201)
    const again = tokenTo("994550000011")!
    expect((await recallRoute.POST(req(`/api/v1/signatures/${id}/recall`, "POST"), p({ id }))).status).toBe(200)
    expect((await open(again)).status).toBe(410) // the page says it was taken back
    expect((await signFile.GET(req(`/api/v1/sign/${again}/file`), p({ token: again }))).status).toBe(410)
    expect((await get(id)).body.data).toMatchObject({ status: "recalled", may: { edit: true } })
  })

  it("«Xatırlat» and a corrected number are the sender's, inside the document", async () => {
    const id = await ready("Nömrə")
    await send(id)
    const signerId = (await get(id)).body.data.envelope.signers[0].id as string
    const path1 = `/api/v1/signatures/${id}/signers/${signerId}`
    as("admin")
    expect((await signerRoute.POST(req(path1, "POST"), p({ id, signerId }))).status).toBe(200)
    expect((await read(await signerRoute.POST(req(path1, "POST"), p({ id, signerId })))).body.code).toBe("REMINDED_RECENTLY")
    as("other")
    expect((await signerRoute.POST(req(path1, "POST"), p({ id, signerId }))).status).toBe(404)
    as("sender")
    const old = tokenTo("994550000011")!
    expect((await signerRoute.PATCH(req(path1, "PATCH", { phone: "070 111 22 33" }), p({ id, signerId }))).status).toBe(200)
    expect(invitations().at(-1)).toBe("994701112233")
    expect((await open(old)).status).toBe(401)
  })

  it("is seen by its sender and administrators — not by a colleague, another organization or without the module", async () => {
    as("sender")
    const rows = (await read(await list.GET(req("/api/v1/signatures?tab=waiting")))).body.data.rows as Array<{ id: string; kind: string; title: string }>
    const id = rows.find((r) => r.title === "Nömrə")!.id
    // sales reads contracts, so the contract out for signature stands in the same list
    expect(rows.find((r) => r.kind === "contract")).toMatchObject({ title: "2026-041 · Xidmət" })
    as("admin")
    expect((await get(id)).status).toBe(200)
    for (const who of ["bystander", "other"] as const) {
      as(who, who === "bystander" ? "manager" : undefined)
      expect((await get(id)).status, who).toBe(404)
      expect((await fileRoute.GET(req(`/api/v1/signatures/${id}/file`), p({ id }))).status, who).toBe(404)
      expect((await send(id)).status, who).toBe(404)
      const seen = (await read(await list.GET(req("/api/v1/signatures?tab=waiting")))).body.data
      expect((seen.rows as Array<{ kind: string }>).filter((r) => r.kind === "pdf"), who).toEqual([])
      if (who === "other") expect(seen.rows).toEqual([])
    }
    as("none")
    expect((await list.GET(req("/api/v1/signatures"))).status).toBe(403)
    expect((await upload(await paper())).status).toBe(403)
    as("bystander", "viewer")
    expect((await upload(await paper())).status).toBe(403)
  })

  it("two people cannot take one turn: the same signature pressed twice at once counts once", async () => {
    const id = await ready("Eyni anda")
    await send(id)
    const token = tokenTo("994550000011")!
    await askCode(token)
    const body = { ...TYPED("Aysel Məmmədova"), code: codeTo("994550000011") }
    const before = invitations().length
    const results = await Promise.all([sign(token, body), sign(token, body)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect(invitations().length).toBe(before + 1)
  })
  describe("several files, templates, a copy for everyone", () => {
    it("several files are one document in the order given; one that cannot be signed is named and nothing is kept", async () => {
      as("sender")
      const before = stored().length
      const several = async (files: Array<[string, Buffer]>) => {
        const form = new FormData()
        for (const [name, bytes] of files) form.append("file", new File([new Uint8Array(bytes)], name, { type: "application/pdf" }))
        return read(await list.POST(new NextRequest("http://localhost:3000/api/v1/signatures", { method: "POST", body: form })))
      }
      expect(await several([["a.pdf", await paper()], ["sima.pdf", await qualifiedPaper()]])).toMatchObject({ status: 400, body: { code: "SIGNED", file: "sima.pdf" } })
      expect((await several(Array.from({ length: 11 }, (_, i) => [`${i}.pdf`, Buffer.from("%PDF-")] as [string, Buffer]))).body.code).toBe("TOO_MANY_FILES")
      expect(stored()).toHaveLength(before)
      const made = await several([["Muqavile.pdf", await paper({ pages: 2 })], ["Elave.pdf", await paper({ turned: true })]])
      expect(made).toMatchObject({ status: 201, body: { data: { title: "Muqavile" } } })
      const doc = (await get(made.body.data.id)).body.data
      expect(doc.pages.map((size: { width: number }) => Math.round(size.width))).toEqual([595, 595, 842])
    })

    it("a template keeps the places and the colleagues, not the other side; one name is one template", async () => {
      const id = await ready("Təhvil aktı", { colleague: true })
      const keep = async (documentId: string, title: string, replace?: boolean) => read(await templates.POST(req("/api/v1/signatures/templates", "POST", { documentId, title, ...(replace ? { replace } : {}) })))
      const made = await keep(id, "Akt şablonu")
      expect(made.status).toBe(201)
      expect((await keep(id, "akt Şablonu")).body).toMatchObject({ code: "NAME_TAKEN", mayReplace: true })
      expect((await keep(id, "Akt şablonu", true)).status).toBe(200)
      as("bystander", "manager")
      expect((await keep(id, "Özgə")).status).toBe(404) // somebody else's draft is not a way to its file
      const rows = (await read(await templates.GET(req("/api/v1/signatures/templates")))).body.data.templates
      expect(rows).toMatchObject([{ title: "Akt şablonu", pages: 2, places: 3, signers: ["Aysel Məmmədova", ""], mayDelete: false }])
      expect((await template.DELETE(req("/x", "DELETE"), p({ id: rows[0].id }))).status).toBe(403)
      const used = await read(await useTemplate.POST(req("/x", "POST"), p({ id: rows[0].id })))
      const doc = (await get(used.body.data.id)).body.data
      expect(doc).toMatchObject({ title: "Akt şablonu", status: "draft", places: [{ id: "a" }, { id: "b" }, { id: "c" }] })
      expect(doc.draft.signers).toEqual([person("Aysel Məmmədova", { phone: "055 000 00 11", userId: USERS.colleague }), person("", {})])
      expect(JSON.stringify(await bypass(() => prisma.signTemplate.findMany()))).not.toContain("Кенан")
      // the document has a file of its own: the template goes, the document stays readable
      as("sender")
      expect((await template.DELETE(req("/x", "DELETE"), p({ id: rows[0].id }))).status).toBe(200)
      as("bystander", "manager")
      expect((await fileRoute.GET(req(`/x?original=1`), p({ id: used.body.data.id }))).status).toBe(200)
      as("other")
      expect((await useTemplate.POST(req("/x", "POST"), p({ id: rows[0].id }))).status).toBe(404)
    })

    it("everyone gets a copy of their own at once; the sender follows one line, a signer sees only their copy", async () => {
      as("sender")
      await bypass(() => prisma.notification.deleteMany({}))
      const id = (await upload(await paper(), "Tehlukesizlik telimati.pdf")).body.data.id as string
      const people = [person("Aysel Məmmədova", { phone: "055 000 00 21", userId: USERS.colleague }), person("Tural", { phone: "055 000 00 22" }), person("Nigar", { email: "nigar@papers.test" })]
      expect((await save(id, { draft: { each: true, signers: people }, places: [place("a", 2)] })).body.code).toBe("PLACES_INVALID")
      await save(id, { draft: { each: true, signers: [people[0], person("", {})] }, places: [place("a", 1)] })
      expect((await send(id)).body).toMatchObject({ code: "SIGNER_NAME", signer: 1 })
      await save(id, { draft: { each: true, signers: people }, places: [place("a", 1)] })
      const before = stored().length
      const messages = invitations().length
      const [first, second] = await Promise.all([send(id), send(id)])
      expect([first.status, second.status].sort()).toEqual([201, 409])
      expect((first.status === 201 ? first : second).body.data).toEqual({ batchId: id, total: 3, reached: 3 })
      expect(invitations().slice(messages).sort()).toEqual(["994550000021", "994550000022"])
      expect(stored()).toHaveLength(before) // the copies are one original on disk
      expect(await bypass(() => prisma.signDocument.count({ where: { batchId: id } }))).toBe(3)

      const rowOf = async (tab: string) => ((await read(await list.GET(req(`/api/v1/signatures?tab=${tab}&q=telimati`)))).body.data.rows as Array<Record<string, unknown>>)
      expect(await rowOf("waiting")).toMatchObject([{ id, kind: "batch", signed: 0, total: 3, href: `/signatures/batch/${id}`, action: { kind: "remind" } }])
      // Aysel signs hers: nobody else's is touched
      as("colleague")
      const [own] = (await read(await list.GET(req("/api/v1/signatures?tab=waiting&q=telimati")))).body.data.rows
      expect(own).toMatchObject({ kind: "pdf", total: 1, action: { kind: "sign" } })
      expect((await batchRoute.GET(req("/x"), p({ id }))).status).toBe(404)
      expect((await get(own.id)).body.data.batchId).toBeNull()
      expect((await signedByCode(tokenTo("994550000021")!, "994550000021", "Aysel Məmmədova")).body.data).toMatchObject({ envelopeCompleted: true })

      as("sender")
      const batch = (await read(await batchRoute.GET(req("/x"), p({ id })))).body.data
      expect(batch).toMatchObject({ total: 3, signed: 1, status: "waiting" })
      expect(batch.people.map((one: { fullName: string; state: string }) => [one.fullName, one.state])).toEqual([["Aysel Məmmədova", "signed"], ["Tural", "sent"], ["Nigar", "sent"]])
      const remind = async () => read(await batchRemind.POST(req("/x", "POST"), p({ id })))
      expect((await remind()).body.data).toEqual({ reminded: 2, recently: 0 })
      expect((await remind()).body.code).toBe("REMINDED_RECENTLY")
      // taken back: the signed copy stays signed, the rest close
      expect((await read(await batchRecall.POST(req("/x", "POST"), p({ id })))).body.data).toEqual({ recalled: 2 })
      expect((await open(tokenTo("994550000022")!)).status).not.toBe(200)
      expect(await rowOf("waiting")).toEqual([])
      expect(await rowOf("closed")).toMatchObject([{ id, signed: 1, total: 3 }])
      as("other")
      expect((await batchRoute.GET(req("/x"), p({ id }))).status).toBe(404)
    }, 60_000)

    it("all the colleagues are offered at once, and only this organization's", async () => {
      as("sender")
      const users = (await read(await linksRoute.GET(req("/api/v1/signatures/links?everyone=1")))).body.data.users as Array<{ id: string }>
      expect(users.map((user) => user.id).sort()).toEqual(Object.values(USERS).sort())
    })

    it("«I sign too» finds the person themselves however many colleagues stand before them", async () => {
      const crowd = Array.from({ length: 8 }, (_, i) => ({ id: `u-crowd-${i}`, organizationId: ORG, name: `  Aaa ${i}`, email: `crowd-${i}@papers.test`, passwordHash: "x", role: "sales" }))
      await bypass(() => prisma.user.createMany({ data: crowd }))
      try {
        as("sender")
        const users = (await read(await linksRoute.GET(req("/api/v1/signatures/links")))).body.data.users as Array<{ id: string }>
        expect(users[0].id).toBe(USERS.sender)
        expect(users).toHaveLength(6)
        expect(new Set(users.map((user) => user.id)).size).toBe(6)
      } finally {
        await bypass(() => prisma.user.deleteMany({ where: { id: { in: crowd.map((user) => user.id) } } }))
      }
    })
  })
})
