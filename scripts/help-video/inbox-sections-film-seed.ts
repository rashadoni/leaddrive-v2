/**
 * The example company of three inbox help films — «Cavabsız müştəri xəbərdarlığı», «Susan müştərilər»,
 * «AI müştərini xatırlayır»: a made-up developer in Baku, made-up employees, customers, prices. Nothing here is a
 * customer's.
 *
 * What the films show happening is made by the application itself: the alert by the alert's own pass, the
 * reminders, the paid template and the task by the reminders' own pass and the sender, the AI's answer by the
 * stand's own WhatsApp webhook. Only the model and Meta are stood in (`ai-agent-film-net.cjs`, loaded into the
 * stand and into this script). The month behind the figures of «Nəticə» is written into the tables.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… WHATSAPP_APP_SECRET=<the stand's> \
 *     npx tsx scripts/help-video/inbox-sections-film-seed.ts http://localhost:<port>
 *
 * FILM_LANG=ru|en — the leader reads the notifications in that language; the customers write in Azerbaijani anyway.
 *
 * Writes only to a database and a stand on this computer. Run it again before every take: the films switch things
 * on, save them, answer a customer and wipe the AI's memory of one.
 */
import { createHmac } from "node:crypto"
import { createRequire } from "node:module"
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"
import { mergeFollowUpInput, readFollowUpRule } from "../../src/lib/inbox/follow-ups"
import { runFollowUps } from "../../src/lib/inbox/follow-ups-run"
import { mergeUnansweredAlertInput, readUnansweredAlertSettings } from "../../src/lib/inbox/unanswered-alert"
import { runUnansweredAlerts } from "../../src/lib/inbox/unanswered-alert-run"
import { runInboxMemory } from "../../src/lib/inbox/ai-memory-summary-run"

createRequire(import.meta.url)("./ai-agent-film-net.cjs")

const ORG = "org-film-numune-ev-inbox"
const SLUG = "numune-ev-inbox"
const LOGIN = "rehber@numune-ev-inbox.example"
const AYNUR = "film-inbox-aynur"
const RAUF = "film-inbox-rauf"
const GUNEL = "film-inbox-gunel"
const WA = "film-inbox-wa"
const IG = "film-inbox-ig"
const WA_NUMBER = { id: "700000000000011", shown: "+994 12 555 03 03" }

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])
const stand = new URL(process.argv[2] ?? "http://localhost:3000")
const database = new URL(process.env.DATABASE_URL ?? "postgresql://missing")
for (const { hostname } of [stand, database]) {
  if (!LOCAL.has(hostname)) throw new Error(`the films' company is written only on this computer, not on ${hostname}`)
}
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")
if (!process.env.WHATSAPP_APP_SECRET) throw new Error("WHATSAPP_APP_SECRET: the one the stand was started with")

const NOW = Date.now()
const HOUR = 60
const DAY = 24 * 60
const ago = (minutes: number) => new Date(NOW - minutes * 60_000)
let sequence = 0

const KNOWLEDGE = "Nümunə Ev — Bakıda yeni tikilidə mənzillər.\nOfis: Nizami küçəsi 100, hər gün 10:00–19:00.\nQiymətlər:\n1 otaqlı mənzil — 98 000 AZN-dən\n2 otaqlı mənzil — 145 000 AZN-dən"

/** Not every table goes with its organization by itself, so an earlier run is removed from all of them, whatever refers to what. */
const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${ORG}';
END $$`)

type Who = "customer" | "aynur" | "rauf" | "ai"
const NAME = { aynur: "Aynur Həsənova", rauf: "Rauf Kərimli" }

async function conversation(id: string, name: string, over: Record<string, unknown> = {}) {
  sequence += 1
  const instagram = over.platform === "instagram"
  await prisma.socialConversation.create({ data: {
    id, organizationId: ORG, platform: "whatsapp", channelConfigId: instagram ? IG : WA, contactName: name,
    externalId: instagram ? `1780000000${String(sequence).padStart(4, "0")}` : `99455${String(1_000_000 + sequence)}`,
    status: "open", lastMessageAt: ago(0), ...over,
  } })
}

async function says(conversationId: string, who: Who, minutesAgo: number, body: string, metadata: Record<string, unknown> = {}) {
  const inbound = who === "customer"
  const row = await prisma.socialConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { platform: true, channelConfigId: true, externalId: true } })
  const message = await prisma.channelMessage.create({ data: {
    organizationId: ORG, conversationId, channelType: row.platform, channelConfigId: row.channelConfigId, body,
    direction: inbound ? "inbound" : "outbound", status: inbound ? "read" : "delivered", createdAt: ago(minutesAgo),
    from: inbound ? row.externalId : "business", to: inbound ? "business" : row.externalId,
    metadata: who === "ai" ? { aiAutoReply: true, autoReply: true, ...metadata }
      : inbound ? metadata : { authorType: "operator", authorName: NAME[who as "aynur" | "rauf"], ...metadata },
  } })
  await prisma.socialConversation.update({ where: { id: conversationId }, data: { lastMessageAt: ago(minutesAgo), lastMessage: body } })
  return message.id as string
}

/** The passes work «now»; what they did is then moved back to when it would have happened. */
const movedBack = (conversationId: string, minutes: number) => prisma.$transaction([
  prisma.$executeRaw`UPDATE channel_messages SET "createdAt" = "createdAt" - (${minutes}::int * interval '1 minute') WHERE "conversationId" = ${conversationId}`,
  prisma.$executeRaw`UPDATE inbox_follow_up_runs SET "createdAt" = "createdAt" - (${minutes}::int * interval '1 minute'), "settledAt" = "settledAt" - (${minutes}::int * interval '1 minute') WHERE "conversationId" = ${conversationId}`,
  prisma.$executeRaw`UPDATE social_conversations SET "lastMessageAt" = "lastMessageAt" - (${minutes}::int * interval '1 minute') WHERE id = ${conversationId}`,
])

const setting = (key: string, value: unknown) => prisma.$executeRaw`
  UPDATE organizations SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ARRAY[${key}], ${JSON.stringify(value)}::jsonb, true) WHERE id = ${ORG}`
const without = (key: string) => prisma.$executeRaw`UPDATE organizations SET settings = settings - ${key} WHERE id = ${ORG}`

async function company() {
  await prisma.organization.create({ data: {
    id: ORG, name: "Nümunə Ev", slug: SLUG, plan: "enterprise",
    modules: { omnichannel: true, crm: true, sales: true, voip: true, settings: true, ai: true, boards: true }, features: ["omnichannel", "crm", "sales", "voip", "settings", "ai", "boards"],
    settings: { language: "az", timezone: "Asia/Baku" },
  } })
  const passwordHash = await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10)
  for (const [id, name, email, role] of [
    [AYNUR, NAME.aynur, LOGIN, "admin"], [RAUF, NAME.rauf, "rauf@numune-ev-inbox.example", "manager"], [GUNEL, "Günel Məmmədova", "gunel@numune-ev-inbox.example", "sales"],
  ]) await prisma.user.create({ data: { id, organizationId: ORG, name, email, role, isActive: true, passwordHash, preferredLanguage: process.env.FILM_LANG ?? "az" } })
  // The screens already have films: the window «ilk dəfəsiniz» would stand over them for the whole take.
  await prisma.userPreference.create({ data: { userId: AYNUR, organizationId: ORG, data: { helpVideoSeen: ["inbox", "inbox-ai-agent", "inbox-analytics", "inbox-unanswered-alert", "inbox-silent-customers", "inbox-ai-memory"] } } })
  const pipeline = await prisma.pipeline.create({ data: { organizationId: ORG, name: "Satış", isDefault: true, sortOrder: 0 } })
  await prisma.pipelineStage.createMany({ data: [["LEAD", "Yeni"], ["QUALIFIED", "Baxış"], ["PROPOSAL", "Təklif"], ["NEGOTIATION", "Danışıqlar"], ["WON", "Satılıb"], ["LOST", "Alınmadı"]].map(([name, displayName], sortOrder) => ({
    organizationId: ORG, pipelineId: pipeline.id, name, displayName, sortOrder, color: "#EA580C", probability: sortOrder * 20 > 100 ? 0 : sortOrder * 20, isWon: name === "WON", isLost: name === "LOST",
  })) })
  await prisma.channelConfig.create({ data: {
    id: WA, organizationId: ORG, channelType: "whatsapp", configName: "Satış", displayName: "Satış", isActive: true, phoneNumberId: WA_NUMBER.id,
    accessToken: "film-token-not-used", settings: { inboundPurpose: "conversations", replyMode: "ai", displayPhoneNumber: WA_NUMBER.shown },
  } })
  await prisma.channelConfig.create({ data: {
    id: IG, organizationId: ORG, channelType: "instagram", configName: "numune.ev", displayName: "numune.ev", isActive: true,
    accessToken: "film-token-not-used", settings: { replyMode: "operators" },
  } })
  const reply = { organizationId: ORG, channelConfigId: WA, name: "operator_reply", category: "UTILITY", status: "APPROVED", variables: ["1"] }
  await prisma.whatsAppTemplate.createMany({ data: [
    { ...reply, language: "az", bodyText: "Salam, {{1}}! Sorğunuzla bağlı sizə yazırıq. Bu mesaja cavab yazsanız, söhbəti burada davam etdirərik." },
    { ...reply, language: "ru", bodyText: "Здравствуйте, {{1}}! Пишем вам по вашему обращению. Ответьте на это сообщение, и продолжим здесь." },
    { ...reply, name: "new_offer", category: "MARKETING", language: "az", bodyText: "Salam, {{1}}! Yeni mənzillərimiz satışa çıxıb. Planları göndərək?" },
  ] })
  await prisma.aiAgentConfig.create({ data: {
    organizationId: ORG, configName: "Inbox AI Agent", agentType: "inbox", isActive: true, systemPrompt: "Qısa və mehriban yaz.", knowledgeBase: KNOWLEDGE,
  } })
}

/** The film's rule: three hours in words, two days as a paid template or a task. */
async function reminders() {
  const step = (afterMinutes: number, az: string, ru: string, late?: unknown) => ({ afterMinutes, kind: "text", text: { az, ru, en: "" }, ...(late ? { late } : {}) })
  const rule = mergeFollowUpInput(readFollowUpRule(null), {
    enabled: true, channels: ["whatsapp", "instagram"], hours: { from: "00:00", to: "24:00" }, taskPeople: [RAUF],
    steps: [
      step(3 * HOUR, "{{contact.first_name}}, sualınız qaldısa, buradayam.", "{{contact.first_name}}, если остались вопросы — я на связи."),
      step(2 * DAY, "", "", { template: "operator_reply", task: true }),
    ],
  }, ago(60 * DAY))
  if (!rule.ok) throw new Error(JSON.stringify(rule.error))
  await setting("inboxFollowUps", rule.value)

  // Orxan: reminded after three hours, and he answers.
  await conversation("film-orxan", "Orxan Həsənov")
  await says("film-orxan", "customer", 3 * HOUR + 9, "Salam, 2 otaqlı mənzil varmı?")
  await says("film-orxan", "aynur", 3 * HOUR + 5, "Salam! Bəli, var — 145 000 AZN-dən. Planları göndərim?")
  // Sevinc: silent for two days — the paid template. Her first reminder went at its time.
  await conversation("film-sevinc", "Sevinc Rəhimova")
  await says("film-sevinc", "customer", 2 * DAY + 11, "Axşamınız xeyir. İlkin ödəniş nə qədərdir?")
  const sevinc = await says("film-sevinc", "aynur", 2 * DAY + 5, "Salam! İlkin ödəniş 20%-dir. Sizə hesablayım?")
  await prisma.inboxFollowUpRun.create({ data: {
    organizationId: ORG, conversationId: "film-sevinc", anchorMessageId: sevinc, step: 1, kind: "text", status: "sent", channel: "whatsapp", language: "az",
    messageId: await says("film-sevinc", "ai", 2 * DAY + 5 - 3 * HOUR, "Sevinc, sualınız qaldısa, buradayam.", { aiAutoReply: false, autoReply: false, followUp: true }),
    dueAt: ago(2 * DAY + 5 - 3 * HOUR), createdAt: ago(2 * DAY + 5 - 3 * HOUR), settledAt: ago(2 * DAY + 5 - 3 * HOUR),
  } })
  // Tural wrote on Instagram: two days later nothing can be written there — Rauf gets a task.
  await conversation("film-tural", "Tural Əhmədov", { platform: "instagram" })
  await says("film-tural", "customer", 2 * DAY + 30, "Salam, ofisə nə vaxt gəlmək olar?")
  const tural = await says("film-tural", "aynur", 2 * DAY + 5, "Salam! Hər gün 10:00–19:00. Sizi nə vaxt gözləyək?")
  await prisma.inboxFollowUpRun.create({ data: {
    organizationId: ORG, conversationId: "film-tural", anchorMessageId: tural, step: 1, kind: "text", status: "sent", channel: "instagram", language: "az",
    messageId: await says("film-tural", "ai", 2 * DAY + 5 - 3 * HOUR, "Tural, sualınız qaldısa, buradayam.", { aiAutoReply: false, autoReply: false, followUp: true }),
    dueAt: ago(2 * DAY + 5 - 3 * HOUR), createdAt: ago(2 * DAY + 5 - 3 * HOUR), settledAt: ago(2 * DAY + 5 - 3 * HOUR),
  } })

  const run = await runFollowUps(new Date())
  if (run.sent !== 2 || run.tasks !== 1) throw new Error(`the reminders' pass did something else: ${JSON.stringify(run)}`)
  await movedBack("film-orxan", 100)
  await says("film-orxan", "customer", 85, "Bəli, göndərin, zəhmət olmasa.")
  await says("film-orxan", "aynur", 80, "Göndərirəm. Sabah baxışa gəlmək istərdinizmi?")
  await movedBack("film-sevinc", 200)
  await says("film-sevinc", "customer", 170, "Salam, bəli. Hesablayın.")
  await says("film-sevinc", "aynur", 160, "Hesablayıb göndərdim, baxın.")
  await month()
  // The film builds the rule itself.
  await without("inboxFollowUps")
}

/** What stands behind «Nəticə»: the reminders of the month before, some of them answered. */
async function month() {
  const people: Array<[string, string, string | null]> = [
    ["Kamran Vəliyev", "3 otaqlı neçəyədir?", "Bəli, maraqlıdır."], ["Lalə İsmayılova", "Kredit varmı?", null], ["Samir Quliyev", "Hansı mərtəbələr var?", "Sabah zəng edin."],
    ["Aygün Məmmədli", "Təmirli mənzil var?", null], ["Elnur Babayev", "Parkinq neçəyədir?", null], ["Nigar Sultanova", "Ünvanı yazın.", "Çox sağ olun, gələcəyəm."],
    ["Vüsal Hacıyev", "1 otaqlı varmı?", null], ["Könül Rzayeva", "Mebellidir?", null], ["Rəşad Ağayev", "Nə vaxt təhvil verilir?", "Aydındır, gəlirəm."],
    ["Zaur Mustafayev", "Endirim olur?", null], ["Fidan Əliyeva", "Planı göndərin.", null], ["Emin Cəfərov", "Hissə-hissə ödəmək olar?", "Bəli, olar."],
  ]
  const answeredIn = [3, 24, 6, 5, 18, 4, 7, 3, 5, 12, 4, 6]
  for (const [index, [name, question, answer]] of people.entries()) {
    const id = `film-month-${index}`
    const at = (4 + index * 2) * DAY + index * 37
    await conversation(id, name)
    await says(id, "customer", at + answeredIn[index], question)
    const anchor = await says(id, "aynur", at, "Salam! Ətraflı yazdım, baxın, zəhmət olmasa.")
    const sentAt = at - 3 * HOUR
    const messageId = await says(id, "ai", sentAt, `${name.split(" ")[0]}, sualınız qaldısa, buradayam.`, { aiAutoReply: false, autoReply: false, followUp: true })
    await prisma.inboxFollowUpRun.create({ data: {
      organizationId: ORG, conversationId: id, anchorMessageId: anchor, step: 1, kind: "text", status: "sent", channel: "whatsapp", language: "az",
      messageId, dueAt: ago(sentAt), createdAt: ago(sentAt), settledAt: ago(sentAt),
    } })
    if (answer) {
      await says(id, "customer", sentAt - 40, answer)
      await says(id, "rauf", sentAt - 60, "Gözləyirik sizi!")
    }
  }
}

/** Murad and Nərgiz wrote, nobody answered: the alert's own pass tells the leader. */
async function unanswered() {
  const rule = mergeUnansweredAlertInput(readUnansweredAlertSettings(null), { enabled: true, minutes: 10, people: [AYNUR], push: false, onlyBusinessHours: false }, ago(DAY))
  if (!rule.ok) throw new Error(JSON.stringify(rule.error))
  await setting("inboxUnansweredAlert", rule.value)
  await conversation("film-nergiz", "Nərgiz Abbaslı", { platform: "instagram" })
  await says("film-nergiz", "customer", 12, "Salam, bu gün ofisə gəlmək olar?")
  await conversation("film-murad", "Murad Əliyev")
  await says("film-murad", "customer", 14, "Salam, 1 otaqlı mənzil hələ satılır?")
  await prisma.channelMessage.updateMany({ where: { conversationId: { in: ["film-murad", "film-nergiz"] } }, data: { status: "delivered" } })
  const run = await runUnansweredAlerts(new Date(), { wide: true })
  if (run.told < 1) throw new Error(`the alert's pass told nobody: ${JSON.stringify(run)}`)
  await without("inboxUnansweredAlert")
}

/** Elçin talked to Rauf a week ago, at length; today he writes again, and the AI answers from that talk. */
async function memory() {
  const elchin = "994550000201"
  await prisma.contact.create({ data: { id: "film-elcin-card", organizationId: ORG, fullName: "Elçin Quliyev", phone: `+${elchin}` } })
  await prisma.deal.create({ data: {
    id: "film-elcin-deal", organizationId: ORG, name: "3 otaqlı, 7-ci mərtəbə", stage: "NEGOTIATION", pipelineId: (await prisma.pipeline.findFirstOrThrow({ where: { organizationId: ORG } })).id, contactId: "film-elcin-card", assignedTo: RAUF, valueAmount: 172000, currency: "AZN",
  } })
  await prisma.task.create({ data: { organizationId: ORG, title: "Elçin ilə baxış", status: "pending", assignedTo: RAUF, dueDate: ago(-DAY), relatedType: "contact", relatedId: "film-elcin-card" } })
  await conversation("film-elcin", "Elçin Quliyev", { externalId: elchin, contactId: "film-elcin-card" })
  const talk: Array<["customer" | "rauf", string]> = [
    ["customer", "Salam! 3 otaqlı mənzil axtarıram."], ["rauf", "Salam, Elçin! Hansı mərtəbə sizə uyğundur?"], ["customer", "Yuxarı olsun, 6-dan yuxarı."],
    ["rauf", "7-ci və 9-cu mərtəbələrdə var."], ["customer", "Sahəsi nə qədərdir?"], ["rauf", "7-ci mərtəbədə 96 kvadratmetr, 9-cuda 104."],
    ["customer", "Pəncərələr hansı tərəfə baxır?"], ["rauf", "7-ci mərtəbədə həyətə, 9-cuda küçəyə."], ["customer", "Həyət yaxşıdır, uşaqlarım var."],
    ["rauf", "Həyətdə uşaq meydançası da var."], ["customer", "Məktəb yaxındadır?"], ["rauf", "Bəli, piyada 5 dəqiqə."],
    ["customer", "Təmir varmı?"], ["rauf", "Yox, təmirsiz təhvil verilir."], ["customer", "Aydındır. Büdcəm 175 000-dir."],
    ["rauf", "7-ci mərtəbə bu büdcəyə sığır."], ["customer", "Neçəyədir?"], ["rauf", "Sizin üçün 172 000 AZN."],
    ["customer", "İlkin ödəniş?"], ["rauf", "20%, qalanı bankla."], ["customer", "Hansı bankla işləyirsiniz?"],
    ["rauf", "İki bankla, şərtləri ofisdə göstərərik."], ["customer", "Sənədlər hazırdır?"], ["rauf", "Bəli, çıxarış var."],
    ["customer", "Parkinq ayrıca alınır?"], ["rauf", "Bəli, ayrıca."], ["customer", "Yoldaşımla danışım."],
    ["rauf", "Əlbəttə, gözləyirəm."], ["customer", "Bir sual da: lift neçədir?"], ["rauf", "Hər blokda iki lift."],
    ["customer", "Yaxşı. Baxış nə vaxt olar?"], ["rauf", "İstənilən gün, 10:00–19:00."], ["customer", "Gələn həftə yazaram."],
    ["rauf", "Gözləyirəm, Elçin!"], ["customer", "Sağ olun."],
  ]
  for (const [index, [who, text]] of talk.entries()) await says("film-elcin", who, 7 * DAY + 3 * HOUR - index * 4, text)

  await setting("inboxAiMemory", { enabled: true })
  const written = await runInboxMemory(new Date(), async () =>
    "3 otaqlı mənzil axtarır, 6-cı mərtəbədən yuxarı. İki uşağı var: həyət və məktəb vacibdir. Rauf 7-ci və 9-cu mərtəbələri təklif edib.")
  if (written.written < 1) throw new Error(`no summary was written: ${JSON.stringify(written)}`)

  const text = "Salam! 7-ci mərtəbədəki mənzilə baxmaq istəyirəm. Qiymət necə idi?"
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "film-waba", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { display_phone_number: WA_NUMBER.shown, phone_number_id: WA_NUMBER.id },
    contacts: [{ profile: { name: "Elçin Quliyev" }, wa_id: elchin }],
    messages: [{ from: elchin, id: `wamid.film.${NOW}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
  } }] }] })
  const res = await fetch(new URL("/api/v1/webhooks/whatsapp", stand), {
    method: "POST", body,
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(body).digest("hex") },
  })
  if (!res.ok) throw new Error(`the webhook answered ${res.status}`)
  let answer: { body: string } | null = null
  for (let i = 0; i < 60 && !answer; i += 1) {
    await new Promise((done) => setTimeout(done, 500))
    answer = await prisma.channelMessage.findFirst({ where: { conversationId: "film-elcin", direction: "outbound", createdAt: { gt: new Date(NOW) } }, select: { body: true } })
  }
  if (!answer?.body.includes("172 000")) throw new Error(`the AI answered something else: ${answer?.body ?? "nothing within 30 s"}`)
  // The film turns it on itself.
  await without("inboxAiMemory")
  return answer.body
}

async function main() {
  await forgetEarlierRun()
  await company()
  await reminders()
  const answer = await memory()
  await unanswered()
  const bell: Array<{ title: string; message: string | null }> = await prisma.notification.findMany({ where: { organizationId: ORG, userId: AYNUR }, select: { title: true, message: true }, orderBy: { createdAt: "desc" }, take: 5 })
  const task: { title: string } | null = await prisma.task.findFirst({ where: { organizationId: ORG, title: { contains: "Tural" } }, select: { title: true } })
  console.log(JSON.stringify({ organization: SLUG, login: LOGIN, aiAnswer: answer, task: task?.title, bell: bell.map((row) => row.title) }, null, 1))
}

runWithRlsBypass(main)
  // The passes leave timers behind them (Redis, the sender), so the script ends itself.
  .then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
