/**
 * The example of the films about «Kontaktlar» and «Lidlər»: what the made-up training centre of
 * events-surveys-film-seed.ts knows about one unhappy client and a dozen people who have only asked. Runs right after
 * that seed, over the same company; made-up people, addresses on `.example`, numbers that belong to the example.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_DIR=<the stand's> NEXTAUTH_SECRET=<the stand's> FILM_LANG=az|ru|en \
 *     npx tsx scripts/help-video/person-cards-film-seed.ts
 *
 * What the films press — the talk, the answer, the payment, the lead's stage, the deal — is done by the application.
 * Writes only to a database on this computer.
 */
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "../../src/lib/rls-context"
import { recalculateOrgLeadScores } from "../../src/lib/ai/lead-scoring"

const ORG = "org-film-numune-akademiya"
const LEADER = "film-ev-aynur"
const SELLER = "film-ev-orxan"
const CLIENT = "film-ev-sebnem.allahverdiyeva"

type Lang = "az" | "ru" | "en"
const LANG = (process.env.FILM_LANG ?? "az") as Lang
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANG: az, ru or en")
const w = (az: string, ru: string, en: string) => ({ az, ru, en })[LANG]
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname)) throw new Error("the films' company is written only on this computer")
if (!process.env.FILM_DIR) throw new Error("FILM_DIR: the folder the stand keeps its letters in")

const DAY = 24 * 60 * 60 * 1000
const ago = (days: number, minutes = 0) => new Date(Date.now() - days * DAY - minutes * 60_000)

async function company() {
  await prisma.organization.update({ where: { id: ORG }, data: {
    modules: { marketing: true, crm: true, sales: true, support: true, settings: true, omnichannel: true, finance: true, boards: true, booking: false },
    features: ["marketing", "crm", "sales", "support", "settings", "omnichannel", "finance", "boards"],
  } })
  await prisma.userPreference.update({ where: { userId: LEADER }, data: { data: { helpVideoSeen: ["contacts", "contact-card", "leads", "lead-card", "deals", "deal-detail", "surveys", "surveys-send", "survey-answers", "events", "events-registration"] } } })
  await prisma.user.create({ data: { id: SELLER, organizationId: ORG, name: "Orxan Quliyev", email: "satis@numune-akademiya.example", role: "sales", isActive: true, passwordHash: "-", preferredLanguage: LANG } })
  const pipeline = await prisma.pipeline.create({ data: { organizationId: ORG, name: w("Satış", "Продажи", "Sales"), isDefault: true, sortOrder: 0 } })
  const stages: Array<[string, string, string]> = [["LEAD", w("Yeni", "Новая", "New"), "#A8A29E"], ["QUALIFIED", w("Danışılıb", "Обсудили", "Discussed"), "#F59E0B"], ["PROPOSAL", w("Təklif", "Предложение", "Quote"), "#EA580C"], ["NEGOTIATION", w("Razılaşma", "Согласование", "Agreement"), "#C2410C"], ["WON", w("Satıldı", "Продано", "Won"), "#059669"], ["LOST", w("Alınmadı", "Не вышло", "Lost"), "#DC2626"]]
  await prisma.pipelineStage.createMany({ data: stages.map(([name, displayName, color], index) => ({ organizationId: ORG, pipelineId: pipeline.id, name, displayName, color, sortOrder: index + 1, probability: name === "LOST" ? 0 : Math.min(100, (index + 1) * 20), isWon: name === "WON", isLost: name === "LOST" })) })
  return pipeline.id
}

/** She was a happy client, the teacher missed two lessons, and she waits for an answer: everything the card can ask for. */
async function unhappyClient(pipelineId: string) {
  const about = { organizationId: ORG, contactId: CLIENT }
  await prisma.contact.update({ where: { id: CLIENT }, data: { phone: "+994505550142", source: "instagram", createdAt: ago(130), position: w("Valideyn", "Родитель", "Parent") } })
  // Whose words are read out by the survey's film also have a number to call.
  await prisma.surveyResponse.create({ data: { ...about, surveyId: "film-ev-nps", score: 9, category: "promoter", answers: { score: 9 }, comment: null, channel: "email", email: "sebnem.allahverdiyeva@poct.example", completedAt: ago(64) } })
  await prisma.channelConfig.create({ data: {
    id: "film-ev-wa", organizationId: ORG, channelType: "whatsapp", configName: "Nümunə Akademiya", displayName: "Nümunə Akademiya", isActive: true, phoneNumberId: "700000000000021",
    accessToken: "film-token-not-used", settings: { inboundPurpose: "conversations", replyMode: "operators", displayPhoneNumber: "+994 12 555 03 05" },
  } })
  await prisma.socialConversation.create({ data: { id: "film-ev-talk", ...about, platform: "whatsapp", externalId: "994505550142", contactName: "Şəbnəm Allahverdiyeva", channelConfigId: "film-ev-wa", lastMessageAt: ago(0, 95), assignedTo: LEADER } })
  const talk = (direction: "inbound" | "outbound", body: string, createdAt: Date) => ({
    ...about, conversationId: "film-ev-talk", channelConfigId: "film-ev-wa", channelType: "whatsapp", direction, from: direction === "inbound" ? "994505550142" : "700000000000021", to: direction === "inbound" ? "700000000000021" : "994505550142", body, createdAt,
    status: direction === "inbound" ? "read" : "delivered", metadata: direction === "outbound" ? { authorType: "operator", authorUserId: LEADER, authorName: "Aynur Həsənova" } : {},
  })
  await prisma.channelMessage.createMany({ data: [
    talk("inbound", w("Salam, dekabr üçün hesabı göndərərsiniz?", "Здравствуйте, пришлёте счёт за декабрь?", "Hello, could you send the invoice for December?"), ago(6, 40)),
    talk("outbound", w("Salam! Göndərdik, e-poçtunuza baxın.", "Здравствуйте! Отправили, посмотрите почту.", "Hello! We have sent it, please check your e-mail."), ago(6, 20)),
    talk("inbound", w("Buraxılan iki dərs nə vaxt əvəz olunacaq?", "Когда возместят два пропущенных урока?", "When will the two missed lessons be made up?"), ago(0, 95)),
  ] })
  const invoice = (id: string, data: Record<string, unknown>) => prisma.invoice.create({ data: { id, ...about, currency: "AZN", createdBy: LEADER, ...data } as never })
  await invoice("film-inv-paid", { invoiceNumber: "INV-2026-0081", title: w("Noyabr", "Ноябрь", "November"), status: "paid", totalAmount: 360, paidAmount: 360, balanceDue: 0, dueDate: ago(38), createdAt: ago(48) })
  await prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId: "film-inv-paid", amount: 360, paymentDate: ago(40) } })
  await invoice("film-inv-due", { invoiceNumber: "INV-2026-0094", title: w("Dekabr", "Декабрь", "December"), status: "sent", totalAmount: 180, paidAmount: 0, balanceDue: 180, dueDate: ago(4), createdAt: ago(14), sentAt: ago(14) })
  await prisma.deal.create({ data: { id: "film-deal-won", ...about, name: w("İngilis dili, payız kursu", "Английский, осенний курс", "English, autumn course"), pipelineId, stage: "WON", valueAmount: 1080, currency: "AZN", assignedTo: SELLER, createdAt: ago(112), stageChangedAt: ago(104) } })
  await prisma.deal.create({ data: { id: "film-deal-open", ...about, name: w("Yay məktəbi", "Летняя школа", "Summer school"), pipelineId, stage: "PROPOSAL", valueAmount: 960, currency: "AZN", assignedTo: SELLER, createdAt: ago(9), stageChangedAt: ago(6) } })
  await prisma.quote.create({ data: { id: "film-quote", organizationId: ORG, quoteNumber: "KP-2026-018", dealId: "film-deal-open", status: "viewed", totalAmount: 960, currency: "AZN", createdBy: LEADER, sentAt: ago(6), lastViewedAt: ago(1, 30), viewCount: 3, events: { create: [{ organizationId: ORG, kind: "sent", createdAt: ago(6) }, { organizationId: ORG, kind: "viewed", createdAt: ago(5) }] } } })
  await prisma.task.create({ data: { organizationId: ORG, title: w("Yay məktəbinin proqramını göndər", "Отправить программу летней школы", "Send the summer school programme"), relatedType: "contact", relatedId: CLIENT, dueDate: new Date(Date.now() + 3 * DAY), assignedTo: LEADER, createdBy: LEADER, createdAt: ago(5) } })
  await prisma.activity.create({ data: { ...about, type: "call", subject: w("Danışdıq", "Поговорили", "We talked"), description: w("Dərslərdən razıdır, yay məktəbi ilə maraqlanır.", "Уроками довольна, интересуется летней школой.", "Happy with the lessons, interested in the summer school."), relatedType: "contact", relatedId: CLIENT, createdBy: LEADER, createdAt: ago(16) } })
}

type LeadRow = { id: string; name: string; company?: string; status: string; source: string; interest?: string; value?: number; phone?: string; email?: string; days: number; minutes?: number; owner?: string; stage?: string; outcomes?: string[]; priority?: string }
async function leads() {
  const course = w("İngilis dili kursu", "Курс английского", "English course")
  const rows: LeadRow[] = [
    { id: "film-lead-rauf", name: "Rauf Məmmədli", company: "Dəniz Logistika", status: "new", source: "instagram", interest: w("12 əməkdaşımız üçün ingilis dili kursu", "Курс английского для 12 наших сотрудников", "An English course for 12 of our employees"), value: 3600, phone: "+994505550177", email: "rauf@deniz-logistika.example", days: 0, minutes: 25, priority: "medium" },
    { id: "film-lead-2", name: "Günay Sultanova", status: "new", source: "whatsapp", interest: course, value: 540, phone: "+994505550111", days: 0, minutes: 190, owner: SELLER },
    { id: "film-lead-3", name: "Tərlan Əsədov", status: "new", source: "website", interest: w("Excel kursu", "Курс Excel", "Excel course"), value: 280, phone: "+994505550112", days: 1, owner: SELLER },
    { id: "film-lead-4", name: "Nigar Həmidova", company: "Bahar Klinika", status: "contacted", source: "referral", interest: w("Resepsiya üçün kurs, 5 nəfər", "Курс для ресепшена, 5 человек", "A course for the front desk, 5 people"), value: 1500, phone: "+994505550113", email: "nigar@bahar-klinika.example", days: 3, owner: LEADER, stage: "interested", outcomes: ["interested"] },
    { id: "film-lead-5", name: "Kənan Rüstəmov", status: "contacted", source: "instagram", interest: course, value: 540, phone: "+994505550114", days: 4, owner: SELLER, stage: "potential", outcomes: ["potential"] },
    { id: "film-lead-6", name: "Aysu Vəlizadə", status: "contacted", source: "facebook", interest: w("Uşaq qrupu", "Детская группа", "Children's group"), value: 420, phone: "+994505550115", days: 6, owner: SELLER },
    { id: "film-lead-7", name: "Ramil Tağıyev", company: "Atlas Tikinti", status: "qualified", source: "referral", interest: w("Satış təlimi, 20 nəfər", "Тренинг по продажам, 20 человек", "Sales training, 20 people"), value: 5200, phone: "+994505550116", email: "ramil@atlas-tikinti.example", days: 8, owner: LEADER, stage: "interested", outcomes: ["interested", "potential"], priority: "high" },
    { id: "film-lead-8", name: "Leyla İsgəndərova", status: "qualified", source: "website", interest: course, value: 540, phone: "+994505550117", days: 9, owner: SELLER, stage: "interested", outcomes: ["interested"] },
    { id: "film-lead-9", name: "Fərhad Quluzadə", status: "converted", source: "instagram", interest: course, value: 540, phone: "+994505550118", days: 20, owner: SELLER },
    { id: "film-lead-10", name: "Səidə Mirzəyeva", status: "converted", source: "referral", interest: w("Excel kursu", "Курс Excel", "Excel course"), value: 280, phone: "+994505550119", days: 26, owner: SELLER },
    { id: "film-lead-11", name: "Orxan Məlikov", status: "lost", source: "facebook", interest: course, value: 540, phone: "+994505550120", days: 30, owner: SELLER, stage: "not_sold", outcomes: ["not_sold"] },
  ]
  await prisma.lead.createMany({ data: rows.map((row) => ({
    id: row.id, organizationId: ORG, contactName: row.name, companyName: row.company ?? null, status: row.status, source: row.source, interest: row.interest ?? null, estimatedValue: row.value ?? null,
    phone: row.phone ?? null, phoneWhatsApp: row.phone ?? null, email: row.email ?? null, assignedTo: row.owner ?? null, priority: row.priority ?? "medium", customerStage: row.stage ?? null, salesCallOutcomes: row.outcomes ?? [],
    convertedAt: row.status === "converted" ? ago(row.days - 6) : null, createdAt: ago(row.days, row.minutes ?? 60),
  })) })
  await prisma.activity.createMany({ data: rows.filter((row) => row.stage).map((row) => ({ organizationId: ORG, type: "call", subject: w("Danışdıq", "Поговорили", "We talked"), relatedType: "lead", relatedId: row.id, createdBy: row.owner ?? LEADER, createdAt: ago(row.days - 1) })) })
}

async function main() {
  await runWithRlsBypass(async () => {
    const pipelineId = await company()
    await unhappyClient(pipelineId)
    await leads()
  })
  // The numbers on the cards are the application's own.
  const scored = await runWithTenant(ORG, () => recalculateOrgLeadScores(ORG))
  const file = path.join(process.env.FILM_DIR!, "film.json")
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), contactId: CLIENT, leadId: "film-lead-rauf" }))
  console.log(JSON.stringify({ language: LANG, client: CLIENT, scored }))
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
