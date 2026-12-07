/**
 * «Письмо клиенту» on a real Postgres, connected as an application role without BYPASSRLS, the tables under the
 * standard tenant policy and the CHECKs of the migration — the real routes; only the browser session, the mailer
 * and the clock are stood in (owner 2026-12-02, mock «Договор после подписи», «Письмо контрагенту», «Давай»).
 *
 *  - The dialog starts from the contract: its last day, the last day to object, the address, the next number.
 *  - A refusal to renew goes by e-mail as a PDF attachment, is filed with the contract sealed, stops the
 *    auto-renewal with who and when, moves the reminders from the last day to object to the end, and the
 *    history says it.
 *  - A claim recorded as sent on paper sends nothing; an e-mail that did not go is on record as not delivered.
 *  - Two letters at once get two numbers; the preview stores nothing; a contract not in force, a missing
 *    address, a claim without words and another organization are refused.
 *  - «Настройки → Счета» saves what its page sends (until 2026-12-02 every save was a 400), and the stamp and the
 *    signature are files sealed with the organization's key that only an administrator sees; a letter by e-mail
 *    carries them, one for paper does not (owner 2026-12-02, mock «Печать и подпись на письмах клиенту», «Давай»).
 *
 * Parties and days are invented. Set CONTRACT_LETTERS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_LETTERS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract letters database
 * gate»), where `CONTRACT_LETTERS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { crc32, deflateSync } from "node:zlib"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_LETTERS_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_LETTERS_DB_GATE === "required") {
  throw new Error("CONTRACT_LETTERS_TEST_DATABASE_URL is required by the contract letters database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_LETTERS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_letters_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-letters-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

// Uploads go to a scratch directory, never the checkout's.
vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return {
    ...actual,
    runtimePublicUploadDirectory: (subdir: string) => nodePath.join(process.env.LETTERS_UPLOAD_ROOT!, subdir),
    runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(process.env.LETTERS_UPLOAD_ROOT!, "private", subdir),
  }
})
if (scratch) process.env.LETTERS_UPLOAD_ROOT = mkdtempSync(path.join(tmpdir(), "letters-uploads-"))

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", async () => {
  const { checkPermission } = await import("@/lib/permissions")
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    // the role's own permissions, as the real gate reads them: the stamp is an administrator's to change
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
// The mailer reads the attachment while it exists: the route deletes it once the e-mail is handed over.
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; html: string; filename: string; path: string; pdf: Buffer }>, fail: false }))
vi.mock("@/lib/email", async () => {
  const fs = await import("node:fs")
  return {
    sendEmail: vi.fn(async (input: { to: string; subject: string; html: string; attachments?: Array<{ filename: string; path: string }> }) => {
      const attachment = input.attachments![0]
      mail.sent.push({ to: input.to, subject: input.subject, html: input.html, filename: attachment.filename, path: attachment.path, pdf: fs.readFileSync(attachment.path) })
      return mail.fail ? { success: false, error: "SMTP not configured" } : { success: true, messageId: "m" }
    }),
  }
})
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => ({ id: "n" })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270113090000_contract_letters"
const RLS_TABLES = ["contracts", "contract_files", "contract_letters", "contract_renewal_alerts", "audit_logs"]

const ORG = "org-letters"
const OTHER = "org-letters-other"
const AUTHOR = "user-letters-author"
const ADMIN = "user-letters-admin"
const CONTRACT = "ctr-letters-main"
const DRAFT = "ctr-letters-draft"
const NO_END = "ctr-letters-open-ended"
const FOREIGN = "ctr-letters-foreign"
const ENDING = "ctr-letters-ending"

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
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-letters-schema-")), "schema.prisma")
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
/** The migration's CHECKs, written inside its CREATE TABLE, as ALTERs on top of `db push`, which knows none of them. */
function migrationChecks(): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const checks: string[] = []
  for (const match of text.matchAll(/CONSTRAINT "(contract_letters_\w+_check)" CHECK \(/g)) {
    // the CHECK's own parentheses, which may span lines
    let depth = 0
    let end = match.index! + match[0].length - 1
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++
      else if (text[end] === ")" && --depth === 0) break
    }
    checks.push(`ALTER TABLE "contract_letters" ADD CONSTRAINT "${match[1]}" ${text.slice(match.index! + match[0].length - "CHECK (".length, end + 1)}`)
  }
  return checks
}

;(scratch ? describe : describe.skip)("«Письмо клиенту» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let letters!: typeof import("@/app/api/v1/contracts/[id]/letters/route")
  let preview!: typeof import("@/app/api/v1/contracts/[id]/letters/preview/route")
  let timeline!: typeof import("@/app/api/v1/contracts/[id]/timeline/route")
  let contractRoute!: typeof import("@/app/api/v1/contracts/[id]/route")
  let terminate!: typeof import("@/app/api/v1/contracts/[id]/terminate/route")
  let invoiceSettings!: typeof import("@/app/api/v1/settings/invoice/route")
  let marks!: typeof import("@/app/api/v1/settings/invoice/marks/[kind]/route")
  let upsertRenewalAlerts!: typeof import("@/lib/contract-lifecycle/upsert-renewal-alerts").upsertRenewalAlerts
  let uploadsDir = ""
  let createdDb = false
  let createdRole = false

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
  const get = (contractId = CONTRACT) => call(letters.GET(req(`/api/v1/contracts/${contractId}/letters`, "GET"), { params: Promise.resolve({ id: contractId }) }))
  const send = (payload: Record<string, unknown>, contractId = CONTRACT) =>
    call(letters.POST(req(`/api/v1/contracts/${contractId}/letters`, "POST", payload), { params: Promise.resolve({ id: contractId }) }))
  const rows = () => bypass(() => prisma.contractLetter.findMany({ where: { contractId: CONTRACT }, orderBy: { number: "asc" } }))
  const clock = (iso: string) => vi.setSystemTime(new Date(iso))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-letters-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    const checks = migrationChecks()
    expect(checks).toHaveLength(7) // kind, lang, number, days, claim, via, e-mail status
    sql(scratch!.adminDb, checks.join(";\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })
    vi.useFakeTimers({ toFake: ["Date"] })
    clock("2026-12-02T09:00:00Z")

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    letters = await import("@/app/api/v1/contracts/[id]/letters/route")
    preview = await import("@/app/api/v1/contracts/[id]/letters/preview/route")
    timeline = await import("@/app/api/v1/contracts/[id]/timeline/route")
    contractRoute = await import("@/app/api/v1/contracts/[id]/route")
    terminate = await import("@/app/api/v1/contracts/[id]/terminate/route")
    invoiceSettings = await import("@/app/api/v1/settings/invoice/route")
    marks = await import("@/app/api/v1/settings/invoice/marks/[kind]/route")
    upsertRenewalAlerts = (await import("@/lib/contract-lifecycle/upsert-renewal-alerts")).upsertRenewalAlerts
    uploadsDir = (await import("@/lib/runtime-paths")).runtimePublicUploadDirectory("contracts")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({
          data: {
            id, name: `Tenant ${id}`, slug: id, modules: { crm: true, contracts: true },
            settings: { language: "az", invoice: { companyName: "Nümunə MMC", directorName: "A. Məmmədov" } },
          },
        })
      }
      await prisma.user.create({ data: { id: AUTHOR, organizationId: ORG, email: "author@letters.test", name: "Leyla", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@letters.test", name: "Aytən", passwordHash: "x", role: "admin" } })
      await prisma.company.create({ data: { id: "co-letters", organizationId: ORG, name: "Kaspi Logistika MMC", director: "R. Quliyev", email: "office@kaspi.test" } })
      for (const [id, org, status, number, endDate] of [
        [CONTRACT, ORG, "active", "XS/2026-0042", "2027-10-02"],
        [DRAFT, ORG, "draft", "XS/2026-0043", "2027-10-02"],
        [NO_END, ORG, "active", "XS/2026-0044", null],
        [FOREIGN, OTHER, "active", "X-1", "2027-10-02"],
        [ENDING, ORG, "active", "XS/2026-0045", "2027-10-02"],
      ] as const) {
        await prisma.contract.create({
          data: {
            id, organizationId: org, contractNumber: number, title: "Xidmət müqaviləsi", status, currency: "AZN",
            companyId: org === ORG ? "co-letters" : undefined, createdBy: org === ORG ? AUTHOR : undefined,
            startDate: new Date("2026-10-03"), endDate: endDate ? new Date(endDate) : null, signedAt: status === "active" ? new Date("2026-10-03") : undefined,
            ...(id === CONTRACT ? { autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 } : {}),
          },
        })
      }
    })
    // The reminders of a contract that renews by itself count from its last day to object.
    await bypass(() => upsertRenewalAlerts(ORG, CONTRACT, new Date("2027-10-02"), new Date()))
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the migration's CHECKs refuse a letter that does not say what it is or how it went", () => {
    const db = scratch!.adminDb
    const letter = (kind: string, extra: string) =>
      `INSERT INTO "contract_letters" ("id","organizationId","contractId","kind","number","letterDate","lang","body","via","sentTo","emailStatus","claimText","days") VALUES (${extra.replace("KIND", `'${kind}'`)})`
    refused(db, letter("refusal", `'l1','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','paper',NULL,NULL,NULL,NULL`))
    refused(db, letter("claim", `'l2','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','paper',NULL,NULL,NULL,NULL`))
    refused(db, letter("claim", `'l3','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','paper',NULL,NULL,'   ',NULL`))
    refused(db, letter("non_renewal", `'l4','${OTHER}','${FOREIGN}',KIND,1,now(),'de','b','paper',NULL,NULL,NULL,NULL`))
    refused(db, letter("non_renewal", `'l5','${OTHER}','${FOREIGN}',KIND,0,now(),'az','b','paper',NULL,NULL,NULL,NULL`))
    refused(db, letter("non_renewal", `'l6','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','email',NULL,NULL,NULL,NULL`))
    refused(db, letter("non_renewal", `'l7','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','paper',NULL,'sent',NULL,NULL`))
    refused(db, letter("non_renewal", `'l8','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','email','a@b.c','read',NULL,NULL`))
    refused(db, letter("claim", `'l9','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','paper',NULL,NULL,'x',0`))
    refused(db, letter("non_renewal", `'l10','${OTHER}','${FOREIGN}',KIND,1,now(),'az','b','fax',NULL,NULL,NULL,NULL`))
  })

  it("the dialog starts from the contract: its last day, the last day to object, the address and the next number", async () => {
    as(AUTHOR, "manager")
    const read = await get()
    expect(read.status).toBe(200)
    expect(read.body.data.letters).toEqual([])
    expect(read.body.data.suggestion).toMatchObject({
      inForce: true,
      lang: "az",
      recipient: "office@kaspi.test",
      nextNumber: 1,
      parties: { our: { name: "Nümunə MMC", director: "A. Məmmədov" }, counterparty: { name: "Kaspi Logistika MMC", director: "R. Quliyev" } },
      contract: { contractNumber: "XS/2026-0042", endDate: "2027-10-02T00:00:00.000Z", autoRenew: true, noticeDeadline: "2027-09-02T00:00:00.000Z" },
    })
    expect((await get(DRAFT)).body.data.suggestion.inForce).toBe(false)
  })

  it("a refusal to renew goes as a PDF by e-mail, is filed sealed, stops the auto-renewal and moves the reminders", async () => {
    as(AUTHOR, "manager")
    const before = await bypass(() => prisma.contractRenewalAlert.findMany({ where: { contractId: CONTRACT, status: "pending" }, select: { daysBeforeExpiry: true } }))
    expect(before.map((a: { daysBeforeExpiry: number }) => a.daysBeforeExpiry).sort((a: number, b: number) => b - a)).toEqual([30, 14, 7])

    const sent = await send({ kind: "non_renewal", lang: "az", via: "email", to: " office@kaspi.test " })
    expect(sent).toMatchObject({ status: 200, body: { data: { number: 1, email: "sent", autoRenewalStopped: true } } })

    // the e-mail: to the address, the PDF attached, the temporary copy gone
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]).toMatchObject({ to: "office@kaspi.test", subject: "Müqavilənin uzadılmaması barədə bildiriş — № XS/2026-0042-B1", filename: "XS-2026-0042-B1.pdf" })
    expect(mail.sent[0].pdf.subarray(0, 5).toString()).toBe("%PDF-")
    expect(mail.sent[0].path.startsWith("/tmp/") || mail.sent[0].path.startsWith(tmpdir())).toBe(true)
    expect(() => readFileSync(mail.sent[0].path)).toThrow()

    // the letter: numbered, frozen, delivered, its PDF a sealed contract file
    const [letter] = await rows()
    expect(letter).toMatchObject({ kind: "non_renewal", number: 1, lang: "az", via: "email", sentTo: "office@kaspi.test", emailStatus: "sent", sentBy: AUTHOR })
    expect(letter.effectiveDate.toISOString()).toBe("2027-10-02T00:00:00.000Z")
    expect(letter.body).toContain("03.10.2026 tarixli XS/2026-0042 nömrəli «Xidmət müqaviləsi» müqaviləsi 02.10.2027 tarixində başa çatdıqdan sonra uzadılmayacaq.")
    const file = await bypass(() => prisma.contractFile.findFirst({ where: { id: letter.fileId } }))
    expect(file).toMatchObject({ purpose: "letter", originalName: "XS-2026-0042-B1.pdf", mimeType: "application/pdf", uploadedBy: AUTHOR, contractId: CONTRACT })
    const stored = readFileSync(path.join(uploadsDir, file.fileName))
    expect(stored.subarray(0, 5).toString()).not.toBe("%PDF-") // sealed on disk
    const { decodeTenantFileBytes } = await import("@/lib/crypto/tenant-file-encryption")
    expect(decodeTenantFileBytes(ORG, stored).equals(mail.sent[0].pdf)).toBe(true)

    // the contract renews no more, and says who stopped it
    const contract = await bypass(() => prisma.contract.findFirst({ where: { id: CONTRACT }, select: { autoRenew: true, autoRenewStoppedBy: true, autoRenewStoppedAt: true, status: true, endDate: true } }))
    expect(contract).toMatchObject({ autoRenew: false, autoRenewStoppedBy: AUTHOR, status: "active" })
    expect(contract.autoRenewStoppedAt.toISOString()).toBe("2026-12-02T09:00:00.000Z")
    // the reminders now count from the end
    const after = await bypass(() => prisma.contractRenewalAlert.findMany({ where: { contractId: CONTRACT, status: "pending" }, orderBy: { daysBeforeExpiry: "desc" }, select: { daysBeforeExpiry: true, dueAt: true } }))
    expect(after.map((a: { daysBeforeExpiry: number }) => a.daysBeforeExpiry)).toEqual([90, 60, 30, 14, 7])
    expect(after.at(-1).dueAt.toISOString().slice(0, 10)).toBe("2027-09-25")

    const audit = await bypass(() => prisma.auditLog.findMany({ where: { entityId: CONTRACT, organizationId: ORG } }))
    expect(audit.map((a: { newValue: { reason?: string } }) => a.newValue?.reason)).toContain("letter_sent")

    // the history names it once — not again as «file added»
    const events = (await call(timeline.GET(req(`/api/v1/contracts/${CONTRACT}/timeline`, "GET"), { params: Promise.resolve({ id: CONTRACT }) }))).body.data
    expect(events.filter((e: { kind: string }) => e.kind === "letter_sent")).toEqual([
      expect.objectContaining({ letter: "non_renewal", number: "XS/2026-0042-B1", via: "email", to: "office@kaspi.test", emailFailed: false, who: "Leyla" }),
    ])
    expect(events.some((e: { kind: string; purpose?: string }) => e.kind === "file_added" && e.purpose === "letter")).toBe(false)
  })

  it("a claim recorded as sent on paper sends nothing; an e-mail that did not go is on record as not delivered", async () => {
    as(AUTHOR, "manager")
    const paper = await send({ kind: "claim", lang: "ru", via: "paper", claimText: "  Не дан доступ к ERP.  " })
    expect(paper).toMatchObject({ status: 200, body: { data: { number: 2, email: null, autoRenewalStopped: false } } })
    expect(mail.sent).toHaveLength(1)
    const claim = (await rows())[1]
    expect(claim).toMatchObject({ kind: "claim", via: "paper", sentTo: null, emailStatus: null, claimText: "Не дан доступ к ERP.", days: 10 })
    expect(claim.effectiveDate.toISOString()).toBe("2026-12-12T00:00:00.000Z")
    expect(claim.body).toContain("Просим устранить это до 12.12.2026 (в течение 10 дней)")

    mail.fail = true
    try {
      const failed = await send({ kind: "termination_notice", lang: "en", via: "email", to: "office@kaspi.test", days: 3 })
      // the notice ends the contract on its day, even though the e-mail did not go: the PDF is there to send another way,
      // and the card withdraws the termination until then
      expect(failed).toMatchObject({ status: 200, body: { data: { number: 3, email: "failed", termination: { date: "2026-12-07", immediate: false } } } })
    } finally {
      mail.fail = false
    }
    expect((await rows())[2]).toMatchObject({ kind: "termination_notice", emailStatus: "failed", days: 3 })
    expect((await rows())[2].effectiveDate.toISOString()).toBe("2026-12-07T00:00:00.000Z")
    const ending = await bypass(() => prisma.contract.findFirst({ where: { id: CONTRACT }, select: { status: true, terminationDate: true, terminationReason: true, closedBy: true, closeNote: true } }))
    expect(ending).toMatchObject({ status: "active", terminationReason: "our_initiative", closedBy: AUTHOR })
    expect(ending.terminationDate.toISOString()).toBe("2026-12-07T00:00:00.000Z")
    expect(ending.closeNote).toContain("XS/2026-0042-B3")
  })

  it("two letters at once get two numbers; the preview stores nothing", async () => {
    as(AUTHOR, "manager")
    const both = await Promise.all([
      send({ kind: "claim", lang: "az", via: "paper", claimText: "Birinci" }),
      send({ kind: "claim", lang: "az", via: "paper", claimText: "İkinci" }),
    ])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both.map((r) => r.body.data.number).sort()).toEqual([4, 5])

    const count = (await rows()).length
    const res = await preview.POST(req(`/api/v1/contracts/${CONTRACT}/letters/preview`, "POST", { kind: "termination_agreement", lang: "az" }), { params: Promise.resolve({ id: CONTRACT }) })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/pdf")
    expect(res.headers.get("content-disposition")).toContain('filename="XS-2026-0042-B6.pdf"')
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-")
    expect((await rows()).length).toBe(count)
  })

  it("a letter about termination ends the contract: a notice schedules it, a proposal by agreement waits on the card for the other side (owner 2026-12-07)", async () => {
    as(AUTHOR, "manager")
    const card = async () => (await call(contractRoute.GET(req(`/api/v1/contracts/${ENDING}`, "GET"), { params: Promise.resolve({ id: ENDING }) }))).body.data
    const state = () => bypass(() => prisma.contract.findFirst({ where: { id: ENDING }, select: { status: true, terminationDate: true, terminationReason: true } }))
    const form = (fields: Record<string, string>) => {
      const body = new FormData()
      for (const [k, v] of Object.entries(fields)) body.set(k, v)
      return new NextRequest(`http://localhost:3000/api/v1/contracts/${ENDING}/terminate`, { method: "POST", body })
    }
    expect((await card()).terminationOffer).toBeNull()

    // a proposal to end it by agreement: nothing ends until the other side agrees — the card offers it with its day
    const proposal = await send({ kind: "termination_agreement", lang: "ru", via: "paper", effectiveDate: "2027-01-01" }, ENDING)
    expect(proposal).toMatchObject({ status: 200, body: { data: { number: 1, termination: null } } })
    expect(await state()).toMatchObject({ status: "active", terminationDate: null })
    expect((await card()).terminationOffer).toEqual({ letterNumber: 1, date: "2027-01-01", letter: "XS/2026-0045-B1" })
    // its day passed without an answer: the proposal is stale, the card stops asking
    clock("2027-01-02T09:00:00Z")
    expect((await card()).terminationOffer).toBeNull()
    clock("2026-12-02T09:00:00Z")

    // they agreed: «Расторгнуть с этой даты» is the ordinary termination, and the offer is gone
    const agreed = await call(terminate.POST(form({ terminationDate: "2027-01-01", reason: "mutual_agreement", note: "По письму № XS/2026-0045-B1" }), { params: Promise.resolve({ id: ENDING }) }))
    expect(agreed).toMatchObject({ status: 200, body: { data: { scheduled: true, terminationDate: "2027-01-01" } } })
    expect((await card()).terminationOffer).toBeNull()

    // a notice while a termination is on record schedules nothing more
    const again = await send({ kind: "termination_notice", lang: "ru", via: "paper", days: 5 }, ENDING)
    expect(again).toMatchObject({ status: 200, body: { data: { number: 2, termination: null } } })
    expect((await state()).terminationDate.toISOString()).toBe("2027-01-01T00:00:00.000Z")

    // withdrawn; a notice whose day falls after the contract's own end schedules nothing — it runs out first
    expect((await call(terminate.DELETE(req(`/api/v1/contracts/${ENDING}/terminate`, "DELETE"), { params: Promise.resolve({ id: ENDING }) }))).status).toBe(200)
    const late = await send({ kind: "termination_notice", lang: "ru", via: "paper", days: 365 }, ENDING)
    expect(late).toMatchObject({ status: 200, body: { data: { number: 3, termination: null } } })
    expect(await state()).toMatchObject({ status: "active", terminationDate: null })

    // a notice dated back so far that its day has come ends the contract at once, as the letter says
    const pastDue = await send({ kind: "termination_notice", lang: "ru", via: "paper", days: 3, letterDate: "2026-11-20" }, ENDING)
    expect(pastDue).toMatchObject({ status: 200, body: { data: { number: 4, termination: { date: "2026-11-25", immediate: true } } } })
    const done = await state()
    expect(done).toMatchObject({ status: "terminated", terminationReason: "our_initiative" })
    expect(done.terminationDate.toISOString()).toBe("2026-11-25T00:00:00.000Z")
    const audit = await bypass(() => prisma.auditLog.findMany({ where: { entityId: ENDING, organizationId: ORG }, orderBy: { createdAt: "asc" } }))
    expect(audit.map((a: { newValue: { reason?: string } }) => a.newValue?.reason)).toContain("terminated")
    expect(audit.find((a: { newValue: { reason?: string } }) => a.newValue?.reason === "terminated").newValue).toMatchObject({ letterNumber: 4, terminationReason: "our_initiative" })
  })

  // Who may send is `withRlsAuth("contracts", "write")`, the same gate as every contract route: not this suite's to prove.
  it("refuses a contract not in force, a missing or mistyped address, a claim without words and another organization", async () => {
    as(AUTHOR, "manager")
    const count = (await rows()).length
    expect(await send({ kind: "claim", lang: "az", via: "paper", claimText: "x" }, DRAFT)).toMatchObject({ status: 409, body: { code: "CONTRACT_NOT_IN_FORCE" } })
    // the preview follows the same rule: no letter PDF of a contract that is not in force
    const early = await preview.POST(req(`/api/v1/contracts/${DRAFT}/letters/preview`, "POST", { kind: "claim", lang: "az", claimText: "x" }), { params: Promise.resolve({ id: DRAFT }) })
    expect({ status: early.status, body: await early.json() }).toMatchObject({ status: 409, body: { code: "CONTRACT_NOT_IN_FORCE" } })
    expect(await send({ kind: "non_renewal", lang: "az", via: "paper" }, NO_END)).toMatchObject({ status: 400, body: { code: "NO_END_DATE" } })
    expect(await send({ kind: "non_renewal", lang: "az", via: "email", to: "" })).toMatchObject({ status: 400, body: { code: "RECIPIENT_REQUIRED" } })
    expect(await send({ kind: "non_renewal", lang: "az", via: "email", to: "office@kaspi" })).toMatchObject({ status: 400, body: { code: "RECIPIENT_INVALID" } })
    expect(await send({ kind: "claim", lang: "az", via: "paper", claimText: "  " })).toMatchObject({ status: 400, body: { code: "CLAIM_REQUIRED" } })
    expect(await send({ kind: "claim", lang: "az", via: "paper", claimText: "x", letterDate: "2028-01-01" })).toMatchObject({ status: 400, body: { code: "LETTER_DATE_INVALID" } })
    expect(await send({ kind: "termination_agreement", lang: "az", via: "paper", effectiveDate: "2026-11-30" })).toMatchObject({ status: 400, body: { code: "EFFECTIVE_BEFORE_LETTER" } })

    expect((await get(FOREIGN)).status).toBe(404)
    expect((await send({ kind: "claim", lang: "az", via: "paper", claimText: "x" }, FOREIGN)).status).toBe(404)
    expect((await rows()).length).toBe(count)
    expect(mail.sent).toHaveLength(2)
  })
  describe("the signature and the stamp", () => {
    // what the settings page makes of a photo: a PNG with the paper turned transparent
    const png = (r: number, g: number, b: number) => {
      const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type), data])
        const frame = Buffer.alloc(8)
        frame.writeUInt32BE(data.length, 0)
        frame.writeUInt32BE(crc32(body), 4)
        return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)])
      }
      const ihdr = Buffer.alloc(13)
      ihdr.writeUInt32BE(3, 0)
      ihdr.writeUInt32BE(3, 4)
      ihdr.set([8, 6, 0, 0, 0], 8)
      const row = Buffer.from([0, r, g, b, 255, 0, 0, 0, 0, r, g, b, 255])
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", ihdr),
        chunk("IDAT", deflateSync(Buffer.concat([row, row, row]))),
        chunk("IEND", Buffer.alloc(0)),
      ])
    }
    const SIGNATURE = png(20, 40, 160)
    const STAMP = png(40, 70, 200)
    const dataUrl = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`
    // each picture with transparency goes into a PDF with one soft mask
    const pictures = (pdf: Buffer) => (pdf.toString("latin1").match(/\/SMask \d+ 0 R/g) ?? []).length
    const PAGE = {
      numberPrefix: "NM-", defaultPaymentTerms: "net15", defaultTaxRate: 0.18, defaultCurrency: "AZN",
      companyName: "Nümunə MMC", companyAddress: "Bakı, Nümunə küç. 1", companyVoen: "1234567890", companyEmail: "info@numune.test",
      companyPhone: "+994 12 000 00 00", companyLogoUrl: "", bankName: "Nümunə Bank", bankCode: "200000", bankSwift: "NUMUAZ22",
      bankAccount: "AZ00NUMU00000000000000000000", bankVoen: "9900000000", bankCorrAccount: "", signerName: "Aytən Quliyeva",
      signerTitle: "Baş direktor", companyStampUrl: "", signerSignatureUrl: "", actSignerName: "", actSignerTitle: "",
      actSignerSignatureUrl: "", termsAndConditions: "", footerNote: "Təşəkkür edirik",
      emailTemplates: {
        az: { greeting: "Salam", body: "Hesab əlavədədir.", closing: "Hörmətlə", note: "" },
        ru: { greeting: "Здравствуйте", body: "Счёт во вложении.", closing: "С уважением", note: "" },
        en: { greeting: "Hello", body: "The invoice is attached.", closing: "Regards", note: "" },
      },
    }
    const save = (payload: Record<string, unknown>) => call(invoiceSettings.PUT(req("/api/v1/settings/invoice", "PUT", payload), { params: Promise.resolve({}) }))
    const read = () => call(invoiceSettings.GET(req("/api/v1/settings/invoice", "GET"), { params: Promise.resolve({}) }))
    const stored = async () => (await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))).settings
    const markPath = (fileName: string) => path.join(process.env.LETTERS_UPLOAD_ROOT!, "private", "company-marks", fileName)
    const open = (url: string, kind: string) => marks.GET(req(url, "GET"), { params: Promise.resolve({ kind }) })

    it("«Настройки → Счета» saves everything its page sends, and only its own key; only an administrator saves", async () => {
      as(ADMIN, "admin")
      const put = await save(PAGE)
      expect(put.status).toBe(200)
      expect(put.body.data).toMatchObject({ signerName: "Aytən Quliyeva", signerTitle: "Baş direktor", numberPrefix: "NM-", companyStampUrl: "", signerSignatureUrl: "" })
      const settings = await stored()
      expect(settings.language).toBe("az")
      expect(settings.invoice).toMatchObject({ signerName: "Aytən Quliyeva", footerNote: "Təşəkkür edirik", emailTemplates: { ru: { greeting: "Здравствуйте" } } })
      expect((await read()).body.data).toMatchObject({ signerName: "Aytən Quliyeva", bankSwift: "NUMUAZ22", emailTemplates: { en: { body: "The invoice is attached." } } })
      // a key the page does not know is still refused — a typo is not saved silently
      expect((await save({ ...PAGE, signerNmae: "x" })).status).toBe(400)

      as(AUTHOR, "manager")
      expect((await save({ ...PAGE, signerName: "Leyla" })).status).toBe(403)
      expect((await stored()).invoice.signerName).toBe("Aytən Quliyeva")
    })

    it("the stamp and the signature are files sealed with the organization's key, which only an administrator opens", async () => {
      as(ADMIN, "admin")
      const put = await save({ ...PAGE, signerSignatureUrl: dataUrl(SIGNATURE), companyStampUrl: dataUrl(STAMP) })
      expect(put.status).toBe(200)
      const { companyStampUrl, signerSignatureUrl } = put.body.data
      expect(companyStampUrl).toMatch(/^\/api\/v1\/settings\/invoice\/marks\/stamp\?v=[0-9a-f]{10}$/)
      expect(signerSignatureUrl).toMatch(/^\/api\/v1\/settings\/invoice\/marks\/signature\?v=[0-9a-f]{10}$/)

      // the settings name the files and hold no picture
      const invoice = (await stored()).invoice
      expect(JSON.stringify(invoice)).not.toContain("data:")
      expect(invoice.companyStampFile).toMatch(new RegExp(`^${ORG}/stamp-[0-9a-f]{16}\\.png$`))
      const onDisk = readFileSync(markPath(invoice.companyStampFile))
      expect(onDisk.subarray(1, 4).toString()).not.toBe("PNG") // sealed
      const { decodeTenantFileBytes } = await import("@/lib/crypto/tenant-file-encryption")
      expect(decodeTenantFileBytes(ORG, onDisk).equals(STAMP)).toBe(true)

      // the page sees it through its address, which no cache keeps
      const shown = await open(companyStampUrl, "stamp")
      expect(shown.status).toBe(200)
      expect(shown.headers.get("content-type")).toBe("image/png")
      expect(shown.headers.get("cache-control")).toBe("private, no-store")
      expect(Buffer.from(await shown.arrayBuffer()).equals(STAMP)).toBe(true)
      expect((await read()).body.data).toMatchObject({ companyStampUrl, signerSignatureUrl, actSignerSignatureUrl: "" })
      expect((await open("/api/v1/settings/invoice/marks/seal", "seal")).status).toBe(404)
      // a manager meets the stamp only on a PDF; another organization has none
      as(AUTHOR, "manager")
      expect((await open(companyStampUrl, "stamp")).status).toBe(403)
      as("user-letters-other-admin", "admin", OTHER)
      expect((await open(companyStampUrl, "stamp")).status).toBe(404)

      // its address sent back keeps the file; a value that is not a picture is refused and changes nothing
      as(ADMIN, "admin")
      expect((await save({ ...PAGE, companyStampUrl, signerSignatureUrl })).status).toBe(200)
      expect((await stored()).invoice.companyStampFile).toBe(invoice.companyStampFile)
      expect(await save({ ...PAGE, companyStampUrl: "https://example.test/stamp.png", signerSignatureUrl })).toMatchObject({ status: 400, body: { code: "MARK_INVALID", field: "companyStampUrl" } })
      expect(await save({ ...PAGE, companyStampUrl: dataUrl(Buffer.from("GIF89a-not-a-stamp")), signerSignatureUrl })).toMatchObject({ status: 400, body: { code: "MARK_INVALID" } })
      expect((await stored()).invoice).toMatchObject({ companyStampFile: invoice.companyStampFile, signerSignatureFile: invoice.signerSignatureFile })
    })

    it("a letter by e-mail carries the signature and the stamp, one for paper neither; the dialog says which and who may change it", async () => {
      as(AUTHOR, "manager")
      const suggestion = (await get()).body.data.suggestion
      expect(suggestion.marks).toEqual({ signature: true, stamp: true, canChange: false })
      expect(suggestion.parties.our).toMatchObject({ name: "Nümunə MMC", director: "Aytən Quliyeva", title: "Baş direktor" })
      as(ADMIN, "admin")
      expect((await get()).body.data.suggestion.marks.canChange).toBe(true)

      as(AUTHOR, "manager")
      const before = mail.sent.length
      expect((await send({ kind: "claim", lang: "az", via: "email", to: "office@kaspi.test", claimText: "Gecikmə" })).status).toBe(200)
      expect(mail.sent).toHaveLength(before + 1)
      expect(pictures(mail.sent.at(-1)!.pdf)).toBe(2)
      const emailed = (await rows()).at(-1)
      expect(emailed.body).toContain("Baş direktor ____________ Aytən Quliyeva")
      // the copy filed with the contract is the PDF that went
      const { decodeTenantFileBytes } = await import("@/lib/crypto/tenant-file-encryption")
      const filed = async (fileId: string) => {
        const file = await bypass(() => prisma.contractFile.findFirst({ where: { id: fileId } }))
        return decodeTenantFileBytes(ORG, readFileSync(path.join(uploadsDir, file.fileName)))
      }
      expect((await filed(emailed.fileId)).equals(mail.sent.at(-1)!.pdf)).toBe(true)

      expect((await send({ kind: "claim", lang: "az", via: "paper", claimText: "Gecikmə" })).status).toBe(200)
      expect(pictures(await filed((await rows()).at(-1).fileId))).toBe(0)

      const look = async (via: string) => {
        const res = await preview.POST(req(`/api/v1/contracts/${CONTRACT}/letters/preview`, "POST", { kind: "claim", lang: "az", claimText: "x", via }), { params: Promise.resolve({ id: CONTRACT }) })
        expect(res.status).toBe(200)
        return Buffer.from(await res.arrayBuffer())
      }
      // the preview is never the signed letter: nothing is recorded by it, so it carries neither picture —
      // whatever `via` says, and when `via` is left out
      expect(pictures(await look("email"))).toBe(0)
      expect(pictures(await look("paper"))).toBe(0)
      const unsaid = await preview.POST(req(`/api/v1/contracts/${CONTRACT}/letters/preview`, "POST", { kind: "claim", lang: "az", claimText: "x" }), { params: Promise.resolve({ id: CONTRACT }) })
      expect(pictures(Buffer.from(await unsaid.arrayBuffer()))).toBe(0)
    })

    it("a stamp taken away is gone from the disk, and a letter by e-mail goes with the signature only", async () => {
      as(ADMIN, "admin")
      const invoice = (await stored()).invoice
      const shown = (await read()).body.data
      expect((await save({ ...PAGE, companyStampUrl: "", signerSignatureUrl: shown.signerSignatureUrl })).status).toBe(200)
      const after = (await stored()).invoice
      expect(after.companyStampFile).toBeUndefined()
      expect(after.signerSignatureFile).toBe(invoice.signerSignatureFile)
      expect(() => readFileSync(markPath(invoice.companyStampFile))).toThrow()
      expect((await read()).body.data.companyStampUrl).toBe("")

      as(AUTHOR, "manager")
      expect((await get()).body.data.suggestion.marks).toEqual({ signature: true, stamp: false, canChange: false })
      expect((await send({ kind: "claim", lang: "az", via: "email", to: "office@kaspi.test", claimText: "Gecikmə" })).status).toBe(200)
      expect(pictures(mail.sent.at(-1)!.pdf)).toBe(1)
    })
  })
})
