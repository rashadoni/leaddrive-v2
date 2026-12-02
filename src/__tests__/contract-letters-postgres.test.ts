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
  return { ...actual, runtimePublicUploadDirectory: (subdir: string) => nodePath.join(process.env.LETTERS_UPLOAD_ROOT!, subdir) }
})
if (scratch) process.env.LETTERS_UPLOAD_ROOT = mkdtempSync(path.join(tmpdir(), "letters-uploads-"))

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
const CONTRACT = "ctr-letters-main"
const DRAFT = "ctr-letters-draft"
const NO_END = "ctr-letters-open-ended"
const FOREIGN = "ctr-letters-foreign"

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
      await prisma.company.create({ data: { id: "co-letters", organizationId: ORG, name: "Kaspi Logistika MMC", director: "R. Quliyev", email: "office@kaspi.test" } })
      for (const [id, org, status, number, endDate] of [
        [CONTRACT, ORG, "active", "XS/2026-0042", "2027-10-02"],
        [DRAFT, ORG, "draft", "XS/2026-0043", "2027-10-02"],
        [NO_END, ORG, "active", "XS/2026-0044", null],
        [FOREIGN, OTHER, "active", "X-1", "2027-10-02"],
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
      expect(failed).toMatchObject({ status: 200, body: { data: { number: 3, email: "failed" } } })
    } finally {
      mail.fail = false
    }
    expect((await rows())[2]).toMatchObject({ kind: "termination_notice", emailStatus: "failed", days: 3 })
    expect((await rows())[2].effectiveDate.toISOString()).toBe("2026-12-07T00:00:00.000Z")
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

  // Who may send is `withRlsAuth("contracts", "write")`, the same gate as every contract route: not this suite's to prove.
  it("refuses a contract not in force, a missing or mistyped address, a claim without words and another organization", async () => {
    as(AUTHOR, "manager")
    const count = (await rows()).length
    expect(await send({ kind: "claim", lang: "az", via: "paper", claimText: "x" }, DRAFT)).toMatchObject({ status: 409, body: { code: "CONTRACT_NOT_IN_FORCE" } })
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
})
