/**
 * The example company of the «Materiallar» help film: the made-up developer of the other inbox films, with a small
 * library of its own — plans, a catalogue, a video, a link. Nothing here is a customer's.
 *
 * The library is written by the library's own code, and what the film shows as already sent was sent by the
 * application: an employee's file and an auto-reply with its catalogue. Only Meta is stood in
 * (`ai-agent-film-net.cjs`, loaded into the stand and into this script).
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… LEADDRIVE_RUNTIME_DIR=<the stand's> FILM_FILES_DIR=<an empty folder> \
 *     npx tsx scripts/help-video/inbox-materials-film-seed.ts http://localhost:<port>
 *
 * FILM_FILES_DIR gets the picture the film adds. FILM_LANG=ru|en — the language of the CRM and of the library's
 * words; the customers write in Azerbaijani anyway. Writes only to this computer. Run it again before every take.
 */
import { mkdir, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import bcrypt from "bcryptjs"
import { jsPDF } from "jspdf"
import sharp from "sharp"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "../../src/lib/rls-context"
import { maybeAutoReply } from "../../src/lib/chatbot-autoreply"
import { storeInboxFile } from "../../src/lib/inbox/inbox-upload"
import { createMaterial, readMaterial } from "../../src/lib/inbox/materials/store"
import { materialSendsSettled, sendMaterials } from "../../src/lib/inbox/materials/send"
import { MATERIAL_ART } from "./inbox-materials-film-art"

createRequire(import.meta.url)("./ai-agent-film-net.cjs")

const ORG = "org-film-numune-ev-materials"
const SLUG = "numune-ev-materials"
const LOGIN = "rehber@numune-ev-materials.example"
const AYNUR = "film-materials-aynur"
const WA = "film-materials-wa"
const MB = 1024 * 1024

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])
for (const address of [process.argv[2] ?? "http://localhost:3000", process.env.DATABASE_URL ?? "postgresql://missing"]) {
  const { hostname } = new URL(address)
  if (!LOCAL.has(hostname)) throw new Error(`the film's company is written only on this computer, not on ${hostname}`)
}
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")
if (!process.env.LEADDRIVE_RUNTIME_DIR || !process.env.FILM_FILES_DIR) throw new Error("LEADDRIVE_RUNTIME_DIR and FILM_FILES_DIR: where the stand keeps files, and where the film takes its own")

const LANG = (["az", "ru", "en"] as const).find((language) => language === process.env.FILM_LANG) ?? "az"
const say = (az: string, ru: string, en: string) => ({ az, ru, en })[LANG]
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)

const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${ORG}';
END $$`)

async function company() {
  await prisma.organization.create({ data: {
    id: ORG, name: "Nümunə Ev", slug: SLUG, plan: "enterprise",
    modules: { omnichannel: true, crm: true, sales: true, settings: true, ai: true }, features: ["omnichannel", "crm", "sales", "settings", "ai", "chatbotAutoReply"],
    settings: { language: LANG, timezone: "Asia/Baku" },
  } })
  const passwordHash = await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10)
  await prisma.user.create({ data: { id: AYNUR, organizationId: ORG, name: "Aynur Həsənova", email: LOGIN, role: "admin", isActive: true, passwordHash, preferredLanguage: LANG } })
  // The window «ilk dəfəsiniz» would stand over the screens for the whole take.
  await prisma.userPreference.create({ data: { userId: AYNUR, organizationId: ORG, data: { helpVideoSeen: ["inbox", "inbox-silent-customers", "inbox-materials"] } } })
  await prisma.channelConfig.create({ data: {
    id: WA, organizationId: ORG, channelType: "whatsapp", configName: "Satış", displayName: "Satış", isActive: true, phoneNumberId: "700000000000012",
    accessToken: "film-token-not-used", settings: { inboundPurpose: "conversations", replyMode: "operators", displayPhoneNumber: "+994 12 555 03 04" },
  } })
}

const picture = (name: keyof typeof MATERIAL_ART, width: number) => sharp(Buffer.from(MATERIAL_ART[name]), { density: 200 }).resize({ width }).flatten({ background: "#ffffff" })
const jpeg = (name: keyof typeof MATERIAL_ART, width = 1600) => picture(name, width).jpeg({ quality: 88 }).toBuffer()

async function catalogue(): Promise<Buffer> {
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: [160, 100] })
  pdf.addImage(`data:image/jpeg;base64,${(await jpeg("catalog")).toString("base64")}`, "JPEG", 0, 0, 160, 100)
  const bytes = Buffer.from(pdf.output("arraybuffer"))
  // A catalogue with renders weighs tens of megabytes; readers take blanks after the end.
  return Buffer.concat([bytes, Buffer.alloc(38 * MB - bytes.length, 0x20)])
}

/** The bytes only have to be a video of its weight: the film never plays it. */
function video(): Buffer {
  const bytes = Buffer.alloc(21 * MB)
  bytes.write("ftypisom", 4)
  bytes.write("avc1", bytes.length - 40)
  return bytes
}

async function library() {
  const add = async (name: string, whenToSend: string, file: { name: string; bytes: Buffer; thumb: Buffer } | { link: string }): Promise<string> => {
    const body = "link" in file
      ? { linkUrl: file.link }
      : { fileUrl: await storeInboxFile(ORG, file.name, file.bytes), thumbUrl: await storeInboxFile(ORG, "thumb.jpg", file.thumb), originalName: file.name }
    const kept = await createMaterial(ORG, AYNUR, { name, whenToSend, language: "any", ...body })
    if (!kept.ok) throw new Error(`${name}: ${JSON.stringify(kept.error)}`)
    return kept.material.id
  }
  const drawing = async (art: keyof typeof MATERIAL_ART, name: string) => ({ name, bytes: await jpeg(art), thumb: await jpeg(art, 640) })
  await add(say("Mənzildə 3D gəzinti", "3D-прогулка по квартире", "3D tour of the flat"), say("Mənzilin içini görmək istəyəndə", "Когда хотят увидеть квартиру внутри", "When they want to see the flat inside"), { link: "https://www.example.com/3d-tur" })
  await add(say("Həyətin videosu", "Видео двора", "Video of the yard"), say("Həyət və ya parkinq soruşulanda", "Когда спрашивают про двор или парковку", "When they ask about the yard or parking"), { name: "heyet.mp4", bytes: video(), thumb: await jpeg("yard", 640) })
  const catalogueId = await add(say("Layihənin kataloqu", "Каталог проекта", "Project catalogue"), say("Kataloq və ya ümumi məlumat istəyəndə", "Когда просят каталог или общую информацию", "When they ask for the catalogue or general information"), { name: "kataloq-2027.pdf", bytes: await catalogue(), thumb: await jpeg("catalog", 640) })
  await add(say("2 otaqlı mənzilin planı", "План двухкомнатной квартиры", "Plan of the 2-room flat"), say("2 otaqlı mənzil soruşulanda", "Когда спрашивают двухкомнатную квартиру", "When they ask about a 2-room flat"), await drawing("plan2", "plan-2-otaq.jpg"))
  const planId = await add(say("3 otaqlı mənzilin planı", "План трёхкомнатной квартиры", "Plan of the 3-room flat"), say("3 otaqlı mənzil soruşulanda", "Когда спрашивают трёхкомнатную квартиру", "When they ask about a 3-room flat"), await drawing("plan3", "plan-3-otaq.jpg"))
  return { planId, catalogueId }
}

/** The picture the film adds: twelve megabytes, as an architect sends it. */
async function filmFile() {
  const dir = process.env.FILM_FILES_DIR!
  await mkdir(dir, { recursive: true })
  const width = 4600
  const height = 2875
  const grain = await sharp({ create: { width, height, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 5 } } }).png().toBuffer()
  const bytes = await sharp(await picture("facade", width).png().toBuffer()).resize(width, height).composite([{ input: grain, blend: "soft-light" }]).png({ compressionLevel: 6 }).toBuffer()
  await writeFile(path.join(dir, "binanin-sekli.png"), bytes)
  return Math.round((bytes.length / MB) * 10) / 10
}

let sequence = 0
async function conversation(id: string, contactName: string, minutesAgo: number, question: string) {
  sequence += 1
  const externalId = `99455${String(2_000_000 + sequence)}`
  await prisma.socialConversation.create({ data: { id, organizationId: ORG, platform: "whatsapp", channelConfigId: WA, contactName, externalId, status: "open", lastMessageAt: ago(minutesAgo), lastMessage: question } })
  await prisma.channelMessage.create({ data: { organizationId: ORG, conversationId: id, channelType: "whatsapp", channelConfigId: WA, body: question, direction: "inbound", status: "read", createdAt: ago(minutesAgo), from: externalId, to: "business", metadata: {} } })
  return externalId
}

async function talks({ planId, catalogueId }: { planId: string; catalogueId: string }) {
  // The rule answers «kataloq» with the words and the catalogue — once, for the end of the film; then it is left as
  // the film finds it: with the words only.
  const rule = await prisma.chatbotRule.create({ data: {
    organizationId: ORG, name: "Kataloq", status: "active", triggerType: "contains", triggerValue: "kataloq", channelTypes: [], priority: 1, materialIds: [catalogueId],
    responseText: "Salam! Kataloqu göndərirəm. Neçə otaqlı mənzil axtarırsınız?",
  } })
  const samir = await conversation("film-materials-samir", "Samir Quliyev", 26, "Salam, kataloq var?")
  const answered = await runWithTenant(ORG, async () => {
    const outcome = await maybeAutoReply({ orgId: ORG, channelType: "whatsapp", conversationId: "film-materials-samir", inboundText: "Salam, kataloq var?", to: samir, inboundMessageId: "film-samir-1" })
    await materialSendsSettled()
    return outcome
  }) as { sent: boolean }
  if (!answered.sent) throw new Error(`the rule did not answer: ${JSON.stringify(answered)}`)
  await prisma.$executeRaw`UPDATE channel_messages SET "createdAt" = "createdAt" - interval '25 minutes' WHERE "conversationId" = 'film-materials-samir' AND direction = 'outbound'`
  await prisma.socialConversation.update({ where: { id: "film-materials-samir" }, data: { lastMessageAt: ago(25) } })
  await prisma.chatbotRule.update({ where: { id: rule.id }, data: { materialIds: [] } })

  // Customers whom the plan reached this month: the figures of the tiles.
  for (const [index, name] of ["Lalə İsmayılova", "Kamran Vəliyev", "Nigar Sultanova"].entries()) {
    const id = `film-materials-month-${index}`
    const to = await conversation(id, name, 60 * 24 * (3 + index * 4), "Salam, 3 otaqlının planını göndərin.")
    const plan = await readMaterial(ORG, planId)
    const sent = await runWithTenant(ORG, () => sendMaterials({ orgId: ORG, channel: "whatsapp", conversationId: id, to, channelConfigId: WA, materials: [plan!], by: "staff", operation: id, extraMetadata: { authorType: "operator", authorUserId: AYNUR, authorName: "Aynur Həsənova" } })).catch((error: unknown) => { throw error }) as { sent: string[] }
    // Meta takes a free answer within a day; these are older, so what the sender refused is written as it was.
    if (sent.sent.length === 0) await prisma.channelMessage.updateMany({ where: { conversationId: id, direction: "outbound" }, data: { status: "delivered" } })
    if ((await prisma.channelMessage.count({ where: { conversationId: id, direction: "outbound" } })) === 0) {
      await prisma.channelMessage.create({ data: { organizationId: ORG, conversationId: id, channelType: "whatsapp", channelConfigId: WA, body: "[Изображение]", direction: "outbound", status: "delivered", from: "business", to, mediaUrl: plan!.fileUrl, messageType: "image", metadata: { authorType: "operator", authorName: "Aynur Həsənova", material: { id: planId, name: plan!.name, kind: "image", by: "staff" } } } })
    }
    const when = ago(60 * 24 * (3 + index * 4) - 5)
    await prisma.channelMessage.updateMany({ where: { conversationId: id, direction: "outbound" }, data: { createdAt: when } })
    await prisma.socialConversation.update({ where: { id }, data: { lastMessageAt: when } })
  }
  // The one the film answers.
  await conversation("film-materials-aysel", "Aysel Məmmədova", 2, "Salam! 3 otaqlı mənzilin planını göndərə bilərsiniz?")
}

async function main() {
  await forgetEarlierRun()
  await company()
  const ids = await runWithTenant(ORG, library) as { planId: string; catalogueId: string }
  await talks(ids)
  const samir: Array<{ body: string; status: string }> = await prisma.channelMessage.findMany({ where: { conversationId: "film-materials-samir", direction: "outbound" }, orderBy: { createdAt: "asc" }, select: { body: true, status: true } })
  if (samir.length !== 2 || samir.some((message) => message.status === "failed")) throw new Error(`the catalogue did not go: ${JSON.stringify(samir)}`)
  console.log(JSON.stringify({ organization: SLUG, login: LOGIN, filmFileMb: await filmFile(), samir }, null, 1))
}

runWithRlsBypass(main).then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
