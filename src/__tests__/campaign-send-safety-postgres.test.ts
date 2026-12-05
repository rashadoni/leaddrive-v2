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
 * it writes as words, drawn by the send.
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

const notices = vi.hoisted(() => ({ list: [] as { title: string; message: string }[] }))
vi.mock("@/lib/notifications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/notifications")>()
  return {
    ...actual,
    createNotification: vi.fn(async (args: { title: string; message: string }) => {
      notices.list.push({ title: args.title, message: args.message })
      return null
    }),
  }
})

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

type Letter = { to: string; subject: string; html: string; headers: Record<string, string> }
const resend = vi.hoisted(() => ({ letters: [] as Letter[] }))

async function fakeResend(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  if (url.href !== "https://api.resend.com/emails") throw new Error(`unexpected fetch ${url.href}`)
  const body = JSON.parse(String(init?.body)) as { to: string; subject: string; html: string; headers?: Record<string, string> }
  resend.letters.push({ to: body.to, subject: body.subject, html: body.html, headers: body.headers ?? {} })
  return new Response(JSON.stringify({ id: `re_${resend.letters.length}` }), { status: 200, headers: { "content-type": "application/json" } })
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

  /** The platform sender and any host mailbox taken away for one case. */
  async function withoutMail<T>(run: () => Promise<T>): Promise<T> {
    const names = ["RESEND_API_KEY", "POSTMARK_SERVER_TOKEN", "EMAIL_FROM_ADDRESS", "SMTP_USER"] as const
    const saved = names.map((name) => [name, process.env[name]] as const)
    for (const name of names) delete process.env[name]
    try {
      return await run()
    } finally {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  }

  it("the wizard's context: where the mail leaves from, the groups with their size, the person's own address", async () => {
    const res = await wizardContext(request("GET", "/api/v1/campaigns/wizard"))
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.sender).toEqual({ ready: true, via: "platform", fromName: "Kafe Bakı", fromEmail: "news@mail.test" })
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

    const lost = await withoutMail(async () => (await (await wizardContext(request("GET", "/api/v1/campaigns/wizard"))).json()).data.sender)
    expect(lost).toEqual({ ready: false, via: null, fromName: "Kafe Bakı", fromEmail: null })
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

  it("without mail nothing leaves: no letter, the campaign stays a draft, the test is refused too", async () => {
    const row = await wizardCampaign()
    await withoutMail(async () => {
      const res = await sendNow(row.id)
      expect(res.status).toBe(422)
      expect((await res.json()).code).toBe("MAIL_NOT_CONNECTED")
      const test = await testSend(request("POST", `/api/v1/campaigns/${row.id}/test-send`), { params: Promise.resolve({ id: row.id }) })
      expect(test.status).toBe(422)
      expect((await test.json()).code).toBe("MAIL_NOT_CONNECTED")
    })
    expect(resend.letters).toHaveLength(0)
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
  })
})
