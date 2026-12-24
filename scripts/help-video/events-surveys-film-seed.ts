/**
 * The example company of the films about «Tədbirlər» and «Sorğular»: a made-up training centre in Baku, made-up
 * people, addresses on `.example`. Nothing here is a customer's.
 *
 * What the films press is done by the application itself — the invitations, the guest's own registration, the
 * survey's letters, the client's answer. Written here are only the weeks before: past events with who came, and
 * the answers earlier clients gave. The low score in the bell is a real answer sent to the stand's public page.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_DIR=<the stand's> FILM_SEED_PASSWORD=… NEXTAUTH_SECRET=<the stand's> \
 *     npx tsx scripts/help-video/events-surveys-film-seed.ts http://localhost:<port>
 *
 * FILM_LANG=az|ru|en — the company's language: its events, the letters, the guest's and the client's pages.
 *
 * Writes only to a database and a stand on this computer. Run it again before every take: a guest signs up once,
 * and a survey asks the same person once in 90 days.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"
import { surveyLink } from "../../src/lib/surveys/invitations"
import { refreshEventCounts } from "../../src/lib/events/event-store"

const ORG = "org-film-numune-akademiya"
const SLUG = "numune-akademiya"
const LEADER = "film-ev-aynur"
const MAIL = "numune-akademiya.example"

type Lang = "az" | "ru" | "en"
const LANG = (process.env.FILM_LANG ?? "az") as Lang
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANG: az, ru or en")
const w = (az: string, ru: string, en: string) => ({ az, ru, en })[LANG]

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])
const stand = new URL(process.argv[2] ?? "http://localhost:3000")
const database = new URL(process.env.DATABASE_URL ?? "postgresql://missing")
for (const { hostname } of [stand, database]) {
  if (!LOCAL.has(hostname)) throw new Error(`the films' company is written only on this computer, not on ${hostname}`)
}
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")
if (!process.env.NEXTAUTH_SECRET) throw new Error("NEXTAUTH_SECRET: the one the stand was started with")
if (!process.env.FILM_DIR) throw new Error("FILM_DIR: the folder the stand keeps its letters in")

const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000
/** An hour of a day counted from today, on Baku's clock (UTC+4, no summer time). */
const at = (days: number, hour: number, minute = 0) => {
  const baku = new Date(NOW + 4 * 60 * 60 * 1000 + days * DAY)
  return new Date(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth(), baku.getUTCDate(), hour - 4, minute))
}

/** Not every table goes with its organization by itself, so an earlier run is removed from all of them. */
const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.event_participants WHERE "eventId" IN (SELECT id FROM public.events WHERE "organizationId" = '${ORG}');
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${ORG}';
END $$`)

const LATIN: Record<string, string> = { ə: "e", ı: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g" }
const plain = (text: string) => text.replace(/İ/g, "I").toLowerCase().replace(/[əıöüşçğ]/g, (sign) => LATIN[sign]).replace(/[^a-z]+/g, ".")
const mailOf = (name: string) => `${plain(name)}@poct.example`

const FIRST = ["Nigar", "Tural", "Sevinc", "Elvin", "Günay", "Kamran", "Aytac", "Rəşad", "Lalə", "Orxan", "Fidan", "Murad", "Ülviyyə", "Samir", "Nərmin", "Vüsal", "Zəhra", "Fuad", "Səbinə", "Cavid"]
const LAST = ["Əliyeva", "Quliyev", "Həsənova", "Məmmədov", "Rzayeva", "İsmayılov", "Abbasova"]
/** People who came to earlier events: different ones, the same on every run. */
const person = (index: number) => {
  const first = FIRST[index % FIRST.length]
  const woman = /[aəei]$|Sevinc|Nigar|Günay|Aytac|Nərmin|Fidan/.test(first)
  const stem = LAST[(index * 3 + Math.floor(index / FIRST.length)) % LAST.length].replace(/a$/, "")
  return `${first} ${woman ? `${stem}a` : stem}`
}

const CONTACTS = [
  "Leyla Quliyeva", "Orxan Həsənov", "Aysel Məmmədova", "Rauf Kərimli", "Nərmin Əliyeva", "Elçin Abbasov", "Günel Rzayeva", "Tural İsmayılov",
  "Sevda Hüseynova", "Kamran Vəliyev", "Aytən Nəsirova", "Fərid Babayev", "Lalə Cəfərova", "Murad Əhmədov", "Fidan Süleymanova", "Samir Qasımov",
  "Zəhra Mustafayeva", "Vüsal Hacıyev", "Səbinə Orucova", "Cavid Bağırov", "Xəyalə Nuriyeva", "Anar Səfərov", "Ülviyyə Paşayeva", "Emin Rəhimov",
  "Pərvin Əsgərova", "İlqar Mahmudov", "Nuranə Talıbova", "Rüfət Zeynalov", "Şəbnəm Allahverdiyeva", "Toğrul Novruzov", "Könül İbrahimova", "Ziya Fətullayev", "Aidə Kazımova", "Namiq Şirinov",
]
/** Who left the words the film reads out: none of them is in the segment, and Şəbnəm answers for herself. */
const WROTE = ["Nuranə Talıbova", "Rüfət Zeynalov", "Toğrul Novruzov", "Könül İbrahimova", "Ziya Fətullayev", "Aidə Kazımova", "Namiq Şirinov"]
const contactId = (name: string) => `film-ev-${plain(name)}`

async function company() {
  await prisma.organization.create({ data: {
    id: ORG, name: w("Nümunə Akademiya", "Академия «Пример»", "Example Academy"), slug: SLUG, plan: "enterprise",
    modules: { marketing: true, crm: true, sales: true, support: true, settings: true }, features: ["marketing", "crm", "sales", "support", "settings"],
    settings: {
      language: LANG, timezone: "Asia/Baku",
      invoice: { companyName: w("Nümunə Akademiya", "Академия «Пример»", "Example Academy"), companyAddress: w("Bakı, Nizami küçəsi 100", "Баку, ул. Низами 100", "100 Nizami Street, Baku"), defaultCurrency: "AZN" },
    },
  } })
  const passwordHash = await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10)
  await prisma.user.create({ data: { id: LEADER, organizationId: ORG, name: "Aynur Həsənova", email: `rehber@${MAIL}`, role: "admin", isActive: true, passwordHash, preferredLanguage: LANG } })
  await prisma.userPreference.create({ data: { userId: LEADER, organizationId: ORG, data: { helpVideoSeen: ["events", "events-registration", "events-report", "surveys", "surveys-send", "survey-answers"] } } })
  await prisma.orgMailDomain.create({ data: {
    organizationId: ORG, domain: MAIL, providerDomainId: "film-domain", fromEmail: `salam@${MAIL}`, fromName: w("Nümunə Akademiya", "Академия «Пример»", "Example Academy"),
    replyTo: `salam@${MAIL}`, status: "verified", verifiedAt: new Date(NOW - 60 * DAY), checkedAt: new Date(),
  } })
  await prisma.contact.createMany({ data: CONTACTS.map((fullName, index) => ({
    id: contactId(fullName), organizationId: ORG, fullName, email: mailOf(fullName), phone: `+99450${String(2_000_000 + index * 7919)}`,
    tags: index < 26 ? ["mezun"] : [], isActive: true, createdAt: new Date(NOW - (120 - index) * DAY),
  })) })
  // One of them asked not to be written to: neither an invitation nor a survey goes to him.
  await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: contactId("Elçin Abbasov"), channel: "email", isOptedIn: false, optedOutAt: new Date(NOW - 20 * DAY) } })
  await prisma.contactSegment.create({ data: {
    id: "film-ev-segment", organizationId: ORG, name: w("Kursu bitirənlər", "Окончили курс", "Finished a course"), conditions: { tag: "mezun" }, contactCount: 26,
  } })
}

type Guests = { came?: number; missed?: number; confirmed?: number; registered?: number; silent?: number; notInvited?: number }
let guestNumber = 0
async function event(data: Record<string, unknown> & { id: string; startDate: Date; hours: number }, guests: Guests = {}) {
  const { hours, ...rest } = data
  await prisma.event.create({ data: { organizationId: ORG, createdBy: LEADER, endDate: new Date(data.startDate.getTime() + hours * 60 * 60 * 1000), createdAt: new Date(data.startDate.getTime() - 30 * DAY), ...rest } })
  const invitedAt = new Date(Math.min(data.startDate.getTime() - 14 * DAY, NOW - 2 * DAY))
  const rows = (count: number | undefined, status: string, inviteStatus: string) => Array.from({ length: count ?? 0 }, () => {
    const name = person(guestNumber)
    guestNumber += 1
    return {
      eventId: data.id, name, email: `${plain(name)}.${guestNumber}@poct.example`, status, inviteStatus, invitedAt: inviteStatus === "sent" ? invitedAt : null,
      source: status === "invited" ? "invited" : "self_registered", registeredAt: new Date(invitedAt.getTime() + (guestNumber % 9) * 5 * 60 * 60 * 1000),
    }
  })
  await prisma.eventParticipant.createMany({ data: [
    ...rows(guests.registered, "registered", "sent"), ...rows(guests.confirmed, "confirmed", "sent"), ...rows(guests.came, "attended", "sent"),
    ...rows(guests.missed, "no_show", "sent"), ...rows(guests.silent, "invited", "sent"), ...rows(guests.notInvited, "invited", "not_sent"),
  ] })
  await refreshEventCounts(prisma, ORG, data.id)
}

async function events() {
  await event({
    id: "film-ev-seminar", name: w("Satış üzrə seminar", "Семинар по продажам", "Sales seminar"), type: "workshop", status: "registration_open", startDate: at(6, 15), hours: 3,
    location: w("Bakı, Nizami küçəsi 100", "Баку, ул. Низами 100", "100 Nizami Street, Baku"), maxParticipants: 40, budget: 600,
    description: w("Müştəri ilə ilk söhbəti necə qurmalı.", "Как строить первый разговор с клиентом.", "How to hold the first talk with a client."), tags: [],
  }, { confirmed: 22, silent: 11, notInvited: 4 })
  await event({
    id: "film-ev-webinar", name: w("Vebinar: Excel-də hesabat", "Вебинар: отчёты в Excel", "Webinar: reports in Excel"), type: "webinar", status: "registration_open", startDate: at(17, 11), hours: 2,
    isOnline: true, meetingUrl: "https://meet.numune-akademiya.example/excel", description: w("Bir saatda hazır hesabat.", "Готовый отчёт за час.", "A finished report in an hour."), tags: [],
  }, { confirmed: 9, silent: 5 })
  // Yesterday's: almost everybody is marked, the film marks the last three and writes the money down.
  await event({
    id: "film-ev-trial", name: w("İngilis dili: sınaq dərsi", "Английский: пробный урок", "English: a trial lesson"), type: "meetup", status: "in_progress", startDate: at(-1, 18), hours: 2,
    location: w("Bakı, Nizami küçəsi 100", "Баку, ул. Низами 100", "100 Nizami Street, Baku"), maxParticipants: 25, budget: 400, description: "", tags: [],
  }, { came: 13, missed: 3, silent: 6 })
  const last = [["Leyla Quliyeva", 3], ["Tural İsmayılov", 2], ["Aysel Məmmədova", 1]] as const
  await prisma.eventParticipant.createMany({ data: last.map(([name, hours]) => ({
    eventId: "film-ev-trial", contactId: contactId(name), name, email: mailOf(name), status: "confirmed", inviteStatus: "sent", invitedAt: new Date(NOW - 12 * DAY),
    source: "self_registered", registeredAt: new Date(NOW - hours * 60 * 60 * 1000 - DAY),
  })) })
  await refreshEventCounts(prisma, ORG, "film-ev-trial")
  await event({
    id: "film-ev-hr", name: w("HR konfransı", "HR-конференция", "HR conference"), type: "conference", status: "completed", startDate: at(-41, 10), hours: 7,
    location: w("Bakı, konfrans zalı", "Баку, конференц-зал", "Baku, conference hall"), maxParticipants: 80, budget: 2500, actualCost: 2400, actualRevenue: 7800, tags: [],
  }, { came: 51, missed: 13, silent: 56 })
  await event({
    id: "film-ev-alumni", name: w("Məzunlar görüşü", "Встреча выпускников", "Alumni evening"), type: "meetup", status: "completed", startDate: at(-96, 19), hours: 3,
    location: w("Bakı, Nizami küçəsi 100", "Баку, ул. Низами 100", "100 Nizami Street, Baku"), maxParticipants: 60, budget: 1000, actualCost: 900, actualRevenue: 1650, tags: [],
  }, { came: 38, missed: 7, silent: 35 })
}

const COMMENTS: Array<[number, string, "positive" | "neutral" | "negative"]> = [
  [10, w("Müəllim çox aydın izah edir, bir ayda nəticə gördüm.", "Преподаватель объясняет понятно, результат увидела за месяц.", "The teacher explains clearly; I saw results in a month."), "positive"],
  [9, w("Praktika çoxdur, dərslər maraqlı keçir.", "Много практики, уроки интересные.", "Plenty of practice, the lessons are interesting."), "positive"],
  [7, w("Dərslər yaxşıdır, amma dayanacaq tapmaq çətindir.", "Уроки хорошие, но трудно найти парковку.", "Good lessons, but parking is hard to find."), "neutral"],
  [10, w("Həmkarlarıma da tövsiyə etdim.", "Посоветовала и коллегам.", "I have recommended you to my colleagues."), "positive"],
  [5, w("Dərs vaxtı iki dəfə dəyişdi, xəbəri gec bildik.", "Время урока меняли дважды, узнали поздно.", "The lesson was moved twice and we heard of it late."), "negative"],
  [9, w("Kiçik qruplar çox rahatdır.", "Маленькие группы — это удобно.", "Small groups are very convenient."), "positive"],
  [8, w("Ev tapşırıqları bir az çoxdur.", "Домашних заданий немного многовато.", "A little too much homework."), "neutral"],
]

async function surveys() {
  const npsQuestion = { id: "score", type: "nps", label: w("Bizi dostunuza və ya həmkarınıza nə dərəcədə tövsiyə edərdiniz?", "Насколько вероятно, что вы порекомендуете нас другу или коллеге?", "How likely are you to recommend us to a friend or colleague?") }
  const nps = await prisma.survey.create({ data: {
    id: "film-ev-nps", organizationId: ORG, name: w("Kursdan sonra", "После курса", "After the course"), description: w("Kurs haqqında fikrinizi bilmək istəyirik.", "Хотим узнать ваше мнение о курсе.", "We would like to know what you think of the course."),
    type: "nps", status: "active", publicSlug: "film-kursdan-sonra", questions: [npsQuestion], triggers: {}, channels: ["email"], thankYouText: "", createdAt: new Date(NOW - 90 * DAY),
  } })
  // Twelve weeks of answers of people who are not in the segment the film writes to.
  const scores = [9, 10, 8, 10, 6, 9, 10, 7, 9, 10, 5, 10, 9, 8, 10, 9, 10, 3, 9, 10, 7, 10, 9, 8, 10, 9, 6, 10, 9, 10]
  const category = (score: number) => (score >= 9 ? "promoter" : score >= 7 ? "passive" : "detractor")
  await prisma.surveyResponse.createMany({ data: scores.map((score, index) => ({
    organizationId: ORG, surveyId: nps.id, score, category: category(score), answers: { score }, channel: index % 5 === 0 ? "link" : "email", email: `${plain(person(index + 7))}.${index + 1}@poct.example`,
    completedAt: new Date(NOW - (28 - (index % 27)) * DAY - index * 37 * 60 * 1000),
  })) })
  await prisma.surveyResponse.createMany({ data: COMMENTS.map(([score, comment, commentSentiment], index) => ({
    organizationId: ORG, surveyId: nps.id, score, category: category(score), answers: { score }, comment, commentSentiment, channel: "email",
    contactId: contactId(WROTE[index]), email: mailOf(WROTE[index]), completedAt: new Date(NOW - (index + 1) * 9 * 60 * 60 * 1000 - DAY / 2),
  })) })
  // Of the segment, these were asked a month ago; three of them have answered.
  const asked = ["Kamran Vəliyev", "Aytən Nəsirova", "Fərid Babayev", "Lalə Cəfərova", "Murad Əhmədov"]
  for (const name of asked) await prisma.surveyInvitation.create({ data: { organizationId: ORG, surveyId: nps.id, contactId: contactId(name), email: mailOf(name), reason: "manual", channel: "email", status: "sent", sentAt: new Date(NOW - 31 * DAY), createdAt: new Date(NOW - 31 * DAY) } })
  for (const [name, score] of [["Fidan Süleymanova", 10], ["Samir Qasımov", 9], ["Zəhra Mustafayeva", 8]] as const) await prisma.surveyResponse.create({ data: {
    organizationId: ORG, surveyId: nps.id, score, category: category(score), answers: { score }, channel: "email", contactId: contactId(name), email: mailOf(name), completedAt: new Date(NOW - 29 * DAY),
  } })
  await prisma.survey.update({ where: { id: nps.id }, data: { totalSent: 96, totalResponses: scores.length + COMMENTS.length + 3 } })

  const csat = await prisma.survey.create({ data: {
    id: "film-ev-csat", organizationId: ORG, name: w("Müraciətdən sonra", "После обращения", "After a request"), description: w("Müraciətinizə necə baxdıq?", "Как мы справились с вашим обращением?", "How did we handle your request?"),
    type: "csat", status: "active", publicSlug: "film-muracietden-sonra", questions: [{ id: "score", type: "rating", label: w("Nə dərəcədə razısınız?", "Насколько вы довольны?", "How satisfied are you?"), max: 5 }],
    triggers: { afterTicketResolve: true }, channels: ["email"], thankYouText: "", createdAt: new Date(NOW - 70 * DAY), totalSent: 52, totalResponses: 24,
  } })
  await prisma.surveyResponse.createMany({ data: Array.from({ length: 24 }, (_, index) => {
    const score = [5, 5, 4, 5, 3, 5, 4, 5][index % 8]
    return { organizationId: ORG, surveyId: csat.id, score, category: score >= 4 ? "satisfied" : "neutral", answers: { score }, channel: "email", completedAt: new Date(NOW - (index + 2) * DAY) }
  }) })
}

/** Şəbnəm opens her own link and gives a 3: the application writes her answer and tells the leader. */
async function lowScore() {
  const invitation = await prisma.surveyInvitation.create({ data: {
    organizationId: ORG, surveyId: "film-ev-nps", contactId: contactId("Şəbnəm Allahverdiyeva"), email: mailOf("Şəbnəm Allahverdiyeva"), reason: "manual", channel: "email", status: "sent", sentAt: new Date(NOW - DAY), createdAt: new Date(NOW - DAY),
  } })
  const link = new URL(surveyLink({ appUrl: stand.origin, slug: "film-kursdan-sonra", invitationId: invitation.id }))
  const answer = await fetch(new URL("/api/v1/public/surveys/film-kursdan-sonra", stand), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ invitation: link.searchParams.get("i"), score: 3, answers: { score: 3 }, comment: w("Müəllim iki dərsə gəlmədi, zəng edən də olmadı.", "Преподаватель не пришёл на два урока, и никто не позвонил.", "The teacher missed two lessons and nobody called.") }),
  })
  if (!answer.ok) throw new Error(`the stand did not take the low score: ${answer.status}`)
  for (let tries = 0; tries < 40; tries += 1) {
    if (await prisma.notification.count({ where: { organizationId: ORG, userId: LEADER } })) {
      // The stand has no AI: the tone of these words is written down as the AI would have read it.
      await prisma.surveyResponse.updateMany({ where: { invitationId: invitation.id }, data: { commentSentiment: "negative" } })
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error("the leader was not told of the low score")
}

/** Whom the films name: read by video/scenarios/events-surveys.mjs. */
async function cast() {
  const guest = await prisma.eventParticipant.findFirstOrThrow({ where: { eventId: "film-ev-seminar", inviteStatus: "not_sent" }, orderBy: { registeredAt: "desc" }, select: { name: true, email: true } })
  const notice = await prisma.notification.findFirstOrThrow({ where: { organizationId: ORG, userId: LEADER }, select: { title: true } })
  mkdirSync(process.env.FILM_DIR!, { recursive: true })
  writeFileSync(path.join(process.env.FILM_DIR!, "film.json"), JSON.stringify({
    guest, client: { name: "Günel Rzayeva", email: mailOf("Günel Rzayeva") }, low: { client: "Şəbnəm Allahverdiyeva", title: notice.title },
    survey: w("Kursdan sonra", "После курса", "After the course"), segment: w("Kursu bitirənlər", "Окончили курс", "Finished a course"),
  }))
}

async function main() {
  await runWithRlsBypass(async () => {
    await forgetEarlierRun()
    await company()
    await events()
    await surveys()
    await lowScore()
    await cast()
    const [guests, answers] = await Promise.all([prisma.eventParticipant.count({ where: { event: { organizationId: ORG } } }), prisma.surveyResponse.count({ where: { organizationId: ORG } })])
    console.log(JSON.stringify({ organization: SLUG, language: LANG, login: `rehber@${MAIL}`, guests, answers }))
  })
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
