/**
 * The example company of the films about the Service Desk: a made-up shop of home appliances in Baku, made-up customers,
 * addresses on `.example`. Nothing here is a customer's.
 *
 * Only what earlier days left behind is written: requests, complaints, rules, articles. What a film does — a reply, a new
 * request, a rule, a request from the portal — the application does itself.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… NEXTAUTH_SECRET=<the stand's> FILM_LANG=az|ru|en \
 *     npx tsx scripts/help-video/service-desk-film-seed.ts
 *
 * Writes only to a database on this computer. Deadlines are counted from now: run it again before every take.
 */
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"

const ORG = "org-film-numune-servis"
const SLUG = "numune-servis"
const own = { organizationId: ORG }

type Lang = "az" | "ru" | "en"
const LANG = (process.env.FILM_LANG ?? "az") as Lang
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANG: az, ru or en")
const w = (az: string, ru: string, en: string) => ({ az, ru, en })[LANG]
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname)) throw new Error("the films' company is written only on this computer")
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")

const MIN = 60_000
const HOUR = 60 * MIN
const ago = (hours: number) => new Date(Date.now() - hours * HOUR)
const ahead = (hours: number) => new Date(Date.now() + hours * HOUR)

const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.ticket_comments WHERE "ticketId" IN (SELECT id FROM public.tickets WHERE "organizationId" = '${ORG}');
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${ORG}';
END $$`)

const LEADER = "film-sd-kamran"
const AGENTS = [
  ["film-sd-orxan", "Orxan Quliyev", ["delivery"], 5], ["film-sd-nigar", "Nigar Səfərova", ["warranty", "payment"], 8], ["film-sd-aysel", "Aysel Məmmədova", ["installation"], 6],
] as const
const PEOPLE: Array<[string, string]> = [
  ["kamala", w("Kəmalə Rəhimova", "Кямаля Рагимова", "Kamala Rahimova")], ["rauf", w("Rauf Şərifov", "Рауф Шарифов", "Rauf Sharifov")], ["sevda", w("Sevda Hüseynova", "Севда Гусейнова", "Sevda Huseynova")],
  ["murad", w("Murad Qasımov", "Мурад Гасымов", "Murad Gasimov")], ["leyla", w("Leyla Quliyeva", "Лейла Кулиева", "Leyla Guliyeva")], ["elchin", w("Elçin Abbasov", "Эльчин Аббасов", "Elchin Abbasov")],
  ["fidan", w("Fidan Süleymanova", "Фидан Сулейманова", "Fidan Suleymanova")], ["anar", w("Anar Səfərli", "Анар Сафарли", "Anar Safarli")],
]
const CATEGORIES: Array<[string, string, string]> = [
  ["delivery", w("Çatdırılma", "Доставка", "Delivery"), "high"], ["warranty", w("Zəmanət", "Гарантия", "Warranty"), "medium"],
  ["payment", w("Ödəniş", "Оплата", "Payment"), "medium"], ["installation", w("Quraşdırma", "Установка", "Installation"), "medium"],
]
const POLICY = w("Standart", "Стандарт", "Standard")

async function company() {
  const modules = { crm: true, support: true, omnichannel: true, settings: true, ai: true, sales: false, boards: false, booking: false, finance: false, analytics: false, voip: false }
  await prisma.organization.create({ data: {
    id: ORG, name: w("Nümunə Texnika", "Техника «Пример»", "Example Appliances"), slug: SLUG, plan: "enterprise", modules, features: [...Object.keys(modules).filter((key) => modules[key as keyof typeof modules]), "complaints_register"],
    settings: { language: LANG, timezone: "Asia/Baku", invoice: { companyName: w("Nümunə Texnika", "Техника «Пример»", "Example Appliances"), defaultCurrency: "AZN" } },
  } })
  const passwordHash = await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10)
  await prisma.user.create({ data: { id: LEADER, ...own, name: "Kamran Vəliyev", email: `rehber@${SLUG}.example`, role: "admin", isActive: true, passwordHash, preferredLanguage: LANG } })
  for (const [id, name, skills, maxTickets] of AGENTS)
    await prisma.user.create({ data: { id, ...own, name, email: `${id.split("-").at(-1)}@${SLUG}.example`, role: "support", isActive: true, passwordHash: "-", preferredLanguage: LANG, skills: [...skills], maxTickets } })
  await prisma.userPreference.create({ data: { userId: LEADER, ...own, data: { helpVideoSeen: ["tickets", "ticket-detail", "complaints", "sla-policies", "skill-routing", "knowledge-base", "escalation", "agent-desktop", "portal-users"] } } })
  for (const [id, fullName] of PEOPLE)
    await prisma.contact.create({ data: { id: `film-sd-${id}`, ...own, fullName, email: `${id}@musteri.example`, phone: `+99450${String(2100000 + PEOPLE.findIndex((row) => row[0] === id) * 1117)}`, isActive: true, source: "website", createdAt: ago(24 * 90), ...(id === "kamala" ? { portalAccessEnabled: true, portalPasswordHash: passwordHash } : {}) } })
}

async function rules() {
  for (const [name, priority, firstResponseHours, resolutionHours] of [
    [w("Təcili", "Срочный", "Urgent"), "critical", 0.5, 4], [w("Yüksək", "Высокий", "High"), "high", 1, 8], [POLICY, "medium", 4, 24], [w("Aşağı", "Низкий", "Low"), "low", 8, 72],
  ] as Array<[string, string, number, number]>)
    await prisma.slaPolicy.create({ data: { ...own, name, priority, firstResponseHours, resolutionHours, businessHoursOnly: false, isActive: true, isDefault: priority === "medium" } })
  for (const [index, [slug, name, defaultPriority]] of CATEGORIES.entries())
    await prisma.ticketCategory.create({ data: { id: `film-sd-cat-${slug}`, ...own, slug, name, defaultPriority, scope: "both", sortOrder: index } })
  await prisma.ticketQueue.create({ data: { ...own, name: w("Çatdırılma növbəsi", "Очередь доставки", "Delivery queue"), skills: ["delivery"], priority: 10, autoAssign: true } })
  await prisma.ticketQueue.create({ data: { ...own, name: w("Zəmanət və ödəniş", "Гарантия и оплата", "Warranty and payment"), skills: ["warranty", "payment"], priority: 5, autoAssign: true } })
  await prisma.escalationRule.create({ data: { ...own, name: w("Müddətə yarım saat qalıb", "До срока полчаса", "Half an hour before the deadline"), triggerType: "resolution_warning", triggerMinutes: 30, level: 1, actions: [{ type: "notify", target: "manager" }] } })
  await prisma.escalationRule.create({ data: { ...own, name: w("Müddət keçib", "Срок прошёл", "The deadline has passed"), triggerType: "resolution_breach", triggerMinutes: 0, level: 2, actions: [{ type: "increase_priority" }] } })
  await prisma.ticketMacro.create({ data: { ...own, name: w("Kuryerə verildi", "Передано курьеру", "Handed to the courier"), category: "delivery", createdBy: LEADER, sortOrder: 0, actions: [
    { type: "set_status", value: "in_progress" }, { type: "add_internal_note", value: w("Sifariş kuryerə verildi, müştəriyə zəng ediləcək.", "Заказ передан курьеру, клиенту позвонят.", "The order is with the courier, the customer will be called.") }, { type: "add_tag", value: w("kuryer", "курьер", "courier") },
  ] } })
  await prisma.ticketMacro.create({ data: { ...own, name: w("Usta təyin edildi", "Назначен мастер", "A technician is booked"), category: "warranty", createdBy: LEADER, sortOrder: 1, actions: [{ type: "set_status", value: "waiting" }] } })
}

type Row = { number: number; who: number; subject: string; text: string; category: string; priority: string; status: string; source: string; created: number; due: number; agent?: number; first?: number; level?: number; rating?: number }
async function ticket(row: Row) {
  const [id, fullName] = PEOPLE[row.who]
  const done = ["resolved", "closed"].includes(row.status)
  return prisma.ticket.create({ data: {
    id: `film-sd-ticket-${row.number}`, ...own, ticketNumber: `TK-${String(row.number).padStart(4, "0")}`, subject: row.subject, description: row.text, priority: row.priority, status: row.status,
    category: row.category, categoryId: `film-sd-cat-${row.category}`, contactId: `film-sd-${id}`, requesterName: fullName, requesterEmail: `${id}@musteri.example`, source: row.source,
    assignedTo: row.agent === undefined ? null : row.agent < 0 ? LEADER : AGENTS[row.agent][0], slaPolicyName: POLICY, createdAt: ago(row.created), slaDueAt: new Date(Date.now() + row.due * HOUR), slaFirstResponseDueAt: new Date(ago(row.created).getTime() + 4 * HOUR),
    firstResponseAt: row.first === undefined ? null : new Date(ago(row.created).getTime() + row.first * HOUR), resolvedAt: done ? ago(Math.max(1, row.created - 6)) : null, escalationLevel: row.level ?? 0, satisfactionRating: row.rating ?? null,
  } })
}

async function requests() {
  const T = (az: string, ru: string, en: string, text: [string, string, string]) => ({ subject: w(az, ru, en), text: w(...text) })
  await ticket({ number: 142, who: 0, ...T("Paltaryuyan maşın gəlməyib", "Стиральную машину не привезли", "The washing machine has not arrived", ["Sifarişim üç gündür gəlməyib. İkinci dəfə yazıram, nə vaxt gətirəcəksiniz?", "Заказ не везут уже три дня. Пишу второй раз: когда привезёте?", "My order is three days late. I am writing for the second time: when will you bring it?"]), category: "delivery", priority: "high", status: "new", source: "email", created: 1.2, due: 1.6 })
  await ticket({ number: 141, who: 1, ...T("Soyuducu səs salır", "Холодильник шумит", "The fridge is noisy", ["Soyuducu gecələr bərk səs salır. Zəmanəti var.", "Холодильник ночью громко шумит. Гарантия есть.", "The fridge is loud at night. It is under warranty."]), category: "warranty", priority: "medium", status: "in_progress", source: "portal", created: 5, due: 6.5, agent: 1, first: 1 })
  await ticket({ number: 140, who: 2, ...T("Kartdan iki dəfə pul çıxıb", "С карты списали дважды", "I was charged twice", ["Bir sifariş üçün kartdan iki dəfə pul çıxıb.", "За один заказ деньги с карты списали дважды.", "The card was charged twice for one order."]), category: "payment", priority: "critical", status: "open", source: "web_chat", created: 9, due: -0.7, agent: 1, first: 2, level: 1 })
  await ticket({ number: 139, who: 3, ...T("Kondisioneri quraşdırmaq", "Установить кондиционер", "Install an air conditioner", ["Şənbə günü quraşdırmaq olar?", "Можно установить в субботу?", "Can it be installed on Saturday?"]), category: "installation", priority: "medium", status: "waiting", source: "email", created: 20, due: 9, agent: 2, first: 1.5 })
  await ticket({ number: 138, who: 4, ...T("Çatdırılma ünvanını dəyişmək", "Изменить адрес доставки", "Change the delivery address", ["Ünvan dəyişib, yenisini yazıram.", "Адрес изменился, пишу новый.", "The address has changed, here is the new one."]), category: "delivery", priority: "medium", status: "in_progress", source: "email", created: 7, due: 12, agent: -1, first: 0.5 })
  await ticket({ number: 137, who: 5, ...T("Qabyuyan su axıdır", "Посудомойка протекает", "The dishwasher leaks", ["Altından su axır.", "Снизу течёт вода.", "Water comes from underneath."]), category: "warranty", priority: "high", status: "open", source: "portal", created: 3, due: 4.2, agent: 1, first: 0.8 })
  await ticket({ number: 136, who: 6, ...T("Hesab-faktura lazımdır", "Нужен счёт-фактура", "I need an invoice", ["Şirkət üçün hesab-faktura göndərin.", "Пришлите счёт-фактуру для компании.", "Please send an invoice for the company."]), category: "payment", priority: "low", status: "new", source: "email", created: 2, due: 30 })
  const old = [["delivery", 0, 5], ["warranty", 1, 4], ["payment", 1, 5], ["installation", 2, 5], ["delivery", 0, 4], ["installation", 2, 5]] as Array<[string, number, number]>
  for (const [index, [category, agent, rating]] of old.entries())
    await ticket({ number: 135 - index, who: (index + 2) % 8, ...T("Sifariş haqqında sual", "Вопрос о заказе", "A question about an order", ["Sualım var.", "Есть вопрос.", "I have a question."]), subject: [w("Kuryer nə vaxt gələcək?", "Когда приедет курьер?", "When will the courier come?"), w("Mikrodalğalı soba qızdırmır", "Микроволновка не греет", "The microwave does not heat"), w("Hissə-hissə ödəmək olar?", "Можно платить частями?", "Can I pay in parts?"), w("Televizoru divara bərkitmək", "Повесить телевизор на стену", "Mount a TV on the wall"), w("Sifarişi bir gün sonraya keçirmək", "Перенести заказ на день", "Move the order by a day"), w("Qaz sobasını qoşmaq", "Подключить газовую плиту", "Connect a gas stove")][index], category, priority: "medium", status: index < 4 ? "resolved" : "closed", source: "email", created: 26 + index * 9, due: -4, agent: index > 3 ? -1 : agent, first: 0.6 + index * 0.2, rating })
  // The one the customer rates in the portal: solved, answered, not rated yet.
  await ticket({ number: 129, who: 0, ...T("Çeki elektron almaq olar?", "Можно получить электронный чек?", "Can I have an electronic receipt?", ["Çeki e-poçtla göndərin, zəhmət olmasa.", "Пришлите, пожалуйста, чек на почту.", "Please send the receipt by email."]), category: "payment", priority: "low", status: "resolved", source: "portal", created: 96, due: -20, agent: 1, first: 1 })
  await prisma.ticketComment.create({ data: { ticketId: "film-sd-ticket-129", userId: AGENTS[1][0], comment: w("Çek e-poçtunuza göndərildi. Alış-verişiniz üçün təşəkkür edirik!", "Чек отправлен вам на почту. Спасибо за покупку!", "The receipt is in your mailbox. Thank you for your purchase!"), createdAt: ago(94) } })
  await prisma.ticketComment.create({ data: { ticketId: "film-sd-ticket-141", userId: AGENTS[1][0], comment: w("Salam! Usta sabah saat 11-də gələ bilər. Sizə uyğundur?", "Здравствуйте! Мастер может приехать завтра в 11. Вам удобно?", "Hello! A technician can come tomorrow at 11. Does that suit you?"), createdAt: ago(4) } })
}

async function complaints() {
  const row = async (number: number, who: number, category: string, subject: string, text: string, status: string, created: number, meta: Record<string, unknown>, agent?: number) => {
    const made = await ticket({ number, who, subject, text, category, priority: meta.riskLevel === "high" ? "high" : "medium", status, source: "hotline", created, due: 20, agent, first: agent === undefined ? undefined : 2 })
    await prisma.complaintMeta.create({ data: { ticketId: made.id, ...own, externalRegistryNumber: number - 80, complaintType: "complaint", ...meta } })
  }
  const shop = w("Mağaza", "Магазин", "Shop"), courier = w("Çatdırılma şöbəsi", "Отдел доставки", "Delivery department"), service = w("Servis mərkəzi", "Сервисный центр", "Service centre")
  await row(121, 7, "delivery", w("Soyuducu cızılmış gəldi", "Холодильник привезли поцарапанным", "The fridge arrived scratched"), w("Qapısında iri cızıq var, kuryer qeyd etmədi.", "На двери большая царапина, курьер её не отметил.", "There is a large scratch on the door, the courier did not note it."), "open", 6, { brand: "Nord", productCategory: w("Soyuducu", "Холодильники", "Fridges"), complaintObject: w("Çatdırılma", "Доставка", "Delivery"), responsibleDepartment: courier, riskLevel: "medium" })
  await row(120, 2, "warranty", w("Elektrik sobası tüstüləndi", "Электроплита задымилась", "The electric stove gave off smoke"), w("Yandıranda tüstü çıxdı, dərhal söndürdük.", "При включении пошёл дым, сразу выключили.", "Smoke came out when we switched it on; we turned it off at once."), "in_progress", 14, { brand: "Alfa", productCategory: w("Soba", "Плиты", "Stoves"), complaintObject: w("Məhsulun keyfiyyəti", "Качество товара", "Product quality"), responsibleDepartment: service, riskLevel: "high" }, 1)
  await row(119, 5, "payment", w("Kassir kobud danışdı", "Кассир говорил грубо", "The cashier was rude"), w("Qaytarma barədə soruşanda kobud cavab aldım.", "На вопрос о возврате ответили грубо.", "I asked about a refund and got a rude answer."), "open", 28, { brand: null, productCategory: null, complaintObject: w("Xidmət", "Обслуживание", "Service"), responsibleDepartment: shop, riskLevel: "low" })
  await row(118, 3, "installation", w("Usta gec gəldi", "Мастер опоздал", "The technician was late"), w("Usta üç saat gecikdi.", "Мастер опоздал на три часа.", "The technician was three hours late."), "resolved", 50, { brand: "Nord", productCategory: w("Kondisioner", "Кондиционеры", "Air conditioners"), complaintObject: w("Quraşdırma", "Установка", "Installation"), responsibleDepartment: service, riskLevel: "low" }, 2)
}

async function knowledge() {
  const category = async (name: string, sortOrder: number) => prisma.kbCategory.create({ data: { ...own, name, sortOrder } })
  const delivery = await category(w("Çatdırılma", "Доставка", "Delivery"), 0), warranty = await category(w("Zəmanət", "Гарантия", "Warranty"), 1)
  const article = (title: string, content: string, categoryId: string, status: string, viewCount: number, helpfulCount: number, days: number) => prisma.kbArticle.create({ data: { ...own, title, content, categoryId, status, viewCount, helpfulCount, authorId: LEADER, createdAt: ago(24 * days) } })
  await article(w("Sifariş nə vaxt çatdırılır?", "Когда привезут заказ?", "When will my order arrive?"), w("Bakı daxilində sifariş iki iş günü ərzində çatdırılır. Kuryer gəlməzdən bir saat əvvəl zəng edir.", "По Баку заказ привозят за два рабочих дня. Курьер звонит за час до приезда.", "Within Baku an order arrives in two working days. The courier calls an hour before."), delivery.id, "published", 214, 61, 40)
  await article(w("Çatdırılma ünvanını necə dəyişim?", "Как изменить адрес доставки?", "How do I change the delivery address?"), w("Portaldan müraciət göndərin və yeni ünvanı yazın.", "Отправьте обращение из портала и напишите новый адрес.", "Send a request from the portal with the new address."), delivery.id, "published", 96, 27, 33)
  await article(w("Zəmanət nəyi əhatə edir?", "Что входит в гарантию?", "What does the warranty cover?"), w("Zəmanət zavod nasazlıqlarını əhatə edir. Çek və ya sifariş nömrəsi kifayətdir.", "Гарантия покрывает заводские неисправности. Достаточно чека или номера заказа.", "The warranty covers factory faults. A receipt or an order number is enough."), warranty.id, "published", 158, 44, 28)
  await article(w("Soyuducunu necə yerləşdirmək olar?", "Как поставить холодильник?", "How to place a fridge"), w("Divardan ən azı beş santimetr aralı qoyun və iki saatdan sonra qoşun.", "Поставьте не ближе пяти сантиметров к стене и включите через два часа.", "Keep it at least five centimetres from the wall and switch it on after two hours."), warranty.id, "draft", 0, 0, 1)
}

runWithRlsBypass(async () => {
  await forgetEarlierRun()
  await company()
  await rules()
  await requests()
  await complaints()
  await knowledge()
  console.log(`${LANG}: ${await prisma.ticket.count({ where: own })} requests, ${await prisma.kbArticle.count({ where: own })} articles`)
}).then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
