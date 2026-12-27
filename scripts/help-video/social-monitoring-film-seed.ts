/**
 * The example company of the films about «Sosial Monitorinq»: a made-up maker of tea and sweets, made-up people, posts and
 * addresses. Nothing here is a customer's, and nothing was found on a real network.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… NEXTAUTH_SECRET=<the stand's> \
 *     npx tsx scripts/help-video/social-monitoring-film-seed.ts
 *
 * Writes only to a database on this computer. The brands and their searches are made by the application's own function; the
 * posts are what a search would have left. Seed again before every take: the films answer posts, give tasks, save a brand.
 */
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "../../src/lib/rls-context"
import { createBrand } from "../../src/lib/social/brands/store"

const ORG = "org-film-numune-cay"
const SLUG = "numune-cay"
const LEADER = "film-sm-kamran"
const own = { organizationId: ORG }
const HOUR = 3_600_000
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname)) throw new Error("the films' company is written only on this computer")
if ((process.env.FILM_SEED_PASSWORD ?? "").length < 10) throw new Error("FILM_SEED_PASSWORD: at least 10 characters")

/** `days` ago by Baku's calendar, at its hour; never later than half an hour ago. */
const at = (days: number, hour: number, minute = 0) => {
  const baku = new Date(Date.now() + 4 * HOUR)
  return new Date(Math.min(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth(), baku.getUTCDate() - days, hour - 4, minute), Date.now() - HOUR / 2))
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

type Tone = "negative" | "neutral" | "positive"
type Post = [brand: 0 | 1, place: string, tone: Tone, days: number, hour: number, author: string, text: string, views?: number, status?: string]
const TEA = "Nümunə Çay", SWEET = "Nümunə Şirniyyat"
const POSTS: Post[] = [
  [0, "tiktok", "negative", 0, 9, "Aytən Rəhimova", `${TEA} aldım, qablaşdırma cırıq idi, qutunun yarısı toz çıxdı. Kimə yazım, bilmirəm.`, 12400],
  [0, "instagram", "negative", 1, 18, "Orxan Səfərli", `${TEA} sifarişi üç gün gecikdi. Çatdırılma haqqında heç kim xəbər vermədi.`],
  [0, "facebook", "negative", 2, 12, "Sevda Quliyeva", `Bu dəfə ${TEA} xoşuma gəlmədi: qablaşdırma açıq gəldi, ətri qalmayıb.`],
  [1, "instagram", "negative", 3, 20, "Nigar Abbaslı", `${SWEET} tortu gözəldir, amma çatdırılma yenə gecikdi.`],
  [0, "youtube", "negative", 5, 15, "Şəhər Bloqu", `${TEA} haqqında dürüst rəy: dad yaxşıdır, qablaşdırma isə zəifdir.`, 8700],
  [0, "tiktok", "negative", 9, 14, "Murad Əliyev", `${TEA} qiyməti yenə qalxıb.`, 2100, "reviewed"],
  [0, "facebook", "negative", 11, 11, "Lalə Həsənova", `Marketdə ${TEA} üçün uzun növbə var idi.`, undefined, "replied"],
  [0, "instagram", "positive", 0, 10, "Fidan Məmmədli", `Səhər ${TEA} ilə başlayır. Ən sevdiyim dad!`],
  [0, "tiktok", "neutral", 0, 8, "Bakı Mətbəxi", `Bu gün ${TEA} dəmləyirik, yanında ev paxlavası.`, 5300],
  [1, "instagram", "positive", 1, 16, "Günay İsmayılova", `Ad günümüzə ${SWEET} tortu aldıq, hamı bəyəndi.`],
  [0, "web", "neutral", 1, 11, "xeber.example", `${TEA} yeni qablaşdırma xətti qurur\nŞirkət ildə iki min ton məhsul hazırlamağı planlaşdırır.`],
  [0, "youtube", "neutral", 1, 13, "Dad Dəftəri", `Beş yerli çayı müqayisə etdik: ${TEA} üçüncü oldu.`, 15200],
  [0, "facebook", "positive", 2, 17, "Elçin Babayev", `Qonağa ${TEA} verdim, adını soruşdular.`],
  [1, "facebook", "neutral", 2, 9, "Şəhər Bələdçisi", `Bu həftə açılan yerlər: ${SWEET}, Nizami küçəsi.`],
  [0, "instagram", "neutral", 3, 12, "Rauf Kərimov", `${TEA} hansı marketdə var? Tapa bilmirəm.`],
  [0, "tiktok", "positive", 3, 19, "Zəhra Nəsirli", `${TEA} ilə buzlu çay resepti. Çox dadlı alındı.`, 22100],
  [0, "web", "neutral", 4, 10, "iqtisadiyyat.example", `Çay bazarında yeni mövsüm başlayır\n${TEA} və digər istehsalçılar ixracı artırmaq istəyir.`],
  [1, "youtube", "positive", 4, 15, "Şirin Kanal", `${SWEET} sexinə baş çəkdik: hər şey əl ilə hazırlanır.`, 6400],
  [0, "facebook", "neutral", 4, 14, "Tural Hüseynov", `${TEA} aksiyası bu ayın sonuna qədərdir.`],
  [0, "instagram", "positive", 5, 21, "Aysel Vəliyeva", `Yeni ${TEA} qutusu çox gözəldir, hədiyyəlikdir.`],
  [0, "tiktok", "neutral", 6, 12, "Cavid Bağırov", `${TEA} mü, yoxsa idxal çay? Şərhlərdə yazın.`, 3900],
  [1, "instagram", "neutral", 6, 10, "Nuranə Talıbova", `${SWEET} iş saatlarını bilən var?`],
  [0, "facebook", "positive", 7, 13, "Samir Qasımov", `${TEA} çatdırılması bu dəfə vaxtında gəldi, sağ olun.`],
  [0, "youtube", "neutral", 8, 16, "Bazar Xəbəri", `Çay qiymətləri: ${TEA} siyahıda.`, 4100],
  [0, "instagram", "neutral", 10, 11, "Ülviyyə Paşayeva", `${TEA} ilə səhər yeməyi.`],
  [0, "facebook", "neutral", 13, 12, "Emin Rəhimov", `${TEA} sərgidə iştirak edirdi.`],
  [0, "web", "neutral", 16, 9, "xeber.example", `Yerli məhsullar sərgisi keçirildi\nSərgidə ${TEA} də təqdim olunub.`],
]
const ADDRESS: Record<string, (id: number) => string> = {
  tiktok: (id) => `https://www.tiktok.com/@numune/video/${id}`, instagram: (id) => `https://www.instagram.com/p/numune${id}/`, facebook: (id) => `https://www.facebook.com/numune/posts/${id}`,
  youtube: (id) => `https://www.youtube.com/watch?v=numune${id}`, web: (id) => `https://xeber.example/${id}`,
}

async function company() {
  const modules = { social: true, crm: true, sales: true, support: true, boards: true, settings: true, omnichannel: true, booking: false }
  await prisma.organization.create({ data: {
    id: ORG, name: "Nümunə Qida", slug: SLUG, plan: "enterprise", modules, features: Object.keys(modules).filter((key) => modules[key as keyof typeof modules]),
    settings: { language: "az", timezone: "Asia/Baku" },
  } })
  for (const [id, name, email, role] of [[LEADER, "Kamran Vəliyev", "rehber", "admin"], ["film-sm-aynur", "Aynur Məmmədova", "aynur", "manager"], ["film-sm-leyla", "Leyla Quliyeva", "leyla", "manager"]] as const)
    await prisma.user.create({ data: { id, ...own, name, email: `${email}@numune-cay.example`, role, isActive: true, passwordHash: id === LEADER ? await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10) : "-", preferredLanguage: process.env.FILM_LANG ?? "az" } })
  const films = ["", "-findings", "-brands", "-report", "-settings"].map((part) => `social-monitoring${part}`)
  await prisma.userPreference.create({ data: { userId: LEADER, ...own, data: { helpVideoSeen: films } } })
  await prisma.channelConfig.create({ data: { ...own, channelType: "social_monitoring", configName: "Monitoring providers", isActive: true, settings: { schedule: { enabled: true, cadenceMinutes: 1440 } } } })
}

async function brands(): Promise<string[]> {
  const make = (name: string, words: string[], not: string[], pages: string[], places: string[]) =>
    createBrand(ORG, LEADER, { name, words, not, pages, places, comments: false, newsWatch: places.includes("web") } as Parameters<typeof createBrand>[2])
  const tea = await make(TEA, [TEA, "Нумуне Чай"], ["çay evi"], ["https://www.instagram.com/numune.cay"], ["instagram", "facebook", "tiktok", "youtube", "web"])
  const sweet = await make(SWEET, [SWEET, "Numune Sirniyyat"], [], [], ["instagram", "facebook", "youtube", "web"])
  await prisma.monitoringSource.updateMany({ where: own, data: { lastCheckedAt: new Date(Date.now() - 2 * HOUR), lastSuccessfulAt: new Date(Date.now() - 2 * HOUR) } })
  return [tea.id, sweet.id]
}

async function posts(brandIds: string[]) {
  for (const [index, [brand, platform, sentiment, days, hour, authorName, text, reach, status]] of POSTS.entries()) {
    const id = `film-sm-post-${index}`
    const news = platform === "web"
    await prisma.socialMention.create({ data: {
      id, ...own, platform, externalId: id, sourceType: news ? "article" : "post", contentKind: news ? "ARTICLE" : "POST", sourceProvider: news ? "notification_inbox" : "provider_api",
      authorName, text, matchedTerm: brand ? SWEET : TEA, url: ADDRESS[platform](7100 + index), sentiment, publishedAt: at(days, hour), reach: reach ?? 0, engagement: Math.round((reach ?? 0) / 22) || (index * 7) % 60, status: status ?? "new",
      ...(status ? { handledBy: LEADER, handledAt: at(days - 1, 10) } : {}),
      sourceMetadata: news ? { headline: text.split("\n")[0], publisherDomain: authorName } : {},
    } as never })
    await prisma.socialMentionSubjectMatch.create({ data: { ...own, mentionId: id, subjectId: brandIds[brand], status: "MATCHED", reason: "exact_alias", confidence: 1, matcherVersion: "film" } })
  }
}

async function main() {
  await runWithRlsBypass(async () => { await forgetEarlierRun(); await company() })
  const ids = await runWithTenant(ORG, () => brands()) as string[]
  await runWithRlsBypass(() => posts(ids))
  console.log(JSON.stringify({ organization: SLUG, login: "rehber@numune-cay.example", brands: ids.length, posts: POSTS.length }))
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
