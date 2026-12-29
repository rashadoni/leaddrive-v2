/**
 * The example company of the films about «Analytics» and the report builder: a made-up furniture workshop in Baku, made-up
 * people and customers, addresses on `.example`. Nothing here is a customer's.
 *
 * Only what earlier weeks left behind is written — deals, invoices and payments, letters of customers, tasks. Every figure
 * and report of the films is counted by the application, and what the films save is really saved.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… NEXTAUTH_SECRET=<the stand's> FILM_LANG=az|ru|en \
 *     npx tsx scripts/help-video/analytics-film-seed.ts
 *
 * Writes only to a database on this computer. Days are counted from today, on Baku's calendar: this month's records and
 * last month's stand on the same days. Run it again before every take: the films save a report.
 */
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"

const ORG = "org-film-numune-mebel"
const SLUG = "numune-mebel"
const own = { organizationId: ORG }

type Lang = "az" | "ru" | "en"
const LANG = (process.env.FILM_LANG ?? "az") as Lang
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANG: az, ru or en")
const w = (az: string, ru: string, en: string) => ({ az, ru, en })[LANG]
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname)) throw new Error("the films' company is written only on this computer")
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")

const HOUR = 3_600_000
const baku = new Date(Date.now() + 4 * HOUR)
const today = baku.getUTCDate()
/** `share` 0…1 of the days gone in this month, `back` months ago, at an hour of Baku. Never later than an hour ago. */
const at = (back: number, share: number, hour = 12) => {
  const day = 1 + Math.floor(share * (today - 1))
  return new Date(Math.min(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth() - back, day, hour - 4), Date.now() - HOUR))
}
const dayOnly = (moment: Date) => new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()))
const ahead = (days: number) => new Date(dayOnly(baku).getTime() + days * 24 * HOUR)

const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${ORG}';
END $$`)

const LEADER = "film-an-kamran"
const SELLERS = [["film-an-aysel", "Aysel Məmmədova"], ["film-an-orxan", "Orxan Quliyev"], ["film-an-nigar", "Nigar Səfərova"]] as const
const CLIENTS: Array<[string, string]> = [
  ["ulduz", w("Ulduz Otel", "Отель «Улдуз»", "Ulduz Hotel")], ["xezer", w("Xəzər Kafe", "Кафе «Хазар»", "Khazar Cafe")], ["nar", w("Nar Restoran", "Ресторан «Нар»", "Nar Restaurant")],
  ["bahar", w("Bahar Klinika", "Клиника «Бахар»", "Bahar Clinic")], ["zirve", w("Zirvə Ofis", "Офис «Зирва»", "Zirva Office")], ["lale", w("Lalə Mağaza", "Магазин «Лала»", "Lala Store")],
]
const GOODS = [w("Mətbəx", "Кухня", "Kitchen"), w("Ofis mebeli", "Офисная мебель", "Office furniture"), w("Yataq otağı", "Спальня", "Bedroom")]
const STAGES: Array<[string, string, boolean, boolean]> = [
  ["LEAD", w("Yeni", "Новая", "New"), false, false], ["PROPOSAL", w("Təklif", "Предложение", "Proposal"), false, false], ["NEGOTIATION", w("Danışıqlar", "Переговоры", "Negotiation"), false, false],
  ["WON", w("Qazanıldı", "Выиграна", "Won"), true, false], ["LOST", w("Uduzuldu", "Проиграна", "Lost"), false, true],
]

async function company() {
  const modules = { crm: true, sales: true, finance: true, support: true, boards: true, omnichannel: true, analytics: true, contracts: true, settings: true, booking: false, personnel: true }
  await prisma.organization.create({ data: {
    id: ORG, name: w("Nümunə Mebel", "Мебель «Пример»", "Example Furniture"), slug: SLUG, plan: "enterprise", modules, features: Object.keys(modules).filter((key) => modules[key as keyof typeof modules]),
    settings: { language: LANG, timezone: "Asia/Baku", invoice: { companyName: w("Nümunə Mebel", "Мебель «Пример»", "Example Furniture"), defaultCurrency: "AZN" } },
  } })
  const user = (id: string, name: string, email: string, role: string, passwordHash: string) =>
    prisma.user.create({ data: { id, ...own, name, email: `${email}@numune-mebel.example`, role, isActive: true, passwordHash, preferredLanguage: LANG } })
  await user(LEADER, "Kamran Vəliyev", "rehber", "admin", await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10))
  for (const [id, name] of SELLERS) await user(id, name, id.split("-").at(-1)!, "sales", "-")
  await prisma.userPreference.create({ data: { userId: LEADER, ...own, data: { helpVideoSeen: ["analytics", "reports", "report-builder", "report-builder-table"] } } })
  const pipeline = await prisma.pipeline.create({ data: { ...own, name: w("Satış", "Продажи", "Sales"), isDefault: true, sortOrder: 0 } })
  await prisma.pipelineStage.createMany({ data: STAGES.map(([name, displayName, isWon, isLost], index) => ({ ...own, pipelineId: pipeline.id, name, displayName, isWon, isLost, sortOrder: index + 1, probability: isLost ? 0 : Math.min(100, (index + 1) * 25) })) })
  await prisma.customField.create({ data: { ...own, entityType: "deal", fieldName: "goods", fieldLabel: w("Məhsul", "Товар", "Product"), fieldType: "select", options: GOODS, sortOrder: 1 } })
  await prisma.company.createMany({ data: CLIENTS.map(([id, name]) => ({ id: `film-an-${id}`, ...own, name, createdAt: at(6, 0.3) })) })
  return pipeline.id
}

async function sales(pipelineId: string) {
  let number = 0
  const deal = async (stage: string, seller: number, client: number, goods: number, valueAmount: number, day: Date, extra: Record<string, unknown> = {}) => {
    number += 1
    return prisma.deal.create({ data: {
      id: `film-an-deal-${number}`, ...own, pipelineId, name: `${GOODS[goods]} · ${CLIENTS[client][1]}`, stage, valueAmount, currency: "AZN", probability: stage === "WON" ? 100 : 50,
      companyId: `film-an-${CLIENTS[client][0]}`, assignedTo: SELLERS[seller][0], customFields: { goods: GOODS[goods] }, createdAt: new Date(day.getTime() - 12 * 24 * HOUR), stageChangedAt: day, ...extra,
    } as never })
  }
  // Won this month and on the same days of the month before; the four months behind them.
  for (const [seller, client, goods, amount, share] of [[0, 0, 0, 18400, 0.1], [0, 3, 1, 12600, 0.35], [0, 1, 0, 9800, 0.6], [0, 4, 1, 7200, 0.85], [1, 4, 1, 11300, 0.2], [1, 2, 0, 8900, 0.7], [2, 5, 2, 6400, 0.45], [2, 0, 2, 5700, 0.9]]) await deal("WON", seller, client, goods, amount, at(0, share))
  for (const [seller, client, goods, amount, share] of [[0, 2, 0, 9400, 0.15], [0, 1, 0, 8100, 0.55], [1, 0, 1, 12200, 0.3], [1, 3, 1, 9700, 0.8], [2, 5, 2, 7900, 0.5], [2, 4, 1, 6100, 0.75]]) await deal("WON", seller, client, goods, amount, at(1, share))
  for (const [back, amounts] of [[2, [14200, 11800, 12900]], [3, [10600, 13100, 11200]], [4, [9800, 12400, 7600]], [5, [8200, 9100, 8800]]] as Array<[number, number[]]>) for (const [index, amount] of amounts.entries()) await deal("WON", index, (index + back) % 6, (index + back) % 3, amount, at(back, 0.2 + index * 0.3))
  for (const [stage, seller, client, goods, amount, days, probability] of [["PROPOSAL", 0, 2, 0, 14500, 12, 60], ["NEGOTIATION", 1, 5, 1, 22000, 24, 75], ["NEGOTIATION", 0, 1, 2, 16800, 38, 70], ["PROPOSAL", 2, 3, 1, 19400, 47, 50], ["LEAD", 2, 0, 0, 27000, 66, 30], ["PROPOSAL", 1, 4, 0, 21500, 78, 45]] as Array<[string, number, number, number, number, number, number]>)
    await deal(stage, seller, client, goods, amount, at(0, 0.5), { probability, expectedClose: ahead(days) })
  await deal("LOST", 1, 2, 2, 6300, at(0, 0.4))
  await deal("LOST", 2, 1, 1, 4800, at(1, 0.4))
  for (const [index, [status, back, share]] of ([["accepted", 0, 0.1], ["accepted", 0, 0.3], ["viewed", 0, 0.4], ["sent", 0, 0.5], ["sent", 0, 0.8], ["accepted", 1, 0.2], ["rejected", 1, 0.5], ["accepted", 1, 0.8]] as Array<[string, number, number]>).entries())
    await prisma.quote.create({ data: { id: `film-an-quote-${index}`, ...own, quoteNumber: `KP-${baku.getUTCFullYear()}-${String(index + 11).padStart(3, "0")}`, status, sentAt: at(back, share), currency: "AZN", totalAmount: 6000 + index * 1700, createdBy: SELLERS[index % 3][0], companyId: `film-an-${CLIENTS[index % 6][0]}` } })
}

async function money() {
  const invoice = async (number: number, client: number, totalAmount: number, paid: number, issued: Date, dueDate: Date, status: string) => {
    const id = `film-an-invoice-${number}`
    await prisma.invoice.create({ data: { id, ...own, invoiceNumber: `INV-${baku.getUTCFullYear()}-${String(number).padStart(4, "0")}`, title: w("Mebel sifarişi", "Заказ мебели", "Furniture order"), status, currency: "AZN", subtotal: totalAmount, totalAmount, paidAmount: paid, balanceDue: totalAmount - paid, issueDate: dayOnly(issued), dueDate, companyId: `film-an-${CLIENTS[client][0]}`, createdBy: LEADER } as never })
    if (paid) await prisma.invoicePayment.create({ data: { ...own, invoiceId: id, amount: paid, currency: "AZN", paymentDate: dayOnly(new Date(issued.getTime() + 48 * HOUR)) } })
  }
  let number = 40
  for (const [client, amount, paid, back, share] of [[0, 18400, 18400, 0, 0.1], [3, 12600, 12600, 0, 0.3], [1, 9800, 9800, 0, 0.55], [2, 9400, 9400, 1, 0.15], [0, 12200, 12200, 1, 0.3], [1, 8100, 8100, 1, 0.55], [4, 6100, 6100, 1, 0.7]]) await invoice(++number, client, amount, paid, at(back, share), ahead(-3), "paid")
  await invoice(++number, 3, 9700, 2000, at(1, 0.8), ahead(-9), "overdue")
  await invoice(++number, 5, 7900, 0, at(1, 0.5), ahead(-16), "overdue")
  await invoice(++number, 4, 7200, 0, at(0, 0.6), ahead(-2), "overdue")
  await invoice(++number, 4, 11300, 0, at(0, 0.7), ahead(14), "sent")
}

const PEOPLE = ["Leyla Quliyeva", "Rauf Kərimli", "Nərmin Əliyeva", "Elçin Abbasov", "Günel Rzayeva", "Tural İsmayılov", "Sevda Hüseynova", "Aytən Nəsirova", "Fərid Babayev", "Lalə Cəfərova", "Murad Əhmədov", "Fidan Süleymanova", "Samir Qasımov", "Zəhra Mustafayeva", "Vüsal Hacıyev", "Səbinə Orucova", "Cavid Bağırov", "Xəyalə Nuriyeva", "Anar Səfərov", "Ülviyyə Paşayeva", "Emin Rəhimov", "Pərvin Əsgərova", "İlqar Mahmudov", "Nuranə Talıbova"]
async function customers() {
  // Fourteen this month, eight on the same days of the last one, and two before.
  const from = ["instagram", "instagram", "website", "referral", "instagram", "whatsapp", "instagram", "website"]
  await prisma.contact.createMany({ data: PEOPLE.map((fullName, index) => ({
    id: `film-an-person-${index}`, ...own, fullName, isActive: true, source: index < 14 ? from[index % 8] : from[(index * 3) % 8],
    createdAt: index < 14 ? at(0, index / 14) : index < 22 ? at(1, (index - 14) / 8) : at(3, 0.5), companyId: index % 3 === 0 ? `film-an-${CLIENTS[(index / 3) % 6][0]}` : null,
  })) })
  const page = await prisma.channelConfig.create({ data: { ...own, channelType: "instagram", configName: "@numune.mebel", isActive: false } })
  for (const [index, [back, minutes]] of ([[0, 6], [0, 9], [0, 12], [0, 8], [0, 15], [0, 7], [0, 11], [1, 24], [1, 31], [1, 18], [1, 27], [1, 35]] as Array<[number, number]>).entries()) {
    const wrote = at(back, (index % 7) / 7.5, 11)
    const id = `film-an-talk-${index}`
    await prisma.socialConversation.create({ data: { id, ...own, platform: "instagram", externalId: id, contactName: PEOPLE[index], channelConfigId: page.id, status: "resolved", createdAt: wrote, lastMessageAt: wrote } })
    for (const [direction, createdAt] of [["inbound", wrote], ["outbound", new Date(wrote.getTime() + minutes * 60_000)]] as Array<[string, Date]>)
      await prisma.channelMessage.create({ data: { ...own, channelConfigId: page.id, channelType: "instagram", conversationId: id, direction, from: "a", to: "b", body: direction === "inbound" ? "Salam" : "Salam!", status: direction === "inbound" ? "read" : "delivered", createdAt } })
  }
}

async function leads() {
  const statuses = ["new", "new", "new", "new", "contacted", "contacted", "contacted", "qualified", "qualified", "converted", "converted", "lost"]
  await prisma.lead.createMany({ data: statuses.map((status, index) => ({ id: `film-an-lead-${index}`, ...own, contactName: PEOPLE[(index * 5 + 2) % PEOPLE.length], source: ["instagram", "website", "referral"][index % 3], status, assignedTo: SELLERS[index % 3][0], createdAt: at(index % 2, index / 12) })) })
}

async function team() {
  const what = [w("Ölçü götürmək", "Снять размеры", "Take the measurements"), w("Eskiz hazırlamaq", "Подготовить эскиз", "Prepare the sketch"), w("Müştəriyə zəng", "Позвонить клиенту", "Call the customer"), w("Çatdırılmanı razılaşdırmaq", "Согласовать доставку", "Agree on the delivery")]
  let number = 0
  const task = (data: Record<string, unknown>) => { number += 1; return prisma.task.create({ data: { id: `film-an-task-${number}`, ...own, title: `${what[number % 4]} — ${CLIENTS[number % 6][1]}`, assignedTo: SELLERS[number % 3][0], createdBy: LEADER, createdAt: at(1, 0.1), ...data } as never }) }
  for (let index = 0; index < 17; index += 1) await task({ status: "done", completedAt: at(0, index / 17) })
  for (let index = 0; index < 11; index += 1) await task({ status: "done", completedAt: at(1, index / 11) })
  for (const days of [-6, -3, -2]) await task({ status: "todo", dueDate: ahead(days) })
  for (const days of [3, 5]) await task({ status: "todo", dueDate: ahead(days) })
  for (const [index, back] of [0, 0, 1, 1, 1].entries()) await prisma.ticket.create({ data: { ...own, ticketNumber: `T-${index + 101}`, subject: w("Qapı bağlanmır", "Дверца не закрывается", "The door does not close"), category: "technical", status: "resolved", createdAt: at(back, 0.2 + index * 0.1) } })
  for (const [index, back] of [0, 0, 1].entries()) await prisma.contract.create({ data: { ...own, contractNumber: `${baku.getUTCFullYear()}-0${index + 21}`, title: w("Mebel hazırlanması", "Изготовление мебели", "Furniture order"), status: "active", signedAt: at(back, 0.3), startDate: at(back, 0.3), endDate: ahead(200), companyId: `film-an-${CLIENTS[index][0]}`, valueAmount: 18000 - index * 3000, currency: "AZN" } })
}

/**
 * The people of «Personnel», for the block «People»: three departments, two hired this month, one gone, and the days marked
 * since the first of last month. Marks are rows: nobody can mark yesterday through the application.
 */
const STAFF: Array<[string, number, string, number[], number[]]> = [
  // name, department, hired, late on the n-th working day back, absent on the n-th working day back
  ["Ramiz Orucov", 0, "2022-03-14", [], []], ["Elşən Vəliyev", 0, "2023-06-05", [4], []], ["Tofiq Nağıyev", 0, "2024-10-21", [], [6]], ["Natiq Həsənov", 0, "this", [2], []],
  ["Aysel Məmmədova", 1, "2021-09-01", [], []], ["Orxan Quliyev", 1, "2023-02-13", [3, 8, 27], []], ["Nigar Səfərova", 1, "2025-01-20", [], []],
  ["Bəxtiyar İsmayılov", 2, "2022-11-07", [], []], ["Səid Rəcəbov", 2, "this", [], []], ["Kərim Muradov", 2, "2024-05-06", [24, 30, 35], [28, 33]],
]
async function staff() {
  const units = [w("İstehsal", "Производство", "Production"), w("Satış", "Продажи", "Sales"), w("Quraşdırma", "Монтаж", "Installation")]
  const start = new Date(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth() - 1, 1)), days: Date[] = []
  for (let day = dayOnly(baku); day >= start; day = new Date(day.getTime() - 24 * HOUR)) if (![0, 6].includes(day.getUTCDay())) days.push(day)
  for (const key of ["attendanceEnabled", "timezone"]) await prisma.mtmSetting.create({ data: { ...own, key, value: key === "timezone" ? "Asia/Baku" : true } })
  await prisma.$executeRawUnsafe(`INSERT INTO mtm_attendance_rules (id, "organizationId", "effectiveFrom", timezone, "startTime", "endTime", "lunchMinutes", "lunchStart", "lateGraceMinutes", "weekendDays", "createdBy") VALUES ('film-an-rule', $1, '2026-01-01', 'Asia/Baku', '09:00', '18:00', 60, '13:00', 10, '{0,6}', $2)`, ORG, LEADER)
  for (const [index, name] of units.entries()) await prisma.mtmDepartment.create({ data: { id: `film-an-unit-${index}`, ...own, name } })
  const month = (day: number) => new Date(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth(), day))
  for (const [index, [name, unit, hired, late, absent]] of STAFF.entries()) {
    const id = `film-an-staff-${index}`, first = hired === "this" ? month(Math.max(1, Math.floor(today / 3) - index % 3)) : new Date(`${hired}T00:00:00Z`)
    // The last day of the one who left: the first third of this month.
    const last = index === STAFF.length - 1 ? month(Math.max(1, Math.floor(today / 3))) : null
    await prisma.mtmAgent.create({ data: { id, ...own, name, role: "EMPLOYEE", status: last ? "INACTIVE" : "ACTIVE", attendanceParticipant: true, attendanceIncludedFrom: first, departmentId: `film-an-unit-${unit}` } as never })
    for (const [kind, day] of [["HIRE", first], ...(last ? [["TERMINATION", new Date(last.getTime() + 24 * HOUR)]] : [])] as Array<[string, Date]>)
      await prisma.$executeRawUnsafe(`INSERT INTO workforce_employment_events (id, "organizationId", "agentId", kind, "effectiveAt", source, "recordedByUserId") VALUES ($1, $2, $3, $4::"WorkforceEmploymentEventKind", $5, 'film', $6)`, `${id}-${kind}`, ORG, id, kind, new Date(day.getTime() - 4 * HOUR), LEADER)
    const worked = days.flatMap((day, back) => {
      if (day < first || (last && day > last) || absent.includes(back)) return []
      const startedAt = new Date(day.getTime() + 5 * HOUR + (late.includes(back) ? 24 + index : (index * 7 + back * 3) % 9) * 60_000 - (late.includes(back) ? 0 : 6) * 60_000), done = new Date(day.getTime() + 14 * HOUR + ((index + back) % 9) * 60_000)
      return startedAt.getTime() > Date.now() ? [] : [{ id: `${id}-${back}`, ...own, agentId: id, workDate: day, status: done.getTime() < Date.now() ? "COMPLETED" as const : "STARTED" as const, startedAt, completedAt: done.getTime() < Date.now() ? done : null }]
    })
    await prisma.mtmAgentWorkday.createMany({ data: worked })
    // Lateness is counted from the marks themselves.
    const marks = worked.flatMap((day) => [{ day, type: "START", at: day.startedAt }, ...(day.completedAt ? [{ day, type: "FINISH", at: day.completedAt }] : [])])
    await prisma.mtmAgentWorkdayEvent.createMany({ data: marks.map(({ day, type, at: moment }) => ({ id: `${day.id}-${type}`, ...own, agentId: id, workdayId: day.id, type: type as "START", occurredAt: moment, claimedAt: moment, appliedAt: moment, serverReceivedAt: moment })) })
  }
}

runWithRlsBypass(async () => {
  await forgetEarlierRun()
  await sales(await company())
  await money()
  await customers()
  await leads()
  await team()
  await staff()
  // Saved earlier: the list on the builder's first screen is not empty.
  await prisma.savedReport.create({ data: { ...own, name: w("Gecikən borclar", "Просроченные долги", "Overdue debts"), createdBy: LEADER, entityType: "invoices", columns: ["balanceDue"], filters: [{ id: "f", field: "status", operator: "eq", value: "overdue" }], groupBy: "company.name", sortBy: "balanceDue", sortOrder: "desc", chartType: "bar" } as never })
  console.log(JSON.stringify({ organization: SLUG, language: LANG, login: "rehber@numune-mebel.example", deals: await prisma.deal.count({ where: own }) }))
}).then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
