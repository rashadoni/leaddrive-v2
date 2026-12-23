/**
 * The example company of the «AI agent» help film: a made-up developer in Baku, made-up customers, made-up
 * prices. Nothing here is a customer's.
 *
 * What the film shows in the inbox is not written into the tables by this script. Every customer's message is
 * delivered to the stand's own WhatsApp webhook, signed like Meta's, and the reply, the notification to the team
 * and the conversation are what the application made of it. Only the model is a stand-in
 * (`ai-agent-film-net.cjs`, loaded into the stand): it answers what is written there for each question.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… WHATSAPP_APP_SECRET=<the stand's> \
 *     npx tsx scripts/help-video/ai-agent-film-seed.ts http://localhost:<port>
 *
 * Writes only to a database and a stand on this computer. Run it again and the company is made anew.
 */
import { createHmac } from "node:crypto"
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"

const FILM_ORG = "org-film-numune-ev"
const FILM_SLUG = "numune-ev"
const FILM_LOGIN = "rehber@numune-ev.example"
const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])

const SALES = { id: "film-wa-satis", name: "Satış", phoneNumberId: "700000000000001", number: "+994 12 555 01 01" }
const PREMIUM = { id: "film-wa-premium", name: "Premium evlər", phoneNumberId: "700000000000002", number: "+994 12 555 02 02" }

const ABOUT = "Nümunə Ev — Bakıda yeni tikilidə mənzillər.\nOfis: Nizami küçəsi 100, hər gün 10:00–19:00."
/** The text the film types on camera; the customers below wrote while it was in force. */
export const PRICES = `${ABOUT}\nQiymətlər:\n1 otaqlı mənzil — 98 000 AZN-dən\n2 otaqlı mənzil — 145 000 AZN-dən\nİlkin ödəniş — 20%\nParkinq yeri — 15 000 AZN`
const PREMIUM_PRICES = `${ABOUT}\nQiymətlər:\nPenthaus — 620 000 AZN-dən`
const PREMIUM_RULES = "Qısa və hörmətlə yaz.\nQiymətləri müştəriyə demə, ofisə dəvət et."

const CUSTOMERS = [
  { to: PREMIUM, name: "Leyla Rzayeva", phone: "994550000103", says: ["Salam, penthausun qiyməti neçədir?"] },
  { to: SALES, name: "Kamran Nəcəfov", phone: "994550000102", says: ["Salam, 3 otaqlı mənzil neçəyədir?"] },
  { to: SALES, name: "Aysel Quliyeva", phone: "994550000101", says: ["Salam, 2 otaqlı mənzilin qiyməti neçədir?", "Bəs parkinq yeri?"] },
]

const stand = new URL(process.argv[2] ?? "http://localhost:3000")
const database = new URL(process.env.DATABASE_URL ?? "postgresql://missing")
for (const { hostname } of [stand, database]) {
  if (!LOCAL.has(hostname)) throw new Error(`the film's company is written only on this computer, not on ${hostname}`)
}
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")
if (!process.env.WHATSAPP_APP_SECRET) throw new Error("WHATSAPP_APP_SECRET: the one the stand was started with")

let sequence = Date.now()

/** One message as Meta delivers it. */
async function customerWrites(to: typeof SALES, name: string, phone: string, text: string) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "film-waba", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp",
      metadata: { display_phone_number: to.number, phone_number_id: to.phoneNumberId },
      contacts: [{ profile: { name }, wa_id: phone }],
      messages: [{ from: phone, id: `wamid.film.${++sequence}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
    } }] }],
  })
  const signature = "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(body).digest("hex")
  const res = await fetch(new URL("/api/v1/webhooks/whatsapp", stand), {
    method: "POST", body, headers: { "content-type": "application/json", "x-hub-signature-256": signature },
  })
  if (!res.ok) throw new Error(`the webhook answered ${res.status} to «${text}»`)
}

/** The reply is sent after Meta is answered: wait until it stands in the conversation. */
async function replies(phone: string, count: number): Promise<string[]> {
  for (let i = 0; i < 60; i += 1) {
    const rows: Array<{ body: string }> = await prisma.channelMessage.findMany({
      where: { organizationId: FILM_ORG, direction: "outbound", to: { contains: phone } }, orderBy: { createdAt: "asc" }, select: { body: true },
    })
    if (rows.length >= count) return rows.map((row) => row.body)
    await new Promise((done) => setTimeout(done, 500))
  }
  throw new Error(`no reply to +${phone} within 30 s — see the stand's log`)
}

/** Not every table goes with its organization by itself, so an earlier run is removed from all of them, whatever refers to what. */
const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${FILM_ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${FILM_ORG}';
END $$`)

const agentOf = (channel: typeof SALES, systemPrompt: string, knowledgeBase: string) => prisma.aiAgentConfig.create({
  data: { organizationId: FILM_ORG, configName: channel.name, agentType: "inbox_page", channelConfigId: channel.id, isActive: true, systemPrompt, knowledgeBase },
})

async function main() {
  await forgetEarlierRun()
  await prisma.organization.create({ data: {
    id: FILM_ORG, name: "Nümunə Ev", slug: FILM_SLUG, plan: "enterprise",
    modules: { omnichannel: true, crm: true, sales: true, voip: true, settings: true, ai: true }, features: ["omnichannel", "crm", "sales", "voip", "settings", "ai"],
    settings: { language: "az", timezone: "Asia/Baku" },
  } })
  await prisma.user.create({ data: {
    id: "film-ev-aynur", organizationId: FILM_ORG, name: "Aynur Həsənova", email: FILM_LOGIN, role: "admin", isActive: true,
    passwordHash: await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10),
  } })
  for (const channel of [SALES, PREMIUM]) {
    await prisma.channelConfig.create({ data: {
      id: channel.id, organizationId: FILM_ORG, channelType: "whatsapp", configName: channel.name, displayName: channel.name, isActive: true,
      phoneNumberId: channel.phoneNumberId, accessToken: "film-token-not-used", settings: { inboundPurpose: "conversations", replyMode: "ai", displayPhoneNumber: channel.number },
    } })
  }
  const sales = await agentOf(SALES, "Qısa və mehriban yaz.", PRICES)
  await agentOf(PREMIUM, PREMIUM_RULES, PREMIUM_PRICES)

  const report: Record<string, string[]> = {}
  for (const customer of CUSTOMERS) {
    for (const [index, text] of customer.says.entries()) {
      await customerWrites(customer.to, customer.name, customer.phone, text)
      report[customer.name] = await replies(customer.phone, index + 1)
    }
  }
  // The film writes the prices itself, and first gives the number a text of its own: before it starts, the sales
  // number has only the text of every channel, which WhatsApp does not read.
  await prisma.aiAgentConfig.delete({ where: { id: sales.id } })
  await prisma.aiAgentConfig.create({ data: {
    organizationId: FILM_ORG, configName: "Inbox AI Agent", agentType: "inbox", isActive: true, systemPrompt: "Qısa və mehriban yaz.", knowledgeBase: ABOUT,
  } })

  const called: Array<{ title: string }> = await prisma.notification.findMany({ where: { organizationId: FILM_ORG }, select: { title: true } })
  console.log(JSON.stringify({ organization: FILM_SLUG, login: FILM_LOGIN, replies: report, notifications: called.map((row) => row.title) }, null, 1))
}

runWithRlsBypass(main)
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
