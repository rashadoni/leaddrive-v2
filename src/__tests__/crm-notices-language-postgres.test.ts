/**
 * The CRM's own notices come in the reader's language, on a real Postgres (2026-12-13: «Новый контакт» popped over an
 * Azerbaijani screen while a video guide was being recorded — a lead, a deal, a ticket, a conversation that needs a
 * person were announced in Russian to every organization).
 *
 * The real commands and routes run under the tenant policy for three organizations — Azerbaijani, English, and one that
 * never chose a language (the application default, Russian) — and what is read is the bell itself, the rows of
 * `notifications`:
 *  - a notice to everybody is in the organization's language (`settings.language`);
 *  - a personal one is in the person's own (`User.preferredLanguage`), the organization's when they have none — and so
 *    is its letter;
 *  - «already told within the hour» and «this is an AI draft» are recognised whatever language the notice went out in.
 *
 * Four more places are checked where their own tests already stand: lib-ai-autoreply, conversation-actions,
 * lib-social-coverage-alerts, api-tiktok-business-webhook.
 *
 * Runs on CRM_LIST_VIEW_TEST_DATABASE_URL, in the same CI step as the list-view gate.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { Locale } from "@/i18n/routing"

const adminUrl = process.env.CRM_LIST_VIEW_TEST_DATABASE_URL
if (!adminUrl && process.env.CRM_LIST_VIEW_DB_GATE === "required") {
  throw new Error("CRM_LIST_VIEW_TEST_DATABASE_URL is required by the CRM list view database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "crm-notices-language-test-secret"
  const admin = process.env.CRM_LIST_VIEW_TEST_DATABASE_URL
  if (!admin) return null
  const name = `crm_notices_language_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "crm-notices-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

// What leaves the CRM is stood in; the bell row, its language and who it is for are real.
const sendEmail = vi.hoisted(() => vi.fn(async (_letter: { to: string; subject: string }) => ({ success: true })))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail }))
vi.mock("@/lib/push-send", () => ({ sendPushToUser: vi.fn(async () => {}) }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => {}) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["users", "notifications", "leads", "deals", "companies", "contacts", "tickets", "social_conversations", "channel_configs", "mtm_agents", "pipelines"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "crm-notices-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

/** What each notice must say, written out — not taken from the code that says it. */
const SAID: Record<Locale, Record<string, string>> = {
  az: {
    newLead: "Yeni lid", leadMessage: "Lid yaradıldı: «Aysel» (Nur MMC)", assigned: "Sizə lid təyin olundu",
    leadStatus: "Lid statusu dəyişdi", leadStatusMessage: "«Aysel» lidi: status → Əlaqə quruldu",
    converted: "Lid çevrildi!", convertedMessage: "«Aysel» lidi «Aysel — Nur» sövdələşməsinə çevrildi", newDeal: "Yeni sövdələşmə",
    stage: "Sövdələşmə mərhələsi dəyişdi", won: "Sövdələşmə qazanıldı!", lost: "Sövdələşmə itirildi", cashback: "💰 Ödəniləcək keşbek",
    cashbackMessage: "«Aysel — Nur» sövdələşməsi qazanıldı — keşbek ödəyin: Aysel, sövdələşmə məbləğinin 5 faizi",
    company: "Yeni şirkət", ticket: "Yeni bilet", critical: "İşləmir (KRİTİK)", complaint: "Yeni şikayət",
    socialLead: "Lid yaradıldı: «Kamran», mənbə: tiktok", keyword: "Dialoqa operator lazımdır", handedOver: "Bot dialoqu operatora ötürdü",
    broken: "Cavablar müştəriyə çatmır", brokenMessage: "Kanalın xətası: 40002", draft: "AI cavab qaralaması hazırladı", toYou: "Yazışma sizə ötürüldü",
    visitAssigned: "Sizə vizit təyin olundu", visitUnassigned: "Vizit başqasına verildi", visitCancelled: "Vizit ləğv edildi",
  },
  ru: {
    newLead: "Новый лид", leadMessage: "Создан лид «Aysel» (Nur MMC)", assigned: "Вам назначен лид",
    leadStatus: "Смена статуса лида", leadStatusMessage: "Лид «Aysel»: статус → Связались",
    converted: "Лид конвертирован!", convertedMessage: "Лид «Aysel» преобразован в сделку «Aysel — Nur»", newDeal: "Новая сделка",
    stage: "Смена стадии сделки", won: "Сделка выиграна!", lost: "Сделка проиграна", cashback: "💰 Кэшбек к выплате",
    cashbackMessage: "Сделка «Aysel — Nur» выиграна — выплатить кэшбек 5% от суммы сделки контакту Aysel",
    company: "Новая компания", ticket: "Новый тикет", critical: "İşləmir (КРИТИЧЕСКИЙ)", complaint: "Новая жалоба",
    socialLead: "Создан лид «Kamran» из tiktok", keyword: "Диалог требует оператора", handedOver: "Бот эскалировал диалог",
    broken: "Ответы не доходят до клиента", brokenMessage: "Ошибка канала: 40002", draft: "AI подготовил черновик ответа", toYou: "Вам передана переписка",
    visitAssigned: "Вам назначен визит", visitUnassigned: "Визит переназначен", visitCancelled: "Визит отменён",
  },
  en: {
    newLead: "New lead", leadMessage: "Lead created: «Aysel» (Nur MMC)", assigned: "A lead was assigned to you",
    leadStatus: "Lead status changed", leadStatusMessage: "Lead «Aysel»: status → Contacted",
    converted: "Lead converted!", convertedMessage: "Lead «Aysel» became the deal «Aysel — Nur»", newDeal: "New deal",
    stage: "Deal stage changed", won: "Deal won!", lost: "Deal lost", cashback: "💰 Cashback to pay",
    cashbackMessage: "Deal «Aysel — Nur» is won — pay the cashback: Aysel, 5% of the deal amount",
    company: "New company", ticket: "New ticket", critical: "İşləmir (CRITICAL)", complaint: "New complaint",
    socialLead: "Lead created: «Kamran», source: tiktok", keyword: "A conversation needs an operator", handedOver: "The bot handed a conversation over",
    broken: "Replies do not reach the customer", brokenMessage: "Channel error: 40002", draft: "AI has drafted a reply", toYou: "A conversation was handed to you",
    visitAssigned: "A visit was assigned to you", visitUnassigned: "Visit reassigned", visitCancelled: "Visit cancelled",
  },
}

/** An organization's language, and another one its polyglot seller reads in. */
const ORGS: Array<{ language: Locale; settings: Record<string, unknown>; own: Locale }> = [
  { language: "az", settings: { language: "az" }, own: "en" },
  { language: "en", settings: { language: "en" }, own: "ru" },
  { language: "ru", settings: {}, own: "az" },
]

;(scratch ? describe : describe.skip)("the CRM's notices on a real Postgres", () => {
  type Bell = { userId: string; title: string; message: string | null }
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const orgId = (language: Locale) => `org-says-${language}`
  const person = (who: "admin" | "seller" | "plain", language: Locale) => `${who}-says-${language}`
  const admin = (language: Locale) => ({ organizationId: orgId(language), userId: person("admin", language), role: "admin" as const, source: "rest" as const })
  const within = <T,>(language: Locale, fn: () => Promise<T>) => rls.runWithTenant(orgId(language), fn) as Promise<T>

  /** The bell rows about one record. They are written after the answer, so the expected number is waited for. */
  const bell = async (entityId: string, count: number): Promise<Bell[]> => {
    let rows: Bell[] = []
    await vi.waitFor(async () => {
      rows = await bypass(() => prisma.notification.findMany({
        where: { entityId }, orderBy: { createdAt: "asc" }, select: { userId: true, title: true, message: true },
      }))
      expect(rows.length, JSON.stringify(rows)).toBe(count)
    }, { timeout: 10_000, interval: 50 })
    return rows
  }
  const signIn = (language: Locale) => {
    session.current = { user: { id: person("admin", language), organizationId: orgId(language), role: "admin", email: `admin@${orgId(language)}.test`, name: "admin" } }
  }
  const post = (url: string, body: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  })
  const to = (rows: Bell[], userId: string) => rows.filter((row) => row.userId === userId)

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'crm-notices-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => { throw new Error(`unexpected outbound request to ${String(input)}`) })
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")

    await bypass(async () => {
      for (const { language, settings, own } of ORGS) {
        const organizationId = orgId(language)
        await prisma.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, settings, modules: { crm: true, sales: true, support: true, omnichannel: true, mtm: true } } })
        for (const [who, role, preferredLanguage] of [["admin", "admin", null], ["seller", "sales", own], ["plain", "sales", null]] as const) {
          await prisma.user.create({ data: { id: person(who, language), organizationId, email: `${who}@${organizationId}.test`, name: who, passwordHash: "-", role, preferredLanguage } })
        }
        // A colleague on the inbox team who reads in a language of their own.
        await prisma.user.create({ data: { id: `support-says-${language}`, organizationId, email: `support@${organizationId}.test`, name: "support", passwordHash: "-", role: "support", preferredLanguage: own } })
        const pipeline = await prisma.pipeline.create({ data: { organizationId, name: "Sales", isDefault: true } })
        for (const [sortOrder, name] of ["LEAD", "QUALIFIED", "WON", "LOST"].entries()) {
          await prisma.pipelineStage.create({ data: { organizationId, pipelineId: pipeline.id, name, displayName: name, sortOrder, isWon: name === "WON", isLost: name === "LOST" } })
        }
        await prisma.channelConfig.create({ data: { id: `channel-says-${language}`, organizationId, channelType: "instagram", configName: "Page", settings: { telegramDrafts: true } } })
        for (const what of ["keyword", "person", "broken", "draft", "rule"]) {
          await prisma.socialConversation.create({ data: { id: `${what}-says-${language}`, organizationId, platform: "instagram", externalId: `${what}-${language}`, channelConfigId: `channel-says-${language}` } })
        }
        await prisma.mtmAgent.create({ data: { id: `agent-says-${language}`, organizationId, name: "Agent", userId: person("seller", language) } })
        for (const what of ["phone", "screen"]) {
          await prisma.socialMention.create({ data: { id: `${what}-says-${language}`, organizationId, platform: "tiktok", externalId: `${what}-${language}`, text: "050 111 22 33" } })
        }
      }
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    vi.unstubAllGlobals()
  }, 60_000)

  describe.each(ORGS)("organization language $language, a seller who reads in $own", ({ language, own }) => {
    const says = SAID[language]
    const toSeller = SAID[own]
    let leadId = ""
    let dealId = ""

    it("a new lead: everybody in the organization's language, the seller — bell and letter — in their own", async () => {
      const { createLeadCommand } = await import("@/lib/crm-commands/lead/create-lead")
      sendEmail.mockClear()
      const { entity } = await within(language, () => createLeadCommand(admin(language), {
        contactName: "Aysel", companyName: "Nur MMC", email: "aysel@nur.test", assignedTo: person("seller", language),
      }))
      leadId = entity.id
      const rows = await bell(leadId, 2)
      expect(to(rows, "")).toEqual([{ userId: "", title: says.newLead, message: says.leadMessage }])
      expect(to(rows, person("seller", language))).toEqual([{ userId: person("seller", language), title: toSeller.assigned, message: "«Aysel» (Nur MMC)" }])
      await vi.waitFor(() => expect(sendEmail.mock.calls.map(([letter]) => [letter.to, letter.subject])).toEqual([
        [`seller@${orgId(language)}.test`, toSeller.assigned],
      ]))
    })

    it("a lead given to another seller and moved: the one without a language of their own reads the organization's", async () => {
      const { updateLeadCommand } = await import("@/lib/crm-commands/lead/update-lead")
      await within(language, () => updateLeadCommand(admin(language), leadId, { assignedTo: person("plain", language), status: "contacted" }))
      const rows = (await bell(leadId, 4)).slice(2)
      expect(to(rows, person("plain", language)).map((row) => row.title)).toEqual([says.assigned])
      expect(to(rows, "")).toEqual([{ userId: "", title: says.leadStatus, message: says.leadStatusMessage }])
    })

    it("a lead that became a deal, and the deal", async () => {
      const { convertLeadToDealCommand } = await import("@/lib/crm-commands/lead/convert-lead-to-deal")
      const result = await within(language, () => convertLeadToDealCommand(admin(language), leadId, { dealTitle: "Aysel — Nur", dealStage: "LEAD", dealValue: 500 }))
      dealId = result.deal.id
      expect((await bell(leadId, 5)).at(-1)).toEqual({ userId: "", title: says.converted, message: says.convertedMessage })
      const [created] = await bell(dealId, 1)
      expect(created.title).toBe(says.newDeal)
      expect(created.message).toContain("«Aysel — Nur»")
      expect(created.message).toContain("500 AZN")
    })

    it("a deal that moved, was lost, was won — the last to its owner in their own language, with the cashback to pay", async () => {
      const { updateDealCommand } = await import("@/lib/crm-commands/deal/update-deal")
      const deal = await bypass(() => prisma.deal.update({ where: { id: dealId }, data: { assignedTo: person("seller", language) } }))
      await bypass(() => prisma.dealContactRole.upsert({
        where: { dealId_contactId: { dealId, contactId: deal.contactId } },
        create: { dealId, contactId: deal.contactId, cashbackType: "percent", cashbackValue: 5 },
        update: { cashbackType: "percent", cashbackValue: 5 },
      }))
      await within(language, () => updateDealCommand(admin(language), dealId, { stage: "QUALIFIED" }))
      expect((await bell(dealId, 2)).at(-1)).toMatchObject({ userId: "", title: says.stage, message: expect.stringContaining("LEAD → QUALIFIED") })
      await within(language, () => updateDealCommand(admin(language), dealId, { stage: "LOST", lostReason: "price" }))
      expect((await bell(dealId, 3)).at(-1)).toMatchObject({ userId: "", title: says.lost })
      await within(language, () => updateDealCommand(admin(language), dealId, { stage: "WON" }))
      const won = (await bell(dealId, 5)).slice(3)
      expect(to(won, person("seller", language)).map((row) => row.title)).toEqual([toSeller.won])
      expect(to(won, "")).toEqual([{ userId: "", title: says.cashback, message: says.cashbackMessage }])
    })

    it("a new company — from the screen and by the assistant's command", async () => {
      const { POST } = await import("@/app/api/v1/companies/route")
      signIn(language)
      const response = await POST(post("/api/v1/companies", { name: "Paşa Holding" }))
      const body = await response.json()
      expect(response.status, JSON.stringify(body)).toBe(201)
      const { createCompanyCommand } = await import("@/lib/crm-commands/company/create-company")
      const { entity } = await within(language, () => createCompanyCommand(admin(language), { name: "Nur Ticarət" }))
      for (const [id, name] of [[body.data.id, "Paşa Holding"], [entity.id, "Nur Ticarət"]]) {
        const [row] = await bell(id, 1)
        expect(row.title).toBe(says.company)
        expect(row.message).toContain(`«${name}»`)
      }
    })

    it("a ticket and a complaint — to whoever it was given, in their own language", async () => {
      const { createTicketWithAssignment } = await import("@/lib/ticket-factory")
      const { notifyComplaintRegistered } = await import("@/lib/inbox/complaint-register")
      const seller = person("seller", language)
      const ticket = await within(language, () => createTicketWithAssignment({ organizationId: orgId(language), subject: "İşləmir", priority: "critical", assignedTo: seller }))
      expect(await bell(ticket.id, 1)).toEqual([{ userId: seller, title: `${toSeller.ticket} ${ticket.ticketNumber}`, message: toSeller.critical }])
      await within(language, () => notifyComplaintRegistered(orgId(language), ticket.id))
      expect((await bell(ticket.id, 2)).at(-1)).toEqual({ userId: seller, title: `${toSeller.complaint} ${ticket.ticketNumber}`, message: "İşləmir" })
    })

    it("a lead from a post: by the phone number in it, and by a person from the monitoring screen", async () => {
      const { processSocialPhoneLead } = await import("@/lib/social/phone-lead")
      const result = await within(language, () => processSocialPhoneLead({
        organizationId: orgId(language), mentionId: `phone-says-${language}`, platform: "tiktok", phone: "+994501112233", authorName: "Kamran", text: "050 111 22 33",
      }))
      expect(result.status).toBe("lead_created")
      expect(await bell(result.leadId!, 1)).toEqual([{ userId: "", title: says.newLead, message: says.socialLead }])

      const { POST } = await import("@/app/api/v1/social/mentions/[id]/convert-to-lead/route")
      signIn(language)
      const mentionId = `screen-says-${language}`
      const response = await POST(post(`/api/v1/social/mentions/${mentionId}/convert-to-lead`, { contactName: "Kamran", phone: "+994502223344" }), { params: Promise.resolve({ id: mentionId }) })
      expect(response.status, await response.clone().text()).toBe(200)
      const { leadId: fromScreen } = await bypass(() => prisma.socialMention.findUniqueOrThrow({ where: { id: mentionId }, select: { leadId: true } }))
      expect(await bell(fromScreen, 1)).toEqual([{ userId: "", title: says.newLead, message: says.socialLead }])
    })

    it("a conversation that needs a person: each colleague in their own language, and nobody is told twice", async () => {
      const { notifyConversationNeedsPerson, notifyEscalationTeam } = await import("@/lib/inbox/escalation")
      const { notifyDeliveryBreakdown } = await import("@/lib/inbox/chatwoot-delivery-health")
      const team = (rows: Bell[]) => [to(rows, person("admin", language)), to(rows, `support-says-${language}`)].map((mine) => mine.map((row) => row.title))

      await within(language, () => notifyEscalationTeam({ orgId: orgId(language), conversationId: `keyword-says-${language}`, platform: "instagram", keyword: "menecer", contactName: "Leyla" }))
      const keyword = await bell(`keyword-says-${language}`, 2)
      expect(team(keyword)).toEqual([[says.keyword], [toSeller.keyword]])
      expect(keyword.every((row) => row.message!.includes("«menecer»") && row.message!.includes("Leyla"))).toBe(true)

      const needsPerson = () => within(language, () => notifyConversationNeedsPerson({ orgId: orgId(language), conversationId: `person-says-${language}`, platform: "whatsapp" }))
      expect(await needsPerson()).toBe(true)
      expect(team(await bell(`person-says-${language}`, 2))).toEqual([[says.handedOver], [toSeller.handedOver]])
      expect(await needsPerson()).toBe(false)

      const broken = () => within(language, () => notifyDeliveryBreakdown({ orgId: orgId(language), conversationId: `broken-says-${language}`, platform: "tiktok", contactName: "Leyla", failures: 3, providerError: "40002" }))
      expect(await broken()).toBe(true)
      const alerts = await bell(`broken-says-${language}`, 2)
      expect(team(alerts)).toEqual([[says.broken], [toSeller.broken]])
      expect(to(alerts, person("admin", language))[0].message).toContain(says.brokenMessage)
      expect(await broken()).toBe(false)

      // Only the colleague with a language of their own is left with the notice: it still counts as told.
      await bypass(() => prisma.notification.deleteMany({ where: { organizationId: orgId(language), userId: person("admin", language), entityId: { in: [`person-says-${language}`, `broken-says-${language}`] } } }))
      expect([await needsPerson(), await broken()]).toEqual([false, false])
    })

    it("an AI draft waiting for a check — and the employees' bot still knows it by its title", async () => {
      const { saveConversationAiDraft } = await import("@/lib/inbox/ai-draft")
      const { staffNoticeText } = await import("@/lib/telegram-staff/notify")
      const conversationId = `draft-says-${language}`
      await within(language, () => saveConversationAiDraft({
        organizationId: orgId(language), conversationId,
        draft: { text: "Salam!", reason: "draft_mode" as never, channel: "instagram", to: "x", createdAt: new Date().toISOString() },
      }))
      const rows = await bell(conversationId, 2)
      expect(to(rows, person("admin", language)).map((row) => row.title)).toEqual([says.draft])
      expect(to(rows, `support-says-${language}`).map((row) => row.title)).toEqual([toSeller.draft])
      // The channel sends drafts to Telegram as a card with buttons, so the bell's plain copy is not repeated there.
      for (const row of rows) {
        expect(await within(language, () => staffNoticeText({
          organizationId: orgId(language), userId: row.userId, title: row.title, message: row.message!, entityType: "inbox_message", entityId: conversationId, path: "/inbox",
        }))).toBeNull()
      }
    })

    it("a conversation a rule handed over", async () => {
      const { handOffAfterAutoReply } = await import("@/lib/inbox/autoreply-handoff")
      const seller = person("seller", language)
      await within(language, () => handOffAfterAutoReply({ orgId: orgId(language), conversationId: `rule-says-${language}`, ruleName: "Çatdırılma", channelType: "instagram", handoffUserIds: [seller] }))
      const [row] = await bell(`rule-says-${language}`, 1)
      expect(row).toMatchObject({ userId: seller, title: toSeller.toYou })
      expect(row.message).toContain("«Çatdırılma»")
    })

    it("a field agent's visit that was given, taken away, cancelled", async () => {
      const { notifyMtmAgentOfVisitChange } = await import("@/lib/mtm/notify-visit-change")
      for (const change of ["assigned", "unassigned", "cancelled"] as const) {
        expect(await within(language, () => notifyMtmAgentOfVisitChange({
          organizationId: orgId(language), actorUserId: person("admin", language), agentId: `agent-says-${language}`, change, visitId: `visit-says-${language}`,
        }))).toBe(true)
      }
      const rows = await bell(`visit-says-${language}`, 3)
      expect(rows.map((row) => row.title)).toEqual([toSeller.visitAssigned, toSeller.visitUnassigned, toSeller.visitCancelled])
    })
  })
})
