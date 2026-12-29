/**
 * The example company of the film about the KPI Arena: a made-up furniture workshop, made-up people and customers, addresses
 * on `.example`. Nothing here is a customer's.
 *
 * Half a year of plans, won deals, requests, tasks and projects is written; every percent of the film is counted by the
 * application. One seller has no plan and one person two tasks only: they stand in «No place yet».
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… NEXTAUTH_SECRET=<the stand's> FILM_LANG=az|ru|en \
 *     npx tsx scripts/help-video/kpi-arena-film-seed.ts
 *
 * Writes only to a database on this computer. Days are counted from today, on Baku's calendar.
 */
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"

const ORG = "org-film-numune-arena"
const own = { organizationId: ORG }
type Lang = "az" | "ru" | "en"
const LANG = (process.env.FILM_LANG ?? "az") as Lang
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANG: az, ru or en")
const w = (az: string, ru: string, en: string) => ({ az, ru, en })[LANG]
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname)) throw new Error("the film's company is written only on this computer")
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")

const HOUR = 3_600_000, DAY = 24 * HOUR
const baku = new Date(Date.now() + 4 * HOUR), today = baku.getUTCDate()
/** `share` 0…1 of the days gone in this month — of the whole month for the ones before. Never later than an hour ago. */
const at = (back: number, share: number, hour = 12) => {
  const days = back ? new Date(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth() - back + 1, 0)).getUTCDate() : today
  return new Date(Math.min(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth() - back, 1 + Math.floor(share * (days - 1)), hour - 4), Date.now() - HOUR))
}

const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${ORG}';
END $$`)

const LEADER = "film-ka-kamran"
/** Name, plan of a month, percent of it this month and in the five before. No plan — no place. */
const SELLERS: Array<[string, string, number, number[]]> = [
  ["film-ka-aysel", "Aysel Məmmədova", 15000, [118, 107, 103, 104, 88, 81]], ["film-ka-orxan", "Orxan Quliyev", 18000, [104, 101, 98, 95, 101, 90]],
  ["film-ka-gunel", "Günel Rzayeva", 14000, [96, 74, 80, 71, 77, 69]], ["film-ka-tural", "Tural İsmayılov", 15000, [83, 88, 79, 84, 73, 76]],
  ["film-ka-nigar", "Nigar Səfərova", 12000, [72, 61, 66, 58, 70, 63]], ["film-ka-rauf", "Rauf Kərimli", 14000, [45, 67, 72, 60, 64, 58]],
  ["film-ka-lale", "Lalə Cəfərova", 0, []],
]
/** Requests of this month and the last: in time, late. */
const DESK: Array<[string, string, [number, number], [number, number]]> = [
  ["film-ka-leyla", "Leyla Quliyeva", [23, 1], [19, 3]], ["film-ka-murad", "Murad Əhmədov", [20, 2], [21, 2]], ["film-ka-fidan", "Fidan Süleymanova", [16, 4], [12, 6]], ["film-ka-samir", "Samir Qasımov", [11, 7], [13, 5]],
]
const CLIENTS = [w("Ulduz Otel", "Отель «Улдуз»", "Ulduz Hotel"), w("Xəzər Kafe", "Кафе «Хазар»", "Khazar Cafe"), w("Nar Restoran", "Ресторан «Нар»", "Nar Restaurant"), w("Bahar Klinika", "Клиника «Бахар»", "Bahar Clinic"), w("Zirvə Ofis", "Офис «Зирва»", "Zirva Office"), w("Lalə Mağaza", "Магазин «Лала»", "Lala Store")]
const GOODS = [w("Mətbəx", "Кухня", "Kitchen"), w("Ofis mebeli", "Офисная мебель", "Office furniture"), w("Yataq otağı", "Спальня", "Bedroom")]
const ASKS = [w("Qapı bağlanmır", "Дверца не закрывается", "The door does not close"), w("Çatdırılma vaxtı", "Время доставки", "Delivery time"), w("Rəf əskikdir", "Не хватает полки", "A shelf is missing"), w("Quraşdırma sualı", "Вопрос по сборке", "A question about assembly")]
const WORK = [w("Ölçü götürmək", "Снять размеры", "Take the measurements"), w("Eskiz hazırlamaq", "Подготовить эскиз", "Prepare the sketch"), w("Müştəriyə zəng", "Позвонить клиенту", "Call the customer"), w("Çatdırılmanı razılaşdırmaq", "Согласовать доставку", "Agree the delivery")]

async function company() {
  const modules = { crm: true, sales: true, support: true, boards: true, analytics: true, settings: true, booking: false }
  const name = w("Nümunə Mebel", "Мебель «Пример»", "Example Furniture")
  await prisma.organization.create({ data: { id: ORG, name, slug: "numune-mebel", plan: "enterprise", modules, features: Object.keys(modules).filter((key) => modules[key as keyof typeof modules]), settings: { language: LANG, timezone: "Asia/Baku", invoice: { companyName: name, defaultCurrency: "AZN" } } } })
  const user = (id: string, who: string, email: string, role: string, passwordHash = "-") => prisma.user.create({ data: { id, ...own, name: who, email: `${email}@numune-mebel.example`, role, isActive: true, passwordHash, preferredLanguage: LANG } })
  await user(LEADER, "Kamran Vəliyev", "rehber", "admin", await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10))
  for (const [id, who] of SELLERS) await user(id, who, id.slice(8), "sales")
  for (const [id, who] of DESK) await user(id, who, id.slice(8), "support")
  await prisma.userPreference.create({ data: { userId: LEADER, ...own, data: { helpVideoSeen: ["kpi-arena"] } } })
  const pipeline = await prisma.pipeline.create({ data: { ...own, name: w("Satış", "Продажи", "Sales"), isDefault: true, sortOrder: 0 } })
  await prisma.pipelineStage.createMany({ data: ([["LEAD", w("Yeni", "Новая", "New"), false, false], ["WON", w("Qazanıldı", "Выиграна", "Won"), true, false], ["LOST", w("Uduzuldu", "Проиграна", "Lost"), false, true]] as Array<[string, string, boolean, boolean]>).map(([stage, displayName, isWon, isLost], index) => ({ ...own, pipelineId: pipeline.id, name: stage, displayName, isWon, isLost, sortOrder: index + 1, probability: isWon ? 100 : isLost ? 0 : 30 })) })
  return pipeline.id
}

async function sales(pipelineId: string) {
  let number = 0
  for (const [id, , plan, months] of SELLERS) {
    if (!plan) continue
    const quarters = new Set(months.map((_, back) => { const day = at(back, 0); return `${day.getUTCFullYear()}-${Math.floor(new Date(day.getTime() + 4 * HOUR).getUTCMonth() / 3) + 1}` }))
    for (const key of quarters) { const [year, quarter] = key.split("-").map(Number); await prisma.salesQuota.create({ data: { ...own, userId: id, year, quarter, amount: plan * 3, currency: "AZN" } }) }
    for (const [back, percent] of months.entries()) {
      const sum = Math.round((plan * percent) / 100), parts = [0.45, 0.32, 0.23]
      for (const [index, part] of parts.entries()) {
        const day = at(back, 0.12 + index * 0.34), goods = GOODS[(number + index) % 3]
        const amount = index === 2 ? sum - Math.round(sum * 0.045) * 10 - Math.round(sum * 0.032) * 10 : Math.round(sum * part / 10) * 10
        number += 1
        await prisma.deal.create({ data: { id: `film-ka-deal-${number}`, ...own, pipelineId, name: `${goods} · ${CLIENTS[number % 6]}`, stage: "WON", valueAmount: amount, currency: "AZN", probability: 100, assignedTo: id, createdAt: new Date(day.getTime() - 12 * DAY), stageChangedAt: day } as never })
      }
    }
  }
}

async function desk() {
  let number = 100
  for (const [id, , now, before] of DESK) for (const [back, [good, late]] of [now, before].entries()) for (let index = 0; index < good + late; index += 1) {
    number += 1
    const solved = at(back, index / (good + late), 11 + (index % 6)), slow = index % Math.max(1, Math.floor((good + late) / Math.max(late, 1))) === 0 && index / Math.max(1, Math.floor((good + late) / Math.max(late, 1))) < late
    const created = new Date(solved.getTime() - (slow ? 30 : 5) * HOUR)
    await prisma.ticket.create({ data: { ...own, ticketNumber: `T-${number}`, subject: `${ASKS[number % 4]} — ${CLIENTS[number % 6]}`, category: "technical", status: "resolved", assignedTo: id, createdAt: created, resolvedAt: solved, slaDueAt: new Date(created.getTime() + 24 * HOUR), firstResponseAt: new Date(created.getTime() + (6 + (index % 5) * 4) * 60_000), satisfactionRating: index % 2 ? (slow ? 3 : 5) : null, handleTimeSeconds: 900 + (index % 6) * 240 } })
  }
}

async function tasksAndProjects() {
  let number = 0
  const people = [...SELLERS.map(([id]) => id), ...DESK.map(([id]) => id)]
  for (const [place, id] of people.entries()) {
    // The last one has two tasks: too few for a place.
    const many = place === people.length - 1 ? 2 : 14 - (place % 5), late = place === people.length - 1 ? 0 : place % 5
    for (let index = 0; index < many; index += 1) {
      number += 1
      const done = at(0, index / many), slow = index < late, open = slow && index === 0 && place % 2 === 1
      await prisma.task.create({ data: { id: `film-ka-task-${number}`, ...own, title: `${WORK[number % 4]} — ${CLIENTS[number % 6]}`, assignedTo: id, createdBy: LEADER, status: open ? "todo" : "completed", dueDate: open ? new Date(Date.now() - 3 * DAY) : new Date(done.getTime() + (slow ? -2 : 1) * DAY), completedAt: open ? null : done, createdAt: new Date(done.getTime() - 6 * DAY) } as never })
    }
  }
  for (const [index, [manager, share, over]] of ([[0, 0.3, -2], [0, 0.8, -1], [1, 0.5, 0], [1, 0.7, 4], [2, 0.6, -3], [3, 0.4, 5]] as Array<[number, number, number]>).entries()) {
    const end = at(0, share, 17), start = new Date(end.getTime() - (34 + index * 5) * DAY)
    await prisma.project.create({ data: { id: `film-ka-project-${index}`, ...own, name: `${GOODS[index % 3]} — ${CLIENTS[index]}`, code: `P-${index + 11}`, status: "completed", managerId: DESK[manager][0], startDate: start, actualStartDate: start, endDate: new Date(end.getTime() - over * DAY), actualEndDate: end, completionPercentage: 100 } })
  }
}

runWithRlsBypass(async () => {
  await forgetEarlierRun()
  await sales(await company())
  await desk()
  await tasksAndProjects()
  console.log(`${LANG}: the workshop of the KPI Arena is written`)
}).then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
