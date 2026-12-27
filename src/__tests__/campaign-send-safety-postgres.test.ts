/**
 * Campaign sends against a real Postgres: who a campaign reaches, what each
 * letter says, how a recipient leaves the list, and that nothing goes out twice.
 *
 * Stood in for: Resend (`fetch` to api.resend.com — every campaign letter goes
 * there, so what it receives is what a recipient would read), the SMS provider
 * (`@/lib/sms`) and the notification fan-out. Everything on our side is real —
 * the send route and the campaign PUT under the tenant scope, the segment
 * reader, `sendEmail` with its opt-out check and click tracking, the one-click
 * unsubscribe route and the A/B winner job. The campaign wizard's routes too:
 * its context, the «who gets it» preview, the test to oneself, and the letter
 * it writes as words, drawn by the send. And «Почта компании» (owner 2026-12-05,
 * «Только своя почта» → «Да, через домен»): the settings routes and the schedule's
 * checks, with Resend's Domains API and public DNS stood in — a campaign leaves only
 * from the company's proven domain, even on a host whose shared sender works.
 *
 * Set CAMPAIGN_SEND_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55502:5432 postgres:16
 *   CAMPAIGN_SEND_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55502/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the
 * deploy («Campaign send database gate»), where CAMPAIGN_SEND_DB_GATE=required
 * turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CAMPAIGN_SEND_TEST_DATABASE_URL
if (!adminUrl && process.env.CAMPAIGN_SEND_DB_GATE === "required") {
  throw new Error("CAMPAIGN_SEND_TEST_DATABASE_URL is required by the campaign send database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "campaign-send-test-secret"
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.RESEND_API_KEY = "re_test"
  process.env.EMAIL_FROM_ADDRESS = "news@mail.test"
  const admin = process.env.CAMPAIGN_SEND_TEST_DATABASE_URL
  if (!admin) return null
  const name = `campaign_send_${process.pid}`
  const url = new URL(admin)
  url.pathname = `/${name}`
  process.env.DATABASE_URL = url.toString()
  return { name, url: url.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

const sms = vi.hoisted(() => ({ sent: [] as { to: string; message: string }[] }))
vi.mock("@/lib/sms", () => ({
  isSmsConfigured: vi.fn(async () => true),
  sendSms: vi.fn(async (opts: { to: string; message: string }) => {
    sms.sent.push({ to: opts.to, message: opts.message })
    return { success: true, messageId: `sms-${sms.sent.length}` }
  }),
}))

const notices = vi.hoisted(() => ({ list: [] as { title: string; message: string; userId?: string; entityType?: string; email?: boolean }[] }))
vi.mock("@/lib/notifications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/notifications")>()
  return {
    ...actual,
    createNotification: vi.fn(async (args: { title: string; message: string; userId?: string; entityType?: string; email?: boolean }) => {
      notices.list.push({ title: args.title, message: args.message, userId: args.userId, entityType: args.entityType, email: args.email })
      return null
    }),
  }
})

/** Public DNS, stood in: the records a registrar has published, by `type name`. */
const dns = vi.hoisted(() => ({ visible: new Set<string>() }))
vi.mock("@/lib/company-mail/dns-check", () => ({
  lookAtRecords: vi.fn(async (records: { type: string; name: string }[]) =>
    records.map((record) => ({ ...record, seen: dns.visible.has(`${record.type} ${record.name}`) ? "found" : "missing" }))),
}))

const ROOT = process.cwd()
const ORG = "org-mail"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "campaign-send-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

/* ─── Resend, stood in ───────────────────────────────────────────────── */

type Letter = { to: string; from: string; replyTo: string | null; subject: string; html: string; headers: Record<string, string> }
type ProviderRecord = { record: string; name: string; type: string; value: string; priority?: number; status: string }
type ProviderDomain = { id: string; name: string; region: string; status: string; records: ProviderRecord[] }
const resend = vi.hoisted(() => ({
  letters: [] as Letter[],
  /** Domains at the provider, by id. */
  domains: new Map<string, ProviderDomain>(),
  /** Names another account of the provider already holds. */
  heldElsewhere: new Set<string>(),
  /** What the provider answers when asked to verify: its records proven, or not yet. */
  verifies: true,
  calls: [] as string[],
  seq: 0,
}))

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

async function fakeResend(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  const method = (init?.method || "GET").toUpperCase()
  if (url.origin !== "https://api.resend.com") throw new Error(`unexpected fetch ${url.href}`)
  resend.calls.push(`${method} ${url.pathname}`)
  if (url.pathname === "/emails" && method === "POST") {
    const body = JSON.parse(String(init?.body)) as { to: string; from: string; reply_to?: string; subject: string; html: string; headers?: Record<string, string> }
    resend.letters.push({ to: body.to, from: body.from, replyTo: body.reply_to ?? null, subject: body.subject, html: body.html, headers: body.headers ?? {} })
    return json(200, { id: `re_${resend.letters.length}` })
  }
  if (url.pathname === "/domains" && method === "POST") {
    const body = JSON.parse(String(init?.body)) as { name: string; region: string }
    if (resend.heldElsewhere.has(body.name)) return json(403, { name: "validation_error", message: `The domain ${body.name} has already been registered.` })
    const domain: ProviderDomain = {
      id: `dom_${++resend.seq}`,
      name: body.name,
      region: body.region,
      status: "not_started",
      records: [
        { record: "DKIM", name: "resend._domainkey", type: "TXT", value: `p=MIGfMA0GCSq${resend.seq}`, status: "not_started" },
        { record: "SPF", name: "send", type: "MX", value: `feedback-smtp.${body.region}.amazonses.com`, priority: 10, status: "not_started" },
        { record: "SPF", name: "send", type: "TXT", value: "v=spf1 include:amazonses.com ~all", status: "not_started" },
      ],
    }
    resend.domains.set(domain.id, domain)
    return json(201, domain)
  }
  const match = url.pathname.match(/^\/domains\/([^/]+)(\/verify)?$/)
  const domain = match ? resend.domains.get(decodeURIComponent(match[1])) : undefined
  if (match && !domain) return json(404, { name: "not_found", message: "Domain not found" })
  if (domain && match![2] && method === "POST") {
    if (resend.verifies) {
      domain.status = "verified"
      for (const record of domain.records) record.status = "verified"
    } else {
      domain.status = "pending"
    }
    return json(200, { object: "domain", id: domain.id })
  }
  if (domain && method === "GET") return json(200, domain)
  if (domain && method === "DELETE") {
    resend.domains.delete(domain.id)
    return json(200, { object: "domain", id: domain.id, deleted: true })
  }
  throw new Error(`unexpected fetch ${method} ${url.href}`)
}

const request = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("campaign sends on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let send!: typeof import("@/app/api/v1/campaigns/[id]/send/route").POST
  let update!: typeof import("@/app/api/v1/campaigns/[id]/route").PUT
  let addVariant!: typeof import("@/app/api/v1/campaigns/[id]/variants/route").POST
  let oneClick!: typeof import("@/app/api/v1/public/sequence-unsubscribe/route").POST
  let runWinners!: typeof import("@/lib/campaigns/ab-test-winner").runAbTestWinners
  let eligibility!: typeof import("@/app/api/v1/campaigns/eligibility/route").POST
  let testSend!: typeof import("@/app/api/v1/campaigns/[id]/test-send/route").POST
  let wizardContext!: typeof import("@/app/api/v1/campaigns/wizard/route").GET
  let segmentId = ""
  let templateId = ""
  let campaignSeq = 0

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    // `db push` knows no CHECK: the company mail's come from its migration, as written there.
    const mailMigration = readFileSync(path.join(ROOT, "prisma/migrations/20270122090000_org_mail_domains/migration.sql"), "utf8")
    const checks = [...mailMigration.matchAll(/CONSTRAINT "(org_mail_domains_\w+_check)" (CHECK \(.*\)),?$/gm)]
    expect(checks.map((check) => check[1]).sort()).toEqual([
      "org_mail_domains_domain_check", "org_mail_domains_from_check", "org_mail_domains_status_check", "org_mail_domains_verified_check",
    ])
    prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env,
      checks.map((check) => `ALTER TABLE "org_mail_domains" ADD CONSTRAINT "${check[1]}" ${check[2]};`).join("\n"))
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    send = (await import("@/app/api/v1/campaigns/[id]/send/route")).POST
    update = (await import("@/app/api/v1/campaigns/[id]/route")).PUT
    addVariant = (await import("@/app/api/v1/campaigns/[id]/variants/route")).POST
    oneClick = (await import("@/app/api/v1/public/sequence-unsubscribe/route")).POST
    runWinners = (await import("@/lib/campaigns/ab-test-winner")).runAbTestWinners
    eligibility = (await import("@/app/api/v1/campaigns/eligibility/route")).POST
    testSend = (await import("@/app/api/v1/campaigns/[id]/test-send/route")).POST
    wizardContext = (await import("@/app/api/v1/campaigns/wizard/route")).GET

    await bypass(async () => {
      await prisma.organization.create({
        data: { id: ORG, name: "Kafe Bakı", slug: "kafe-mail", settings: { language: "ru" }, modules: { crm: true, marketing: true, settings: true } },
      })
      await prisma.user.create({ data: { id: "user-leyla", organizationId: ORG, email: "leyla@kafe.test", name: "Leyla Həsənova", passwordHash: "-", role: "admin" } })
      // The café's own domain, proven: its campaigns leave from salam@kafe.test, replies go to the manager.
      await prisma.orgMailDomain.create({
        data: {
          organizationId: ORG, domain: "kafe.test", providerDomainId: "dom_kafe", fromEmail: "salam@kafe.test", fromName: "Kafe Bakı",
          replyTo: "menecer@kafe.test", status: "verified", verifiedAt: new Date(), checkedAt: new Date(), records: [],
        },
      })
      resend.domains.set("dom_kafe", {
        id: "dom_kafe", name: "kafe.test", region: "eu-west-1", status: "verified",
        records: [{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=KAFE", status: "verified" }],
      })
      const company = await prisma.company.create({ data: { organizationId: ORG, name: "Nərgiz MMC" } })
      await prisma.contact.createMany({
        data: [
          { id: "c-anar", organizationId: ORG, fullName: "Anar", email: "anar@x.test", phone: "+994501112233", tags: ["vip"], companyId: company.id },
          { id: "c-bela", organizationId: ORG, fullName: "Bela", email: "bela@x.test", phone: "050 111 22 44", tags: [] },
          { id: "c-cavid", organizationId: ORG, fullName: "Cavid", email: "Shared@x.test", tags: ["vip"] },
          { id: "c-dina", organizationId: ORG, fullName: "Dina", email: "dina@x.test", tags: ["vip"] },
          { id: "c-elnur", organizationId: ORG, fullName: "Elnur", email: "elnur@x.test", tags: ["vip"] },
        ],
      })
      // Dina turned e-mail off on her card; Anar turned SMS off.
      await prisma.channelPreference.createMany({
        data: [
          { organizationId: ORG, contactId: "c-dina", channel: "email", isOptedIn: false },
          { organizationId: ORG, contactId: "c-anar", channel: "sms", isOptedIn: false },
        ],
      })
      // Elnur left the list from an earlier letter; Bela answered STOP to an SMS.
      await prisma.surveyUnsubscribe.createMany({
        data: [
          { organizationId: ORG, email: "elnur@x.test", surveyId: null, reason: "unsubscribe_page" },
          { organizationId: ORG, phone: "+994501112244", surveyId: null, reason: "sms_stop" },
        ],
      })
      await prisma.lead.createMany({
        data: [
          { id: "l-shared", organizationId: ORG, contactName: "Cavid (lead)", email: "shared@x.test" },
          { id: "l-fuad", organizationId: ORG, contactName: "Fuad", email: "fuad@x.test", phone: "+994507778899", companyName: "Fuad Ltd" },
        ],
      })
      const segment = await prisma.contactSegment.create({ data: { organizationId: ORG, name: "VIP", conditions: { tag: "vip" } } })
      segmentId = segment.id
      const template = await prisma.emailTemplate.create({
        data: {
          organizationId: ORG,
          name: "Offer",
          htmlBody: '<html><body><p>Salam, {{client_name}} ({{company}})!</p><p><a href="https://kafe.test/menu">Menyu</a></p><p>{{manager_name}}, {{month}} {{year}}</p></body></html>',
        },
      })
      templateId = template.id
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
  }, 60_000)

  beforeEach(() => {
    resend.letters = []
    resend.calls = []
    sms.sent = []
    notices.list = []
    vi.stubGlobal("fetch", vi.fn(fakeResend))
    session.current = { user: { id: "user-leyla", organizationId: ORG, role: "admin", email: "leyla@kafe.test", name: "Leyla Həsənova" } }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function campaign(data: Record<string, unknown>) {
    return bypass(() => prisma.campaign.create({
      data: {
        id: `camp-${++campaignSeq}`,
        organizationId: ORG,
        name: `Campaign ${campaignSeq}`,
        type: "email",
        status: "draft",
        subject: "Yeni menyu, {{client_name}}",
        templateId,
        recipientMode: "all",
        createdBy: "user-leyla",
        ...data,
      } as never,
    }))
  }

  const sendNow = (id: string) => send(request("POST", `/api/v1/campaigns/${id}/send`), { params: Promise.resolve({ id }) })
  const statusOf = async (id: string) => (await bypass(() => prisma.campaign.findFirst({ where: { id } })))?.status
  const addresses = () => resend.letters.map((letter) => letter.to.toLowerCase()).sort()

  it("a segment reaches exactly the people its page counts, and each letter is filled and can be left", async () => {
    const row = await campaign({ recipientMode: "segment", segmentId })
    const res = await sendNow(row.id)
    expect(res.status).toBe(200)

    // Tag «vip»: Anar, Cavid, Dina, Elnur. Dina turned e-mail off; Elnur left the
    // list. Bela has no tag — before, a segment read only six conditions and she got it.
    expect(addresses()).toEqual(["anar@x.test", "shared@x.test"])
    const anar = resend.letters.find((letter) => letter.to === "anar@x.test")!
    // From the café's own proven address, not the platform's shared one; answers go where it said.
    expect(anar.from).toBe('"Kafe Bakı" <salam@kafe.test>')
    expect(anar.replyTo).toBe("menecer@kafe.test")
    expect(resend.letters.every((letter) => letter.from === anar.from)).toBe(true)
    expect(anar.subject).toBe("Yeni menyu, Anar")
    expect(anar.html).toContain("Salam, Anar (Nərgiz MMC)!")
    expect(anar.html).toContain("Leyla Həsənova,")
    expect(anar.html).not.toContain("LeadDrive Team")
    expect(anar.html).not.toMatch(/\{\{\s*\w+\s*\}\}/)

    // The footer link, in the organization's language, is not a tracked click;
    // the campaign link is.
    expect(anar.html).toContain("Не хотите получать эти письма — отпишитесь")
    expect(anar.html).toMatch(/href="https:\/\/app\.test\/unsubscribe\?o=org-mail&amp;e=anar%40x\.test&amp;t=[^"]+"|href="https:\/\/app\.test\/unsubscribe\?o=org-mail&e=anar%40x\.test&t=[^"]+"/)
    expect(anar.html).toContain("/api/v1/tracking/click?")
    expect(anar.html).not.toMatch(/tracking\/click\?[^"]*unsubscribe/)
    expect(anar.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
    expect(anar.headers["List-Unsubscribe"]).toMatch(/^<https:\/\/app\.test\/api\/v1\/public\/sequence-unsubscribe\?/)

    const sent = await bypass(() => prisma.campaign.findFirst({ where: { id: row.id } }))
    expect(sent?.status).toBe("sent")
    expect(sent?.totalSent).toBe(2)
    expect(sent?.totalUnsubscribed).toBe(1)
  })

  it("the one-click header takes the address off every later campaign", async () => {
    const first = await campaign({ recipientMode: "segment", segmentId })
    await sendNow(first.id)
    const header = resend.letters.find((letter) => letter.to === "anar@x.test")!.headers["List-Unsubscribe"]
    const target = header.slice(1, -1).replace("https://app.test", "http://localhost:3000")
    const click = await oneClick(new NextRequest(target, { method: "POST", headers: { "x-forwarded-for": "10.1.1.1" } }))
    expect(click.status).toBe(200)

    resend.letters = []
    const second = await campaign({ recipientMode: "segment", segmentId })
    await sendNow(second.id)
    expect(addresses()).toEqual(["shared@x.test"])
    // Anar is back for the next tests.
    await bypass(() => prisma.surveyUnsubscribe.deleteMany({ where: { organizationId: ORG, email: "anar@x.test" } }))
  })

  it("a deleted segment, or none chosen, sends nothing and leaves a draft", async () => {
    const gone = await bypass(() => prisma.contactSegment.create({ data: { organizationId: ORG, name: "Old", conditions: { tag: "old" } } }))
    const deleted = await campaign({ recipientMode: "segment", segmentId: gone.id })
    await bypass(() => prisma.contactSegment.delete({ where: { id: gone.id } }))
    const unset = await campaign({ recipientMode: "segment", segmentId: null })
    const noSource = await campaign({ recipientMode: "source", recipientSource: null })

    for (const [row, code] of [[deleted, "SEGMENT_MISSING"], [unset, "SEGMENT_MISSING"], [noSource, "SOURCE_MISSING"]] as const) {
      const res = await sendNow(row.id)
      expect(res.status).toBe(422)
      expect((await res.json()).code).toBe(code)
      expect(await statusOf(row.id)).toBe("draft")
    }
    expect(resend.letters).toHaveLength(0)
  })

  it("contacts and leads with one address get one letter", async () => {
    const row = await campaign({ recipientMode: "all" })
    await sendNow(row.id)
    // Cavid (contact) and his lead share an address, written in two cases.
    expect(addresses()).toEqual(["anar@x.test", "bela@x.test", "fuad@x.test", "shared@x.test"])
    const fuad = resend.letters.find((letter) => letter.to === "fuad@x.test")!
    expect(fuad.html).toContain("Salam, Fuad (Fuad Ltd)!")
    const log = await bypass(() => prisma.emailLog.findFirst({ where: { campaignId: row.id, toEmail: "fuad@x.test" } }))
    expect(log?.leadId).toBe("l-fuad")
    expect(log?.contactId).toBeNull()
  })

  it("a field nobody fills stops the send before the first letter", async () => {
    const template = await bypass(() => prisma.emailTemplate.create({
      data: { organizationId: ORG, name: "Old one", htmlBody: "<p>{{client_name}}, {{ service }} və {{upcoming}}</p>" },
    }))
    const row = await campaign({ templateId: template.id })
    const res = await sendNow(row.id)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.code).toBe("UNFILLED_FIELDS")
    expect(body.fields).toEqual(["service", "upcoming"])
    expect(resend.letters).toHaveLength(0)
    expect(await statusOf(row.id)).toBe("draft")
  })

  it("SMS skips a card that turned SMS off and a number that answered STOP, and fills the fields", async () => {
    const row = await campaign({ type: "sms", subject: "{{client_name}}, yeni menyu bu gün!", templateId: null })
    const res = await sendNow(row.id)
    expect(res.status).toBe(200)
    // Anar: SMS off on his card. Bela: answered STOP from «+994 50 111 22 44»,
    // stored as «050 111 22 44» on her card. Fuad is a lead and gets it.
    expect(sms.sent).toEqual([{ to: "+994507778899", message: "Fuad, yeni menyu bu gün!" }])
  })

  it("SMS «leads only» goes to leads, not to every contact with a phone", async () => {
    await bypass(() => prisma.contact.create({ data: { id: "c-gunel", organizationId: ORG, fullName: "Günel", phone: "+994553334455" } }))
    const row = await campaign({ type: "sms", subject: "Salam!", templateId: null, recipientMode: "leads" })
    await sendNow(row.id)
    expect(sms.sent.map((message) => message.to)).toEqual(["+994507778899"])
    await bypass(() => prisma.contact.delete({ where: { id: "c-gunel" } }))
  })

  it("a sent campaign cannot be made a draft again, nor sent twice", async () => {
    const row = await campaign({ recipientMode: "segment", segmentId })
    await sendNow(row.id)
    expect(resend.letters).toHaveLength(2)

    const back = await update(request("PUT", `/api/v1/campaigns/${row.id}`, { name: row.name, status: "draft", subject: "x" }), { params: Promise.resolve({ id: row.id }) })
    expect(back.status).toBe(409)
    expect((await back.json()).code).toBe("CAMPAIGN_STARTED")
    expect(await statusOf(row.id)).toBe("sent")

    const variant = await addVariant(request("POST", `/api/v1/campaigns/${row.id}/variants`, { name: "C" }), { params: Promise.resolve({ id: row.id }) })
    expect(variant.status).toBe(409)

    const renamed = await update(request("PUT", `/api/v1/campaigns/${row.id}`, { name: "Menu — November", description: "done", budget: 50 }), { params: Promise.resolve({ id: row.id }) })
    expect(renamed.status).toBe(200)

    const again = await sendNow(row.id)
    expect(again.status).toBe(409)
    expect((await again.json()).code).toBe("CAMPAIGN_STARTED")
    expect(resend.letters).toHaveLength(2)
  })

  it("the A/B winner goes to the rest — leads included — once, under two overlapping runs", async () => {
    const row = await campaign({ recipientMode: "all", isAbTest: true, testPercentage: 50, testDurationHours: 4, winnerCriteria: "open_rate" })
    const [variantA, variantB] = await bypass(async () => [
      await prisma.campaignVariant.create({ data: { campaignId: row.id, name: "A", subject: "A: {{client_name}}", percentage: 50, createdAt: new Date(Date.now() - 2000) } }),
      await prisma.campaignVariant.create({ data: { campaignId: row.id, name: "B", subject: "B: {{client_name}}", percentage: 50, createdAt: new Date(Date.now() - 1000) } }),
    ])

    // No shuffle: contacts first, the lead last — so the lead is in the rest.
    vi.spyOn(Math, "random").mockReturnValue(0.999)
    const res = await sendNow(row.id)
    expect(res.status).toBe(200)
    // Recipients: Anar, Bela, Cavid/lead (one address), Elnur (left the list), Fuad.
    // Test part = 50 % of 5 → 2 (Anar → A, Bela → B); the rest = 3.
    expect(await statusOf(row.id)).toBe("ab_testing")
    expect(resend.letters.map((letter) => letter.subject).sort()).toEqual(["A: Anar", "B: Bela"])
    const testAddresses = addresses()

    // B was opened, A was not.
    await bypass(() => prisma.campaignVariant.update({ where: { id: variantB.id }, data: { totalOpened: 1 } }))

    // Before the test time is over nothing happens.
    resend.letters = []
    expect((await runWinners(new Date(Date.now() + 3 * 3_600_000))).due).toBe(0)
    expect(resend.letters).toHaveLength(0)

    const later = new Date(Date.now() + 5 * 3_600_000)
    const [one, two] = await Promise.all([runWinners(later), runWinners(later)])
    expect(one.sent + two.sent).toBe(1)

    // The rest: Cavid's address and Fuad (a lead); Elnur left the list.
    expect(addresses()).toEqual(["fuad@x.test", "shared@x.test"])
    expect(resend.letters.every((letter) => letter.subject.startsWith("B: "))).toBe(true)
    expect(addresses().some((address) => testAddresses.includes(address))).toBe(false)
    const leadLog = await bypass(() => prisma.emailLog.findFirst({ where: { campaignId: row.id, toEmail: "fuad@x.test" } }))
    expect(leadLog?.leadId).toBe("l-fuad")
    expect(leadLog?.variantId).toBe(variantB.id)

    const done = await bypass(() => prisma.campaign.findFirst({ where: { id: row.id }, include: { variants: true } }))
    expect(done?.status).toBe("sent")
    expect(done?.winnerSelectedAt).not.toBeNull()
    expect(done?.totalSent).toBe(4)
    expect(done?.variants.find((variant: { id: string }) => variant.id === variantB.id)?.isWinner).toBe(true)
    expect(done?.variants.find((variant: { id: string }) => variant.id === variantA.id)?.isWinner).toBe(false)
    expect(notices.list.some((notice) => notice.title === `A/B-тест завершён: ${row.name}`)).toBe(true)

    // A later run finds nothing to do.
    resend.letters = []
    expect((await runWinners(new Date(later.getTime() + 60_000))).due).toBe(0)
    expect(resend.letters).toHaveLength(0)
  })

  /* ─── The campaign wizard ──────────────────────────────────────────── */

  const WIZARD_LETTER = {
    kind: "offer",
    heading: "Скидка до конца месяца",
    body: "Скидка 10% & <b>подарок</b>\nЖдём вас",
    buttonText: "Открыть меню",
    buttonUrl: "https://kafe.test/menu",
    preheader: "Только для своих",
  }

  function wizardCampaign(letter: Record<string, unknown> = WIZARD_LETTER, data: Record<string, unknown> = {}) {
    return campaign({ templateId: null, subject: "Скидка для вас, {{client_name}}", flowData: { wizard: true, emailLetter: letter }, ...data })
  }

  const preview = async (body: Record<string, unknown>) => {
    const res = await eligibility(request("POST", "/api/v1/campaigns/eligibility", { type: "email", ...body }))
    return { status: res.status, body: await res.json() }
  }

  /**
   * The café's domain not proven for one case — still waiting for its records — while the platform's shared
   * sender is configured and would take any letter: a campaign must not leave through it.
   */
  async function withDomainPending<T>(run: () => Promise<T>): Promise<T> {
    await bypass(() => prisma.orgMailDomain.update({ where: { organizationId: ORG }, data: { status: "pending" } }))
    try {
      return await run()
    } finally {
      await bypass(() => prisma.orgMailDomain.update({ where: { organizationId: ORG }, data: { status: "verified" } }))
    }
  }

  it("the wizard's context: where the mail leaves from, the groups with their size, the person's own address", async () => {
    const res = await wizardContext(request("GET", "/api/v1/campaigns/wizard"))
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.sender).toEqual({ ready: true, via: "domain", fromName: "Kafe Bakı", fromEmail: "salam@kafe.test", replyTo: "menecer@kafe.test" })
    expect(data.locale).toBe("ru")
    expect(data.company).toMatchObject({ companyName: "Kafe Bakı" })
    expect(data.me).toEqual({ email: "leyla@kafe.test", name: "Leyla Həsənova" })
    expect(data.canConnectMail).toBe(true)
    // Five contacts and two leads; VIP is the four tagged «vip».
    expect(data.groups).toEqual([
      { id: "all", kind: "all", name: null, size: 7 },
      { id: segmentId, kind: "segment", name: "VIP", size: 4 },
    ])
    expect(data.templates.map((template: { name: string }) => template.name)).toContain("Offer")

    const waiting = await withDomainPending(async () => (await (await wizardContext(request("GET", "/api/v1/campaigns/wizard"))).json()).data.sender)
    expect(waiting).toEqual({
      ready: false, via: null, fromName: "Kafe Bakı", fromEmail: null,
      connection: { status: "pending", domain: "kafe.test", fromEmail: "salam@kafe.test" },
    })
  })

  it("«who gets it» counts the people the send then reaches — and a wizard letter goes as the wizard drew it", async () => {
    await bypass(() => prisma.contact.createMany({
      data: [
        { id: "c-hasan", organizationId: ORG, fullName: "", email: "noname@x.test" },
        { id: "c-ilkin", organizationId: ORG, fullName: "İlkin" },
      ],
    }))
    try {
      const counted = await preview({ recipientMode: "all" })
      expect(counted.status).toBe(200)
      // Seven contacts and two leads. İlkin has no address, Dina turned e-mail
      // off, Cavid's lead repeats his address, Elnur left the list.
      expect(counted.body.data).toMatchObject({ channel: "email", total: 9, eligible: 5, noAddress: 1, refused: 1, duplicates: 1, unsubscribed: 1, noName: 1 })

      const vip = await preview({ recipientMode: "segment", segmentId })
      expect(vip.body.data).toMatchObject({ total: 4, eligible: 2, refused: 1, unsubscribed: 1 })
      const missing = await preview({ recipientMode: "segment", segmentId: "" })
      expect(missing.status).toBe(422)
      expect(missing.body.code).toBe("SEGMENT_MISSING")

      const row = await wizardCampaign()
      const res = await sendNow(row.id)
      expect(res.status).toBe(200)
      expect(resend.letters).toHaveLength(counted.body.data.eligible)
      expect(addresses()).toEqual(["anar@x.test", "bela@x.test", "fuad@x.test", "noname@x.test", "shared@x.test"])

      const anar = resend.letters.find((letter) => letter.to === "anar@x.test")!
      expect(anar.subject).toBe("Скидка для вас, Anar")
      expect(anar.html).toContain("Только для своих")
      expect(anar.html).toContain("Скидка до конца месяца")
      expect(anar.html).toContain("Здравствуйте, Anar!")
      // The words are text, not markup: what the person typed cannot become HTML.
      expect(anar.html).toContain("Скидка 10% &amp; &lt;b&gt;подарок&lt;/b&gt;")
      expect(anar.html).not.toContain("<b>подарок")
      expect(anar.html).toMatch(/подарок&lt;\/b&gt;<br\s*\/?>Ждём вас/)
      // The button opens the address through the click tracking.
      expect(anar.html).toContain("Открыть меню")
      expect(anar.html).toContain(`url=${encodeURIComponent("https://kafe.test/menu")}`)
      // The foot: the company, then the way out.
      expect(anar.html).toContain("Kafe Bakı")
      expect(anar.html).toContain("Не хотите получать эти письма — отпишитесь")
      expect(anar.html.indexOf("Kafe Bakı", anar.html.indexOf("Ждём вас"))).toBeLessThan(anar.html.indexOf("Не хотите получать"))
      expect(anar.html).not.toMatch(/\{\{\s*\w+\s*\}\}/)

      // No name on the card: the plain greeting, never «Здравствуйте, !».
      const nameless = resend.letters.find((letter) => letter.to === "noname@x.test")!
      expect(nameless.html).toContain("Здравствуйте!")
      expect(nameless.html).not.toContain("Здравствуйте, !")

      const sent = await bypass(() => prisma.campaign.findFirst({ where: { id: row.id } }))
      expect(sent?.status).toBe("sent")
      expect(sent?.totalSent).toBe(5)
    } finally {
      await bypass(() => prisma.contact.deleteMany({ where: { id: { in: ["c-hasan", "c-ilkin"] } } }))
    }
  })

  it("without the company's own domain nothing leaves — not even through the platform's working sender", async () => {
    const row = await wizardCampaign()
    expect(process.env.RESEND_API_KEY && process.env.EMAIL_FROM_ADDRESS).toBeTruthy()
    await withDomainPending(async () => {
      const res = await sendNow(row.id)
      expect(res.status).toBe(422)
      expect((await res.json()).code).toBe("MAIL_NOT_CONNECTED")
      const test = await testSend(request("POST", `/api/v1/campaigns/${row.id}/test-send`), { params: Promise.resolve({ id: row.id }) })
      expect(test.status).toBe(422)
      expect((await test.json()).code).toBe("MAIL_NOT_CONNECTED")
    })
    expect(resend.letters).toHaveLength(0)
    expect(resend.calls).toEqual([])
    expect(await statusOf(row.id)).toBe("draft")
    // Before, such a send finished «sent» with nobody reached and told everyone it went.
    expect(notices.list).toHaveLength(0)
  })

  it("an empty wizard letter is refused before the first letter", async () => {
    const row = await wizardCampaign({ kind: "blank", heading: " ", body: "", buttonText: "", buttonUrl: "", preheader: "" })
    const res = await sendNow(row.id)
    expect(res.status).toBe(422)
    expect((await res.json()).code).toBe("LETTER_EMPTY")
    expect(resend.letters).toHaveLength(0)
    expect(await statusOf(row.id)).toBe("draft")
  })

  it("the test letter goes only to the person who pressed, marked, and counts nowhere", async () => {
    const row = await wizardCampaign()
    // An address in the body is ignored: the button cannot mail anyone else.
    const res = await testSend(request("POST", `/api/v1/campaigns/${row.id}/test-send`, { to: "stranger@x.test" }), { params: Promise.resolve({ id: row.id }) })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ to: "leyla@kafe.test" })
    expect(addresses()).toEqual(["leyla@kafe.test"])
    const letter = resend.letters[0]
    expect(letter.subject).toBe("[Тест] Скидка для вас, Leyla Həsənova")
    expect(letter.html).toContain("Здравствуйте, Leyla Həsənova!")
    expect(letter.html).toContain("Не хотите получать эти письма — отпишитесь")

    const after = await bypass(() => prisma.campaign.findFirst({ where: { id: row.id } }))
    expect(after?.status).toBe("draft")
    expect(after?.totalSent).toBe(0)
    expect(await bypass(() => prisma.emailLog.count({ where: { campaignId: row.id } }))).toBe(0)
    expect(letter.from).toBe('"Kafe Bakı" <salam@kafe.test>')
  })

  /* ─── «Почта компании» ─────────────────────────────────────────────── */

  describe("the company's own mail domain", () => {
    const SHOP = "org-shop"
    const asAdmin = () => {
      session.current = { user: { id: "user-samir", organizationId: SHOP, role: "admin", email: "samir@dukan.test", name: "Samir Quliyev" } }
    }
    let mail!: typeof import("@/app/api/v1/settings/company-mail/route")
    let checkNow!: typeof import("@/app/api/v1/settings/company-mail/check/route").POST
    let mailTest!: typeof import("@/app/api/v1/settings/company-mail/test/route").POST
    let runChecks!: typeof import("@/lib/company-mail/store").runCompanyMailChecks
    let sendEmail!: typeof import("@/lib/email").sendEmail
    let asTenant!: typeof import("@/lib/rls-context").runWithTenant

    beforeAll(async () => {
      mail = await import("@/app/api/v1/settings/company-mail/route")
      checkNow = (await import("@/app/api/v1/settings/company-mail/check/route")).POST
      mailTest = (await import("@/app/api/v1/settings/company-mail/test/route")).POST
      runChecks = (await import("@/lib/company-mail/store")).runCompanyMailChecks
      sendEmail = (await import("@/lib/email")).sendEmail
      asTenant = (await import("@/lib/rls-context")).runWithTenant
      await bypass(async () => {
        await prisma.organization.create({
          data: { id: SHOP, name: "Dükan", slug: "dukan-mail", settings: { language: "ru" }, modules: { crm: true, marketing: true, settings: true } },
        })
        await prisma.user.createMany({
          data: [
            { id: "user-samir", organizationId: SHOP, email: "samir@dukan.test", name: "Samir Quliyev", passwordHash: "-", role: "admin" },
            { id: "user-nigar", organizationId: SHOP, email: "nigar@dukan.test", name: "Nigar Əliyeva", passwordHash: "-", role: "manager" },
          ],
        })
        await prisma.contact.create({ data: { id: "c-rashid", organizationId: SHOP, fullName: "Rəşid", email: "rashid@y.test" } })
      })
    }, 60_000)

    beforeEach(() => {
      asAdmin()
      dns.visible = new Set()
      resend.verifies = true
    })

    const read = async (res: Response) => ({ status: res.status, body: await res.json() })
    const connect = async (body: unknown) => read(await mail.POST(request("POST", "/api/v1/settings/company-mail", body)))
    const shopRow = () => bypass(() => prisma.orgMailDomain.findUnique({ where: { organizationId: SHOP } }))
    const shopCampaign = (id: string) => bypass(() => prisma.campaign.create({
      data: {
        id, organizationId: SHOP, name: `Açılış ${id}`, type: "email", status: "draft", subject: "Açılış, {{client_name}}",
        templateId: null, recipientMode: "all", createdBy: "user-samir", flowData: { wizard: true, emailLetter: WIZARD_LETTER },
      } as never,
    }))

    it("refuses an address it could never prove — before the mail service hears of it", async () => {
      const free = await connect({ fromEmail: "dukan@gmail.com" })
      expect(free.status).toBe(422)
      expect(free.body).toMatchObject({ code: "FREE_MAIL_DOMAIN", domain: "gmail.com" })
      // The platform's own sender and its site: no tenant writes as LeadDrive.
      expect((await connect({ fromEmail: "news@mail.test" })).body.code).toBe("RESERVED_DOMAIN")
      expect((await connect({ fromEmail: "salam@app.test" })).body.code).toBe("RESERVED_DOMAIN")
      expect((await connect({ fromEmail: "salam@dukan" })).status).toBe(400)
      // The café proved kafe.test: the shop cannot send as it, whatever DNS might say.
      const taken = await connect({ fromEmail: "news@kafe.test" })
      expect(taken.status).toBe(409)
      expect(taken.body).toMatchObject({ code: "DOMAIN_TAKEN", domain: "kafe.test" })
      expect(resend.calls).toEqual([])

      // A domain another account of the mail service holds is never adopted.
      resend.heldElsewhere.add("rival.test")
      const held = await connect({ fromEmail: "salam@rival.test" })
      expect(held.status).toBe(409)
      expect(held.body).toMatchObject({ code: "DOMAIN_TAKEN", domain: "rival.test" })
      expect(resend.calls).toEqual(["POST /domains"])
      expect(await shopRow()).toBeNull()

      // A manager reads the page but does not connect the company's mail.
      session.current = { user: { id: "user-nigar", organizationId: SHOP, role: "manager", email: "nigar@dukan.test", name: "Nigar Əliyeva" } }
      expect((await connect({ fromEmail: "salam@dukan.test" })).status).toBe(403)
      expect(await shopRow()).toBeNull()
    })

    it("address → three records → the schedule proves them, tells the administrators, and campaigns leave from the shop", async () => {
      // Spaces go, the domain is written small; the part before «@» stays as typed.
      const connected = await connect({ fromEmail: " salam@Dukan.TEST ", fromName: "Dükan" })
      expect(connected.status).toBe(200)
      expect(connected.body.data.mail).toMatchObject({
        state: "records", status: "pending", domain: "dukan.test", fromEmail: "salam@dukan.test", fromName: "Dükan", replyTo: "salam@dukan.test",
      })
      expect(connected.body.data.mail.records.map((r: { type: string; name: string; seen: string }) => `${r.type} ${r.name} ${r.seen}`))
        .toEqual(["TXT resend._domainkey unchecked", "MX send unchecked", "TXT send unchecked"])
      const atProvider = [...resend.domains.values()].find((domain) => domain.name === "dukan.test")!
      expect(atProvider.region).toBe("eu-west-1")
      expect((await shopRow())?.providerDomainId).toBe(atProvider.id)

      // Not proven yet: the campaign and the test letter are refused although the shared sender works…
      const opening = await shopCampaign("camp-shop-1")
      const early = await sendNow(opening.id)
      expect(early.status).toBe(422)
      expect((await early.json()).code).toBe("MAIL_NOT_CONNECTED")
      expect((await mailTest(request("POST", "/api/v1/settings/company-mail/test"))).status).toBe(422)
      expect(resend.letters).toHaveLength(0)
      // …while an ordinary letter still reaches the customer the old way, under the shop's name.
      await asTenant(SHOP, () => sendEmail({ to: "rashid@y.test", subject: "Sifariş", html: "<p>Sifariş</p>", organizationId: SHOP }))
      expect(resend.letters.map((letter) => letter.from)).toEqual(['"Dükan" <news@mail.test>'])
      resend.letters = []

      // Two records of three are published: the page names the missing one; the mail service is not asked.
      dns.visible = new Set(["TXT resend._domainkey", "TXT send"])
      resend.calls = []
      const partial = await read(await checkNow(request("POST", "/api/v1/settings/company-mail/check")))
      expect(partial.status).toBe(200)
      expect(partial.body.data.mail.status).toBe("pending")
      expect(partial.body.data.mail.records.map((r: { seen: string }) => r.seen)).toEqual(["found", "missing", "found"])
      expect(resend.calls).toEqual([])

      // The third appears while nobody looks. The schedule finds it; the mail service proves the domain; the
      // administrator hears it once — the manager does not.
      dns.visible.add("MX send")
      notices.list = []
      const later = new Date(Date.now() + 11 * 60_000)
      expect(await runChecks(later)).toMatchObject({ looked: 1, connected: 1, stopped: 0, released: 0 })
      expect(resend.calls).toContain(`POST /domains/${atProvider.id}/verify`)
      expect(notices.list.filter((notice) => notice.entityType === "mail_domain")).toEqual([
        expect.objectContaining({ userId: "user-samir", title: "Почта компании подключена", email: true }),
      ])
      // Within ten minutes nothing is looked at again, and nobody is told twice.
      notices.list = []
      expect(await runChecks(new Date(later.getTime() + 60_000))).toMatchObject({ looked: 0, connected: 0 })
      expect(notices.list).toHaveLength(0)
      const live = await read(await mail.GET(request("GET", "/api/v1/settings/company-mail")))
      expect(live.body.data.mail).toMatchObject({ state: "live", status: "verified" })

      // Replies go to the sales mailbox from now on.
      const reply = await read(await mail.PATCH(request("PATCH", "/api/v1/settings/company-mail", { replyTo: "satis@Dukan.test" })))
      expect(reply.body.data.mail.replyTo).toBe("satis@dukan.test")
      expect((await mail.PATCH(request("PATCH", "/api/v1/settings/company-mail", { replyTo: "not an address" }))).status).toBe(400)

      // The campaign leaves now — from the shop's own address, answers to the sales mailbox.
      const sent = await sendNow(opening.id)
      expect(sent.status).toBe(200)
      expect(resend.letters.map((letter) => [letter.to, letter.from, letter.replyTo])).toEqual([
        ["rashid@y.test", '"Dükan" <salam@dukan.test>', "satis@dukan.test"],
      ])
      // Every other letter of the shop leaves from it too; one that routes its replies elsewhere keeps its own.
      resend.letters = []
      await asTenant(SHOP, () => sendEmail({ to: "rashid@y.test", subject: "Bilet", html: "<p>Bilet</p>", organizationId: SHOP, replyTo: "ticket-7@reply.test" }))
      expect(resend.letters.map((letter) => [letter.from, letter.replyTo])).toEqual([['"Dükan" <salam@dukan.test>', "ticket-7@reply.test"]])
      // The test letter: to the administrator who pressed, from the shop's address.
      resend.letters = []
      const test = await read(await mailTest(request("POST", "/api/v1/settings/company-mail/test")))
      expect(test).toMatchObject({ status: 200, body: { data: { to: "samir@dukan.test" } } })
      expect(resend.letters.map((letter) => [letter.to, letter.from])).toEqual([["samir@dukan.test", '"Dükan" <salam@dukan.test>']])

      // A record is removed. The daily look hears it from the mail service, the administrator is told,
      // and campaigns stop until it is back.
      atProvider.status = "failed"
      for (const record of atProvider.records) record.status = "failed"
      dns.visible = new Set()
      notices.list = []
      const nextDay = new Date(later.getTime() + 25 * 60 * 60_000)
      // The café's domain is due its daily look too, and the mail service still vouches for it.
      expect(await runChecks(nextDay)).toMatchObject({ looked: 2, stopped: 1, connected: 0 })
      expect(notices.list.filter((notice) => notice.entityType === "mail_domain").map((notice) => [notice.userId, notice.title]))
        .toEqual([["user-samir", "Почта компании не работает"]])
      expect((await bypass(() => prisma.orgMailDomain.findUnique({ where: { organizationId: ORG } })))?.status).toBe("verified")
      resend.letters = []
      const stopped = await sendNow((await shopCampaign("camp-shop-2")).id)
      expect(stopped.status).toBe(422)
      expect(resend.letters).toHaveLength(0)

      // «Отключить почту»: gone at the mail service and here.
      const off = await read(await mail.DELETE(request("DELETE", "/api/v1/settings/company-mail")))
      expect(off.body.data.mail).toEqual({ state: "none" })
      expect(resend.domains.has(atProvider.id)).toBe(false)
      expect(await shopRow()).toBeNull()
    })

    it("an A/B test waits while the shop's mail is not connected, instead of failing the rest of the audience", async () => {
      expect(await shopRow()).toBeNull()
      const row = await bypass(() => prisma.campaign.create({
        data: {
          id: "camp-shop-ab", organizationId: SHOP, name: "AB", type: "email", status: "ab_testing", isAbTest: true,
          testDurationHours: 4, sentAt: new Date(Date.now() - 5 * 3_600_000), subject: "Açılış", recipientMode: "all", createdBy: "user-samir",
        } as never,
      }))
      const summary = await runWinners()
      expect(summary).toMatchObject({ due: 1, skipped: 1, sent: 0, failed: 0 })
      expect((await bypass(() => prisma.campaign.findFirst({ where: { id: row.id } })))?.status).toBe("ab_testing")
      expect(resend.letters).toHaveLength(0)
      await bypass(() => prisma.campaign.delete({ where: { id: row.id } }))
    })

    it("a claim that never got its records is given up after two weeks — at the mail service too", async () => {
      const claimed = await connect({ fromEmail: "info@dukan.test" })
      expect(claimed.status).toBe(200)
      const row = (await shopRow())!
      await bypass(() => prisma.orgMailDomain.update({ where: { id: row.id }, data: { createdAt: new Date(Date.now() - 15 * 24 * 60 * 60_000) } }))
      notices.list = []
      expect(await runChecks()).toMatchObject({ released: 1 })
      expect(await shopRow()).toBeNull()
      expect(resend.domains.has(row.providerDomainId!)).toBe(false)
      expect(notices.list.map((notice) => notice.title)).toEqual(["Подключение почты отменено"])
      // The domain is free again.
      expect((await connect({ fromEmail: "info@dukan.test" })).status).toBe(200)
      await read(await mail.DELETE(request("DELETE", "/api/v1/settings/company-mail")))
    })

    it("the table itself refuses a sender outside its domain and a «verified» nobody proved", async () => {
      const row = (data: Record<string, unknown>) => bypass(() => prisma.orgMailDomain.create({
        data: { organizationId: SHOP, domain: "dukan.test", fromEmail: "salam@dukan.test", fromName: "Dükan", replyTo: "salam@dukan.test", ...data } as never,
      }))
      await expect(row({ fromEmail: "salam@evil.test" })).rejects.toThrow(/org_mail_domains_from_check/)
      await expect(row({ status: "verified" })).rejects.toThrow(/org_mail_domains_verified_check/)
      await expect(row({ domain: "Dukan.test" })).rejects.toThrow(/org_mail_domains_domain_check/)
      await expect(row({ status: "live" })).rejects.toThrow(/org_mail_domains_status_check/)
      expect(await shopRow()).toBeNull()
    })
  })

  // «Первые шаги» on «Рассылки» (owner 2026-12-05, mockup «Маркетинг»): the card reads what the send reads, so it says
  // «ready» exactly when the send would take the campaign — a new company, step by step, through the real routes.
  describe("«Первые шаги» on «Рассылки»", () => {
    const NEW = "org-ofis"
    let firstSteps!: typeof import("@/app/api/v1/campaigns/first-steps/route").GET
    let invoice!: typeof import("@/app/api/v1/settings/invoice/route").PUT
    let senderStatus!: typeof import("@/lib/email-sender").emailSenderStatus
    let plan!: typeof import("@/lib/campaigns/first-steps").firstStepsPlan
    const as = (id: string, role: string) => {
      session.current = { user: { id, organizationId: NEW, role, email: `${id}@ofis.test`, name: id } }
    }
    const noParams = { params: Promise.resolve({}) } as never
    const steps = async () => {
      const res = await firstSteps(request("GET", "/api/v1/campaigns/first-steps"), noParams)
      expect(res.status).toBe(200)
      return (await res.json()).data
    }
    const signature = (body: Record<string, unknown>) => invoice(request("PUT", "/api/v1/settings/invoice", body), noParams)

    beforeAll(async () => {
      firstSteps = (await import("@/app/api/v1/campaigns/first-steps/route")).GET
      invoice = (await import("@/app/api/v1/settings/invoice/route")).PUT
      senderStatus = (await import("@/lib/email-sender")).emailSenderStatus
      plan = (await import("@/lib/campaigns/first-steps")).firstStepsPlan
      await bypass(async () => {
        await prisma.organization.create({
          data: { id: NEW, name: "Ofis Plus", slug: "ofis-plus", settings: { language: "ru" }, modules: { crm: true, marketing: true, settings: true } },
        })
        await prisma.user.createMany({
          data: [
            { id: "user-tural", organizationId: NEW, email: "tural@ofis.test", name: "Tural", passwordHash: "-", role: "admin" },
            { id: "user-sevda", organizationId: NEW, email: "sevda@ofis.test", name: "Sevda", passwordHash: "-", role: "sales" },
          ],
        })
      })
    }, 60_000)

    beforeEach(() => as("user-tural", "admin"))

    it("a new company starts with nothing done, and the card is ready exactly when the send would take the campaign", async () => {
      let data = await steps()
      // The café next door has clients, a proven domain and campaigns that went out: none of it is this company's.
      expect(data).toEqual({
        mail: { state: "none", domain: null, fromEmail: null },
        clients: { total: 0, withEmail: 0 },
        signature: { companyName: "Ofis Plus", address: "" },
        sentAny: false,
        can: { mail: true, clients: true, signature: true },
      })
      expect(plan(data)).toMatchObject({ done: 0, ready: false })

      // Clients: an empty address is no address; a lead with one counts, as a campaign to «all» reaches it.
      await bypass(async () => {
        await prisma.contact.createMany({
          data: [
            { id: "c-ofis-1", organizationId: NEW, fullName: "Aysel", email: "aysel@z.test" },
            { id: "c-ofis-2", organizationId: NEW, fullName: "Bəhruz", email: "" },
            { id: "c-ofis-3", organizationId: NEW, fullName: "Cəmilə" },
          ],
        })
        await prisma.lead.create({ data: { id: "l-ofis-1", organizationId: NEW, contactName: "Dəniz", email: "deniz@z.test" } })
      })
      data = await steps()
      expect(data.clients).toEqual({ total: 4, withEmail: 2 })

      // The signature is saved through «Настройки → Счета»'s own route and is what the foot of every letter reads.
      expect((await signature({ companyName: "Ofis Plus MMC", companyAddress: "Bakı, Nizami küç. 10" })).status).toBe(200)
      data = await steps()
      expect(data.signature).toEqual({ companyName: "Ofis Plus MMC", address: "Bakı, Nizami küç. 10" })
      expect(plan(data)).toMatchObject({ done: 2, ready: false })

      // The mail waits for its records: not ready — and the send would refuse too.
      await bypass(() => prisma.orgMailDomain.create({
        data: {
          organizationId: NEW, domain: "ofis.test", providerDomainId: "dom_ofis", fromEmail: "salam@ofis.test", fromName: "Ofis Plus",
          replyTo: "salam@ofis.test", status: "pending", records: [],
        },
      }))
      data = await steps()
      expect(data.mail).toEqual({ state: "pending", domain: "ofis.test", fromEmail: "salam@ofis.test" })
      expect(plan(data)).toMatchObject({ done: 2, ready: false })
      expect(plan(data).steps[0]).toMatchObject({ id: "mail", waiting: true, next: false })
      expect((await bypass(() => senderStatus(NEW))).ready).toBe(false)

      // Proven: ready — and the send takes it.
      await bypass(() => prisma.orgMailDomain.updateMany({ where: { organizationId: NEW }, data: { status: "verified", verifiedAt: new Date(), checkedAt: new Date() } }))
      data = await steps()
      expect(data.mail).toEqual({ state: "live", domain: "ofis.test", fromEmail: "salam@ofis.test" })
      expect(plan(data)).toMatchObject({ done: 3, ready: true })
      expect(plan(data).steps[3]).toMatchObject({ id: "first", next: true, locked: false })
      expect((await bypass(() => senderStatus(NEW))).ready).toBe(true)

      // A draft is not a campaign that went out; a sent one is, and the card has done its job.
      await bypass(() => prisma.campaign.create({ data: { id: "camp-ofis", organizationId: NEW, name: "Draft", type: "email", status: "draft" } as never }))
      expect((await steps()).sentAny).toBe(false)
      await bypass(() => prisma.campaign.update({ where: { id: "camp-ofis" }, data: { status: "sent" } }))
      expect((await steps()).sentAny).toBe(true)
    })

    it("a seller sees the steps, but is offered only what the server would let them do", async () => {
      as("user-sevda", "sales")
      expect((await steps()).can).toEqual({ mail: false, clients: true, signature: false })
      // The signature the card does not offer a seller, the settings route refuses a seller.
      expect((await signature({ companyName: "x", companyAddress: "y" })).status).toBe(403)
    })
  })

  describe("a WhatsApp campaign: the check before it, daily portions, and the stop", () => {
    const WA = "org-wa"
    const DAY = 24 * 60 * 60 * 1000
    const meta = { quality: "GREEN" as string, limit: "TIER_250" as string | null, refuse: null as number | null, sent: [] as string[], oldFieldOnly: false }
    let runDispatch!: typeof import("@/lib/campaigns/whatsapp-dispatch").runWhatsAppCampaignDispatch
    let record!: typeof import("@/lib/campaigns/whatsapp-dispatch").recordWhatsAppCampaignStatus
    let forget!: typeof import("@/lib/campaigns/whatsapp-number-health").forgetNumberHealth
    let check!: typeof import("@/app/api/v1/campaigns/[id]/whatsapp-check/route").GET
    let resume!: typeof import("@/app/api/v1/campaigns/[id]/whatsapp-resume/route").POST
    let read!: typeof import("@/app/api/v1/campaigns/[id]/route").GET
    let seq = 0

    async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const url = new URL(String(input))
      if (url.origin !== "https://graph.facebook.com") throw new Error(`unexpected fetch ${url.href}`)
      if ((init?.method || "GET") === "GET") {
        const fields = url.searchParams.get("fields") ?? ""
        const modern = fields.includes("whatsapp_business_manager_messaging_limit")
        if (modern && meta.oldFieldOnly) return json(400, { error: { code: 100 } })
        return json(200, {
          quality_rating: meta.quality,
          ...(modern && meta.limit ? { whatsapp_business_manager_messaging_limit: meta.limit } : {}),
          ...(fields.includes("messaging_limit_tier") && meta.limit ? { messaging_limit_tier: meta.limit } : {}),
        })
      }
      if (meta.refuse) return json(400, { error: { code: meta.refuse } })
      const to = (JSON.parse(String(init?.body)) as { to: string }).to
      meta.sent.push(to)
      return json(200, { messages: [{ id: `wamid.${++seq}` }] })
    }

    beforeAll(async () => {
      const dispatch = await import("@/lib/campaigns/whatsapp-dispatch")
      runDispatch = dispatch.runWhatsAppCampaignDispatch
      record = dispatch.recordWhatsAppCampaignStatus
      forget = (await import("@/lib/campaigns/whatsapp-number-health")).forgetNumberHealth
      check = (await import("@/app/api/v1/campaigns/[id]/whatsapp-check/route")).GET
      resume = (await import("@/app/api/v1/campaigns/[id]/whatsapp-resume/route")).POST
      read = (await import("@/app/api/v1/campaigns/[id]/route")).GET
      await bypass(async () => {
        await prisma.organization.create({ data: { id: WA, name: "Çay Evi", slug: "cay-wa", modules: { crm: true, marketing: true } } })
        await prisma.user.create({ data: { id: "user-wa", organizationId: WA, email: "wa@cay.test", name: "Nigar", passwordHash: "-", role: "admin" } })
        await prisma.channelConfig.create({ data: { id: "wa-1", organizationId: WA, channelType: "whatsapp", configName: "WA", isActive: true, accessToken: "token", phoneNumberId: "111" } as never })
        await prisma.whatsAppTemplate.create({ data: { organizationId: WA, channelConfigId: "wa-1", name: "promo", language: "az", status: "APPROVED", category: "MARKETING", bodyText: "Salam", variables: [] } as never })
        await prisma.contact.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ id: `wa-c${i}`, organizationId: WA, fullName: `Müştəri ${i}`, phone: `+99450000000${i}` })) })
        // Only the last one ever wrote to the shop. The row is the webhook's: the name in `from`, the number in `waPhone`.
        await prisma.channelMessage.create({ data: { organizationId: WA, channelConfigId: "wa-1", channelType: "whatsapp", direction: "inbound", from: "Nərgiz", to: "111", body: "Salam", status: "received", metadata: { waPhone: "994500000004" } } as never })
      })
    }, 60_000)

    beforeEach(async () => {
      Object.assign(meta, { quality: "GREEN", limit: "TIER_250", refuse: null, sent: [], oldFieldOnly: false })
      forget()
      vi.stubGlobal("fetch", vi.fn(fakeMeta))
      session.current = { user: { id: "user-wa", organizationId: WA, role: "admin", email: "wa@cay.test", name: "Nigar" } }
      // Yesterday's tests do not count into today's limit.
      await bypass(() => prisma.whatsAppCampaignDelivery.deleteMany({ where: { organizationId: WA } }))
    })

    const make = () => campaign({ organizationId: WA, type: "whatsapp", templateId: null, createdBy: "user-wa", recipientMode: "contacts", flowData: { whatsappChannelConfigId: "wa-1", whatsappTemplate: { name: "promo", languageCode: "az" } } })
    const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
    const start = (id: string, body?: unknown) => send(request("POST", `/api/v1/campaigns/${id}/send`, body), ctx(id))
    const goOn = (id: string) => resume(request("POST", `/api/v1/campaigns/${id}/whatsapp-resume`), ctx(id))
    const rows = (id: string) => bypass(() => prisma.whatsAppCampaignDelivery.findMany({ where: { campaignId: id }, orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }] })) as Promise<Array<{ recipientPhone: string; status: string; nextAttemptAt: Date; attempts: number }>>
    const soon = () => new Date(Date.now() + 1_000)

    it("the check names the quality, the limit and the people who never wrote — and changes nothing", async () => {
      const row = await make()
      const res = await check(request("GET", `/api/v1/campaigns/${row.id}/whatsapp-check`), ctx(row.id))
      expect((await res.json()).data).toEqual({ people: 5, neverWrote: 4, health: { quality: "GREEN", limit: 250 }, usedToday: 0, suggestedPerDay: 200 })
      expect(await statusOf(row.id)).toBe("draft")

      forget(); meta.oldFieldOnly = true
      const old = await check(request("GET", `/api/v1/campaigns/${row.id}/whatsapp-check`), ctx(row.id))
      expect((await old.json()).data.health).toEqual({ quality: "GREEN", limit: 250 })

      session.current = { user: { id: "user-leyla", organizationId: ORG, role: "admin", email: "leyla@kafe.test", name: "Leyla" } }
      expect((await check(request("GET", `/api/v1/campaigns/${row.id}/whatsapp-check`), ctx(row.id))).status).toBe(404)
    })

    it("two a day: whoever wrote goes first, the rest waits exactly a day, and nobody gets it twice", async () => {
      const row = await make()
      const res = await start(row.id, { perDay: 2, consent: true })
      expect(res.status).toBe(202)
      expect((await res.json()).data).toMatchObject({ queued: 5, perDay: 2, days: 3 })
      expect((await bypass(() => prisma.campaign.findFirst({ where: { id: row.id } })))!.flowData).toMatchObject({ whatsappTemplate: { name: "promo" }, whatsappPace: { perDay: 2, quality: "GREEN", consentBy: "user-wa" } })

      await runDispatch(soon())
      expect(meta.sent).toHaveLength(2)
      expect(meta.sent).toContain("994500000004")
      await runDispatch(soon())
      expect(meta.sent).toHaveLength(2)
      const waiting = (await rows(row.id)).filter((one) => one.status === "pending")
      expect(waiting.map((one) => Math.round((one.nextAttemptAt.getTime() - Date.now()) / DAY))).toEqual([1, 1, 2])
      const shown = (await (await read(request("GET", `/api/v1/campaigns/${row.id}`), ctx(row.id))).json()).data
      expect(shown.whatsappPace).toMatchObject({ perDay: 2, reason: null })
      expect(new Date(shown.whatsappPace.nextAt).getTime()).toBe(waiting[0].nextAttemptAt.getTime())
    })

    it("portions that came due together do not go together", async () => {
      const row = await make()
      await start(row.id, { perDay: 2 })
      // The dispatcher stood still for three days.
      await bypass(() => prisma.whatsAppCampaignDelivery.updateMany({ where: { campaignId: row.id }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } }))
      await runDispatch(soon())
      await runDispatch(soon())
      expect(meta.sent).toHaveLength(2)
      expect((await rows(row.id)).filter((one) => one.status === "pending").map((one) => Math.round((one.nextAttemptAt.getTime() - Date.now()) / DAY))).toEqual([1, 1, 2])
    })

    it("a fallen quality stops the rest, tells the team once, and a person goes on", async () => {
      const row = await make()
      await start(row.id, { perDay: null })
      meta.quality = "YELLOW"; forget()
      await runDispatch(soon())
      await runDispatch(soon())
      expect(meta.sent).toEqual([])
      expect(await statusOf(row.id)).toBe("paused")
      expect(notices.list.filter((one) => one.entityType === "campaign")).toHaveLength(1)

      meta.quality = "RED"
      expect((await goOn(row.id)).status).toBe(409)
      expect(await statusOf(row.id)).toBe("paused")

      meta.quality = "YELLOW"; forget()
      expect((await goOn(row.id)).status).toBe(200)
      await runDispatch(soon())
      // The same «medium» it was resumed with is not a new fall.
      expect(new Set(meta.sent).size).toBe(5)
      expect(meta.sent).toHaveLength(5)
      expect(await statusOf(row.id)).toBe("sent")
    })

    it("Meta's «too many complaints» stops the campaign with its people still waiting", async () => {
      const row = await make()
      await start(row.id, { perDay: null })
      meta.refuse = 131048
      await runDispatch(soon())
      expect(await statusOf(row.id)).toBe("paused")
      expect((await rows(row.id)).map((one) => [one.status, one.attempts])).toEqual(Array(5).fill(["pending", 0]))
      // Cancelled instead of resumed: nobody is left in the queue.
      expect((await update(request("PUT", `/api/v1/campaigns/${row.id}`, { status: "cancelled" }), ctx(row.id))).status).toBe(200)
      expect((await rows(row.id)).every((one) => one.status === "skipped")).toBe(true)
    })

    it("the same complaint arriving later, by the webhook, stops it too — and the resumed day counts who already got it", async () => {
      const row = await make()
      await start(row.id, { perDay: 2 })
      await runDispatch(soon())
      const first = (await bypass(() => prisma.whatsAppCampaignDelivery.findFirst({ where: { campaignId: row.id, status: "accepted" } })))!
      await bypass(() => record(WA, first.externalId!, "failed", undefined, 131048))
      expect(await statusOf(row.id)).toBe("paused")
      expect((await goOn(row.id)).status).toBe(200)
      await runDispatch(soon())
      expect(meta.sent).toHaveLength(2)
      expect((await rows(row.id)).filter((one) => one.status === "pending").map((one) => Math.round((one.nextAttemptAt.getTime() - Date.now()) / DAY))).toEqual([1, 1, 2])
    })

    it("refuses a low number and more than the limit, before the first message; a send nobody asked about splits itself", async () => {
      const row = await make()
      meta.quality = "RED"
      const red = await start(row.id, { perDay: 1 })
      expect([red.status, (await red.json()).code]).toEqual([422, "WHATSAPP_QUALITY_RED"])
      meta.quality = "GREEN"; meta.limit = "TIER_4"
      const over = await start(row.id, { perDay: null })
      expect(await over.json()).toMatchObject({ code: "WHATSAPP_OVER_LIMIT", limit: 4 })
      expect((await start(row.id, { perDay: 5 })).status).toBe(422)
      expect(await statusOf(row.id)).toBe("draft")
      expect(await rows(row.id)).toEqual([])
      const plain = await start(row.id)
      expect((await plain.json()).data).toMatchObject({ queued: 5, perDay: 3, days: 2 })
    })
  })
})
