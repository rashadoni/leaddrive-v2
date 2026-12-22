/**
 * A quote goes to its customer as a link, on a real Postgres connected as an application role without
 * BYPASSRLS, the quote's tables under the standard tenant policy and the migration's CHECKs — the real
 * send route, the real public routes of `/q/<token>`, the real quote and bell routes; only the browser
 * session, the mailer and the browser push are stand-ins (owner 2026-12-06, mock «КП клиенту по ссылке» —
 * «Давай»).
 *
 *  - A draft's link opens nothing, and neither does a forged one — the same answer.
 *  - The send form gives the link, the deal's contact and the letter's words in the organization's language.
 *  - A letter the mailer refused leaves the quote a draft with no trace of a sending; a sent one carries the
 *    link, the PDF (gone from the disk after the hand-off) and the sender's address to answer to.
 *  - The customer's page tells what the offer is and nothing of the CRM's own; the first opening by somebody
 *    not signed in marks the quote «viewed» and tells the sender once; our own person opening it counts nothing.
 *  - A question reaches the sender's bell; the sixth in a day is refused.
 *  - «Согласен» needs a name; two presses at once make one contract — with the counterparty, the price
 *    protocol and the sender as its author — and the sender is told who agreed.
 *  - «Нам не подходит» records the refusal, its reason encrypted at rest.
 *  - A quote past its last day or replaced by a newer version is shown and not answered, and is not sent.
 *  - Another organization neither sends nor reads the quote nor its history.
 *  - Three days of silence remind the sender once; sending again starts the count anew.
 *  - The manager's own «Клиент согласился» makes the same contract and stands in the same history.
 *  - The database itself refuses an event of an unknown kind and a channel on anything but a sending.
 *
 * And who a quote is for (owner 2026-12-07: «кп может быть и конкретному человеку и компании так как может
 * запросить физ лицо»; src/lib/cpq/quote-customer.ts):
 *
 *  - The «Customer» field finds companies, people and deals of this organization by name, and nobody else's.
 *  - A quote made out to a company names it on the card, on the customer's page and in the list, and the
 *    send form offers the company's only contact; made out to a person of a company it keeps both, the
 *    company read from the person's own card; made out to a deal it keeps the deal alone.
 *  - A deal together with a company, and anybody of another organization, are refused and change nothing;
 *    a save that repeats what the quote holds changes nothing either, whatever became of the person since.
 *  - An accepted quote of a private person makes a contract with that person; of a company or of a
 *    company's person — with the company.
 *  - The database itself refuses a deal together with a company or a person.
 *
 * Set QUOTE_CLIENT_LINK_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   QUOTE_CLIENT_LINK_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Quote client link
 * database gate»), where `QUOTE_CLIENT_LINK_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.QUOTE_CLIENT_LINK_TEST_DATABASE_URL
if (!adminUrl && process.env.QUOTE_CLIENT_LINK_DB_GATE === "required") {
  throw new Error("QUOTE_CLIENT_LINK_TEST_DATABASE_URL is required by the quote client link database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.QUOTE_CLIENT_LINK_TEST_DATABASE_URL
  if (!admin) return null
  const name = `quote_link_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "quote-link-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_APP_URL = "https://crm.quote-link.test"
  return { name, role, adminDb: db.toString() }
})

/** Who is signed in to the CRM in this browser; null — the customer, or anybody with only the link. */
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))

/** The mailer: what it was handed is what the customer would get. */
type Letter = { to: string; subject: string; html: string; text?: string; replyTo?: string; pdf: boolean; path: string | null; filename: string | null }
const mail = vi.hoisted(() => ({ sent: [] as Letter[], fail: false }))
vi.mock("@/lib/email", async () => {
  const fs = await import("node:fs")
  return {
    sendEmail: vi.fn(async (input: { to: string; subject: string; html: string; text?: string; replyTo?: string; attachments?: { filename: string; path: string }[] }) => {
      const file = input.attachments?.[0]
      const bytes = file ? fs.readFileSync(file.path) : null
      mail.sent.push({ to: input.to, subject: input.subject, html: input.html, text: input.text, replyTo: input.replyTo, pdf: !!bytes && bytes.subarray(0, 4).toString() === "%PDF", path: file?.path ?? null, filename: file?.filename ?? null })
      return mail.fail ? { success: false, error: "smtp down" } : { success: true }
    }),
  }
})
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0 })),
}))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270124090000_quote_client_link"
const CUSTOMER_MIGRATION = "20270127090000_quote_customer_company_person"
const ANSWER_MIGRATION = "20270206090000_quote_question_answer"
const DEAL_LINE_MIGRATION = "20270216090000_deal_line_billing_period"
const RLS_TABLES = ["quotes", "quote_events", "contracts", "notifications", "audit_logs", "companies", "contacts", "deals", "deal_line_items", "custom_fields"]

const ORG = "org-quote-link"
const OTHER = "org-quote-link-other"
const SELLER = "user-ql-seller"
const MANAGER = "user-ql-manager"
const OUTSIDER = "user-ql-outsider"
const WHO: Record<string, { orgId: string; role: string; email: string; name: string }> = {
  [SELLER]: { orgId: ORG, role: "sales", email: "kamran@fanum.test", name: "Kamran Məmmədov" },
  [MANAGER]: { orgId: ORG, role: "manager", email: "manager@fanum.test", name: "Aytən Quliyeva" },
  [OUTSIDER]: { orgId: OTHER, role: "admin", email: "o@other.test", name: "Digər" },
}
const CUSTOMER = "«Nümunə Market» MMC"
const DAY = 86_400_000

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "quote-link-schema-")), "schema.prisma")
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
/** The migration's own `ADD CONSTRAINT … CHECK` statements, as written: `db push` knows no CHECK. */
function migrationChecks(): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const statements = text.split(";").map((statement) => statement.trim()).filter((statement) => /^ALTER TABLE "quote_events" ADD CONSTRAINT/.test(statement))
  if (statements.length !== 2) throw new Error(`expected the migration's two ADD CONSTRAINT statements, found ${statements.length}`)
  // «One customer at a time» — the CHECK of the migration that let a quote name a company or a person.
  const customer = readFileSync(path.join(ROOT, "prisma/migrations", CUSTOMER_MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => /^ALTER TABLE "quotes" ADD CONSTRAINT "quotes_one_customer_check"/.test(statement))
  if (customer.length !== 1) throw new Error(`expected the customer migration's one CHECK, found ${customer.length}`)
  // «The manager answers»: the kinds with 'answer' and «an answer says what, who and to which question».
  const answer = readFileSync(path.join(ROOT, "prisma/migrations", ANSWER_MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => /^ALTER TABLE "quote_events" (DROP|ADD) CONSTRAINT (IF EXISTS )?"quote_events_(kind|answer)_check"/.test(statement))
  if (answer.length !== 3) throw new Error(`expected the answer migration's three CHECK statements, found ${answer.length}`)
  // How a deal's line is paid, when a quote wrote it (the deal follows its quote).
  const dealLine = readFileSync(path.join(ROOT, "prisma/migrations", DEAL_LINE_MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => /^ALTER TABLE "deal_line_items" ADD CONSTRAINT/.test(statement))
  if (dealLine.length !== 1) throw new Error(`expected the deal line migration's one CHECK, found ${dealLine.length}`)
  return [...statements, ...customer, ...answer, ...dealLine]
}

;(scratch ? describe : describe.skip)("a quote goes to its customer as a link, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let quotes!: typeof import("@/app/api/v1/quotes/route")
  let quote!: typeof import("@/app/api/v1/quotes/[id]/route")
  let versions!: typeof import("@/app/api/v1/quotes/[id]/versions/route")
  let send!: typeof import("@/app/api/v1/quotes/[id]/send/route")
  let page!: typeof import("@/app/api/v1/public/quotes/[token]/route")
  let pagePdf!: typeof import("@/app/api/v1/public/quotes/[token]/pdf/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let link!: typeof import("@/lib/cpq/client-link")
  let customers!: typeof import("@/app/api/v1/quotes/customers/route")
  let answers!: typeof import("@/app/api/v1/quotes/[id]/answers/route")
  let createdDb = false
  let createdRole = false
  let dealId = ""
  let companyId = ""
  /** «Oyuncaq mağazası» and its only person, a private person with no company, and another organization's two. */
  let shopId = ""
  let azadId = ""
  let leylaId = ""
  let foreignCompanyId = ""
  let foreignPersonId = ""

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (userId: string | null) => {
    session.current = userId ? { user: { id: userId, organizationId: WHO[userId].orgId, role: WHO[userId].role, email: WHO[userId].email, name: WHO[userId].name } } : null
  }
  const request = (url: string, method: string, body?: unknown) =>
    new NextRequest(`http://localhost:3000${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) })
  const id = (value: string) => ({ params: Promise.resolve({ id: value }) })
  const tok = (value: string) => ({ params: Promise.resolve({ token: value }) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const answer = async (res: Response): Promise<{ status: number; body: any }> => ({ status: res.status, body: await res.json() })

  /** A quote as the seller builds it: a subscription, a one-time setup and an option «by agreement». */
  async function newQuote(number: string, extra: Record<string, unknown> = {}): Promise<{ id: string; token: string }> {
    as(SELLER)
    const made = await answer(await quotes.POST(request("/api/v1/quotes", "POST", {
      quoteNumber: number,
      currency: "AZN",
      dealId,
      customerName: CUSTOMER,
      vatPct: 18,
      termMonths: 12,
      trialDays: 14,
      validUntil: new Date(Date.now() + 14 * DAY).toISOString(),
      notes: "Razılaşdığımız kimi: üç mağazada 12 kamera.",
      lineItems: [
        { productName: "Visitor Analytics — abunə", productType: "subscription", quantity: 12, unitPrice: 49, billingPeriod: "month", unit: "kamera" },
        { productName: "Quraşdırma və sazlama", productType: "service", quantity: 12, unitPrice: 150, billingPeriod: "once", unit: "kamera" },
        { productName: "1C inteqrasiyası", quantity: 1, unitPrice: 0, billingPeriod: "once", priceOnRequest: true },
      ],
      ...extra,
    }), undefined as never))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const row = await bypass(() => prisma.quote.findUnique({ where: { id: made.body.quote.id }, select: { id: true, trackingToken: true } }))
    return { id: row.id, token: row.trackingToken }
  }
  const sendForm = async (quoteId: string) => answer(await send.GET(request(`/api/v1/quotes/${quoteId}/send`, "GET"), id(quoteId)))
  const sendIt = async (quoteId: string, body: unknown) => answer(await send.POST(request(`/api/v1/quotes/${quoteId}/send`, "POST", body), id(quoteId)))
  /** Sent the quickest way — «only the link» — by the seller. */
  async function sentQuote(number: string, extra: Record<string, unknown> = {}) {
    const made = await newQuote(number, extra)
    const sent = await sendIt(made.id, { channel: "link" })
    expect(sent.status, JSON.stringify(sent.body)).toBe(200)
    return made
  }
  const openPage = async (token: string) => answer(await page.GET(request(`/api/v1/public/quotes/${token}`, "GET"), tok(token)))
  const reply = async (token: string, body: unknown) => answer(await page.POST(request(`/api/v1/public/quotes/${token}`, "POST", body), tok(token)))
  const stored = (quoteId: string) => bypass(() => prisma.quote.findUnique({ where: { id: quoteId } }))
  const events = async (quoteId: string): Promise<Array<Record<string, unknown>>> =>
    bypass(() => prisma.quoteEvent.findMany({ where: { quoteId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }))
  type BellRow = { entityType: string | null; entityId: string | null; title: string; message: string; url: string | null }
  /** The sender's own bell, as their browser reads it. */
  async function bellOf(userId: string, quoteId: string): Promise<BellRow[]> {
    as(userId)
    const res = await answer(await bell.GET(request("/api/v1/notifications", "GET"), undefined as never))
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    return (res.body.data.notifications as BellRow[]).filter((row) => row.entityType === "quote" && row.entityId === quoteId)
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'quote-link-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    quotes = await import("@/app/api/v1/quotes/route")
    quote = await import("@/app/api/v1/quotes/[id]/route")
    versions = await import("@/app/api/v1/quotes/[id]/versions/route")
    send = await import("@/app/api/v1/quotes/[id]/send/route")
    page = await import("@/app/api/v1/public/quotes/[token]/route")
    pagePdf = await import("@/app/api/v1/public/quotes/[token]/pdf/route")
    bell = await import("@/app/api/v1/notifications/route")
    link = await import("@/lib/cpq/client-link")
    customers = await import("@/app/api/v1/quotes/customers/route")
    answers = await import("@/app/api/v1/quotes/[id]/answers/route")

    await bypass(async () => {
      await prisma.organization.create({
        data: {
          id: ORG, name: "Fanum", slug: ORG, modules: { crm: true, sales: true, settings: true },
          settings: { language: "az", invoice: { companyName: "Fanum MMC", companyVoen: "1234567891", companyAddress: "Bakı, Nizami küç. 1" } },
        },
      })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər şirkət", slug: OTHER, modules: { crm: true, sales: true, settings: true } } })
      for (const [userId, who] of Object.entries(WHO)) {
        await prisma.user.create({ data: { id: userId, organizationId: who.orgId, email: who.email, name: who.name, passwordHash: "x", role: who.role, ...(userId === SELLER ? { phone: "+994 50 111 22 33" } : {}) } })
      }
      const company = await prisma.company.create({ data: { organizationId: ORG, name: CUSTOMER } })
      companyId = company.id
      const contact = await prisma.contact.create({ data: { organizationId: ORG, fullName: "Aynur Həsənova", email: "aynur@numune.test", phone: "+994501234567", companyId } })
      const deal = await prisma.deal.create({ data: { organizationId: ORG, name: "Numune — kameralar", stage: "PROPOSAL", companyId, contactId: contact.id, assignedTo: SELLER } })
      dealId = deal.id
      shopId = (await prisma.company.create({ data: { organizationId: ORG, name: "Oyuncaq mağazası" } })).id
      azadId = (await prisma.contact.create({ data: { organizationId: ORG, fullName: "Azad Gülmuradov", phone: "+994554757547", companyId: shopId } })).id
      leylaId = (await prisma.contact.create({ data: { organizationId: ORG, fullName: "Leyla Kərimova", email: "leyla@example.test", phone: "+994701112233" } })).id
      foreignCompanyId = (await prisma.company.create({ data: { organizationId: OTHER, name: "Oyuncaq dünyası (digər)" } })).id
      foreignPersonId = (await prisma.contact.create({ data: { organizationId: OTHER, fullName: "Azad Digərov", companyId: foreignCompanyId } })).id
    })
  }, 300_000)

  afterAll(async () => {
    session.current = null
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("a draft's link opens nothing, like a forged one; the send form gives the link, the deal's contact and the words", async () => {
    const draft = await newQuote("KP-LINK-1")

    as(null)
    const unsent = await openPage(draft.token)
    const forged = await openPage("7f3c2b90-4d1e-4a6f-9c15-0b77d2e8a91e")
    const garbage = await openPage("../../etc/passwd")
    expect([unsent.status, forged.status, garbage.status]).toEqual([404, 404, 404])
    expect(unsent.body).toEqual(forged.body)
    expect(unsent.body).toEqual({ success: false, state: "invalid" })
    expect((await stored(draft.id)).status).toBe("draft")

    as(SELLER)
    const form = await sendForm(draft.id)
    expect(form.status).toBe(200)
    // The link opens the customer's page in the letter's language.
    expect(form.body.data.link).toBe(`https://crm.quote-link.test/q/${draft.token}?lang=az`)
    expect(form.body.data.person).toEqual({ name: "Aynur Həsənova", email: "aynur@numune.test", phone: "+994501234567" })
    expect(form.body.data.locale).toBe("az")
    expect(form.body.data.subject).toBe("Fanum MMC — KP-LINK-1 nömrəli kommersiya təklifi")
    expect(form.body.data.message).toContain("Salam, Aynur!")
    expect(form.body.data.whatsappMessage).toContain(form.body.data.link)
    expect(form.body.data.refusal).toBeNull()

    // The sender picks another language (owner 2026-12-11: a CRM in Azerbaijani sent a Russian letter):
    // the words and the link follow it, whoever's language the organization writes in.
    const ru = await answer(await send.GET(request(`/api/v1/quotes/${draft.id}/send?lang=ru`, "GET"), id(draft.id)))
    expect(ru.body.data.locale).toBe("ru")
    expect(ru.body.data.subject).toBe("Коммерческое предложение KP-LINK-1 от Fanum MMC")
    expect(ru.body.data.link).toBe(`https://crm.quote-link.test/q/${draft.token}?lang=ru`)
    // A language the page does not speak is not one: the organization's.
    const odd = await answer(await send.GET(request(`/api/v1/quotes/${draft.id}/send?lang=de`, "GET"), id(draft.id)))
    expect(odd.body.data.locale).toBe("az")
  })

  it("a letter the mailer refused leaves the quote a draft; a sent one carries the link, the PDF and the sender's address", async () => {
    const made = await newQuote("KP-LINK-2")
    as(SELLER)
    mail.sent.length = 0

    expect((await sendIt(made.id, { channel: "email", to: "not an address" })).body.code).toBe("EMAIL_INVALID")
    expect(mail.sent).toEqual([])

    mail.fail = true
    const refused = await sendIt(made.id, { channel: "email", to: "aynur@numune.test", attachPdf: true })
    mail.fail = false
    expect(refused.status).toBe(502)
    expect(refused.body.code).toBe("EMAIL_FAILED")
    expect((await stored(made.id)).status).toBe("draft")
    expect(await events(made.id)).toEqual([])

    mail.sent.length = 0
    const sent = await sendIt(made.id, { channel: "email", to: "aynur@numune.test", message: "Salam, Aynur!\n<b>Təklif</b> əlavədədir.", attachPdf: true })
    expect(sent.status, JSON.stringify(sent.body)).toBe(200)
    const url = `https://crm.quote-link.test/q/${made.token}?lang=az`
    expect(sent.body.data).toEqual({ link: url, whatsappUrl: null, deal: { id: dealId, name: "Numune — kameralar" } })
    expect(mail.sent).toHaveLength(1)
    const letter = mail.sent[0]
    expect(letter.to).toBe("aynur@numune.test")
    expect(letter.subject).toBe("Fanum MMC — KP-LINK-2 nömrəli kommersiya təklifi")
    expect(letter.replyTo).toBe("kamran@fanum.test")
    expect(letter.html).toContain(`href="${url}"`)
    expect(letter.html).toContain("Təklifi aç")
    // The manager's words are text: markup typed into them never becomes markup.
    expect(letter.html).toContain("&lt;b&gt;Təklif&lt;/b&gt;")
    expect(letter.html).not.toContain("<b>Təklif</b>")
    expect(letter.text).toContain(url)
    expect(letter.pdf).toBe(true)
    expect(letter.filename).toBe("KP-LINK-2.pdf")
    // The PDF was on the disk only for the hand-off.
    expect(existsSync(letter.path!)).toBe(false)

    const row = await stored(made.id)
    expect(row.status).toBe("sent")
    expect(row.sentAt).toBeInstanceOf(Date)
    expect((await events(made.id)).map((event) => [event.kind, event.channel, event.recipient, event.userId])).toEqual([["sent", "email", "aynur@numune.test", SELLER]])

    // Sent again in Russian: the letter, its button and the link speak it.
    mail.sent.length = 0
    const again = await sendIt(made.id, { channel: "email", to: "aynur@numune.test", attachPdf: true, locale: "ru" })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect(again.body.data.link).toBe(`https://crm.quote-link.test/q/${made.token}?lang=ru`)
    expect(mail.sent[0].subject).toBe("Коммерческое предложение KP-LINK-2 от Fanum MMC")
    expect(mail.sent[0].html).toContain("Открыть предложение")
    expect(mail.sent[0].html).toContain(`?lang=ru`)
  })

  // A case that holds the clock (below) gives it back here, whatever became of the case.
  afterEach(() => {
    vi.useRealTimers()
  })

  it("the customer's page tells the offer and nothing of the CRM's own; the first opening tells the sender once", async () => {
    // The page counts the days left on its own clock, and the quote's last day was set a moment earlier, «14 days
    // from now»: with midnight UTC between the two, 14 days were 13. The clock is held for this case — the JS clock
    // only; the database keeps its own.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date() })
    const made = await sentQuote("KP-LINK-3")

    as(null)
    const first = await openPage(made.token)
    expect(first.status).toBe(200)
    const view = first.body.data
    expect(view.state).toBe("open")
    expect(view.locale).toBe("az")
    expect(view.number).toBe("KP-LINK-3")
    expect(view.customer).toBe(CUSTOMER)
    expect(view.seller).toEqual({ name: "Fanum MMC", voen: "1234567891", address: "Bakı, Nizami küç. 1", phone: null, email: null })
    expect(view.manager).toEqual({ name: "Kamran Məmmədov", email: "kamran@fanum.test", phone: "+994 50 111 22 33" })
    expect(view.blocks.map((block: { key: string; net: number; lines: { name: string; quantity: number; unitPrice: number; total: number }[] }) => [block.key, block.net, block.lines.map((line) => [line.name, line.quantity, line.unitPrice, line.total])])).toEqual([
      ["month", 588, [["Visitor Analytics — abunə", 12, 49, 588]]],
      ["once", 1800, [["Quraşdırma və sazlama", 12, 150, 1800]]],
    ])
    expect(view.optional.map((line: { name: string; onRequest: boolean }) => [line.name, line.onRequest])).toEqual([["1C inteqrasiyası", true]])
    // (588 × 12 + 1800) × 1.18
    expect(view.total).toBe(10450.08)
    expect([view.vatPct, view.termMonths, view.countedMonths, view.trialDays, view.daysLeft]).toEqual([18, 12, 12, 14, 14])
    expect(view.answer).toBeNull()
    // Nothing of the CRM's own: no ids, no token, no deal, no contact.
    const bytes = JSON.stringify(first.body)
    for (const secret of [made.id, made.token, dealId, companyId, "Numune — kameralar", "aynur@numune.test", SELLER, ORG]) expect(bytes).not.toContain(secret)

    let row = await stored(made.id)
    expect([row.status, row.viewCount]).toEqual(["viewed", 1])
    expect(row.viewedAt).toBeInstanceOf(Date)

    as(null)
    await openPage(made.token)
    // Our own person checking the link is not the customer opening it.
    as(MANAGER)
    expect((await openPage(made.token)).status).toBe(200)
    row = await stored(made.id)
    expect(row.viewCount).toBe(2)
    expect((await events(made.id)).map((event) => event.kind)).toEqual(["sent", "opened"])

    const told = await bellOf(SELLER, made.id)
    expect(told.map((note) => [note.title, note.url])).toEqual([["Müştəri KP-LINK-3 təklifini açdı", `/quotes/${made.id}`]])
    // Nobody else's bell rings.
    expect(await bellOf(MANAGER, made.id)).toEqual([])

    // The PDF behind the same link; a draft's link gives none.
    as(null)
    const file = await pagePdf.GET(request(`/api/v1/public/quotes/${made.token}/pdf?lang=ru`, "GET"), tok(made.token))
    expect(file.status).toBe(200)
    expect(file.headers.get("content-type")).toBe("application/pdf")
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF")
    const draft = await newQuote("KP-LINK-3-DRAFT")
    as(null)
    expect((await pagePdf.GET(request(`/api/v1/public/quotes/${draft.token}/pdf`, "GET"), tok(draft.token))).status).toBe(404)
  })

  it("a question reaches the sender's bell; an empty one is refused, and so is the sixth in a day", async () => {
    const made = await sentQuote("KP-LINK-4")
    as(null)
    expect((await reply(made.token, { action: "question", text: "  " })).body).toEqual({ success: false, code: "TEXT_REQUIRED" })
    expect((await reply(made.token, { action: "nonsense" })).status).toBe(400)

    const asked = await reply(made.token, { action: "question", text: "6 kamera ilə başlayıb qalanını sonra əlavə etmək olar?", name: "Aynur" })
    expect(asked.status, JSON.stringify(asked.body)).toBe(200)
    expect(asked.body.data.state).toBe("open")
    for (let n = 2; n <= 5; n++) expect((await reply(made.token, { action: "question", text: `Sual ${n}` })).status).toBe(200)
    const sixth = await reply(made.token, { action: "question", text: "Sual 6" })
    expect([sixth.status, sixth.body.code]).toEqual([429, "TOO_MANY"])

    const rows = (await events(made.id)).filter((event) => event.kind === "question")
    expect(rows).toHaveLength(5)
    expect([rows[0].personName, rows[0].body]).toEqual(["Aynur", "6 kamera ilə başlayıb qalanını sonra əlavə etmək olar?"])
    // A question is not an answer: the quote stays open.
    expect((await stored(made.id)).status).toBe("sent")

    const told = await bellOf(SELLER, made.id)
    expect(told).toHaveLength(5)
    expect(told.every((note) => note.title === "KP-LINK-4 təklifi üzrə sual")).toBe(true)
    expect(told.map((note) => note.message)).toContain("Aynur: «6 kamera ilə başlayıb qalanını sonra əlavə etmək olar?»")
  })

  it("the manager answers on the quote: the answer stands under the question on the customer's page, and the letter goes where the quote went (2026-12-11)", async () => {
    const made = await newQuote("KP-LINK-ANS")
    as(SELLER)
    expect((await sendIt(made.id, { channel: "email", to: "aynur@numune.test" })).status).toBe(200)

    as(null)
    expect((await reply(made.token, { action: "question", text: "Niyə bahadır?", name: "Aynur" })).status).toBe(200)
    const question = (await events(made.id)).find((event) => event.kind === "question")!
    // The sender is written to as well: a question waits for them, and a bell is easy to miss.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(mail.sent.map((letter) => letter.to)).toContain("kamran@fanum.test")
    // The customer's page shows the question, waiting.
    let view = (await openPage(made.token)).body.data
    expect(view.questions).toEqual([expect.objectContaining({ id: question.id, text: "Niyə bahadır?", name: "Aynur", answer: null })])

    const answerIt = async (body: unknown) => answer(await answers.POST(request(`/api/v1/quotes/${made.id}/answers`, "POST", body), id(made.id)))
    as(SELLER)
    mail.sent.length = 0
    expect((await answerIt({ questionId: question.id, text: "   " })).body.code).toBe("TEXT_REQUIRED")
    expect((await answerIt({ questionId: "not-a-question", text: "Cavab" })).status).toBe(404)
    const given = await answerIt({ questionId: question.id, text: "Qiymətə quraşdırma və 12 ay dəstək daxildir." })
    expect(given.status, JSON.stringify(given.body)).toBe(200)
    expect(given.body.data.emailedTo).toBe("aynur@numune.test")
    expect(given.body.data.whatsappUrl).toBeNull()
    // The letter carries the question, the answer and the link to the page.
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0].to).toBe("aynur@numune.test")
    expect(mail.sent[0].subject).toBe("Fanum MMC — KP-LINK-ANS təklifi üzrə sualınıza cavab")
    expect(mail.sent[0].text).toContain("«Niyə bahadır?»")
    expect(mail.sent[0].text).toContain("Qiymətə quraşdırma və 12 ay dəstək daxildir.")
    expect(mail.sent[0].html).toContain(`/q/${made.token}?lang=az`)
    expect(mail.sent[0].replyTo).toBe("kamran@fanum.test")
    // One answer to a question.
    expect((await answerIt({ questionId: question.id, text: "Bir də" })).status).toBe(409)

    as(null)
    view = (await openPage(made.token)).body.data
    expect(view.questions).toEqual([expect.objectContaining({ text: "Niyə bahadır?", answer: expect.objectContaining({ text: "Qiymətə quraşdırma və 12 ay dəstək daxildir.", by: "Kamran Məmmədov" }) })])

    // Another organization neither sees nor answers it.
    as(OUTSIDER)
    expect((await answerIt({ questionId: question.id, text: "Cavab" })).status).toBe(404)
    // The database itself refuses an answer that points at nothing, or that names no one.
    await expect(bypass(() => prisma.quoteEvent.create({ data: { organizationId: ORG, quoteId: made.id, kind: "answer", body: "x", userId: SELLER } }))).rejects.toThrow()
  })

  it("«Согласен» needs a name; two presses make one contract with the counterparty and the price protocol; the sender is told who", async () => {
    const made = await sentQuote("KP-LINK-5")
    as(null)
    await openPage(made.token)
    expect((await reply(made.token, { action: "accept", name: " " })).body).toEqual({ success: false, code: "NAME_REQUIRED" })
    expect((await reply(made.token, { action: "accept", name: "12" })).body.code).toBe("NAME_REQUIRED")
    expect((await stored(made.id)).status).toBe("viewed")

    const presses = await Promise.all([
      reply(made.token, { action: "accept", name: "Aynur Həsənova", title: "Direktor" }),
      reply(made.token, { action: "accept", name: "Aynur Həsənova", title: "Direktor" }),
    ])
    expect(presses.map((press) => press.status).sort()).toEqual([200, 409])
    expect(presses.find((press) => press.status === 200)!.body.data.state).toBe("accepted")
    expect(presses.find((press) => press.status === 409)!.body.code).toBe("NOT_OPEN")

    const contracts = await bypass(() => prisma.contract.findMany({ where: { spawnedFromQuoteId: made.id }, include: { documents: { include: { lines: { orderBy: { position: "asc" } } } } } }))
    expect(contracts).toHaveLength(1)
    const contract = contracts[0]
    expect([contract.status, contract.companyId, contract.dealId, contract.createdBy, Number(contract.valueAmount)]).toEqual(["draft", companyId, dealId, SELLER, 10450.08])
    expect(contract.contractNumber).toMatch(/^\d{4}-\d{3}$/)
    expect(contract.documents).toHaveLength(1)
    expect(contract.documents[0].kind).toBe("price_protocol")
    expect(contract.documents[0].lines.map((line: { name: string; section: string | null; quantity: unknown; unitPrice: unknown }) => [line.name, line.section, Number(line.quantity), Number(line.unitPrice)])).toEqual([
      ["Visitor Analytics — abunə", "monthly", 12, 49],
      ["Quraşdırma və sazlama", "one_time", 12, 150],
    ])

    const row = await stored(made.id)
    expect(row.status).toBe("accepted")
    expect(row.acceptedAt).toBeInstanceOf(Date)
    const accepted = (await events(made.id)).filter((event) => event.kind === "accepted")
    expect(accepted.map((event) => [event.personName, event.personTitle, event.userId])).toEqual([["Aynur Həsənova", "Direktor", null]])

    const told = (await bellOf(SELLER, made.id)).filter((note) => note.title === "Müştəri KP-LINK-5 təklifi ilə razılaşdı")
    expect(told).toHaveLength(1)
    expect(told[0].message).toBe(`Aynur Həsənova, Direktor · ${contract.contractNumber} nömrəli müqavilə qaralaması yaradıldı`)

    // The page now states the answer, and takes no other.
    as(null)
    const after = await openPage(made.token)
    expect(after.body.data.state).toBe("accepted")
    expect([after.body.data.answer.name, after.body.data.answer.title]).toEqual(["Aynur Həsənova", "Direktor"])
    const late = await reply(made.token, { action: "question", text: "Bir sual da var" })
    expect([late.status, late.body.code, late.body.state]).toEqual([409, "NOT_OPEN", "accepted"])
    expect((await stored(made.id)).viewCount).toBe(1)

    // The quote card: the history in the order it happened, and the contract; an answered quote is not sent again.
    as(SELLER)
    const card = await answer(await quote.GET(request(`/api/v1/quotes/${made.id}`, "GET"), id(made.id)))
    expect(card.body.quote.history.map((item: { kind: string; channel: string | null; userName: string | null; personName: string | null }) => [item.kind, item.channel, item.userName, item.personName])).toEqual([
      ["sent", "link", "Kamran Məmmədov", null],
      ["opened", null, null, null],
      ["accepted", null, null, "Aynur Həsənova"],
    ])
    expect(card.body.quote.spawnedContract.contractNumber).toBe(contract.contractNumber)
    const again = await sendIt(made.id, { channel: "link" })
    expect([again.status, again.body.code]).toEqual([409, "QUOTE_ANSWERED"])
  })

  it("WhatsApp is the manager's own message with the link in it; «Нам не подходит» records the refusal, its reason encrypted", async () => {
    const made = await newQuote("KP-LINK-6")
    as(SELLER)
    expect((await sendIt(made.id, { channel: "whatsapp", to: "050 123 45 67" })).body.code).toBe("PHONE_INVALID")
    expect((await stored(made.id)).status).toBe("draft")

    const sent = await sendIt(made.id, { channel: "whatsapp", to: "+994 50 123 45 67", message: "Salam! Təklifimiz hazırdır." })
    expect(sent.status, JSON.stringify(sent.body)).toBe(200)
    const whatsapp = new URL(sent.body.data.whatsappUrl)
    expect(`${whatsapp.origin}${whatsapp.pathname}`).toBe("https://wa.me/994501234567")
    // The manager's own words — and the link they forgot.
    expect(whatsapp.searchParams.get("text")).toBe(`Salam! Təklifimiz hazırdır.\nhttps://crm.quote-link.test/q/${made.token}?lang=az`)
    expect((await events(made.id)).map((event) => [event.kind, event.channel, event.recipient])).toEqual([["sent", "whatsapp", "+994501234567"]])

    as(null)
    const declined = await reply(made.token, { action: "reject", text: "Hələlik bahadır, yazda qayıdarıq." })
    expect(declined.status, JSON.stringify(declined.body)).toBe(200)
    expect(declined.body.data.state).toBe("rejected")

    const row = await stored(made.id)
    expect(row.status).toBe("rejected")
    expect(row.rejectedAt).toBeInstanceOf(Date)
    // At rest the reason is not readable; the quote's own people read it on the card.
    expect(row.rejectedReason).toBeTruthy()
    expect(row.rejectedReason).not.toContain("bahadır")
    as(SELLER)
    const card = await answer(await quote.GET(request(`/api/v1/quotes/${made.id}`, "GET"), id(made.id)))
    expect(card.body.quote.rejectedReason).toBe("Hələlik bahadır, yazda qayıdarıq.")
    expect((await bellOf(SELLER, made.id)).map((note) => [note.title, note.message])).toEqual([["Müştəri KP-LINK-6 təklifindən imtina etdi", "Hələlik bahadır, yazda qayıdarıq."]])
    // No contract comes of a refusal, and the page says what was answered — never why.
    expect(await bypass(() => prisma.contract.count({ where: { spawnedFromQuoteId: made.id } }))).toBe(0)
    as(null)
    const after = await openPage(made.token)
    expect(after.body.data.state).toBe("rejected")
    expect(JSON.stringify(after.body)).not.toContain("bahadır")
  })

  it("past its last day, or replaced by a newer version, a quote is shown and not answered, and is not sent", async () => {
    // Past its last day.
    const old = await sentQuote("KP-LINK-7")
    await bypass(() => prisma.quote.update({ where: { id: old.id }, data: { validUntil: new Date(Date.now() - 2 * DAY) } }))
    as(null)
    const expired = await openPage(old.token)
    expect([expired.status, expired.body.data.state]).toEqual([200, "expired"])
    const late = await reply(old.token, { action: "accept", name: "Aynur Həsənova" })
    expect([late.status, late.body.code, late.body.state]).toEqual([409, "NOT_OPEN", "expired"])
    const oldRow = await stored(old.id)
    // Shown, not counted as opened, not answered.
    expect([oldRow.status, oldRow.viewCount]).toEqual(["sent", 0])
    expect(await bypass(() => prisma.contract.count({ where: { spawnedFromQuoteId: old.id } }))).toBe(0)
    as(SELLER)
    expect((await sendForm(old.id)).body.data.refusal).toBe("QUOTE_EXPIRED")
    expect((await sendIt(old.id, { channel: "link" })).body.code).toBe("QUOTE_EXPIRED")

    // Replaced by a newer version.
    const first = await sentQuote("KP-LINK-8")
    as(SELLER)
    const next = await answer(await versions.POST(request(`/api/v1/quotes/${first.id}/versions`, "POST"), id(first.id)))
    expect(next.status, JSON.stringify(next.body)).toBe(201)
    as(null)
    expect((await openPage(first.token)).body.data.state).toBe("superseded")
    expect((await reply(first.token, { action: "accept", name: "Aynur Həsənova" })).body.state).toBe("superseded")
    expect((await stored(first.id)).status).toBe("sent")
    as(SELLER)
    expect((await sendIt(first.id, { channel: "link" })).body.code).toBe("QUOTE_SUPERSEDED")
    // The new version is its own quote with its own link, and goes out as any other.
    expect((await sendIt(next.body.data.id, { channel: "link" })).status).toBe(200)

    // Nothing to offer — nothing to send.
    const empty = await newQuote("KP-LINK-9", { lineItems: [] })
    as(SELLER)
    const refused = await sendIt(empty.id, { channel: "link" })
    expect([refused.status, refused.body.code]).toEqual([422, "QUOTE_EMPTY"])
    expect((await stored(empty.id)).status).toBe("draft")
  })

  it("another organization neither sends nor reads the quote, nor its history", async () => {
    const made = await sentQuote("KP-LINK-10")
    as(OUTSIDER)
    expect((await sendForm(made.id)).status).toBe(404)
    expect((await sendIt(made.id, { channel: "link" })).status).toBe(404)
    expect((await answer(await quote.GET(request(`/api/v1/quotes/${made.id}`, "GET"), id(made.id)))).status).toBe(404)
    // Under the tenant policy the other organization's connection sees none of the rows at all.
    expect(await rls.runWithTenant(OTHER, () => prisma.quoteEvent.count())).toBe(0)
    expect(await rls.runWithTenant(OTHER, () => prisma.quote.count({ where: { id: made.id } }))).toBe(0)
    expect((await events(made.id)).map((event) => event.kind)).toEqual(["sent"])
  })

  it("three days of silence remind the sender once; sending again starts the count anew; the manager's own «yes» makes the contract", async () => {
    const made = await sentQuote("KP-LINK-11")
    const now = new Date()
    // Not yet three days: nobody is reminded.
    await bypass(() => prisma.quote.update({ where: { id: made.id }, data: { sentAt: new Date(now.getTime() - 2 * DAY) } }))
    await link.runQuoteSilenceReminders(now)
    expect((await stored(made.id)).silenceRemindedAt).toBeNull()

    await bypass(() => prisma.quote.update({ where: { id: made.id }, data: { sentAt: new Date(now.getTime() - 4 * DAY) } }))
    await link.runQuoteSilenceReminders(now)
    await link.runQuoteSilenceReminders(now)
    expect((await stored(made.id)).silenceRemindedAt).toBeInstanceOf(Date)
    expect((await events(made.id)).filter((event) => event.kind === "reminder")).toHaveLength(1)
    const reminders = (await bellOf(SELLER, made.id)).filter((note) => note.title === "KP-LINK-11 təklifinə cavab yoxdur")
    expect(reminders.map((note) => note.message)).toEqual(["3 gün əvvəl göndərilib, cavab hələ yoxdur."])

    // Sent again: the silence is counted from this sending.
    as(SELLER)
    expect((await sendIt(made.id, { channel: "link" })).status).toBe(200)
    const resent = await stored(made.id)
    expect(resent.silenceRemindedAt).toBeNull()
    expect(now.getTime() - resent.sentAt.getTime()).toBeLessThan(DAY)

    // The customer said «yes» by phone: the manager records it, and the same contract is made.
    const pressed = await answer(await quote.PATCH(request(`/api/v1/quotes/${made.id}`, "PATCH", { status: "accepted" }), id(made.id)))
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(200)
    expect(pressed.body.spawnedContract.contractNumber).toMatch(/^\d{4}-\d{3}$/)
    const last = (await events(made.id)).at(-1)!
    expect([last.kind, last.userId, last.personName]).toEqual(["accepted", SELLER, null])
    // An answered quote reminds nobody.
    await bypass(() => prisma.quote.update({ where: { id: made.id }, data: { sentAt: new Date(now.getTime() - 9 * DAY), silenceRemindedAt: null } }))
    await link.runQuoteSilenceReminders(now)
    expect((await events(made.id)).filter((event) => event.kind === "reminder")).toHaveLength(1)
    // And its link states the answer without a name nobody gave.
    as(null)
    const after = await openPage(made.token)
    expect([after.body.data.state, after.body.data.answer.name]).toEqual(["accepted", null])
  })

  it("the database refuses an event of an unknown kind, and a channel on anything but a sending", async () => {
    const made = await newQuote("KP-LINK-12")
    const refused = async (write: () => Promise<unknown>, constraint: string) => {
      const failure = await bypass(write).then(
        () => null,
        (error: unknown) => String(error),
      )
      expect(failure, constraint).not.toBeNull()
      expect(failure).toContain(constraint)
    }
    await refused(() => prisma.quoteEvent.create({ data: { organizationId: ORG, quoteId: made.id, kind: "paid" } }), "quote_events_kind_check")
    await refused(() => prisma.quoteEvent.create({ data: { organizationId: ORG, quoteId: made.id, kind: "opened", channel: "email" } }), "quote_events_channel_check")
    await refused(() => prisma.quoteEvent.create({ data: { organizationId: ORG, quoteId: made.id, kind: "sent", channel: "fax" } }), "quote_events_channel_check")
    expect(await events(made.id)).toEqual([])
  })

  // ── Who a quote is for: a company, a person, or a deal (src/lib/cpq/quote-customer.ts) ─────────────

  /** A quote with no deal and no typed name — only what `extra` names. */
  const quoteFor = (number: string, who: Record<string, unknown>) => newQuote(number, { dealId: undefined, customerName: undefined, ...who })
  const links = async (quoteId: string) => {
    const row = await stored(quoteId)
    return [row.dealId, row.companyId, row.contactId]
  }
  const patch = async (quoteId: string, body: unknown) => answer(await quote.PATCH(request(`/api/v1/quotes/${quoteId}`, "PATCH", body), id(quoteId)))
  const find = async (q: string) => answer(await customers.GET(request(`/api/v1/quotes/customers?q=${encodeURIComponent(q)}`, "GET"), undefined as never))

  it("the «Customer» field finds this organization's companies, people and deals by name — and nobody else's", async () => {
    as(SELLER)
    const shop = await find("oyuncaq")
    expect(shop.status, JSON.stringify(shop.body)).toBe(200)
    expect(shop.body.data.companies).toEqual([{ id: shopId, name: "Oyuncaq mağazası" }])
    // A person is found by their own name and by their company's.
    expect(shop.body.data.people).toEqual([{ id: azadId, fullName: "Azad Gülmuradov", company: { id: shopId, name: "Oyuncaq mağazası" } }])
    expect(shop.body.data.deals).toEqual([])

    const azad = await find("AZAD")
    expect(azad.body.data.people.map((person: { id: string }) => person.id)).toEqual([azadId])
    expect(azad.body.data.companies).toEqual([])

    const leyla = await find("leyla")
    expect(leyla.body.data.people).toEqual([{ id: leylaId, fullName: "Leyla Kərimova", company: null }])

    const deals = await find("numune")
    expect(deals.body.data.deals).toEqual([{ id: dealId, name: "Numune — kameralar", company: { id: companyId, name: CUSTOMER } }])

    // Opened with nothing typed, the list is not empty — and holds only this organization's own.
    const everything = await find("")
    const seen = JSON.stringify(everything.body.data)
    expect(everything.body.data.companies.map((company: { id: string }) => company.id).sort()).toEqual([companyId, shopId].sort())
    expect(everything.body.data.people.map((person: { fullName: string }) => person.fullName).sort()).toEqual(["Aynur Həsənova", "Azad Gülmuradov", "Leyla Kərimova"])
    expect(seen).not.toContain("digər")
    expect(seen).not.toContain(foreignCompanyId)
    expect(seen).not.toContain(foreignPersonId)
    // No phone, no e-mail: the list is names only.
    expect(seen).not.toContain("994554757547")
    expect(seen).not.toContain("leyla@example.test")

    as(OUTSIDER)
    const theirs = await find("oyuncaq")
    expect(theirs.body.data.companies).toEqual([{ id: foreignCompanyId, name: "Oyuncaq dünyası (digər)" }])
    expect(JSON.stringify(theirs.body.data)).not.toContain(shopId)
  })

  it("a quote made out to a company names it everywhere and offers its only contact; to a person it keeps the person's company; to a deal — the deal alone", async () => {
    const made = await quoteFor("KP-WHO-1", { companyId: shopId })
    expect(await links(made.id)).toEqual([null, shopId, null])

    as(SELLER)
    const card = await answer(await quote.GET(request(`/api/v1/quotes/${made.id}`, "GET"), id(made.id)))
    expect([card.body.quote.company, card.body.quote.contact, card.body.quote.deal]).toEqual([{ id: shopId, name: "Oyuncaq mağazası" }, null, null])
    // The send panel has somebody to write to: the company's only person, with their number.
    const form = await sendForm(made.id)
    expect(form.body.data.person).toEqual({ name: "Azad Gülmuradov", email: null, phone: "+994554757547" })
    expect(form.body.data.whatsappMessage).toContain("Azad")
    // The list names the customer, not «no deal».
    const list = await answer(await quotes.GET(request("/api/v1/quotes?limit=200", "GET"), undefined as never))
    const row = list.body.quotes.find((one: { id: string }) => one.id === made.id)
    expect([row.company, row.contact, row.deal]).toEqual([{ id: shopId, name: "Oyuncaq mağazası" }, null, null])
    // …and the products in it (owner 2026-12-14: «какой продукт в каком КП»).
    expect(row.lineItems.map((line: { productName: string }) => line.productName)).toHaveLength(row._count.lineItems)

    // The customer's own page and the PDF they download say who the offer is for.
    expect((await sendIt(made.id, { channel: "link" })).status).toBe(200)
    as(null)
    expect((await openPage(made.token)).body.data.customer).toBe("Oyuncaq mağazası")

    // To a person of a company: both are kept, and the company is the person's own, whatever the request says.
    as(SELLER)
    const toPerson = await patch(made.id, { dealId: null, contactId: azadId, companyId: null })
    expect(toPerson.status, JSON.stringify(toPerson.body)).toBe(200)
    expect(await links(made.id)).toEqual([null, shopId, azadId])
    expect([toPerson.body.quote.company.name, toPerson.body.quote.contact.fullName]).toEqual(["Oyuncaq mağazası", "Azad Gülmuradov"])

    // To a private person: the person alone, and the page names them.
    expect((await patch(made.id, { dealId: null, contactId: leylaId, companyId: null })).status).toBe(200)
    expect(await links(made.id)).toEqual([null, null, leylaId])
    expect((await sendForm(made.id)).body.data.person).toEqual({ name: "Leyla Kərimova", email: "leyla@example.test", phone: "+994701112233" })
    as(null)
    expect((await openPage(made.token)).body.data.customer).toBe("Leyla Kərimova")

    // To a deal: the deal alone — as a tab opened before this day would send it.
    as(SELLER)
    expect((await patch(made.id, { dealId })).status).toBe(200)
    expect(await links(made.id)).toEqual([dealId, null, null])
    expect((await sendForm(made.id)).body.data.person.name).toBe("Aynur Həsənova")
    as(null)
    expect((await openPage(made.token)).body.data.customer).toBe(CUSTOMER)

    // Back to a company: the deal is dropped. A new version keeps who the quote is for.
    as(SELLER)
    expect((await patch(made.id, { dealId: null, companyId: shopId, contactId: null })).status).toBe(200)
    expect(await links(made.id)).toEqual([null, shopId, null])
    const next = await answer(await versions.POST(request(`/api/v1/quotes/${made.id}/versions`, "POST"), id(made.id)))
    expect(next.status, JSON.stringify(next.body)).toBe(201)
    expect(await links(next.body.data.id)).toEqual([null, shopId, null])
  })

  it("a deal together with a company, and anybody of another organization, are refused; a save that repeats the quote's own customer changes nothing", async () => {
    const made = await quoteFor("KP-WHO-2", { contactId: azadId })
    expect(await links(made.id)).toEqual([null, shopId, azadId])

    as(SELLER)
    const both = await patch(made.id, { dealId, companyId: shopId })
    expect([both.status, both.body.code]).toEqual([400, "CUSTOMER_AMBIGUOUS"])
    const theirCompany = await patch(made.id, { dealId: null, companyId: foreignCompanyId, contactId: null })
    expect([theirCompany.status, theirCompany.body.code]).toEqual([404, "COMPANY_NOT_FOUND"])
    const theirPerson = await patch(made.id, { dealId: null, contactId: foreignPersonId })
    expect([theirPerson.status, theirPerson.body.code]).toEqual([404, "CONTACT_NOT_FOUND"])
    expect(await links(made.id)).toEqual([null, shopId, azadId])
    // Neither does a new quote take somebody else's.
    const crafted = await answer(await quotes.POST(request("/api/v1/quotes", "POST", { quoteNumber: "KP-WHO-2X", contactId: foreignPersonId }), undefined as never))
    expect([crafted.status, crafted.body.code]).toEqual([404, "CONTACT_NOT_FOUND"])
    expect(await bypass(() => prisma.quote.count({ where: { quoteNumber: "KP-WHO-2X" } }))).toBe(0)

    // The person has since moved to another company. The card still holds what the quote was made out to,
    // and saving anything else beside it is not refused and does not re-read the person's card.
    await bypass(() => prisma.contact.update({ where: { id: azadId }, data: { companyId } }))
    try {
      const saved = await patch(made.id, { notes: "Qiymət yenilənib", dealId: null, companyId: shopId, contactId: azadId })
      expect(saved.status, JSON.stringify(saved.body)).toBe(200)
      expect(await links(made.id)).toEqual([null, shopId, azadId])
      // A tab opened before this day knows only the deal — and says «no deal»: the customer stays.
      expect((await patch(made.id, { notes: "Köhnə vərəq", dealId: null })).status).toBe(200)
      expect(await links(made.id)).toEqual([null, shopId, azadId])
    } finally {
      await bypass(() => prisma.contact.update({ where: { id: azadId }, data: { companyId: shopId } }))
    }

    // Taking the customer off is said too.
    expect((await patch(made.id, { dealId: null, companyId: null, contactId: null })).status).toBe(200)
    expect(await links(made.id)).toEqual([null, null, null])
    expect((await sendForm(made.id)).body.data.person).toBeNull()

    // Another organization can attach nothing to this quote and cannot read it.
    as(OUTSIDER)
    expect((await patch(made.id, { companyId: foreignCompanyId })).status).toBe(404)
    expect(await links(made.id)).toEqual([null, null, null])
  })

  it("an accepted quote of a private person makes a contract with that person; of a company or a company's person — with the company", async () => {
    const contractOf = async (quoteId: string) => {
      const found = await bypass(() => prisma.contract.findMany({ where: { spawnedFromQuoteId: quoteId }, select: { companyId: true, contactId: true, dealId: true, title: true, createdBy: true } }))
      expect(found).toHaveLength(1)
      return found[0]
    }

    // A private person says «Согласен» on their own page.
    const personal = await quoteFor("KP-WHO-3", { contactId: leylaId })
    expect((await sendIt(personal.id, { channel: "link" })).status).toBe(200)
    as(null)
    await openPage(personal.token)
    const agreed = await reply(personal.token, { action: "accept", name: "Leyla Kərimova" })
    expect(agreed.status, JSON.stringify(agreed.body)).toBe(200)
    const withPerson = await contractOf(personal.id)
    expect([withPerson.companyId, withPerson.contactId, withPerson.dealId, withPerson.createdBy]).toEqual([null, leylaId, null, SELLER])
    expect(withPerson.title).toBe("Visitor Analytics — abunə, Quraşdırma və sazlama — Leyla Kərimova")

    // A company's quote, accepted by the manager's own button.
    const company = await quoteFor("KP-WHO-4", { companyId: shopId })
    as(SELLER)
    expect((await patch(company.id, { status: "accepted" })).status).toBe(200)
    const withCompany = await contractOf(company.id)
    expect([withCompany.companyId, withCompany.contactId]).toEqual([shopId, null])
    expect(withCompany.title).toBe("Visitor Analytics — abunə, Quraşdırma və sazlama — Oyuncaq mağazası")

    // A person of a company: the contract is the company's, not a private person's.
    const addressed = await quoteFor("KP-WHO-5", { contactId: azadId })
    as(SELLER)
    expect((await patch(addressed.id, { status: "accepted" })).status).toBe(200)
    const withTheirCompany = await contractOf(addressed.id)
    expect([withTheirCompany.companyId, withTheirCompany.contactId]).toEqual([shopId, null])

    // The typed name still prints as typed — and no longer decides the counterparty when a card is chosen.
    const renamed = await quoteFor("KP-WHO-6", { companyId: shopId, customerName: CUSTOMER })
    as(SELLER)
    expect((await patch(renamed.id, { status: "accepted" })).status).toBe(200)
    const printed = await contractOf(renamed.id)
    expect(printed.companyId).toBe(shopId)
    expect(printed.title).toBe(`Visitor Analytics — abunə, Quraşdırma və sazlama — ${CUSTOMER}`)
  })

  it("the database refuses a deal together with a company or a person", async () => {
    const made = await quoteFor("KP-WHO-7", { companyId: shopId })
    const write = (data: Record<string, unknown>) =>
      bypass(() => prisma.quote.update({ where: { id: made.id }, data })).then(
        () => null,
        (error: unknown) => String(error),
      )
    expect(await write({ dealId })).toContain("quotes_one_customer_check")
    expect(await write({ dealId, companyId: null, contactId: azadId })).toContain("quotes_one_customer_check")
    expect(await links(made.id)).toEqual([null, shopId, null])
    // A company and its person together are one customer.
    expect(await write({ contactId: azadId })).toBeNull()
    expect(await links(made.id)).toEqual([null, shopId, azadId])
  })

  describe("the deal follows its quote (owner 2026-12-14: «карточка должна сама изменяться везде, где есть данные»)", () => {
    let pipelineId = ""
    const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : null)
    const LAST_DAY = new Date(Date.now() + 14 * DAY).toISOString().slice(0, 10)
    const OFFER = {
      validUntil: `${LAST_DAY}T00:00:00.000Z`,
      customerName: undefined,
      termMonths: undefined,
      trialDays: undefined,
      lineItems: [
        { productName: "CRM", quantity: 20, unitPrice: 50, billingPeriod: "month" },
        { productName: "Route & Field", quantity: 20, unitPrice: 50, billingPeriod: "month" },
        { productName: "1C inteqrasiyası", quantity: 1, unitPrice: 5000, billingPeriod: "once", optional: true },
      ],
    }
    const dealRow = (dealId: string) => bypass(() => prisma.deal.findUnique({ where: { id: dealId }, include: { lineItems: { orderBy: { sortOrder: "asc" } } } }))
    async function newDeal(name: string, over: Record<string, unknown> = {}) {
      return (await bypass(() => prisma.deal.create({
        data: { organizationId: ORG, name, stage: "QUALIFIED", pipelineId, valueAmount: 1500, expectedClose: new Date("2026-12-28T00:00:00Z"), customFields: { product: "Visitor Analytics", branch_count: 30 }, assignedTo: SELLER, ...over },
      }))).id as string
    }

    beforeAll(async () => {
      await bypass(async () => {
        const pipeline = await prisma.pipeline.create({ data: { organizationId: ORG, name: "Satış" } })
        pipelineId = pipeline.id
        for (const [index, [name, displayName]] of [["LEAD", "Lid"], ["QUALIFIED", "Kvalifikasiya"], ["PROPOSAL", "Təklif"], ["NEGOTIATION", "Danışıqlar"], ["WON", "Qazanıldı"], ["LOST", "İtirildi"]].entries()) {
          await prisma.pipelineStage.create({ data: { organizationId: ORG, pipelineId, name, displayName, sortOrder: index, isWon: name === "WON", isLost: name === "LOST" } })
        }
        await prisma.customField.create({ data: { organizationId: ORG, entityType: "deal", fieldName: "product", fieldLabel: "Məhsul", fieldType: "select", options: ["Visitor Analytics", "CRM"] } })
      })
    })

    it("sent to the customer, the quote writes the deal's products, amount, close date, product field and stage", async () => {
      const deal = await newDeal("Özü yenilənən")
      const made = await newQuote("KP-DEAL-1", { ...OFFER, dealId: deal })
      expect(Number((await dealRow(deal)).valueAmount)).toBe(1500) // a draft changes nothing

      const form = await sendForm(made.id)
      expect(form.body.data.deal).toEqual({ id: deal, name: "Özü yenilənən" })
      const sent = await sendIt(made.id, { channel: "link" })
      expect(sent.status, JSON.stringify(sent.body)).toBe(200)
      expect(sent.body.data.deal).toEqual({ id: deal, name: "Özü yenilənən" })

      const row = await dealRow(deal)
      expect(row.lineItems.map((l: Record<string, unknown>) => [l.name, Number(l.quantity), Number(l.unitPrice), l.billingPeriod])).toEqual([["CRM", 20, 50, "month"], ["Route & Field", 20, 50, "month"]])
      expect(Number(row.valueAmount)).toBe(24_000) // 2 000 a month over 12 months, without VAT; the option is not sold
      expect(day(row.expectedClose)).toBe(LAST_DAY)
      expect(row.stage).toBe("PROPOSAL")
      expect(row.customFields).toEqual({ product: "CRM", branch_count: 30 })
    })

    it("a quote made out to the deal's company is tied to its open deal by the sending; a closed or a stranger's deal is not offered", async () => {
      const shop = (await bypass(() => prisma.company.create({ data: { organizationId: ORG, name: "GLOBAL Nümunə" } }))).id
      const open = await newDeal("GLOBAL / CRM", { companyId: shop, stage: "NEGOTIATION" })
      const won = await newDeal("GLOBAL / köhnə", { companyId: shop, stage: "WON" })
      const made = await newQuote("KP-DEAL-2", { ...OFFER, dealId: undefined, companyId: shop })

      const form = await sendForm(made.id)
      expect([form.body.data.deal, form.body.data.deals]).toEqual([null, [{ id: open, name: "GLOBAL / CRM" }]])
      const refused = await sendIt(made.id, { channel: "link", dealId: won })
      expect([refused.status, refused.body.code]).toEqual([422, "DEAL_NOT_FOUND"])
      expect((await stored(made.id)).status).toBe("draft")

      const sent = await sendIt(made.id, { channel: "link", dealId: open })
      expect(sent.status, JSON.stringify(sent.body)).toBe(200)
      expect(await stored(made.id)).toMatchObject({ status: "sent", dealId: open, companyId: null, contactId: null })
      const row = await dealRow(open)
      expect(Number(row.valueAmount)).toBe(24_000)
      expect(row.stage).toBe("NEGOTIATION") // never back
      expect(Number((await dealRow(won)).valueAmount)).toBe(1500)
    })

    it("a sent quote tied to its deal afterwards, or re-priced, writes the deal again; a save of its notes does not undo a person's edit", async () => {
      const shop = (await bypass(() => prisma.company.create({ data: { organizationId: ORG, name: "Sonradan bağlanan" } }))).id
      const deal = await newDeal("Sonradan", { companyId: shop })
      const made = await sentQuote("KP-DEAL-3", { ...OFFER, dealId: undefined, companyId: shop })
      expect(Number((await dealRow(deal)).valueAmount)).toBe(1500)
      const patch = async (body: unknown) => {
        const res = await answer(await quote.PATCH(request(`/api/v1/quotes/${made.id}`, "PATCH", body), id(made.id)))
        expect(res.status, JSON.stringify(res.body)).toBe(200)
      }
      await patch({ dealId: deal, companyId: null, contactId: null })
      const first = await dealRow(deal)
      expect(Number(first.valueAmount)).toBe(24_000)

      await bypass(() => prisma.deal.update({ where: { id: deal }, data: { expectedClose: new Date("2027-03-01T00:00:00Z") } }))
      await patch({ notes: "Yeni qeyd" })
      expect(day((await dealRow(deal)).expectedClose)).toBe("2027-03-01")

      await patch({ monthlyDiscountPct: 10 })
      const second = await dealRow(deal)
      expect(Number(second.valueAmount)).toBe(21_600)
      expect(second.lineItems).toHaveLength(2)
      // The same lines, re-priced: what was bought for them still points at them.
      expect(second.lineItems.map((l: { id: string }) => l.id)).toEqual(first.lineItems.map((l: { id: string }) => l.id))
    })

    it("a closed deal stays as it was closed, and the database refuses a period nobody knows", async () => {
      const deal = await newDeal("Bağlı", { stage: "WON" })
      const made = await newQuote("KP-DEAL-4", { ...OFFER, dealId: deal })
      const sent = await sendIt(made.id, { channel: "link" })
      expect([sent.status, sent.body.data.deal]).toEqual([200, null])
      const row = await dealRow(deal)
      expect([Number(row.valueAmount), row.stage, row.lineItems.length]).toEqual([1500, "WON", 0])
      await expect(bypass(() => prisma.dealLineItem.create({ data: { organizationId: ORG, dealId: deal, name: "x", billingPeriod: "week" } }))).rejects.toThrow()
    })
  })
})
