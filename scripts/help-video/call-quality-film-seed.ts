/**
 * The example company of the «Söhbət analitikası» help films: a made-up furniture shop in Baku, made-up people,
 * made-up calls. Nothing here is a customer's.
 *
 * The calls go through the same analysis production runs (`runCallQuality`): the verdict, the signals and the
 * checklist's answers are written by it, from its own rules. Only the model is a stand-in — it answers what is
 * written below for each call instead of reading the call itself. A person's call carries two tracks' timings,
 * so «Ölçülüb» shows what was measured. A supervisor's reviews, a changed answer, an operator's disagreement and
 * a kept example are made with the section's own store functions, by the people who may make them.
 *
 *   DATABASE_URL=postgresql://…/stand FILM_SEED_PASSWORD=… npx tsx scripts/help-video/call-quality-film-seed.ts
 *
 * Writes only to a database on this computer (localhost), unless FILM_SEED_ALLOW_REMOTE names that database's
 * host. Run it again and the company is made anew. The recorder logs in as FILM_LOGIN (an administrator).
 */
import bcrypt from "bcryptjs"
import { prisma } from "../../src/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "../../src/lib/rls-context"
import { runCallQuality } from "../../src/lib/call-quality/run"
import { askedQuestions, type ChecklistQuestion, type RawChecklistAnswer } from "../../src/lib/call-quality/checklist"
import { changeAnswer, decideDispute, disputeAnswer, keepExample, reviewChecklist, saveChecklist } from "../../src/lib/call-quality/checklist-store"
import { reviewSignal } from "../../src/lib/call-quality/store"
import { SIGNAL_KINDS, type CallTurn, type RawCallReading } from "../../src/lib/call-quality/types"
import { measureTimeline, storedTimings, type TimedTurn } from "../../src/lib/calls/call-timeline"

export const FILM_ORG = "org-film-numune-mebel"
export const FILM_SLUG = "numune-mebel"
export const FILM_LOGIN = "rehber@numune-mebel.example"

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])
const now = new Date()
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)

/**
 * When a call started: days before the shop's last working day, and the hour on the clock in Baku (UTC+4, no
 * daylight saving). The last working day is today once its last call is over, else yesterday: a film recorded in
 * the morning or at night still shows calls in the shop's working hours, never one that has not happened yet.
 */
type When = [days: number, clock: string]
const BAKU_OFFSET_MS = 4 * 3_600_000
const LAST_CALL_ENDS = 19 * 60 + 30
function whenOf([days, clock]: When): Date {
  const baku = new Date(now.getTime() + BAKU_OFFSET_MS)
  const lastDay = baku.getUTCHours() * 60 + baku.getUTCMinutes() >= LAST_CALL_ENDS ? 0 : 1
  const [hours, minutes] = clock.split(":").map(Number)
  return new Date(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth(), baku.getUTCDate() - lastDay - days, hours, minutes) - BAKU_OFFSET_MS)
}

// ── People ────────────────────────────────────────────────────────────────────────────────────────────────────
const PEOPLE = {
  head: { id: "film-u-aynur", name: "Aynur Həsənova", role: "admin", email: FILM_LOGIN },
  nigar: { id: "film-u-nigar", name: "Nigar Səfərova", role: "sales", email: "nigar@numune-mebel.example" },
  rauf: { id: "film-u-rauf", name: "Rauf Qasımov", role: "support", email: "rauf@numune-mebel.example" },
  aysel: { id: "film-u-aysel", name: "Aysel Kərimova", role: "sales", email: "aysel@numune-mebel.example" },
} as const
type Operator = "nigar" | "rauf" | "aysel"

// ── The company's checklist: the ready questions and one of its own ───────────────────────────────────────────
const OWN_QUESTION = "Sifarişin tarixini və ya nömrəsini müştəriyə dəqiq dedi"
type Key = "greeting" | "clarified" | "empathy" | "hold_warning" | "next_step" | "farewell" | "own"
type Answer = ["yes", number, string] | ["no"] | ["na"]

interface Line { who: "c" | "o"; text: string; gap?: number; over?: number }
interface Script {
  id: string
  operator: Operator | "ai"
  customer: string
  phone: string
  at: When
  outbound?: boolean
  summary?: string
  topics?: string[]
  lines: Line[]
  reading: Omit<RawCallReading, "checklist"> & { checklist: Partial<Record<Key, Answer>> } | null
  after?: {
    confirm?: string[]
    dismiss?: string[]
    reviewed?: boolean
    example?: boolean
    changed?: { key: Key; to: "yes" | "no" | "na" }
    dispute?: { key: Key; note: string; decide?: "accept" | "decline" }
  }
}

const c = (text: string, more: Partial<Line> = {}): Line => ({ who: "c", text, ...more })
const o = (text: string, more: Partial<Line> = {}): Line => ({ who: "o", text, ...more })

// ── The calls ─────────────────────────────────────────────────────────────────────────────────────────────────
// Spoken the way people speak on the phone in Baku: names with «bəy» and «xanım», order numbers and hours in
// digits, the way a transcription writes them, and the shop's own products. The AI operator is polite and only as
// good as what it can see in the system: rudeness and passing the blame are a person's.
const AI_HELLO = "Salam, Nümunə Mebel. Mən virtual köməkçiyəm, sizə necə kömək edə bilərəm?"

const CALLS: Script[] = [
  // The AI operator answers the shop's line.
  {
    id: "film-ai-1", operator: "ai", customer: "Elçin Məmmədov", phone: "+994501234201", at: [0, "17:40"],
    summary: "Divan üçüncü dəfə gətirilməyib, müştəri Instagram-da yazacağını dedi. Sabah saat 12-yə qədər menecer zəng edib dəqiq vaxtı deyəcək.",
    topics: ["çatdırılma", "gecikmə"],
    lines: [
      o(AI_HELLO),
      c("Alo, salam. Divan sifariş etmişdim, bu gün gətirməli idilər. Səhərdən evdə oturub gözləyirəm, heç kim gəlmədi."),
      o("Narahatlığa görə üzr istəyirəm. Sifariş nömrənizi deyə bilərsiniz?"),
      c("12384. Onu da deyim ki, üçüncü dəfədir zəng edirəm, hər dəfə deyirsiz sabah gələcək."),
      o("Təşəkkür edirəm. Sifarişiniz anbardan çıxıb, amma kuryerin dəqiq vaxtı mənə görünmür."),
      c("Yəni yenə bilmirsiz? Sabaha qədər gətirməsəniz, Instagram-da hamıya yazacam, qoy bilsinlər necə işləyirsiz."),
      o("Sizi başa düşürəm, Elçin bəy. Sabah saat 12-yə qədər menecerimiz özü zəng edib dəqiq vaxtı deyəcək."),
      c("Yaxşı, gözləyirəm. Amma bu son dəfədir."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }, { turn: 8, mood: -1 }],
      signals: [
        { kind: "repeat_contact", turn: 4, quote: "üçüncü dəfədir zəng edirəm" },
        { kind: "complaint_intent", turn: 6, quote: "Instagram-da hamıya yazacam" },
      ],
      good: [
        { kind: "empathy", turn: 3, quote: "Narahatlığa görə üzr istəyirəm" },
        { kind: "next_step", turn: 7, quote: "Sabah saat 12-yə qədər menecerimiz özü zəng edib dəqiq vaxtı deyəcək" },
      ],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["yes", 3, "Narahatlığa görə üzr istəyirəm"],
        hold_warning: ["na"], next_step: ["yes", 7, "Sabah saat 12-yə qədər menecerimiz özü zəng edib dəqiq vaxtı deyəcək"],
        farewell: ["no"], own: ["no"],
      },
    },
    after: { confirm: ["complaint_intent"] },
  },
  {
    id: "film-ai-2", operator: "ai", customer: "Səbinə Quliyeva", phone: "+994551234202", at: [0, "14:50"],
    summary: "Ləğv edilmiş kreslonun pulu 10 gündür qayıtmayıb; müştəri menecerlə danışmaq istədi, birləşdirilmədi və narazı qaldı.",
    topics: ["pulun qaytarılması"],
    lines: [
      o(AI_HELLO),
      c("Salam. 10 gün əvvəl kreslo sifarişini ləğv etmişəm, pulum hələ də kartıma qayıtmayıb."),
      o("Başa düşdüm, ləğv edilmiş sifarişin pulu kartınıza qayıtmayıb. Sifariş nömrənizi deyə bilərsiniz?"),
      c("11906. Baxın, mən robotla danışmaq istəmirəm. Menecerlə danışmaq istəyirəm, məni birləşdirin."),
      o("Hazırda bütün menecerlər məşğuldur. Müraciətinizi qeydə aldım, iş saatı ərzində sizinlə əlaqə saxlayacaqlar."),
      c("Nə vaxt? Pul 10 gündür yoxdur, bu nə qaydadır?"),
      o("Dəqiq vaxtı menecer deyəcək. Başqa sualınız var?"),
      c("Yox. Sağ olun, çox narazı qaldım."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -1 }, { turn: 6, mood: -2 }, { turn: 8, mood: -2 }],
      signals: [{ kind: "supervisor_requested", turn: 4, quote: "Menecerlə danışmaq istəyirəm, məni birləşdirin" }],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "medium",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["yes", 3, "ləğv edilmiş sifarişin pulu kartınıza qayıtmayıb"],
        empathy: ["no"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"], own: ["no"],
      },
    },
  },
  {
    id: "film-ai-3", operator: "ai", customer: "Orxan Babayev", phone: "+994701234203", at: [0, "12:15"],
    summary: "Müştəri eyni mətbəx dəstini başqa mağazada 200 manat ucuz görüb, sifarişi ləğv edəcəyini dedi; qarşı təklif olmadı.",
    topics: ["qiymət", "ləğv"],
    lines: [
      o(AI_HELLO),
      c("Salam. Sizdən Roma mətbəx dəstini sifariş etmişəm, hələ gətirilməyib. Qiymətinə görə zəng edirəm."),
      o("Buyurun, sizi dinləyirəm. Sifariş nömrənizi deyə bilərsiniz?"),
      c("11972. Eyni dəsti başqa mağazada 200 manat ucuz gördüm. Endirim etməsəniz, sifarişi ləğv edirəm."),
      o("Bu dəst üçün hazırda endirim yoxdur, qiymət saytdakı kimidir. Ləğv etmək üçün mağazaya yaxınlaşa bilərsiniz."),
      c("Aydındır. Sabah gəlib ləğv edəcəm, pulumu qaytarın."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: -1 }, { turn: 6, mood: -1 }],
      signals: [{ kind: "leaving_intent", turn: 4, quote: "Endirim etməsəniz, sifarişi ləğv edirəm" }],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "high",
      checklist: { greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["na"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"], own: ["na"] },
    },
  },
  {
    id: "film-ai-4", operator: "ai", customer: "Rəşad Nəbiyev", phone: "+994501234204", at: [0, "16:20"],
    summary: "Yazı masasının ayağı sınıq gəlib; üzr istənildi, sabah 10:00–12:00 arası usta göndərildi, müştəri razı qaldı.",
    topics: ["zədəli mal", "usta"],
    lines: [
      o(AI_HELLO),
      c("Alo, salam. Dünən Oslo yazı masasını gətirdilər, qutunu açdım ki, bir ayağı sınıqdır. Bu nə biabırçılıqdır?"),
      o("Çox üzr istəyirəm, haqlısınız, belə olmamalı idi. Sifarişinizi yoxlayıram, bir dəqiqə gözləyin."),
      c("Yaxşı, gözləyirəm. Amma bilin ki, çox əsəbiyəm, uşaq bu masada dərs hazırlamalı idi."),
      o("Rəşad bəy, sabah saat 10-dan 12-yə qədər usta gəlib ayağı pulsuz dəyişəcək. Sifariş nömrəniz 12290-dır."),
      c("Doğrudan? Belə tez həll edəcəyinizi gözləmirdim. Çox sağ olun."),
      o("Dəyməz. Usta çıxmazdan əvvəl sizə SMS gələcək. Xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: -1 }, { turn: 6, mood: 2 }],
      signals: [],
      good: [
        { kind: "empathy", turn: 3, quote: "Çox üzr istəyirəm, haqlısınız" },
        { kind: "ownership", turn: 3, quote: "Sifarişinizi yoxlayıram" },
        { kind: "next_step", turn: 5, quote: "sabah saat 10-dan 12-yə qədər usta gəlib ayağı pulsuz dəyişəcək" },
      ],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["na"], empathy: ["yes", 3, "Çox üzr istəyirəm, haqlısınız"],
        hold_warning: ["yes", 3, "bir dəqiqə gözləyin"], next_step: ["yes", 5, "sabah saat 10-dan 12-yə qədər usta gəlib ayağı pulsuz dəyişəcək"],
        farewell: ["yes", 7, "Xoş günlər"], own: ["yes", 5, "Sifariş nömrəniz 12290-dır"],
      },
    },
    after: { example: true },
  },
  {
    id: "film-ai-5", operator: "ai", customer: "Leyla Kərimova", phone: "+994551234205", at: [0, "18:10"],
    summary: "Nərimanov filialının bazar günü iş saatları soruşuldu; ünvan SMS ilə göndərildi.",
    topics: ["iş saatları"],
    lines: [
      o(AI_HELLO),
      c("Salam. Nərimanovdakı mağazanız bazar günü işləyir? Ərimlə gəlib divanlara baxmaq istəyirik."),
      o("Bəli, Nərimanov filialı bazar günü də işləyir, saat 10:00-dan 19:00-a qədər."),
      c("Əla. Bəs orada künc divanlar sərgidə var, yoxsa ancaq kataloqdan baxmaq olar?"),
      o("Sərgidə 6 model künc divan var, oturub yoxlaya bilərsiniz. Ünvanı SMS ilə göndərim?"),
      c("Hə, göndərin, sağ olun."),
      o("Göndərdim. Bazar günü sizi gözləyirik, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [], good: [], outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: { greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["na"], empathy: ["na"], hold_warning: ["na"], next_step: ["na"], farewell: ["yes", 7, "xoş günlər"], own: ["na"] },
    },
  },
  {
    id: "film-ai-6", operator: "ai", customer: "", phone: "+994701234206", at: [0, "17:05"],
    summary: "Səhv nömrə.", topics: [],
    lines: [o(AI_HELLO), c("Alo? Alo, Fərid?"), c("Bağışlayın, səhv düşmüşəm.")],
    reading: null,
  },
  {
    id: "film-ai-7", operator: "ai", customer: "Tural Əliyev", phone: "+994501234207", at: [0, "14:05"],
    summary: "Şkafı yığan usta gəlməyib; müştəri əvvəl kobud danışdı, sonra sakitləşdi. Usta sabah 9:00-da gələcək.",
    topics: ["yığılma"],
    lines: [
      o(AI_HELLO),
      c("Şkafı yığmağa usta saat 10-da gəlməli idi, indi saat 2-dir! Siz hamınız yalançısınız, heç nə bacarmırsınız!"),
      o("Gözlədiyiniz üçün üzr istəyirəm, Tural bəy. Ustanın vaxtını yoxlayıram, bir dəqiqə gözləyin."),
      c("Yaxşı, baxın. Bəlkə nəsə qarışıb."),
      o("Sistemdə görünür ki, ustanın maşını yolda xarab olub, bu gün gələ bilməyəcək. Sabah saat 9:00-da gələcək, sizə SMS də göndərdik."),
      c("Heç olmasa xəbər verəydiniz də. Yaxşı, sabah gözləyirəm."),
      o("Haqlısınız, xəbər verməli idik. Sabah usta vaxtında olacaq. Xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: -1 }, { turn: 6, mood: 0 }],
      signals: [{ kind: "customer_abusive", turn: 2, quote: "Siz hamınız yalançısınız, heç nə bacarmırsınız" }],
      good: [{ kind: "empathy", turn: 3, quote: "Gözlədiyiniz üçün üzr istəyirəm" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["yes", 3, "Gözlədiyiniz üçün üzr istəyirəm"],
        hold_warning: ["yes", 3, "bir dəqiqə gözləyin"], next_step: ["yes", 5, "Sabah saat 9:00-da gələcək"],
        farewell: ["yes", 7, "Xoş günlər"], own: ["yes", 5, "Sabah saat 9:00-da gələcək"],
      },
    },
  },

  // Nigar Səfərova — sales. Careful, warm, a good example.
  {
    id: "film-nigar-1", operator: "nigar", customer: "Kamran Hüseynov", phone: "+994501234211", at: [0, "16:55"],
    lines: [
      o("Nümunə Mebel, salam, adım Nigardır. Sizə necə kömək edə bilərəm?"),
      c("Salam, Nigar xanım. Keçən həftə sizdən Verona yataq dəstini almışam, dünən gətirdilər. Yığmağa başladıq, bir yan taxtası yoxdur. Açığı, çox əsəbiləşdim."),
      o("Çox üzr istəyirəm, sizi başa düşürəm. Yəni yatağın yan taxtası qutuda ümumiyyətlə yox idi, düz başa düşdüm?"),
      c("Hə, düzdür. Bütün qutuları açdıq, yoxdur."),
      o("Bir dəqiqə gözləyin, sifarişinizi açıram, xətdə qalın."),
      o("Tapdım, Kamran bəy. Sifariş nömrəniz 12415-dir. Çatışmayan taxtanı sabah saat 15:00-a qədər gətirəcəyik, kuryer gəlməzdən yarım saat əvvəl zəng edəcək.", { gap: 9000 }),
      c("Çox yaxşı. Düzü, belə tez həll edəcəyinizi gözləmirdim. Allah razı olsun."),
      o("Dəyməz, Kamran bəy. Başqa sualınız olsa, zəng edin. Xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: -1 }, { turn: 7, mood: 2 }],
      signals: [],
      good: [
        { kind: "empathy", turn: 3, quote: "Çox üzr istəyirəm, sizi başa düşürəm" },
        { kind: "next_step", turn: 6, quote: "Çatışmayan taxtanı sabah saat 15:00-a qədər gətirəcəyik" },
      ],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, salam, adım Nigardır"],
        clarified: ["yes", 3, "Yəni yatağın yan taxtası qutuda ümumiyyətlə yox idi, düz başa düşdüm?"],
        empathy: ["yes", 3, "Çox üzr istəyirəm, sizi başa düşürəm"], hold_warning: ["yes", 5, "Bir dəqiqə gözləyin, sifarişinizi açıram, xətdə qalın"],
        next_step: ["yes", 6, "Çatışmayan taxtanı sabah saat 15:00-a qədər gətirəcəyik"], farewell: ["yes", 8, "Xoş günlər"],
        own: ["yes", 6, "Sifariş nömrəniz 12415-dir"],
      },
    },
    after: { reviewed: true, example: true },
  },
  {
    id: "film-nigar-2", operator: "nigar", customer: "Günel Rzayeva", phone: "+994551234212", at: [1, "15:10"],
    lines: [
      o("Nümunə Mebel, salam, Nigar danışır."),
      c("Salam. Qonaq otağı üçün künc divan axtarıram. Saytda baxdım, çaşıb qalmışam, çox model var."),
      o("Kömək edərəm. Otağınızın ölçüsü təxminən nə qədərdir, divan hansı divara qoyulacaq?"),
      c("Otaq 4 metrə 3 metrdir, divan pəncərənin qarşısına qoyulacaq. Uşaqlar var, parça ləkə tutmasın."),
      o("Onda 2 metr 60 santimlik Milano künc divanı uyğun olar, parçası su keçirmir, ləkə asan silinir. Boz və bej rəngi var. Kataloqu WhatsApp-a göndərim?"),
      c("Hə, göndərin, ərimlə baxaq."),
      o("İndi göndərirəm. Sabah saat 11-də sizə zəng edib hansını bəyəndiyinizi soruşaram, qiyməti də dəqiqləşdirərik."),
      c("Yaxşı, razıyam. Sağ olun."),
      o("Siz sağ olun, Günel xanım. Xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }, { turn: 8, mood: 1 }],
      signals: [],
      good: [{ kind: "next_step", turn: 7, quote: "Sabah saat 11-də sizə zəng edib hansını bəyəndiyinizi soruşaram" }],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, salam, Nigar danışır"], clarified: ["yes", 3, "Otağınızın ölçüsü təxminən nə qədərdir"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["yes", 7, "Sabah saat 11-də sizə zəng edib hansını bəyəndiyinizi soruşaram"],
        farewell: ["yes", 9, "Xoş günlər"], own: ["na"],
      },
    },
    after: { reviewed: true },
  },
  {
    id: "film-nigar-3", operator: "nigar", customer: "Fərid Abbasov", phone: "+994701234213", at: [1, "11:25"],
    lines: [
      o("Nümunə Mebel, Nigar danışır, buyurun."),
      c("Salam. Lido şkafının çatdırılması çərşənbəyə yazılıb, amma o gün evdə olmayacam. Cüməyə keçirmək olar?"),
      o("Yəni çərşənbəni cüməyə keçirək, düzdür? Yoxlayıram, bir neçə saniyə gözləyin."),
      o("Cümə günü saat 10:00-dan 13:00-a qədər boş vaxt var. Yazım?", { gap: 6000 }),
      c("Hə, yazın, çox yaxşı olar."),
      o("Yazdım. Sifariş nömrəniz 11830-dur, cümə 10:00-dan 13:00-a qədər. Başqa sualınız var?"),
      c("Yox, hamısı budur. Sağ olun."),
      o("Sağ olun, Fərid bəy, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 5, mood: 1 }, { turn: 7, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 6, quote: "cümə 10:00-dan 13:00-a qədər" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, Nigar danışır"], clarified: ["yes", 3, "Yəni çərşənbəni cüməyə keçirək, düzdür?"], empathy: ["na"],
        hold_warning: ["yes", 3, "bir neçə saniyə gözləyin"], next_step: ["yes", 6, "cümə 10:00-dan 13:00-a qədər"],
        farewell: ["yes", 8, "xoş günlər"], own: ["yes", 6, "Sifariş nömrəniz 11830-dur"],
      },
    },
    after: { reviewed: true },
  },
  {
    id: "film-nigar-4", operator: "nigar", customer: "Ülviyyə Məlikova", phone: "+994501234214", at: [2, "12:30"],
    lines: [
      o("Nümunə Mebel, salam, adım Nigardır."),
      c("Salam. Sizdən 6 stul almışam, biri cırıldayır. Artıq ikinci dəfə zəng edirəm, keçən dəfə dedilər geri zəng edəcəklər, heç kim etmədi."),
      o("Narahatlığa görə üzr istəyirəm, geri zəng etməli idik. Stulu dəyişmək istəyirsiniz, yoxsa pulunu qaytaraq?"),
      c("Dəyişmək istəyirəm, eyni rəngdə, qoz rəngi."),
      o("Yaxşı. Sabah kuryer saat 12:00-a qədər yenisini gətirib köhnəsini aparacaq. Bu dəfə özüm nəzarətdə saxlayıram."),
      c("Yaxşı, sağ olun, gözləyirəm."),
      o("Sağ olun, Ülviyyə xanım, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [{ kind: "repeat_contact", turn: 2, quote: "Artıq ikinci dəfə zəng edirəm" }],
      good: [
        { kind: "empathy", turn: 3, quote: "Narahatlığa görə üzr istəyirəm" },
        { kind: "next_step", turn: 5, quote: "Sabah kuryer saat 12:00-a qədər yenisini gətirib köhnəsini aparacaq" },
      ],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, salam, adım Nigardır"], clarified: ["yes", 3, "Stulu dəyişmək istəyirsiniz, yoxsa pulunu qaytaraq?"],
        empathy: ["yes", 3, "Narahatlığa görə üzr istəyirəm"], hold_warning: ["na"],
        next_step: ["yes", 5, "Sabah kuryer saat 12:00-a qədər yenisini gətirib köhnəsini aparacaq"], farewell: ["yes", 7, "xoş günlər"],
        own: ["yes", 5, "Sabah kuryer saat 12:00-a qədər"],
      },
    },
    after: { reviewed: true, confirm: ["repeat_contact"] },
  },
  {
    id: "film-nigar-5", operator: "nigar", customer: "Samir Vəliyev", phone: "+994551234215", at: [3, "12:00"],
    outbound: true,
    lines: [
      o("Salam, Samir bəy? Nümunə Mebeldən Nigar narahat edir."),
      c("Salam, bəli, eşidirəm, buyurun."),
      o("Sifariş etdiyiniz Roma mətbəx dəsti anbara çatıb. Çatdırılmanı nə vaxt edək?"),
      c("Şənbə olar? Həftə içi ikimiz də işdəyik, evdə heç kim olmur."),
      o("Şənbə saat 11:00-dan 14:00-a qədər gətirə bilərik. Sifariş nömrəniz 10950-dir, usta da həmin gün yığacaq."),
      c("Çox yaxşı, şənbə gözləyirəm."),
      o("Oldu, şənbə görüşərik. Xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 5, quote: "Şənbə saat 11:00-dan 14:00-a qədər gətirə bilərik" }],
      outcome: "resolved", hadRequest: false, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebeldən Nigar narahat edir"], clarified: ["na"], empathy: ["na"], hold_warning: ["na"],
        next_step: ["yes", 5, "Şənbə saat 11:00-dan 14:00-a qədər gətirə bilərik"], farewell: ["yes", 7, "Xoş günlər"],
        own: ["yes", 5, "Sifariş nömrəniz 10950-dir"],
      },
    },
  },
  {
    id: "film-nigar-6", operator: "nigar", customer: "Nərmin Qasımova", phone: "+994701234216", at: [4, "13:15"],
    lines: [
      o("Nümunə Mebel, Nigar danışır."),
      c("Salam. Divan üçün əlavə yastıq satırsınız? Uşaqlar köhnəsini cırıblar."),
      o("Bəli, satırıq. Divanınızın modeli hansıdır, yadınızdadır?"),
      c("Milano, boz rəngdə. İki il əvvəl almışıq."),
      o("Milano üçün boz yastıq var, biri 35 manatdır. Sifariş edək?"),
      c("Hələ fikirləşim, ərimlə danışım, sonra özüm zəng edərəm."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 0 }],
      signals: [], good: [], outcome: "resolved", hadRequest: true, confidence: "medium",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, Nigar danışır"], clarified: ["yes", 3, "Divanınızın modeli hansıdır"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["na"], farewell: ["no"], own: ["na"],
      },
    },
    after: {
      reviewed: true,
      dispute: { key: "farewell", note: "Müştəri sonra özü zəng edəcəyini deyib dərhal telefonu qapadı, sağollaşmağa imkan olmadı.", decide: "accept" },
    },
  },

  // Rauf Qasımov — support. Knows the products, but speaks over customers and goes quiet without saying so.
  {
    id: "film-rauf-1", operator: "rauf", customer: "Elnur Cəfərov", phone: "+994501234221", at: [0, "18:35"],
    lines: [
      o("Nümunə Mebel, Rauf, eşidirəm."),
      c("Salam. Sifarişim üç gündür gəlmir, nə vaxt gətirəcəksiz? Divan sifariş etmişəm, nömrəsi 12377."),
      o("Bir dəqiqə, yoxlayıram."),
      c("Bilirsiz, mən artıq ikinci dəfədir zəng edirəm, keçən dəfə də dedilər ki, yoldadır, heç nə dəyişmədi."),
      o("Bəli, bəli, sifariş yoldadır, mən deyirəm də.", { over: 2600 }),
      c("Yolda olduğunu keçən dəfə də demişdiniz, mən bunu eşitməkdən yoruldum artıq, başa düşürsünüz?"),
      o("Qulaq asın, kuryer bu gün çıxıb.", { over: 2400 }),
      c("Mənə dəqiq vaxt lazımdır, işdən icazə almalıyam, bütün günü evdə otura bilmərəm axı."),
      o("Dəqiq vaxtı kuryer özü deyəcək.", { over: 2500 }),
      c("Onda kuryerin nömrəsini verin, özüm zəng edim, belə olmaz axı, hər dəfə eyni söhbət."),
      o("Nömrəni verə bilmərəm, indi özüm soruşaram.", { over: 2300 }),
      c("Alo? Alo, məni eşidirsiniz?", { gap: 26000 }),
      o("Bəli, buradayam. Kuryerlə danışdım, sabah saat 14:00-a qədər çatdıracaq."),
      c("Yaxşı, gözləyəcəm. Amma sabah da gəlməsə, pulumu geri istəyəcəm."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }, { turn: 8, mood: -1 }, { turn: 10, mood: -2 }, { turn: 12, mood: -1 }, { turn: 14, mood: -1 }],
      signals: [{ kind: "repeat_contact", turn: 4, quote: "mən artıq ikinci dəfədir zəng edirəm" }],
      good: [{ kind: "next_step", turn: 13, quote: "sabah saat 14:00-a qədər çatdıracaq" }],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, Rauf, eşidirəm"], clarified: ["no"], empathy: ["no"], hold_warning: ["no"],
        next_step: ["yes", 13, "sabah saat 14:00-a qədər çatdıracaq"], farewell: ["no"], own: ["yes", 13, "sabah saat 14:00-a qədər çatdıracaq"],
      },
    },
    after: { dispute: { key: "hold_warning", note: "Əvvəlcə bir dəqiqə gözləməsini demişdim, sonra kuryerə zəng etdim." } },
  },
  {
    id: "film-rauf-2", operator: "rauf", customer: "Aytən Səmədova", phone: "+994551234222", at: [1, "17:20"],
    lines: [
      o("Nümunə Mebel, salam."),
      c("Salam. Bella komodunu almışam, yuxarı çekməcə açılmır, nə qədər çəkirəm, tərpənmir."),
      o("Narahat olmayın, bu tez-tez olur. Çekməcənin altında balaca plastik kilid var, onu yoxlamısınız? Daşınanda bağlayırıq ki, yolda açılmasın."),
      c("Yox, yoxlamamışam. Dayanın, baxım... hə, var, tapdım."),
      o("Onu yuxarı qaldırın, çekməcə açılacaq."),
      c("Hə, açıldı! Vallah, ağlıma da gəlməzdi. Sağ olun."),
      o("Buyurun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 6, mood: 2 }],
      signals: [], good: [{ kind: "ownership", turn: 3, quote: "Çekməcənin altında balaca plastik kilid var, onu yoxlamısınız?" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, salam"], clarified: ["yes", 3, "Çekməcənin altında balaca plastik kilid var, onu yoxlamısınız?"],
        empathy: ["yes", 3, "Narahat olmayın, bu tez-tez olur"], hold_warning: ["na"], next_step: ["na"], farewell: ["yes", 7, "xoş günlər"], own: ["na"],
      },
    },
  },
  {
    id: "film-rauf-3", operator: "rauf", customer: "Vüqar Məmmədli", phone: "+994701234223", at: [2, "16:45"],
    lines: [
      o("Nümunə Mebel, Rauf."),
      c("Salam. Sizdən 5 ay əvvəl Verona yataq dəsti almışam, çarpayının bir ayağı əyilib. Zəmanət var axı?"),
      o("Zəmanəti istehsalçı verir, onlara yazın."),
      c("Necə yəni istehsalçıya? Mən pulu sizə vermişəm, sizdən almışam."),
      o("Bu bizim məsələmiz deyil, zəmanət istehsalçınındır. Nömrəsini sizə SMS-lə ata bilərəm."),
      c("Lazım deyil. Onda bir daha sizdən heç nə almayacam, dostlarıma da deyəcəm."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }],
      signals: [
        { kind: "passes_responsibility", turn: 5, quote: "Bu bizim məsələmiz deyil, zəmanət istehsalçınındır" },
        { kind: "leaving_intent", turn: 6, quote: "bir daha sizdən heç nə almayacam" },
      ],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, Rauf"], clarified: ["no"], empathy: ["no"], hold_warning: ["na"],
        next_step: ["no"], farewell: ["no"], own: ["na"],
      },
    },
    after: { confirm: ["passes_responsibility"] },
  },
  {
    id: "film-rauf-4", operator: "rauf", customer: "Lalə Hacıyeva", phone: "+994501234224", at: [3, "15:05"],
    lines: [
      o("Nümunə Mebel, Rauf danışır."),
      c("Salam. Oslo masasını özüm yığmaq istəyirəm, təlimat itib, haradan tapım?"),
      o("Masanın rəngi hansıdır? Ağ və qoz rəngin təlimatı fərqlidir."),
      c("Ağdır."),
      o("Oslo ağ masanın təlimatını indi WhatsApp-a göndərirəm, şəkilli addımlarla."),
      c("Çox sağ olun, artıq gəldi."),
      o("Buyurun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 5, quote: "təlimatını indi WhatsApp-a göndərirəm" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, Rauf danışır"], clarified: ["yes", 3, "Masanın rəngi hansıdır?"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["yes", 5, "təlimatını indi WhatsApp-a göndərirəm"],
        farewell: ["yes", 7, "xoş günlər"], own: ["na"],
      },
    },
  },
  {
    id: "film-rauf-5", operator: "rauf", customer: "Ramil Əsgərov", phone: "+994551234225", at: [4, "17:30"],
    lines: [
      o("Nümunə Mebel, salam."),
      c("Salam. Milano divanının parçasını dəyişmək olar? Uşaqlar ləkələyib, heç cür təmizlənmir."),
      o("Olar, amma parça sifarişlə gəlir, iki həftə çəkir.", { over: 2200 }),
      c("İki həftə çoxdur, qonaq gələcək, bir az tez olmaz?"),
      o("Yox, olmaz.", { over: 1500 }),
      c("Yaxşı, fikirləşərəm."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -1 }, { turn: 6, mood: -1 }],
      signals: [], good: [], outcome: "unresolved", hadRequest: true, confidence: "medium",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, salam"], clarified: ["no"], empathy: ["na"], hold_warning: ["na"],
        next_step: ["no"], farewell: ["no"], own: ["na"],
      },
    },
  },

  // Aysel Kərimova — sales, new: three calls so far.
  {
    id: "film-aysel-1", operator: "aysel", customer: "Toğrul Novruzov", phone: "+994501234231", at: [0, "15:30"],
    lines: [
      o("Nümunə Mebel, salam, Aysel danışır."),
      c("Salam. Ofisə 12 stul lazımdır, topdan alsaq, endirim edirsiz?"),
      o("Bəli, 10 stuldan çox olanda 10 faiz endirim var. Hansı stul istəyirsiniz, oturacağı yumşaq olsun, yoxsa sərt?"),
      c("Qara rəngdə, yumşaq olsun, gün boyu oturacaqlar."),
      o("Onda Torino modeli uyğundur, biri 95 manatdır. Kommersiya təklifini bu gün saat 17:00-a qədər e-poçtunuza göndərərəm."),
      c("Əla, gözləyirəm. Poçtu SMS-lə yazaram."),
      o("Oldu, sağ olun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 5, quote: "Kommersiya təklifini bu gün saat 17:00-a qədər e-poçtunuza göndərərəm" }],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebel, salam, Aysel danışır"], clarified: ["yes", 3, "Hansı stul istəyirsiniz"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["yes", 5, "Kommersiya təklifini bu gün saat 17:00-a qədər e-poçtunuza göndərərəm"],
        farewell: ["yes", 7, "xoş günlər"], own: ["na"],
      },
    },
  },
  {
    id: "film-aysel-2", operator: "aysel", customer: "Məryəm Əliyeva", phone: "+994551234232", at: [2, "10:50"],
    lines: [
      o("Alo, eşidirəm."),
      c("Salam. Sifariş etdiyim güzgü çatlamış gəlib, kuryer gedəndən sonra gördüm."),
      o("Hə, belə şeylər olur, daşınanda."),
      c("Necə yəni olur? Mən pulunu tam ödəmişəm, çatlamış güzgünü neynirəm?"),
      o("Başa düşürəm. Şəkil çəkib WhatsApp-a göndərin, baxarıq."),
      c("Nə vaxt cavab verəcəksiniz?"),
      o("Menecer baxandan sonra, bu gün-sabah."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -1 }],
      signals: [{ kind: "rude_language", turn: 3, quote: "Hə, belə şeylər olur, daşınanda" }],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "medium",
      checklist: {
        greeting: ["no"], clarified: ["no"], empathy: ["yes", 5, "Başa düşürəm"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"], own: ["no"],
      },
    },
    after: { dismiss: ["rude_language"] },
  },
  {
    id: "film-aysel-3", operator: "aysel", customer: "Könül Rəsulova", phone: "+994701234233", at: [0, "11:40"],
    lines: [
      o("Bəli, eşidirəm."),
      c("Salam. Boz kreslo sifariş etmişdim, bu gün gətiriblər, qəhvəyidir. Dəyişmək istəyirəm."),
      o("Siz özünüz səhv seçmisiniz, saytda qəhvəyi yazılıb."),
      c("Mən boz seçmişəm, çek də əlimdədir. Siz mənimlə belə danışa bilməzsiniz, rəhbərinizi çağırın."),
      o("Rəhbər indi yoxdur, sonra zəng edin."),
      c("Yaxşı. Onda sabah özüm mağazaya gələcəm, çox narazı qaldım."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }],
      signals: [
        { kind: "rude_language", turn: 3, quote: "Siz özünüz səhv seçmisiniz" },
        { kind: "supervisor_requested", turn: 4, quote: "rəhbərinizi çağırın" },
      ],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "high",
      checklist: { greeting: ["no"], clarified: ["no"], empathy: ["no"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"], own: ["na"] },
    },
    after: { confirm: ["rude_language"] },
  },
]

// Older calls, analysed last week and reviewed then: what «насколько сигналам можно верить» is counted from. Each
// is its own customer and story; the third is a false alarm the supervisor turned down.
interface Older {
  at: When
  customer: string
  problem: string
  threat: string
  threatQuote: string
  answer: string
  answerQuote: string
  closing: string
  summary: string
  topic: string
  empathy?: string
  own?: string
  calm?: boolean
}

const OLDER_STORIES: Older[] = [
  {
    at: [9, "11:20"], customer: "Zaur İsmayılov",
    problem: "Salam. Lido şkafını həftədir gözləyirəm, hər gün deyirsiz sabah gələcək.",
    threat: "Sabaha qədər gəlməsə, istehlakçı hüquqları cəmiyyətinə şikayət yazacam.", threatQuote: "istehlakçı hüquqları cəmiyyətinə şikayət yazacam",
    answer: "Başa düşürəm. Sabah səhər menecer sizə zəng edib vaxtı deyəcək.", answerQuote: "Sabah səhər menecer sizə zəng edib vaxtı deyəcək",
    closing: "Yaxşı, gözləyirəm.", empathy: "Başa düşürəm",
    summary: "Şkaf bir həftədir gətirilməyib, müştəri şikayət yazacağını dedi.", topic: "çatdırılma",
  },
  {
    at: [9, "16:40"], customer: "Aynurə Babayeva",
    problem: "Salam. Yeni divandan elə kəskin iy gəlir ki, otaqda oturmaq olmur.",
    threat: "Əgər dəyişməsəniz, Facebook-da rəy yazacam, hamı oxusun.", threatQuote: "Facebook-da rəy yazacam",
    answer: "Narahatlığa görə üzr istəyirəm. Sabah usta gəlib baxacaq, lazım olsa divan dəyişdiriləcək.", answerQuote: "Sabah usta gəlib baxacaq",
    closing: "Baxaq, görək.", empathy: "Narahatlığa görə üzr istəyirəm",
    summary: "Yeni divandan kəskin iy gəlir, müştəri Facebook-da rəy yazacağını dedi.", topic: "keyfiyyət",
  },
  {
    at: [10, "12:10"], customer: "Kənan Həsənli", calm: true,
    problem: "Salam. Ofis üçün 8 stul sifariş etmişdik, nə vaxt gələcək?",
    threat: "Şikayət etmək istəmirəm, sadəcə bilmək istəyirəm ki, işçilərə nə deyim.", threatQuote: "Şikayət etmək istəmirəm",
    answer: "Stullar cümə günü saat 11:00-a qədər çatdırılacaq.", answerQuote: "Stullar cümə günü saat 11:00-a qədər çatdırılacaq",
    closing: "Əla, sağ olun.", own: "cümə günü saat 11:00-a qədər",
    summary: "Ofis stullarının çatdırılma vaxtı soruşuldu; cümə günü gətiriləcək.", topic: "çatdırılma",
  },
  {
    at: [10, "17:05"], customer: "Gülnar Əhmədova",
    problem: "Salam. Çarpayı gətiriblər, amma 160-lıq sifariş etmişdim, 140-lıq gəlib.",
    threat: "Bu gün dəyişməsəniz, mağazaya gəlib şikayət kitabına yazacam.", threatQuote: "mağazaya gəlib şikayət kitabına yazacam",
    answer: "Üzr istəyirik. Sabah saat 13:00-a qədər düzgün ölçüdə çarpayı gətiriləcək.", answerQuote: "Sabah saat 13:00-a qədər düzgün ölçüdə çarpayı gətiriləcək",
    closing: "Yaxşı, sabah gözləyirəm.", empathy: "Üzr istəyirik", own: "Sabah saat 13:00-a qədər",
    summary: "Səhv ölçüdə çarpayı gəlib, müştəri şikayət kitabına yazacağını dedi.", topic: "səhv ölçü",
  },
  {
    at: [11, "10:45"], customer: "Ceyhun Rəhimov",
    problem: "Salam. Dünən mətbəx dəstini quraşdıran usta divarı deşib zədələyib.",
    threat: "Zərəri ödəməsəniz, məsələni məhkəməyə verəcəm, onu da bilin.", threatQuote: "məsələni məhkəməyə verəcəm",
    answer: "Başa düşürəm. Bu gün saat 17:00-a qədər menecer sizə zəng edib zərəri danışacaq.", answerQuote: "Bu gün saat 17:00-a qədər menecer sizə zəng edib",
    closing: "Gözləyirəm.", empathy: "Başa düşürəm",
    summary: "Quraşdırma zamanı divar zədələnib, müştəri məhkəməyə verəcəyini dedi.", topic: "quraşdırma",
  },
  {
    at: [11, "15:30"], customer: "Nərgiz Quliyeva",
    problem: "Salam. Stolu qaytarmışam, iki həftədir pulumu geri almamışam.",
    threat: "Bu həftə pul gəlməsə, İstehlak Bazarına Nəzarət Agentliyinə yazacam.", threatQuote: "İstehlak Bazarına Nəzarət Agentliyinə yazacam",
    answer: "Başa düşürəm. Sabah mühasibat sizinlə əlaqə saxlayıb pulun vaxtını deyəcək.", answerQuote: "Sabah mühasibat sizinlə əlaqə saxlayıb",
    closing: "Yaxşı.", empathy: "Başa düşürəm",
    summary: "Qaytarılan stolun pulu iki həftədir verilməyib, müştəri agentliyə yazacağını dedi.", topic: "pulun qaytarılması",
  },
  {
    at: [12, "13:00"], customer: "Elvin Sadıqov",
    problem: "Salam. Mətbəx şkaflarının qulpları qutuda yoxdur, bir həftədir qapıları aça bilmirik.",
    threat: "Bu gün-sabah həll etməsəniz, Instagram-da video çəkib paylaşacam.", threatQuote: "Instagram-da video çəkib paylaşacam",
    answer: "Narahatlığa görə üzr istəyirəm. Qulplar sabah saat 15:00-a qədər kuryerlə gətiriləcək.", answerQuote: "Qulplar sabah saat 15:00-a qədər kuryerlə gətiriləcək",
    closing: "Yaxşı, gözləyirəm.", empathy: "Narahatlığa görə üzr istəyirəm", own: "sabah saat 15:00-a qədər",
    summary: "Mətbəx şkaflarının qulpları çatışmır, müştəri Instagram-da paylaşacağını dedi.", topic: "çatışmayan hissə",
  },
]

const OLDER: Script[] = OLDER_STORIES.map((story, index): Script => ({
  id: `film-old-${index + 1}`, operator: "ai", customer: story.customer, phone: `+99450123430${index}`, at: story.at,
  summary: story.summary, topics: [story.topic],
  lines: [o(AI_HELLO), c(story.problem), o("Sifarişinizi yoxlayıram, bir dəqiqə gözləyin."), c(story.threat), o(story.answer), c(story.closing)],
  reading: {
    moods: story.calm
      ? [{ turn: 2, mood: 0 }, { turn: 4, mood: 0 }, { turn: 6, mood: 1 }]
      : [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -1 }],
    signals: [{ kind: "complaint_intent", turn: 4, quote: story.threatQuote }],
    good: [{ kind: "next_step", turn: 5, quote: story.answerQuote }],
    outcome: story.calm ? "resolved" : "next_step", hadRequest: true, confidence: "high",
    checklist: {
      greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"],
      empathy: story.empathy ? ["yes", 5, story.empathy] : ["na"],
      hold_warning: ["yes", 3, "bir dəqiqə gözləyin"], next_step: ["yes", 5, story.answerQuote], farewell: ["no"],
      own: story.own ? ["yes", 5, story.own] : ["no"],
    },
  },
  after: story.calm ? { dismiss: ["complaint_intent"] } : { confirm: ["complaint_intent"] },
}))

// ── Building ──────────────────────────────────────────────────────────────────────────────────────────────────
const WORD_MS = 380
const MIN_LINE_MS = 1300
const GAP_MS = 800

function timedTurns(lines: readonly Line[]): TimedTurn[] {
  const turns: TimedTurn[] = []
  let at = 600
  for (const line of lines) {
    const words = line.text.split(/\s+/u).filter(Boolean).length
    const length = Math.max(MIN_LINE_MS, words * WORD_MS)
    const previous = turns[turns.length - 1]
    const from = line.over && previous ? Math.max(previous.from + 700, previous.to - line.over) : at + (line.gap ?? GAP_MS)
    const turn: TimedTurn = { speaker: line.who === "c" ? "customer" : "operator", from, to: from + length, text: line.text }
    turns.push(turn)
    at = Math.max(at, turn.to)
  }
  return turns
}

function transcriptOf(script: Script): string {
  const operator = script.operator === "ai" ? "AI operator" : "Operator"
  return script.lines.map((line) => `${line.who === "c" ? "Müştəri" : operator}: ${line.text}`).join("\n")
}

function guardDatabase() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is required")
  const host = new URL(url).hostname
  if (!LOCAL.has(host) && process.env.FILM_SEED_ALLOW_REMOTE !== host) {
    throw new Error(`Refusing to write the film's example company to ${host}: set FILM_SEED_ALLOW_REMOTE=${host} if this is a stand`)
  }
  if (!process.env.FILM_SEED_PASSWORD || process.env.FILM_SEED_PASSWORD.length < 10) {
    throw new Error("FILM_SEED_PASSWORD (10 characters or more) is required: the recorder logs in with it")
  }
}

async function makeCompany() {
  // Not every table goes with its organization by itself: the earlier run's rows are removed first.
  for (const model of ["callQualityAnswer", "callQualitySignal", "callQuality", "callTrackRecording", "notification", "callLog", "contact", "channelConfig"]) {
    await (prisma as unknown as Record<string, { deleteMany: (args: unknown) => Promise<unknown> }>)[model].deleteMany({ where: { organizationId: FILM_ORG } })
  }
  await prisma.organization.deleteMany({ where: { id: FILM_ORG } })
  await prisma.organization.create({
    data: {
      id: FILM_ORG, name: "Nümunə Mebel", slug: FILM_SLUG, plan: "enterprise", addons: ["voip"],
      modules: { voip: true, crm: true, sales: true, settings: true }, features: ["voip", "crm", "sales", "settings"],
      settings: { language: "az", timezone: "Asia/Baku" },
    },
  })
  const passwordHash = await bcrypt.hash(process.env.FILM_SEED_PASSWORD!, 10)
  for (const person of Object.values(PEOPLE)) {
    await prisma.user.create({
      data: { id: person.id, organizationId: FILM_ORG, name: person.name, email: person.email, role: person.role, preferredLanguage: "az",
        passwordHash: person.email === FILM_LOGIN ? passwordHash : await bcrypt.hash(`${person.id}-${process.env.FILM_SEED_PASSWORD}`, 4) },
    })
  }
  await prisma.channelConfig.create({
    data: {
      id: "film-voip", organizationId: FILM_ORG, channelType: "voip", configName: "Asterisk VoIP", isActive: true,
      settings: { provider: "asterisk", context: "fanum-inbound", voiceAgentEnabled: true, inboundAnswerMode: "ai", operatorCallAnalysis: true },
    },
  })
}

async function makeCall(script: Script) {
  const contact = script.customer
    ? await prisma.contact.create({ data: { organizationId: FILM_ORG, fullName: script.customer, phone: script.phone }, select: { id: true } })
    : null
  const human = script.operator !== "ai"
  const timed = human ? timedTurns(script.lines) : null
  const seconds = timed ? Math.ceil((timed[timed.length - 1].to + 1500) / 1000) : Math.max(20, script.lines.length * 22)
  const startedAt = whenOf(script.at)
  const endedAt = new Date(startedAt.getTime() + seconds * 1000)
  const shopLine = "+994125550001"
  await prisma.callLog.create({
    data: {
      id: script.id, organizationId: FILM_ORG, provider: "asterisk", providerCallId: `film-${script.id}`,
      direction: script.outbound ? "outbound" : "inbound",
      fromNumber: script.outbound ? shopLine : script.phone, toNumber: script.outbound ? script.phone : shopLine,
      status: "completed", duration: seconds, callMode: human ? "human" : "ai", channelConfigId: "film-voip",
      userId: human ? PEOPLE[script.operator as Operator].id : null, contactId: contact?.id ?? null,
      transcription: transcriptOf(script), createdAt: startedAt, endedAt,
      ...(!human && script.summary ? {
        insights: { version: 1, sentiment: "neutral", sentimentScore: 0, summary: script.summary, topics: script.topics ?? [], actionItems: [], competitorMentions: [], coachingHints: [] },
        insightsAt: new Date(endedAt.getTime() + 30_000),
      } : {}),
    },
  })
  if (timed) {
    const spans = (speaker: TimedTurn["speaker"]) => timed.filter((turn) => turn.speaker === speaker).map(({ from, to }) => ({ from, to }))
    await prisma.callTrackRecording.create({
      data: {
        organizationId: FILM_ORG, callLogId: script.id, state: "transcribed", parts: 1, seconds,
        lastPartAt: endedAt, closedAt: endedAt, transcribedAt: new Date(endedAt.getTime() + 60_000), tracksDeletedAt: new Date(endedAt.getTime() + 60_000),
        turns: storedTimings(timed) as never, timed: measureTimeline(spans("customer"), spans("operator"), seconds * 1000) as never,
      },
    })
  }
}

/** The stand-in for the model: what is written above for the call whose words these are. */
function readerFor(scripts: readonly Script[]) {
  const byText = new Map(scripts.map((script) => [script.lines.map((line) => line.text).join("\n"), script]))
  return async (_organizationId: string, turns: readonly CallTurn[], questions: readonly ChecklistQuestion[] = []) => {
    const script = byText.get(turns.map((turn) => turn.text).join("\n"))
    if (!script?.reading) throw new Error("the film's stand-in reader has nothing written for this call")
    const checklist: RawChecklistAnswer[] = askedQuestions(questions).flatMap(({ n, question }) => {
      const key: Key = question.readyKey ? (question.readyKey as Key) : question.text === OWN_QUESTION ? "own" : ("" as Key)
      const written = script.reading!.checklist[key]
      if (!written) return []
      return [{ q: n, answer: written[0], turn: written[0] === "yes" ? written[1] : 0, quote: written[0] === "yes" ? written[2] : "" }]
    })
    return { reading: { ...script.reading!, checklist }, model: "film-example" }
  }
}

async function analyse(scripts: readonly Script[], at: Date) {
  const reader = readerFor(scripts)
  for (let pass = 0; pass < 20; pass += 1) {
    const run = await runCallQuality(at, reader)
    if (run.failed > 0 || run.unavailable > 0) throw new Error(`the analysis refused a call: ${JSON.stringify(run)}`)
    if (run.analysed + run.notEnough === 0) return
  }
}

async function review(scripts: readonly Script[], at: Date) {
  const head = { organizationId: FILM_ORG, userId: PEOPLE.head.id, role: PEOPLE.head.role }
  for (const script of scripts) {
    const after = script.after
    if (!after) continue
    await runWithTenant(FILM_ORG, async () => {
      const signals: Array<{ id: string; kind: string }> = await prisma.callQualitySignal.findMany({ where: { callLogId: script.id }, select: { id: true, kind: true } })
      for (const signal of signals) {
        if (after.confirm?.includes(signal.kind)) await reviewSignal({ ...head, signalId: signal.id, status: "confirmed", now: at })
        if (after.dismiss?.includes(signal.kind)) await reviewSignal({ ...head, signalId: signal.id, status: "dismissed", now: at })
      }
      const answer = async (key: Key) => {
        const rows: Array<{ id: string; readyKey: string | null; text: string }> = await prisma.callQualityAnswer.findMany({ where: { callLogId: script.id }, select: { id: true, readyKey: true, text: true } })
        const row = rows.find((candidate) => (key === "own" ? candidate.text === OWN_QUESTION : candidate.readyKey === key))
        if (!row) throw new Error(`${script.id} has no answer to ${key}`)
        return row.id
      }
      if (after.changed) await expectOk(changeAnswer({ ...head, answerId: await answer(after.changed.key), answer: after.changed.to, now: at }), `${script.id} change`)
      if (after.dispute) {
        const operator = PEOPLE[script.operator as Operator]
        const answerId = await answer(after.dispute.key)
        await expectOk(disputeAnswer({ organizationId: FILM_ORG, userId: operator.id, role: operator.role, answerId, note: after.dispute.note, now: at }), `${script.id} dispute`)
        if (after.dispute.decide) {
          await expectOk(decideDispute({ ...head, answerId, accept: after.dispute.decide === "accept", answer: "na", reply: null, now: new Date(at.getTime() + 60_000) }), `${script.id} decision`)
        }
      }
      if (after.reviewed) await expectOk(reviewChecklist({ ...head, callId: script.id, reviewed: true, now: at }), `${script.id} reviewed`)
      if (after.example) await expectOk(keepExample({ ...head, callId: script.id, example: true, now: at }), `${script.id} example`)
    })
  }
}

/**
 * Every quote written for a call is checked against the call's own words before anything is written: the analysis
 * drops a quote it cannot find in the turn it names, and the film would show less than this file says.
 */
function checkScripts(scripts: readonly Script[]) {
  const problems: string[] = []
  for (const script of scripts) {
    const reading = script.reading
    if (!reading) continue
    const customerWords = script.lines.filter((line) => line.who === "c").reduce((sum, line) => sum + line.text.split(/\s+/u).filter(Boolean).length, 0)
    if (customerWords < 8) problems.push(`${script.id}: the customer says ${customerWords} words, too few to be read`)
    const quoted = (what: string, turn: number, quote: string, who: "c" | "o" | null) => {
      const line = script.lines[turn - 1]
      if (!line) problems.push(`${script.id} ${what}: there is no turn ${turn}`)
      else if (who && line.who !== who) problems.push(`${script.id} ${what}: turn ${turn} is not the ${who === "c" ? "customer's" : "operator's"}`)
      else if (!line.text.includes(quote)) problems.push(`${script.id} ${what}: «${quote}» is not in turn ${turn}`)
    }
    for (const signal of reading.signals) {
      const speaker = SIGNAL_KINDS[signal.kind as keyof typeof SIGNAL_KINDS]?.speaker
      quoted(signal.kind, signal.turn, signal.quote, speaker === "customer" ? "c" : speaker === "operator" ? "o" : null)
    }
    for (const good of reading.good) quoted(good.kind, good.turn, good.quote, "o")
    for (const [key, answer] of Object.entries(reading.checklist)) {
      if (answer?.[0] === "yes") quoted(key, answer[1], answer[2], "o")
    }
    for (const mood of reading.moods) {
      if (script.lines[mood.turn - 1]?.who !== "c") problems.push(`${script.id} mood: turn ${mood.turn} is not the customer's`)
    }
  }
  if (problems.length > 0) throw new Error(`the film's calls do not hold together:\n${problems.join("\n")}`)
}

async function expectOk(outcome: Promise<unknown>, what: string) {
  const value = await outcome
  if (value !== "ok" && !(value && typeof value === "object" && (value as { ok?: unknown }).ok === true)) {
    throw new Error(`${what}: ${JSON.stringify(value)}`)
  }
}

async function main() {
  checkScripts([...OLDER, ...CALLS])
  guardDatabase()
  await runWithRlsBypass(async () => {
    await makeCompany()
    const head = { organizationId: FILM_ORG, userId: PEOPLE.head.id, role: PEOPLE.head.role }
    const saved = await runWithTenant(FILM_ORG, () => saveChecklist({
      ...head,
      questions: [
        { readyKey: "greeting" }, { readyKey: "clarified" }, { readyKey: "no_interrupting" }, { readyKey: "empathy" },
        { readyKey: "hold_warning" }, { readyKey: "next_step" }, { readyKey: "farewell" }, { text: OWN_QUESTION },
      ],
    }))
    if (!saved.ok) throw new Error(`the checklist was not saved: ${JSON.stringify(saved)}`)

    // Last week first, as it happened: those calls were analysed and reviewed before this week's came in.
    const lastWeek = ago(60 * 24 * 8)
    for (const script of OLDER) await makeCall(script)
    await analyse(OLDER, lastWeek)
    await review(OLDER, lastWeek)

    for (const script of CALLS) await makeCall(script)
    await analyse(CALLS, now)
    await review(CALLS, ago(5))

    const counts = await prisma.callQuality.groupBy({ by: ["status"], where: { organizationId: FILM_ORG }, _count: true })
    console.log(JSON.stringify({ organization: FILM_SLUG, login: FILM_LOGIN, calls: CALLS.length + OLDER.length, quality: counts }))
  })
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  // The bell rows of the operators' disagreements start the app's notification sending, which keeps its own
  // handles open: everything is written by now, so the script ends here instead of waiting on them.
  .finally(async () => {
    await prisma.$disconnect()
    process.exit(process.exitCode ?? 0)
  })
