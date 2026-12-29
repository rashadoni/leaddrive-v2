/**
 * The example company of the films about the cards of a quote, a purchase request and a supplier's order
 * (video/scenarios/record-cards.mjs): a made-up supplier of office furniture that fits out three branches of a made-up
 * chain of clinics. Made-up people, addresses on `.example`. Nothing here is a customer's.
 *
 * Only what earlier days left behind is written. What a film does — a letter, an answer, a contract, an order, a delivery —
 * the application does itself, so run it again before every take.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_DIR=<folder> FILM_SEED_PASSWORD=… FILM_LANG=az|ru|en \
 *     npx tsx scripts/help-video/cards-film-seed.ts
 *
 * Writes only to a database on this computer.
 */
import { randomUUID } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass } from "../../src/lib/rls-context"

const ORG = "org-film-numune-ofis"
const SLUG = "numune-ofis"
const own = { organizationId: ORG }

type Lang = "az" | "ru" | "en"
const LANG = (process.env.FILM_LANG ?? "az") as Lang
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANG: az, ru or en")
const w = (az: string, ru: string, en: string) => ({ az, ru, en })[LANG]
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname)) throw new Error("the films' company is written only on this computer")
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")

const HOUR = 3_600_000
const at = (hours: number) => new Date(Date.now() + hours * HOUR)
/** A calendar day so many days from today, by the clock of Baku. */
const day = (shift: number) => new Date(`${new Date(Date.now() + 4 * HOUR + shift * 24 * HOUR).toISOString().slice(0, 10)}T00:00:00.000Z`)

const forgetEarlierRun = () => prisma.$executeRawUnsafe(`DO $$
DECLARE t text;
BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.quote_line_items WHERE "quoteId" IN (SELECT id FROM public.quotes WHERE "organizationId" = '${ORG}');
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND x.table_type = 'BASE TABLE'
  LOOP EXECUTE format('DELETE FROM public.%I WHERE "organizationId" = %L', t, '${ORG}'); END LOOP;
  DELETE FROM public.organizations WHERE id = '${ORG}';
END $$`)

const LEADER = "film-kp-kamran", BUYER = "film-kp-orxan", SELLER = "film-kp-aysel"
const CLINICS = "film-kp-clinics"

async function company() {
  const modules = { crm: true, sales: true, contracts: true, procurement: true, settings: true, omnichannel: false, support: false, boards: false, booking: false, finance: false, analytics: false, voip: false, ai: false }
  const name = w("Nümunə Ofis", "Офис «Пример»", "Example Office")
  await prisma.organization.create({ data: {
    id: ORG, name, slug: SLUG, plan: "enterprise", modules, features: Object.entries(modules).filter(([, on]) => on).map(([key]) => key),
    settings: { language: LANG, timezone: "Asia/Baku", invoice: { companyName: name, defaultCurrency: "AZN", defaultTaxRate: 0.18, signerName: "Kamran Vəliyev" }, procurement: { approvalRules: [{ minAmount: 0, maxAmount: null, approvers: [{ role: "manager" }] }] } },
  } })
  const passwordHash = await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 8)
  for (const [id, person, role, hash] of [[LEADER, "Kamran Vəliyev", "admin", passwordHash], [BUYER, "Orxan Quliyev", "procurement", "-"], [SELLER, "Aysel Məmmədova", "sales", "-"]])
    await prisma.user.create({ data: { id, ...own, name: person, email: `${id === LEADER ? "rehber" : id.split("-").at(-1)}@${SLUG}.example`, role, isActive: true, passwordHash: hash, preferredLanguage: LANG } })
  await prisma.userPreference.create({ data: { userId: LEADER, ...own, data: { helpVideoSeen: ["quotes", "quote-detail", "procurement", "procurement-orders", "deals", "deal-detail", "contracts", "contracts-card"] } } })

  const pipeline = await prisma.pipeline.create({ data: { ...own, name: w("Satış", "Продажи", "Sales"), isDefault: true, sortOrder: 0 } })
  const stages: Array<[string, string, string]> = [["LEAD", w("Yeni", "Новая", "New"), "#A8A29E"], ["PROPOSAL", w("Təklif", "Предложение", "Quote"), "#F59E0B"], ["WON", w("Satıldı", "Выиграна", "Won"), "#059669"], ["LOST", w("Alınmadı", "Проиграна", "Lost"), "#DC2626"]]
  await prisma.pipelineStage.createMany({ data: stages.map(([key, displayName, color], index) => ({ ...own, pipelineId: pipeline.id, name: key, displayName, color, sortOrder: index + 1, probability: key === "WON" ? 100 : key === "LOST" ? 0 : 30 * (index + 1), isWon: key === "WON", isLost: key === "LOST" })) })

  await prisma.company.createMany({ data: [
    { id: CLINICS, name: w("Yeni Üfüq Klinikaları", "Клиники «Новый горизонт»", "New Horizon Clinics"), email: "satinalma@yeni-ufuq.example", phone: "+994125550110" },
    { id: "film-kp-hotel", name: w("Sahil Otelləri", "Отели «Побережье»", "Seaside Hotels") }, { id: "film-kp-school", name: w("Ağıllı Məktəb", "Умная школа", "Smart School") }, { id: "film-kp-logistics", name: w("Körpü Logistika", "Мост Логистика", "Bridge Logistics") },
    { id: "film-kp-wood", name: w("Palıd Mebel MMC", "Дуб Мебель", "Oak Furniture"), category: "supplier", email: "sifaris@palid-mebel.example", phone: "+994125550121" },
    { id: "film-kp-ankara", name: w("Nümunə Mobilya, Ankara", "Мебель «Пример», Анкара", "Example Mobilya, Ankara"), category: "supplier", email: "satis@numune-mobilya.example" },
    { id: "film-kp-steel", name: w("Polad Dizayn MMC", "Сталь Дизайн", "Steel Design"), category: "supplier", email: "satis@polad-dizayn.example" },
  ].map((row) => ({ ...own, category: "client", ...row })) })
  await prisma.contact.create({ data: { id: "film-kp-sevda", ...own, companyId: CLINICS, fullName: w("Sevda Hüseynova", "Севда Гусейнова", "Sevda Huseynova"), position: w("Satınalma rəhbəri", "Руководитель закупок", "Head of Purchasing"), email: "sevda@yeni-ufuq.example", phone: "+994505550110" } })
  await prisma.deal.create({ data: { id: "film-kp-deal", ...own, pipelineId: pipeline.id, companyId: CLINICS, contactId: "film-kp-sevda", assignedTo: SELLER, name: w("Üç filialın mebeli", "Мебель для трёх филиалов", "Furniture for three branches"), stage: "PROPOSAL", valueAmount: 48_000, currency: "AZN" } })
}

type Line = [name: string, quantity: number, price: number, period: "once" | "month", unit: string | null]
const pcs = w("ədəd", "шт", "pcs")
const FIT_OUT: Line[] = [
  [w("Həkim kabineti üçün iş masası", "Рабочий стол для кабинета врача", "Desk for a doctor's office"), 48, 320, "once", pcs],
  [w("Gözləmə zalı üçün kreslo", "Кресло для зала ожидания", "Chair for the waiting room"), 120, 145, "once", pcs],
  [w("Çatdırılma və quraşdırma, üç filial", "Доставка и сборка, три филиала", "Delivery and assembly, three branches"), 3, 450, "once", null],
  [w("Mebelə aylıq xidmət", "Ежемесячное обслуживание мебели", "Monthly furniture care"), 1, 180, "month", null],
]
/** The line the film adds from the catalogue. */
const COUNTER = w("Qeydiyyat masası", "Стойка регистрации", "Reception desk")
/** The customer's own page of the film's quote. */
const LINK = randomUUID()
const NUMBER = w("KT", "КП", "Q")

async function quotes() {
  await prisma.product.create({ data: { ...own, name: COUNTER, category: "product", productType: "hardware", price: 1250, currency: "AZN", unit: pcs, billingPeriod: "once" } })
  const year = new Date().getFullYear()
  const event = (kind: string, hours: number, more = {}) => ({ ...own, kind, createdAt: at(hours), ...more })
  const make = (id: string, n: number, data: Record<string, unknown>, lines: Line[], events: object[] = []) => {
    const sum = (period: string) => lines.filter((line) => line[3] === period).reduce((all, [, quantity, price]) => all + quantity * price, 0)
    const once = sum("once"), month = sum("month")
    return prisma.quote.create({ data: {
      id: `film-kp-q-${id}`, ...own, quoteNumber: `${NUMBER}-${year}-${String(n).padStart(3, "0")}`, status: "draft", currency: "AZN", vatPct: 18, termMonths: month ? 12 : null, validUntil: day(14), createdBy: SELLER, createdAt: at(-20),
      trackingToken: randomUUID(), subtotal: once + month * 12, totalAmount: (once + month * 12) * 1.18, ...data,
      lineItems: { create: lines.map(([productName, quantity, unitPrice, billingPeriod, unit], sortOrder) => ({ productName, quantity, unitPrice, billingPeriod, unit, lineTotal: quantity * unitPrice, sortOrder })) },
      events: { create: events },
    } as never })
  }
  const sent = (hours: number, to: string) => event("sent", hours, { channel: "email", recipient: to, userId: SELLER })
  const S = (hours: number) => ({ status: "sent", sentAt: at(hours) })
  const V = (hours: number, last: number, viewCount: number) => ({ status: "viewed", sentAt: at(hours), viewedAt: at(hours + 3), viewCount, lastViewedAt: at(last) })
  const some = (name: string, quantity: number, price: number): Line[] => [[name, quantity, price, "once", pcs]]

  await make("school", 38, { companyId: "film-kp-school", ...V(-300, -200, 4), status: "accepted", acceptedAt: at(-190), createdAt: at(-320) }, some(w("Şagird partası", "Парта ученическая", "School desk"), 210, 95), [sent(-300, "info@agilli.example"), event("opened", -297), event("accepted", -190, { personName: w("Rauf Kərimli", "Рауф Керимли", "Rauf Karimli") })])
  await make("logistics", 39, { companyId: "film-kp-logistics", ...S(-30), createdAt: at(-32) }, some(w("Operator kreslosu", "Кресло оператора", "Operator chair"), 36, 210), [sent(-30, "ofis@korpu.example")])
  await make("hotel", 40, { companyId: "film-kp-hotel", ...V(-52, -3, 5), createdAt: at(-60) }, [
    ...some(w("Konfrans masası", "Стол для переговоров", "Conference table"), 6, 1450), ...some(w("Konfrans kreslosu", "Кресло для переговоров", "Conference chair"), 72, 260),
  ], [sent(-52, "leyla@sahil.example"), event("opened", -49), event("question", -3, { personName: w("Leyla Quliyeva", "Лейла Кулиева", "Leyla Guliyeva"), body: w("Ödənişi iki hissəyə bölmək olar? Yarısı indi, yarısı quraşdırmadan sonra.", "Можно ли оплатить двумя частями? Половину сразу, половину после сборки.", "Can we pay in two parts? Half now, half after the assembly.") })])
  await make("clinics", 41, { dealId: "film-kp-deal", trackingToken: LINK, createdAt: at(-2), notes: w("İlk filialın mebelini müqavilədən sonra 10 iş gününə gətiririk.", "Мебель для первого филиала привезём через 10 рабочих дней после договора.", "Furniture for the first branch arrives 10 working days after the contract.") }, FIT_OUT)
}

type Need = [name: string, quantity: number, note: string | null]
const NEED: Need[] = [
  [w("İş masası, 160×80", "Рабочий стол, 160×80", "Desk, 160×80"), 48, null],
  [w("Gözləmə zalı kreslosu", "Кресло для зала ожидания", "Waiting room chair"), 120, w("yuyulan boz parça", "серая моющаяся ткань", "grey washable fabric")],
  [w("Metal sənəd şkafı", "Металлический шкаф для документов", "Steel filing cabinet"), 24, null],
]

async function requests() {
  const make = async (id: string, seq: number, data: Record<string, unknown>, need: Need[] = NEED) => prisma.purchaseRequest.create({ data: {
    id: `film-kp-r-${id}`, ...own, seq, title: "", requestedById: SELLER, createdAt: at(-60), submittedAt: at(-50), neededBy: day(21), ...data,
    items: { create: need.map(([name, quantity, note], index) => ({ id: `film-kp-r-${id}-${index}`, ...own, name, quantity, unit: pcs, note, sortOrder: index })) },
  } as never })
  const offer = (id: string, supplierId: string, prices: number[], data: Record<string, unknown>) => prisma.supplierQuote.create({ data: {
    ...own, requestId: `film-kp-r-${id}`, supplierId, currency: "AZN", createdById: BUYER, createdAt: at(-20), validUntil: day(20), ...data,
    items: { create: prices.map((unitPrice, index) => ({ ...own, requestItemId: `film-kp-r-${id}-${index}`, quantity: NEED[index][1], unitPrice })) },
  } as never })
  await make("office", 11, { title: w("Baş ofisə kreslolar", "Кресла в головной офис", "Chairs for the head office"), status: "closed", createdAt: at(-900), submittedAt: at(-890), neededBy: day(-20) }, [[w("Ofis kreslosu", "Офисное кресло", "Office chair"), 30, null]])
  await make("hotel", 12, { title: w("Otelin konfrans zalı", "Конференц-зал отеля", "The hotel's conference hall"), status: "in_progress", assignedToId: BUYER, neededBy: day(30) }, [[w("Konfrans masası", "Стол для переговоров", "Conference table"), 6, null], [w("Konfrans kreslosu", "Кресло для переговоров", "Conference chair"), 72, null]])
  await make("clinics", 13, {
    title: w("Üç klinika filialının mebeli", "Мебель для трёх филиалов клиники", "Furniture for three clinic branches"), dealId: "film-kp-deal", status: "submitted",
    note: w("Kreslolar bütün filiallarda eyni rəngdə olsun. Hər filiala ayrıca çatdırılma.", "Кресла во всех филиалах одного цвета. Доставка в каждый филиал отдельно.", "Chairs of one colour in every branch. A separate delivery to each branch."),
  })
  await offer("clinics", "film-kp-ankara", [198, 92, 176], { leadTimeDays: 30, terms: w("Avans 50 %", "Аванс 50 %", "50 % in advance") })
  await offer("clinics", "film-kp-steel", [224, 104, 139], { leadTimeDays: 12, terms: w("Avans 30 %", "Аванс 30 %", "30 % in advance") })
}

async function orders() {
  const event = (type: string, hours: number, actorId: string, more = {}) => ({ ...own, type, actorId, createdAt: at(hours), ...more })
  const make = (id: string, seq: number, supplierId: string, data: Record<string, unknown>, lines: Array<[string, number, number, number?]>, steps: Array<[string, string]>, events: object[]) => prisma.purchaseOrder.create({ data: {
    id: `film-kp-o-${id}`, ...own, seq, supplierId, createdById: BUYER, currency: "AZN", createdAt: at(-72), expectedDeliveryAt: day(12), totalAmount: lines.reduce((all, [, quantity, price]) => all + quantity * price, 0), ...data,
    items: { create: lines.map(([name, quantity, unitPrice, receivedQuantity = 0], index) => ({ id: `film-kp-o-${id}-${index}`, ...own, name, unit: pcs, quantity, unitPrice, total: quantity * unitPrice, receivedQuantity, sortOrder: index })) },
    approvals: { create: steps.map(([approverRole, status], index) => ({ ...own, stepNo: index + 1, revision: 1, approverRole, status, ...(status === "pending" ? {} : { actedById: LEADER, actedAt: at(-200) }) })) },
    events: { create: [event("created", -73, BUYER, { toStatus: "draft" }), ...events] },
  } as never })
  const passed = [event("status", -210, BUYER, { toStatus: "pending_approval" }), event("status", -200, LEADER, { toStatus: "approved" }), event("status", -195, BUYER, { toStatus: "sent" })]
  const dates = { createdAt: at(-220), submittedAt: at(-210), approvedAt: at(-200), sentAt: at(-195) }
  const table = w("Konfrans masası", "Стол для переговоров", "Conference table"), chair = w("Konfrans kreslosu", "Кресло для переговоров", "Conference chair")
  await make("done", 21, "film-kp-wood", { ...dates, status: "received", createdAt: at(-900), expectedDeliveryAt: day(-22), receivedAt: at(-530), requestId: "film-kp-r-office" }, [[w("Ofis kreslosu", "Офисное кресло", "Office chair"), 30, 165, 30]], [["manager", "approved"]], passed)
  await make("late", 22, "film-kp-ankara", { ...dates, status: "in_production", expectedDeliveryAt: day(-2), overdueAt: at(-30) }, [[w("Akustik arakəsmə", "Акустическая перегородка", "Acoustic partition"), 40, 210]], [["manager", "approved"]], passed)
  await make("way", 23, "film-kp-steel", { ...dates, status: "in_transit", expectedDeliveryAt: day(1) }, [[w("Metal şkaf", "Металлический шкаф", "Steel cabinet"), 24, 139], [w("Asma rəf", "Навесная полка", "Wall shelf"), 60, 34]], [["manager", "approved"]], [...passed, event("status", -90, BUYER, { toStatus: "in_transit" })])
  await make("decide", 24, "film-kp-wood", { status: "pending_approval", submittedAt: at(-2), createdAt: at(-5), requestId: "film-kp-r-hotel" }, [[table, 6, 980], [chair, 72, 174]], [["manager", "pending"]], [event("status", -2, BUYER, { toStatus: "pending_approval" })])
}

runWithRlsBypass(async () => {
  await forgetEarlierRun()
  await company()
  await quotes()
  await requests()
  await orders()
  if (process.env.FILM_DIR) {
    mkdirSync(process.env.FILM_DIR, { recursive: true })
    writeFileSync(join(process.env.FILM_DIR, "film.json"), JSON.stringify({ customerPage: `/q/${LINK}` }))
  }
  console.log(JSON.stringify({ organization: SLUG, language: LANG, login: `rehber@${SLUG}.example` }))
}).then(() => prisma.$disconnect(), async (error) => { console.error(error); await prisma.$disconnect(); process.exitCode = 1 })
