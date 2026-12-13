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
 * The second table is what the first pass left: notices written in English or in Azerbaijani for every organization
 * (a paid invoice, a quote, a new message, a promise to a customer, what the AI did by itself…).
 *
 * The last block is social monitoring's alarm, «Всплеск негатива». It never rang: `startsWith: "__"` is `LIKE '__%'`, and
 * `_` there is any character, so every mention was taken for the poller's own row and the count was always 0. Only a
 * database shows it — with Prisma mocked the alarm was green.
 *
 * More places are checked where their own tests already stand: lib-ai-autoreply, conversation-actions,
 * lib-social-coverage-alerts, lib-social-spike-alerts, api-tiktok-business-webhook, lib-notify-recipients,
 * api-ai-delivery-ssrf. That every notice there is has words in all three languages — lib-crm-notice-text.
 *
 * Runs on CRM_LIST_VIEW_TEST_DATABASE_URL, in the same CI step as the list-view gate.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { Locale } from "@/i18n/routing"

const adminUrl = process.env.CRM_LIST_VIEW_TEST_DATABASE_URL
if (!adminUrl && process.env.CRM_LIST_VIEW_DB_GATE === "required") {
  throw new Error("CRM_LIST_VIEW_TEST_DATABASE_URL is required by the CRM list view database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "crm-notices-language-test-secret"
  process.env.CRON_SECRET = "crm-notices-language-cron"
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
const RLS_TABLES = ["users", "notifications", "leads", "deals", "companies", "contacts", "tickets", "social_conversations", "channel_configs", "mtm_agents", "pipelines", "invoices", "quotes", "campaigns", "surveys", "tasks", "call_logs", "ai_shadow_actions", "loyalty_tiers", "social_mentions", "audit_logs"]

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

/** The same for what used to be one fixed string: title, or title and message. */
const ALSO_SAID: Record<Locale, Record<string, string>> = {
  az: {
    paid: "Hesab-faktura ödənildi", paidMessage: "INV-1 nömrəli hesab-faktura tam ödənildi", overdue: "Hesab-fakturanın vaxtı keçib",
    quoteSent: "Kommersiya təklifi göndərildi", quoteRejected: "Kommersiya təklifi rədd edildi",
    campaign: "Planlaşdırılmış kampaniya göndərilmədi: Novruz", campaignReason: "SMS kanalı qoşulmayıb.",
    message: "Yeni mesaj", messageText: "WhatsApp kanalında yeni mesaj", note: "Yeni qeyd",
    survey: "Sorğuya yeni cavab", complaint: "Yeni şikayət", territory: "Ərazinizdə yeni şirkət",
    comment: "Biletə şərh yazıldı: Qapı açılmır", commentMessage: "yeni şərh",
    promise: "Müştəriyə verilən söz", letter: "Zəngdən sonra öhdəlik: ", promiseLate: "Müştəriyə verilən söz gecikir", promiseBroken: "Öhdəlik icra olunmayıb",
    mention: "Aysel sizi qeyd etdi: TSK-7", tier: "Üzvün yeni səviyyəsi: Qızıl",
    callback: "Yarımçıq söhbət", milestone: "Dəstək müddəti bitmək üzrədir: T-1", milestoneStep: "«İlk cavab»",
    hotLead: "🔥 İsti lid: Kamran", done: "AI əməliyyatı icra olundu", doneWhat: "lid başqa əməkdaşa verildi",
    credit: "💳 Kredit limiti: Nur MMC", creditMessage: "Borc 900 AZN — kredit limitinin 90 faizi",
    digest: "🧪 Test: Gündəlik AI icmalı", bills: "Gecikmiş ödənişlər",
    wave: "Mənfi rəylər kəskin artıb", waveMessage: "Son bir saatda mənfi rəy: 5 (adətən saatda 0.1).",
  },
  ru: {
    paid: "Счёт оплачен", paidMessage: "Счёт INV-1 оплачен полностью", overdue: "Счёт просрочен",
    quoteSent: "Коммерческое предложение отправлено", quoteRejected: "Коммерческое предложение отклонено",
    campaign: "Запланированная кампания не отправлена: Novruz", campaignReason: "Канал SMS не подключён.",
    message: "Новое сообщение", messageText: "Новое сообщение в WhatsApp", note: "Новая заметка",
    survey: "Новый ответ на опрос", complaint: "Новая жалоба", territory: "Новая компания на вашей территории",
    comment: "Комментарий к тикету: Qapı açılmır", commentMessage: "новый комментарий",
    promise: "Обещание клиенту", letter: "Обещание после звонка: ", promiseLate: "Обещание клиенту опаздывает", promiseBroken: "Обещание клиенту не выполнено",
    mention: "Вас упомянули в задаче — Aysel: TSK-7", tier: "Новый уровень участника: Золото",
    callback: "Разговор прервался", milestone: "Срок поддержки под угрозой: T-1", milestoneStep: "«Первый ответ»",
    hotLead: "🔥 Горячий лид: Kamran", done: "Действие AI выполнено", doneWhat: "лид передан другому сотруднику",
    credit: "💳 Кредитный лимит: Nur MMC", creditMessage: "Долг 900 AZN — это 90% кредитного лимита",
    digest: "🧪 Тест: Ежедневная AI-сводка", bills: "Просроченные платежи",
    wave: "Всплеск негатива", waveMessage: "Негативных упоминаний за последний час: 5 (обычно 0.1 в час).",
  },
  en: {
    paid: "Invoice paid", paidMessage: "Invoice INV-1 is paid in full", overdue: "Invoice overdue",
    quoteSent: "Quote sent", quoteRejected: "Quote rejected",
    campaign: "Scheduled campaign not sent: Novruz", campaignReason: "SMS is not connected.",
    message: "New message", messageText: "New message in WhatsApp", note: "New note",
    survey: "New survey response", complaint: "New complaint", territory: "A new company in your territory",
    comment: "A comment on a ticket: Qapı açılmır", commentMessage: "new comment",
    promise: "A promise to a customer", letter: "A promise after a call: ", promiseLate: "A promise to a customer is late", promiseBroken: "A promise to a customer was not kept",
    mention: "Aysel mentioned you: TSK-7", tier: "The member's new tier: Gold",
    callback: "An unfinished conversation", milestone: "Support milestone at risk: T-1", milestoneStep: "«First response»",
    hotLead: "🔥 Hot lead: Kamran", done: "AI action executed", doneWhat: "a lead was reassigned",
    credit: "💳 Credit limit: Nur MMC", creditMessage: "Outstanding 900 AZN is 90% of the credit limit",
    digest: "🧪 Test: Daily AI Briefing", bills: "Overdue payments",
    wave: "Negative sentiment spike", waveMessage: "5 negative mentions in the last hour (baseline 0.1/h).",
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
  const cron = async (handler: (req: NextRequest) => Promise<Response>, url: string) => {
    const response = await handler(new NextRequest(`http://localhost:3000${url}`, { method: "POST", headers: { "x-cron-secret": "crm-notices-language-cron" } }))
    expect(response.status, await response.clone().text()).toBe(200)
  }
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
        await prisma.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, settings, modules: { crm: true, sales: true, support: true, omnichannel: true, mtm: true, finance: true, marketing: true, ai: true } } })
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

  describe.each(ORGS)("what was one fixed string, organization language $language", ({ language, settings, own }) => {
    const says = ALSO_SAID[language]
    const toSeller = ALSO_SAID[own]
    const seller = person("seller", language)
    const organizationId = orgId(language)

    it("an invoice paid and an invoice late", async () => {
      const { afterInvoicePaymentRecorded } = await import("@/lib/invoices/record-invoice-payment")
      const { POST } = await import("@/app/api/v1/invoices/overdue/route")
      const invoice = (invoiceNumber: string, dueDate?: Date) => bypass(() => prisma.invoice.create({ data: { organizationId, invoiceNumber, title: "Xidmət", status: "sent", dueDate } }))
      const paid = await invoice("INV-1")
      await within(language, async () => afterInvoicePaymentRecorded(organizationId, paid, 0))
      expect(await bell(paid.id, 1)).toEqual([{ userId: "", title: says.paid, message: says.paidMessage }])
      const late = await invoice("INV-2", new Date(Date.now() - 86_400_000))
      signIn(language)
      expect((await POST(post("/api/v1/invoices/overdue", {}))).status).toBe(200)
      const [row] = await bell(late.id, 1)
      expect(row).toMatchObject({ userId: "", title: says.overdue, message: expect.stringContaining("INV-2") })
    })

    it("a quote a colleague sent and closed — to whoever made it, in their own language", async () => {
      const { PATCH } = await import("@/app/api/v1/quotes/[id]/route")
      const quote = await bypass(() => prisma.quote.create({ data: { organizationId, quoteNumber: "KP-7", createdBy: seller } }))
      signIn(language)
      for (const [status, count, title] of [["sent", 1, toSeller.quoteSent], ["rejected", 2, toSeller.quoteRejected]] as const) {
        const response = await PATCH(post(`/api/v1/quotes/${quote.id}`, { status }), { params: Promise.resolve({ id: quote.id }) })
        expect(response.status, await response.clone().text()).toBe(200)
        expect((await bell(quote.id, count)).at(-1)).toMatchObject({ userId: seller, title, message: expect.stringContaining("KP-7") })
      }
    })

    it("a scheduled campaign that did not go out, with the reason in words", async () => {
      const { runScheduledCampaignSends } = await import("@/lib/campaigns/scheduled-send-job")
      const campaign = await bypass(() => prisma.campaign.create({ data: { organizationId, name: "Novruz", type: "sms", status: "scheduled", scheduledAt: new Date(Date.now() - 60_000) } }))
      expect(await runScheduledCampaignSends()).toMatchObject({ refused: 1 })
      const [row] = await bell(campaign.id, 1)
      expect(row).toMatchObject({ userId: "", title: says.campaign, message: expect.stringContaining(says.campaignReason) })
    })

    it("a new message and a colleague's note: the seller in their own language, the participant in the organization's", async () => {
      const { notifyConversationRecipients } = await import("@/lib/social/notify-recipients")
      const { newMessageNotice } = await import("@/lib/notifications/crm-notice-text")
      const conversation = await bypass(() => prisma.socialConversation.create({ data: { organizationId, platform: "whatsapp", externalId: `said-${language}`, assignedTo: seller } }))
      await bypass(() => prisma.conversationParticipant.create({ data: { organizationId, socialConversationId: conversation.id, userId: person("plain", language) } }))
      await within(language, () => notifyConversationRecipients(organizationId, conversation.id, seller, {
        type: "info", text: newMessageNotice({ channel: "whatsapp" }), entityType: "inbox_message", entityId: conversation.id, kind: "inbox.message",
      }))
      const rows = await bell(conversation.id, 2)
      expect(to(rows, seller)).toEqual([{ userId: seller, title: toSeller.message, message: toSeller.messageText }])
      expect(to(rows, person("plain", language)).map((row) => [row.title, row.message])).toEqual([[says.message, says.messageText]])

      const { POST } = await import("@/app/api/v1/inbox/conversations/[id]/notes/route")
      signIn(language)
      const response = await POST(post(`/api/v1/inbox/conversations/${conversation.id}/notes`, { body: "Qiyməti dəqiqləşdirin" }), { params: Promise.resolve({ id: conversation.id }) })
      expect(response.status, await response.clone().text()).toBe(201)
      const notes = (await bell(conversation.id, 4)).slice(2)
      expect(to(notes, seller).map((row) => row.title)).toEqual([toSeller.note])
      expect(to(notes, person("plain", language)).map((row) => row.title)).toEqual([says.note])
    })

    it("a survey answered and a complaint registered", async () => {
      const { POST: answer } = await import("@/app/api/v1/public/surveys/[slug]/route")
      const survey = await bypass(() => prisma.survey.create({ data: { organizationId, name: "Çatdırılma", publicSlug: `said-${language}`, status: "active" } }))
      const answered = await answer(post(`/api/v1/public/surveys/said-${language}`, { score: 9 }), { params: Promise.resolve({ slug: `said-${language}` }) })
      expect(answered.status, await answered.clone().text()).toBe(200)
      expect((await bell(survey.id, 1))[0]).toMatchObject({ userId: "", title: says.survey, message: expect.stringContaining("«Çatdırılma»") })

      const { POST: complain } = await import("@/app/api/v1/complaints/route")
      signIn(language)
      const response = await complain(post("/api/v1/complaints", { content: "Qutu əzilib" }))
      const body = await response.json()
      expect(response.status, JSON.stringify(body)).toBe(201)
      expect(await bell(body.data.id, 1)).toEqual([{ userId: "", title: says.complaint, message: "Qutu əzilib" }])
    })

    it("a company in a seller's territory, a comment on their ticket", async () => {
      const { routeNewCompanyToTerritories } = await import("@/lib/territory-routing")
      const territory = await bypass(() => prisma.territory.create({ data: { organizationId, name: "Bakı", rules: {}, members: { create: [{ userId: seller }, { userId: person("plain", language) }] } } }))
      await within(language, () => routeNewCompanyToTerritories(prisma, { orgId: organizationId, company: { id: `territory-${language}`, name: "Nur MMC", country: null, industry: null, employeeCount: null } }))
      const rows = await bell(`territory-${language}`, 2)
      expect(to(rows, seller)).toEqual([{ userId: seller, title: toSeller.territory, message: "«Nur MMC» → Bakı" }])
      expect(to(rows, person("plain", language)).map((row) => row.title)).toEqual([says.territory])
      await bypass(() => prisma.territory.delete({ where: { id: territory.id } }))

      const { addTicketCommentCommand } = await import("@/lib/crm-commands/ticket/ticket-comment")
      const ticket = await bypass(() => prisma.ticket.create({ data: { organizationId, ticketNumber: "T-9", subject: "Qapı açılmır", assignedTo: seller } }))
      await within(language, () => addTicketCommentCommand(admin(language), ticket.id, { comment: "Baxıram", isInternal: true }))
      expect(await bell(ticket.id, 1)).toEqual([{ userId: seller, title: toSeller.comment, message: `T-9 — ${toSeller.commentMessage}` }])
    })

    it("a member's new tier: a default name in the language of the organization, its own name as written", async () => {
      const { seedTierTexts } = await import("@/lib/loyalty/seed-texts")
      const { notifyTierChanged } = await import("@/lib/loyalty/tier-notice")
      const gold = { code: "gold", name: "gold", minLifetimePoints: 1000 }
      await bypass(() => prisma.loyaltyTier.createMany({ data: [
        // Seeded in Russian in all three: until 2026-12-14 a company's first language stayed on its tiers for ever.
        { organizationId, ...gold, ...seedTierTexts(gold, "ru") },
        { organizationId, code: "club", name: "VIP klub", minLifetimePoints: 5000 },
      ] }))
      for (const tier of ["gold", "club"]) await within(language, () => notifyTierChanged({ organizationId, tier, entityId: `card-${tier}-${language}` }))
      expect((await bell(`card-gold-${language}`, 1)).map((row) => row.message)).toEqual([says.tier])
      expect((await bell(`card-club-${language}`, 1))[0].message).toContain("VIP klub")
    })

    it("a colleague called in a task's discussion", async () => {
      const { notifyTaskMessage } = await import("@/lib/tasks/task-notify")
      const task = await bypass(() => prisma.task.create({ data: { organizationId, title: "Müqavilə" } }))
      expect(await within(language, () => notifyTaskMessage(prisma as never, {
        organizationId, taskId: task.id, taskLabel: "TSK-7", authorId: person("admin", language), authorName: "Aysel", mentions: [seller, person("plain", language)], text: "Baxın",
      }))).toBe(2)
      const rows = await bell(task.id, 2)
      expect(to(rows, seller)).toEqual([{ userId: seller, title: toSeller.mention, message: "Baxın" }])
      expect(to(rows, person("plain", language)).map((row) => row.title)).toEqual([says.mention])
    })

    it("a promise made on a call: the bell and the letter, then late, then told to the managers", async () => {
      const { recordCallCommitment } = await import("@/lib/commitments/record-call-commitment")
      const { POST } = await import("@/app/api/cron/commitment-escalation/route")
      const call = await bypass(() => prisma.callLog.create({ data: { organizationId, direction: "outbound", fromNumber: "+994120000000", toNumber: "+994501112233" } }))
      sendEmail.mockClear()
      const result = await within(language, () => recordCallCommitment({
        organizationId, callId: call.id, leadId: null, callAt: new Date(), assigneeId: seller,
        insight: { version: 1, sentiment: "neutral", sentimentScore: 0.5, summary: "Qiymət", topics: [], competitorMentions: [], coachingHints: [], actionItems: [{ text: "Qiyməti göndərmək", owner: "agent", dueDateHint: null }] } as never,
      }))
      if (!result.created) throw new Error(`not recorded: ${result.reason}`)
      expect(await bell(result.taskId, 1)).toMatchObject([{ userId: seller, title: toSeller.promise }])
      expect(sendEmail.mock.calls.map(([letter]) => letter.subject.startsWith(toSeller.letter))).toEqual([true])

      await bypass(() => prisma.task.update({ where: { id: result.taskId }, data: { dueDate: new Date(Date.now() - 3_600_000) } }))
      await cron(POST, "/api/cron/commitment-escalation")
      expect((await bell(result.taskId, 2)).at(-1)).toMatchObject({ userId: seller, title: toSeller.promiseLate })
      await cron(POST, "/api/cron/commitment-escalation")
      expect((await bell(result.taskId, 3)).at(-1)).toMatchObject({ userId: person("admin", language), title: says.promiseBroken })
    })

    it("a call-back nobody answered", async () => {
      const { recordUnansweredCallback } = await import("@/lib/voice-agent/callback-fallback-task")
      const calls = { organizationId, direction: "outbound", fromNumber: "+994120000000", toNumber: "+994501112233" }
      const broken = await bypass(() => prisma.callLog.create({ data: calls }))
      const callback = await bypass(() => prisma.callLog.create({ data: { ...calls, continuesCallId: broken.id, wasAnswered: false, userId: seller } }))
      const result = await recordUnansweredCallback({ organizationId, callLogId: callback.id })
      if (!result.created) throw new Error(`not recorded: ${result.reason}`)
      expect(await bell(result.taskId, 1)).toMatchObject([{ userId: seller, title: toSeller.callback }])
    })

    it("a support step running out, under the name its template gave it", async () => {
      const { evaluateEntitlementMilestones } = await import("@/lib/entitlement-process/milestone-automation")
      const ticketId = await bypass(async () => {
        const company = await prisma.company.create({ data: { organizationId, name: "Nur MMC" } })
        const sla = await prisma.slaPolicy.create({ data: { organizationId, name: "Standart", priority: "medium", firstResponseHours: 4, resolutionHours: 24 } })
        const entitlement = await prisma.entitlement.create({ data: { organizationId, companyId: company.id, slaPolicyId: sla.id, validFrom: new Date() } })
        const definition = await prisma.entitlementMilestoneDefinition.create({ data: { organizationId, entitlementId: entitlement.id, type: "first_response", name: "First response", dueWithinSeconds: 3600 } })
        const ticket = await prisma.ticket.create({ data: { organizationId, ticketNumber: "T-1", subject: "İşləmir", assignedTo: seller } })
        await prisma.entitlementTicketMilestone.create({ data: { organizationId, ticketId: ticket.id, definitionId: definition.id, type: "first_response", status: "in_progress", dueAt: new Date(Date.now() + 3_600_000) } })
        return ticket.id
      })
      expect(await bypass(() => evaluateEntitlementMilestones(prisma as never))).toMatchObject({ atRisk: 1, notified: 1, errors: 0 })
      expect(await bell(ticketId, 1)).toMatchObject([{ userId: seller, title: toSeller.milestone, message: expect.stringContaining(toSeller.milestoneStep) }])
    })

    it("what the AI did after a person approved it", async () => {
      const { POST } = await import("@/app/api/cron/ai-auto-actions/route")
      const lead = await bypass(() => prisma.lead.create({ data: { organizationId, contactName: "Kamran" } }))
      const companyId = `credit-${language}`
      const approved = { organizationId, approved: true, reviewedAt: new Date(), reviewedBy: person("admin", language) }
      await bypass(() => prisma.aiShadowAction.create({ data: { ...approved, featureName: "ai_auto_hot_lead_shadow", entityType: "lead", entityId: lead.id, actionType: "reassign_lead", payload: { leadName: "Kamran", score: 91, suggestedAssigneeId: seller, reasoning: "Score 91 exceeded escalation threshold (80)" } } }))
      await bypass(() => prisma.aiShadowAction.create({ data: { ...approved, featureName: "ai_auto_credit_limit_shadow", entityType: "company", entityId: companyId, actionType: "credit_warning", payload: { companyName: "Nur MMC", creditLimit: 1000, creditCurrency: "AZN", outstandingAmount: 900, percentUsed: 0.9, overdueCount: 0, reasoning: "Outstanding 900 AZN is 90% of credit limit (1000 AZN)." } } }))
      await cron(POST, "/api/cron/ai-auto-actions")
      const aboutLead = await bell(lead.id, 2)
      expect(to(aboutLead, seller)).toMatchObject([{ title: toSeller.hotLead, message: expect.stringContaining("91") }])
      expect(to(aboutLead, person("admin", language))).toMatchObject([{ title: says.done, message: expect.stringContaining(says.doneWhat) }])
      expect((await bell(companyId, 2))[0]).toMatchObject({ userId: person("admin", language), title: says.credit, message: expect.stringContaining(says.creditMessage) })
    })

    it("the sample digest an administrator sends a colleague, and the finance reminder", async () => {
      const { POST } = await import("@/app/api/v1/digest-subscriptions/test/route")
      signIn(language)
      sendEmail.mockClear()
      const response = await POST(post("/api/v1/digest-subscriptions/test", { userId: seller, type: "daily_briefing" }))
      expect(response.status, await response.clone().text()).toBe(200)
      const title = `${toSeller.digest} — ${organizationId}`
      expect(await bypass(() => prisma.notification.findMany({ where: { organizationId, entityType: "digest_test" }, select: { userId: true, title: true } }))).toEqual([{ userId: seller, title }])
      expect(sendEmail.mock.calls.map(([letter]) => letter.subject)).toEqual([title])

      const { notifyOverdueBills } = await import("@/lib/finance/telegram-notify")
      await bypass(() => prisma.organization.update({ where: { id: organizationId }, data: { settings: { ...settings, financeNotifications: { overdue: { enabled: true, channels: ["inApp"] } } } } }))
      await within(language, () => notifyOverdueBills([{ billNumber: "B-1", vendorName: "Təchizat", amount: 120, dueDate: new Date() }], organizationId))
      expect(await bypass(() => prisma.notification.findMany({ where: { organizationId, entityType: "bill" }, select: { userId: true, title: true } }))).toEqual([{ userId: person("admin", language), title: says.bills }])
    })
  })

  describe("a wave of negative mentions", () => {
    // Only the date is fixed: the alarm rings once per clock hour, and the hour must not turn between two passes.
    const NOON = new Date("2026-12-13T12:30:00Z")
    const at = (minutes: number) => new Date(NOON.getTime() + minutes * 60_000)
    const clock = (now: Date) => vi.useFakeTimers({ toFake: ["Date"], now })
    afterEach(() => { vi.useRealTimers() })

    /** A mention as a collector stores it. */
    const negative = (organizationId: string, platform: string, externalId: string, publishedAt: Date) => (
      { organizationId, platform, externalId, publishedAt, sentiment: "negative", text: "Qapı açılmır" }
    )
    const monitored = async (organizationId: string, settings: object, people: Array<[who: string, role: string, preferredLanguage: Locale | null]>) => {
      await prisma.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, settings, modules: { social: true } } })
      for (const [who, role, preferredLanguage] of people) {
        await prisma.user.create({ data: { id: `${who}-${organizationId}`, organizationId, email: `${who}@${organizationId}.test`, name: who, passwordHash: "-", role, preferredLanguage } })
      }
    }
    /** The scheduled pass itself: no account to poll, then the alarm for every organization. */
    const pass = async (organizationId: string): Promise<Array<{ hourCount: number; baseline: number }>> => {
      const { POST } = await import("@/app/api/cron/social-poll/route")
      const response = await POST(new NextRequest("http://localhost:3000/api/cron/social-poll", { method: "POST", headers: { "x-cron-secret": "crm-notices-language-cron" } }))
      const body = await response.json()
      expect(response.status, JSON.stringify(body)).toBe(200)
      return body.data.spikes
        .filter((spike: { orgId: string }) => spike.orgId === organizationId)
        .map(({ hourCount, baseline }: { hourCount: number; baseline: number }) => ({ hourCount, baseline }))
    }
    /** What this person's own bell lists, through the route the bell asks. */
    const reads = async (who: string, role: string, organizationId: string): Promise<Array<{ title: string; message: string }>> => {
      const { GET } = await import("@/app/api/v1/notifications/route")
      session.current = { user: { id: `${who}-${organizationId}`, organizationId, role, email: `${who}@${organizationId}.test`, name: who } }
      const response = await GET(new NextRequest("http://localhost:3000/api/v1/notifications"), { params: Promise.resolve({}) } as never)
      const body = await response.json()
      expect(response.status, JSON.stringify(body)).toBe(200)
      return body.data.notifications.map(({ title, message }: { title: string; message: string }) => ({ title, message }))
    }

    it.each(ORGS)("organization language $language: the managers are told once an hour, and the poller's own row is not a mention", async ({ language, settings, own }) => {
      const organizationId = `org-wave-${language}`
      const cursor = { organizationId_platform_externalId: { organizationId, platform: "telegram", externalId: "__tg_offset__" } }
      await bypass(async () => {
        await monitored(organizationId, settings, [["admin", "admin", null], ["manager", "manager", own], ["seller", "sales", null]])
        await prisma.socialMention.createMany({ data: [
          negative(organizationId, "youtube", "UgxEarlier1", at(-2 * 60)),
          negative(organizationId, "youtube", "UgxEarlier2", at(-5 * 60)),
          negative(organizationId, "youtube", "UgxEarlier3", at(-20 * 60)),
          negative(organizationId, "youtube", "UgxFresh1", at(-50)),
          negative(organizationId, "tiktok", "provider:7301", at(-40)),
          negative(organizationId, "web", "google-alerts:ab12", at(-30)),
          // A video whose own id starts with two underscores is a mention like any other.
          negative(organizationId, "youtube", "__x7Kp2LmQw", at(-20)),
          // The Telegram poller used to keep its offset in a row of this name.
          negative(organizationId, "telegram", "__tg_offset__", at(-10)),
        ] })
      })

      clock(at(0))
      expect(await pass(organizationId)).toEqual([]) // four mentions, not five

      await bypass(async () => {
        await prisma.socialMention.create({ data: negative(organizationId, "youtube", "UgxFresh2", at(5)) })
        await prisma.socialMention.update({ where: cursor, data: { publishedAt: at(-3 * 60) } })
      })
      clock(at(6))
      expect(await pass(organizationId)).toEqual([{ hourCount: 5, baseline: 3 / 23 }])

      await bypass(() => prisma.socialMention.create({ data: negative(organizationId, "youtube", "UgxFresh3", at(8)) }))
      clock(at(9))
      expect(await pass(organizationId)).toEqual([])

      const told = (words: Record<string, string>) => [{ title: words.wave, message: words.waveMessage }]
      expect(await reads("admin", "admin", organizationId)).toEqual(told(ALSO_SAID[language]))
      expect(await reads("manager", "manager", organizationId)).toEqual(told(ALSO_SAID[own]))
      expect(await reads("seller", "sales", organizationId)).toEqual([])
    })

    it("an organization that gets three an hour every day hears nothing about six", async () => {
      const organizationId = "org-wave-busy"
      await bypass(async () => {
        await monitored(organizationId, {}, [["admin", "admin", null]])
        await prisma.socialMention.createMany({ data: [
          ...Array.from({ length: 69 }, (_, index) => negative(organizationId, "tiktok", `usual-${index}`, at(-65 - index * 19))),
          ...Array.from({ length: 6 }, (_, index) => negative(organizationId, "tiktok", `now-${index}`, at(-5 - index))),
        ] })
      })
      clock(at(0))
      expect(await pass(organizationId)).toEqual([])
      expect(await reads("admin", "admin", organizationId)).toEqual([])
    })
  })
})
