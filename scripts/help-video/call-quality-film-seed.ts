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
import type { CallTurn, RawCallReading } from "../../src/lib/call-quality/types"
import { measureTimeline, storedTimings, type TimedTurn } from "../../src/lib/calls/call-timeline"

export const FILM_ORG = "org-film-numune-mebel"
export const FILM_SLUG = "numune-mebel"
export const FILM_LOGIN = "rehber@numune-mebel.example"

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])
const now = new Date()
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)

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
  minutesAgo: number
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
const CALLS: Script[] = [
  // The AI operator answers the shop's line.
  {
    id: "film-ai-1", operator: "ai", customer: "Elçin Məmmədov", phone: "+994501234201", minutesAgo: 35,
    summary: "Divanın çatdırılması üçüncü dəfə gecikib; müştəri Instagram-da şikayət yazacağını dedi. Sabah menecer zəng edəcək.",
    topics: ["çatdırılma", "gecikmə"],
    lines: [
      o("Salam, Nümunə Mebel, sizə necə kömək edə bilərəm?"),
      c("Salam. Divanım yenə gətirilmədi, bütün günü evdə gözlədim."),
      o("Sistemdə çatdırılma tarixi görünmür, bir az gözləyin."),
      c("Üçüncü dəfədir zəng edirəm, hər dəfə eyni cavabı alıram!"),
      o("Bu bizim işimiz deyil, kuryer xidmətinə zəng edin."),
      c("Belə olmaz. Sabaha qədər gətirməsəniz, Instagram-da hamıya yazacam."),
      o("Üzr istəyirəm. Sabah saat on ikiyə qədər menecerimiz sizə zəng edəcək."),
      c("Sağ olun, amma çox pis xidmətdir."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }, { turn: 8, mood: -2 }],
      signals: [
        { kind: "repeat_contact", turn: 4, quote: "Üçüncü dəfədir zəng edirəm" },
        { kind: "complaint_intent", turn: 6, quote: "Instagram-da hamıya yazacam" },
        { kind: "passes_responsibility", turn: 5, quote: "Bu bizim işimiz deyil, kuryer xidmətinə zəng edin" },
      ],
      good: [{ kind: "next_step", turn: 7, quote: "Sabah saat on ikiyə qədər menecerimiz sizə zəng edəcək" }],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["yes", 7, "Üzr istəyirəm"],
        hold_warning: ["yes", 3, "bir az gözləyin"], next_step: ["yes", 7, "Sabah saat on ikiyə qədər menecerimiz sizə zəng edəcək"],
        farewell: ["no"], own: ["no"],
      },
    },
    after: { confirm: ["complaint_intent"] },
  },
  {
    id: "film-ai-2", operator: "ai", customer: "Səbinə Quliyeva", phone: "+994551234202", minutesAgo: 120,
    summary: "Sifarişdən başqa rəngdə kreslo gəlib; cavab kəskin oldu, müştəri rəhbəri istədi.",
    topics: ["səhv rəng", "dəyişdirmə"],
    lines: [
      o("Salam, buyurun."),
      c("Salam, boz kreslo sifariş etmişdim, qəhvəyi gətiriblər, dəyişmək istəyirəm."),
      o("Siz özünüz səhv seçmisiniz, mənə niyə deyirsiniz."),
      c("Siz mənimlə belə danışa bilməzsiniz, rəhbərinizi çağırın."),
      o("Rəhbər indi yoxdur, sonra zəng edin."),
      c("Yaxşı, onda sağ olun, çox narazı qaldım."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: -2 }, { turn: 6, mood: -1 }],
      signals: [
        { kind: "rude_language", turn: 3, quote: "Siz özünüz səhv seçmisiniz, mənə niyə deyirsiniz" },
        { kind: "supervisor_requested", turn: 4, quote: "rəhbərinizi çağırın" },
      ],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "medium",
      checklist: { greeting: ["no"], clarified: ["no"], empathy: ["no"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"], own: ["na"] },
    },
  },
  {
    id: "film-ai-3", operator: "ai", customer: "Orxan Babayev", phone: "+994701234203", minutesAgo: 260,
    summary: "Müştəri eyni stolu başqa mağazada ucuz tapıb, sifarişi ləğv etmək istəyir; qarşı təklif verilmədi.",
    topics: ["qiymət", "ləğv"],
    lines: [
      o("Salam, Nümunə Mebel, eşidirəm sizi."),
      c("Salam, mətbəx stolunun qiymətini dəqiqləşdirmək istəyirəm, endirim olacaqmı?"),
      o("Hazırda endirim yoxdur, qiymət saytdakı kimidir."),
      c("Başqa mağazada eyni stol daha ucuzdur, sifarişi ləğv edirəm."),
      o("Aydındır, mağazaya yaxınlaşa bilərsiniz."),
      c("Yaxşı, sabah gələcəm, sağ olun."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: -1 }, { turn: 6, mood: -1 }],
      signals: [{ kind: "leaving_intent", turn: 4, quote: "Başqa mağazada eyni stol daha ucuzdur, sifarişi ləğv edirəm" }],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "high",
      checklist: { greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["na"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"], own: ["na"] },
    },
  },
  {
    id: "film-ai-4", operator: "ai", customer: "Rəşad Nəbiyev", phone: "+994501234204", minutesAgo: 75,
    summary: "Yeni stolun ayağı sınıq gəlib; üzr istənildi, sabaha usta göndərildi, müştəri razı qaldı.",
    topics: ["zədəli mal", "usta"],
    lines: [
      o("Salam, Nümunə Mebel, sizə necə kömək edə bilərəm?"),
      c("Dünən aldığım stolun ayağı sınıq gəlib, bu nə biabırçılıqdır!"),
      o("Üzr istəyirəm, haqlısınız. İndi özüm yoxlayıram, bir dəqiqə gözləyin."),
      c("Yaxşı, gözləyirəm, amma çox əsəbiyəm."),
      o("Sabah saat ondan on ikiyə qədər usta gəlib ayağı pulsuz dəyişəcək."),
      c("Çox sağ olun, bunu gözləmirdim, təşəkkür edirəm!"),
      o("Dəyməz, xoş günlər sizə."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: -1 }, { turn: 6, mood: 2 }],
      signals: [],
      good: [
        { kind: "empathy", turn: 3, quote: "Üzr istəyirəm, haqlısınız" },
        { kind: "ownership", turn: 3, quote: "İndi özüm yoxlayıram" },
        { kind: "next_step", turn: 5, quote: "Sabah saat ondan on ikiyə qədər usta gəlib ayağı pulsuz dəyişəcək" },
      ],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["na"], empathy: ["yes", 3, "Üzr istəyirəm, haqlısınız"],
        hold_warning: ["yes", 3, "bir dəqiqə gözləyin"], next_step: ["yes", 5, "Sabah saat ondan on ikiyə qədər usta gəlib"],
        farewell: ["yes", 7, "xoş günlər sizə"], own: ["yes", 5, "Sabah saat ondan on ikiyə qədər"],
      },
    },
    after: { example: true },
  },
  {
    id: "film-ai-5", operator: "ai", customer: "Leyla Kərimova", phone: "+994551234205", minutesAgo: 15,
    summary: "Nərimanov mağazasının bazar günü iş saatları soruşuldu.",
    topics: ["iş saatları"],
    lines: [
      o("Salam, Nümunə Mebel, buyurun."),
      c("Salam, Nərimanovdakı mağazanız bazar günü işləyirmi, bilmək istəyirdim."),
      o("Bəli, bazar günü saat ondan altıya qədər işləyir."),
      c("Aydındır, çox sağ olun, bazar günü gələcəm."),
      o("Sizi gözləyirik, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: 1 }],
      signals: [], good: [], outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: { greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["na"], empathy: ["na"], hold_warning: ["na"], next_step: ["na"], farewell: ["yes", 5, "xoş günlər"], own: ["na"] },
    },
  },
  {
    id: "film-ai-6", operator: "ai", customer: "", phone: "+994701234206", minutesAgo: 50,
    summary: "Səhv nömrə.", topics: [],
    lines: [o("Salam, Nümunə Mebel."), c("Alo"), c("Səhv düşmüşəm")],
    reading: null,
  },
  {
    id: "film-ai-7", operator: "ai", customer: "Tural Əliyev", phone: "+994501234207", minutesAgo: 400,
    summary: "Şkafın yığılması gecikib; müştəri əvvəl kobud danışdı, sonra sakitləşdi. Usta sabah gələcək.",
    topics: ["yığılma"],
    lines: [
      o("Salam, Nümunə Mebel, sizi dinləyirəm."),
      c("Şkafı yığan usta gəlmədi, siz hamınız yalançısınız, heç nə bacarmırsınız!"),
      o("Başa düşürəm, narahatlığınıza görə üzr istəyirəm. Ustanın vaxtını yoxlayaq."),
      c("Yaxşı, yoxlayın, bəlkə səhv düşüb."),
      o("Bəli, usta sabah saat doqquzda gələcək, sizə mesaj da göndərdik."),
      c("Aydın oldu, sağ olun."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: 0 }, { turn: 6, mood: 0 }],
      signals: [{ kind: "customer_abusive", turn: 2, quote: "siz hamınız yalançısınız, heç nə bacarmırsınız" }],
      good: [{ kind: "empathy", turn: 3, quote: "narahatlığınıza görə üzr istəyirəm" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["yes", 3, "narahatlığınıza görə üzr istəyirəm"],
        hold_warning: ["yes", 3, "Ustanın vaxtını yoxlayaq"], next_step: ["yes", 5, "usta sabah saat doqquzda gələcək"],
        farewell: ["no"], own: ["yes", 5, "usta sabah saat doqquzda gələcək"],
      },
    },
  },

  // Nigar Səfərova — sales. Careful, warm, a good example.
  {
    id: "film-nigar-1", operator: "nigar", customer: "Kamran Hüseynov", phone: "+994501234211", minutesAgo: 95,
    lines: [
      o("Salam, Nümunə Mebel, adım Nigardır, sizə necə kömək edə bilərəm?"),
      c("Salam, keçən həftə aldığım yataq gəldi, amma bir yan taxtası çatışmır. Çox əsəbiləşdim."),
      o("Çox üzr istəyirəm, bu narahatlığı başa düşürəm. Yəni yatağın yan taxtası qutuda yox idi, düz başa düşdüm?"),
      c("Bəli, düzdür, qutuda yoxdur."),
      o("Sifarişinizi yoxlamaq üçün bir dəqiqə gözləyin, xəttdə qalın."),
      o("Tapdım, sifariş nömrəsi on iki min dörd yüz on beşdir. Çatışmayan taxtanı sabah saat on beşə qədər gətirəcəyik."),
      c("Çox yaxşı, sağ olun, belə tez həll edəcəyinizi gözləmirdim."),
      o("Dəyməz, xoş günlər sizə, yenə zəng edin."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: -1 }, { turn: 7, mood: 2 }],
      signals: [],
      good: [
        { kind: "empathy", turn: 3, quote: "Çox üzr istəyirəm, bu narahatlığı başa düşürəm" },
        { kind: "next_step", turn: 6, quote: "Çatışmayan taxtanı sabah saat on beşə qədər gətirəcəyik" },
      ],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, adım Nigardır"], clarified: ["yes", 3, "Yəni yatağın yan taxtası qutuda yox idi, düz başa düşdüm?"],
        empathy: ["yes", 3, "Çox üzr istəyirəm, bu narahatlığı başa düşürəm"], hold_warning: ["yes", 5, "bir dəqiqə gözləyin, xəttdə qalın"],
        next_step: ["yes", 6, "Çatışmayan taxtanı sabah saat on beşə qədər gətirəcəyik"], farewell: ["yes", 8, "xoş günlər sizə"],
        own: ["yes", 6, "sifariş nömrəsi on iki min dörd yüz on beşdir"],
      },
    },
    after: { reviewed: true, example: true },
  },
  {
    id: "film-nigar-2", operator: "nigar", customer: "Günel Rzayeva", phone: "+994551234212", minutesAgo: 60 * 26,
    lines: [
      o("Salam, Nümunə Mebel, Nigar danışır."),
      c("Salam, qonaq otağı üçün künc divan axtarıram, sizdə hansı ölçülər var?"),
      o("Otağınızın ölçüsü nə qədərdir ki, sizə uyğun olanı deyim?"),
      c("Təxminən dörd metrə üç metr."),
      o("Onda iki metr altmışlıq künc divan yaxşı olar, boz və bej rəngdə var. Kataloqu WhatsApp-a göndərim?"),
      c("Bəli, göndərin, baxım."),
      o("İndi göndərirəm. Bu gün saat altıya qədər baxsanız, sabah sizə zəng edib qiyməti dəqiqləşdirərəm."),
      c("Yaxşı, sağ olun."),
      o("Xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }, { turn: 8, mood: 1 }],
      signals: [],
      good: [{ kind: "next_step", turn: 7, quote: "sabah sizə zəng edib qiyməti dəqiqləşdirərəm" }],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, Nigar danışır"], clarified: ["yes", 3, "Otağınızın ölçüsü nə qədərdir"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["yes", 7, "sabah sizə zəng edib qiyməti dəqiqləşdirərəm"],
        farewell: ["yes", 9, "Xoş günlər"], own: ["na"],
      },
    },
    after: { reviewed: true },
  },
  {
    id: "film-nigar-3", operator: "nigar", customer: "Fərid Abbasov", phone: "+994701234213", minutesAgo: 60 * 30,
    lines: [
      o("Salam, Nümunə Mebel, Nigar danışır, buyurun."),
      c("Salam, şkafın çatdırılmasını cümə gününə keçirmək olar? Çərşənbə evdə olmayacam."),
      o("Əlbəttə. Yoxlayım, bir neçə saniyə gözləyin."),
      o("Cümə günü saat ondan on üçə qədər boş vaxt var, sizə yazırammı?"),
      c("Bəli, çox yaxşı."),
      o("Yazdım, sifariş nömrəsi on bir min səkkiz yüz otuzdur, cümə saat ondan on üçə qədər. Başqa sualınız var?"),
      c("Yox, sağ olun."),
      o("Sağ olun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 5, mood: 1 }, { turn: 7, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 6, quote: "cümə saat ondan on üçə qədər" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, Nigar danışır"], clarified: ["no"], empathy: ["na"],
        hold_warning: ["yes", 3, "bir neçə saniyə gözləyin"], next_step: ["yes", 6, "cümə saat ondan on üçə qədər"],
        farewell: ["yes", 8, "xoş günlər"], own: ["yes", 6, "sifariş nömrəsi on bir min səkkiz yüz otuzdur"],
      },
    },
    after: { reviewed: true },
  },
  {
    id: "film-nigar-4", operator: "nigar", customer: "Ülviyyə Məlikova", phone: "+994501234214", minutesAgo: 60 * 50,
    lines: [
      o("Salam, Nümunə Mebel, adım Nigardır."),
      c("Salam, aldığım stullardan biri cırıldayır, qaytarmaq istəyirəm. Artıq ikinci dəfə zəng edirəm."),
      o("Narahatlığa görə üzr istəyirəm. Stul cırıldayır, onu dəyişmək istəyirsiniz, yoxsa pulu qaytarmaq?"),
      c("Dəyişmək istəyirəm, eyni rəngdə."),
      o("Yaxşı, sabah kuryer yenisini gətirib köhnəsini aparacaq, saat on ikiyə qədər."),
      c("Yaxşı, sağ olun."),
      o("Sağ olun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [{ kind: "repeat_contact", turn: 2, quote: "Artıq ikinci dəfə zəng edirəm" }],
      good: [{ kind: "empathy", turn: 3, quote: "Narahatlığa görə üzr istəyirəm" }, { kind: "next_step", turn: 5, quote: "sabah kuryer yenisini gətirib köhnəsini aparacaq" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, adım Nigardır"], clarified: ["yes", 3, "onu dəyişmək istəyirsiniz, yoxsa pulu qaytarmaq?"],
        empathy: ["yes", 3, "Narahatlığa görə üzr istəyirəm"], hold_warning: ["na"],
        next_step: ["yes", 5, "sabah kuryer yenisini gətirib köhnəsini aparacaq"], farewell: ["yes", 7, "xoş günlər"],
        own: ["yes", 5, "saat on ikiyə qədər"],
      },
    },
    after: { reviewed: true, confirm: ["repeat_contact"] },
  },
  {
    id: "film-nigar-5", operator: "nigar", customer: "Samir Vəliyev", phone: "+994551234215", minutesAgo: 60 * 72,
    outbound: true,
    lines: [
      o("Salam, Samir bəy, Nümunə Mebeldən Nigar narahat edir."),
      c("Salam, bəli, eşidirəm, buyurun."),
      o("Sifariş etdiyiniz mətbəx dəsti anbara çatıb. Çatdırılmanı nə vaxt istəyirsiniz?"),
      c("Şənbə günü olar? Həftə içi işdəyəm, evdə heç kim olmur."),
      o("Şənbə saat on birdən on dörde qədər gətirə bilərik. Sifariş nömrəsi on min doqquz yüz əllidir."),
      c("Yaxşı, gözləyirəm."),
      o("Oldu, şənbə görüşərik, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 5, quote: "Şənbə saat on birdən on dörde qədər gətirə bilərik" }],
      outcome: "resolved", hadRequest: false, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Nümunə Mebeldən Nigar narahat edir"], clarified: ["na"], empathy: ["na"], hold_warning: ["na"],
        next_step: ["yes", 5, "Şənbə saat on birdən on dörde qədər gətirə bilərik"], farewell: ["yes", 7, "xoş günlər"],
        own: ["yes", 5, "Sifariş nömrəsi on min doqquz yüz əllidir"],
      },
    },
  },
  {
    id: "film-nigar-6", operator: "nigar", customer: "Nərmin Qasımova", phone: "+994701234216", minutesAgo: 60 * 98,
    lines: [
      o("Salam, Nümunə Mebel, Nigar danışır."),
      c("Salam, divan üçün əlavə yastıq satırsınız?"),
      o("Bəli, divanınızın modeli hansıdır?"),
      c("Milano, boz rəng."),
      o("Milano üçün yastıq var, otuz beş manatdır. Sifariş edək?"),
      c("Yox, hələ fikirləşərəm, sonra zəng edərəm."),
      o("Yaxşı."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 0 }],
      signals: [], good: [], outcome: "resolved", hadRequest: true, confidence: "medium",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, Nigar danışır"], clarified: ["yes", 3, "divanınızın modeli hansıdır?"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["na"], farewell: ["no"], own: ["na"],
      },
    },
    after: {
      reviewed: true,
      dispute: { key: "farewell", note: "Müştəri «sonra zəng edərəm» deyib dərhal telefonu qapadı, sağollaşmağa imkan olmadı.", decide: "accept" },
    },
  },

  // Rauf Qasımov — support. Knows the products, but speaks over customers and goes quiet without saying so.
  {
    id: "film-rauf-1", operator: "rauf", customer: "Elnur Cəfərov", phone: "+994501234221", minutesAgo: 25,
    lines: [
      c("Salam, sifarişim üç gündür gəlməyib, nə vaxt çatacaq?", { gap: 1200 }),
      o("Salam, Nümunə Mebel, Rauf. Bir dəqiqə, sifarişinizi yoxlayıram."),
      c("Mən artıq iki dəfə zəng etmişəm, heç kim kömək etmir, hər dəfə eyni şeyi deyirlər."),
      o("Bir dəqiqə, mən sizə deyirəm, sifariş yoldadır.", { over: 2600 }),
      c("Yolda olduğunu keçən dəfə də demişdiniz, bunu eşitməkdən yoruldum artıq."),
      o("Qulaq asın, kuryer bu gün çıxıb.", { over: 2400 }),
      c("Mənə dəqiq vaxt lazımdır, işdən icazə almalıyam, başa düşürsünüz?"),
      o("Dəqiq vaxtı kuryer özü deyəcək.", { over: 2500 }),
      c("Onda kuryerin nömrəsini verin, özüm zəng edim, belə olmaz."),
      o("Nömrəni verə bilmərəm, indi özüm soruşaram.", { over: 2300 }),
      c("Alo, məni eşidirsiniz?", { gap: 26000 }),
      o("Bəli, kuryer sabah günortaya qədər çatdıracaq."),
      c("Yaxşı, gözləyəcəm."),
    ],
    reading: {
      moods: [{ turn: 1, mood: -1 }, { turn: 3, mood: -2 }, { turn: 5, mood: -2 }, { turn: 7, mood: -1 }, { turn: 9, mood: -1 }, { turn: 11, mood: -1 }, { turn: 13, mood: 0 }],
      signals: [{ kind: "repeat_contact", turn: 3, quote: "Mən artıq iki dəfə zəng etmişəm" }],
      good: [{ kind: "next_step", turn: 12, quote: "kuryer sabah günortaya qədər çatdıracaq" }],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 2, "Salam, Nümunə Mebel, Rauf"], clarified: ["no"], empathy: ["no"], hold_warning: ["no"],
        next_step: ["yes", 12, "kuryer sabah günortaya qədər çatdıracaq"], farewell: ["no"], own: ["no"],
      },
    },
    after: { dispute: { key: "hold_warning", note: "Əvvəlcə bir dəqiqə gözləməsini demişdim, sonra kuryerə zəng etdim." } },
  },
  {
    id: "film-rauf-2", operator: "rauf", customer: "Aytən Səmədova", phone: "+994551234222", minutesAgo: 60 * 20,
    lines: [
      o("Salam, Nümunə Mebel."),
      c("Salam, aldığım komodun çekməcəsi açılmır, nə edim?"),
      o("Çekməcənin altındakı qapağı yoxlamısınız? Bəzən daşınanda bərkidilir."),
      c("Yox, yoxlamamışam."),
      o("Onu yuxarı qaldırın, çekməcə açılacaq."),
      c("Hə, açıldı! Sağ olun."),
      o("Buyurun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 6, mood: 2 }],
      signals: [], good: [{ kind: "ownership", turn: 3, quote: "Çekməcənin altındakı qapağı yoxlamısınız?" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["yes", 3, "Çekməcənin altındakı qapağı yoxlamısınız?"],
        empathy: ["no"], hold_warning: ["na"], next_step: ["na"], farewell: ["yes", 7, "xoş günlər"], own: ["na"],
      },
    },
  },
  {
    id: "film-rauf-3", operator: "rauf", customer: "Vüqar Məmmədli", phone: "+994701234223", minutesAgo: 60 * 44,
    lines: [
      o("Salam, Nümunə Mebel, Rauf."),
      c("Salam, aldığım yataq dəstinin zəmanəti var? Bir ayağı əyilib."),
      o("Zəmanət istehsalçınındır, onlara yazın."),
      c("Necə yəni? Mən sizdən almışam!"),
      o("Bu bizim məsələmiz deyil, zəmanət istehsalçınındır."),
      c("Onda bir daha sizdən heç nə almayacam."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }],
      signals: [
        { kind: "passes_responsibility", turn: 5, quote: "Bu bizim məsələmiz deyil, zəmanət istehsalçınındır" },
        { kind: "leaving_intent", turn: 6, quote: "bir daha sizdən heç nə almayacam" },
      ],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, Rauf"], clarified: ["no"], empathy: ["no"], hold_warning: ["na"],
        next_step: ["no"], farewell: ["no"], own: ["na"],
      },
    },
    after: { confirm: ["passes_responsibility"] },
  },
  {
    id: "film-rauf-4", operator: "rauf", customer: "Lalə Hacıyeva", phone: "+994501234224", minutesAgo: 60 * 70,
    lines: [
      o("Salam, Nümunə Mebel, Rauf danışır."),
      c("Salam, masanın yığılma təlimatını itirmişəm, haradan tapım?"),
      o("Masanın modeli nədir?"),
      c("Oslo, ağ rəng."),
      o("Oslo masasının təlimatını indi WhatsApp-a göndərirəm."),
      c("Çox sağ olun."),
      o("Buyurun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 5, quote: "təlimatını indi WhatsApp-a göndərirəm" }],
      outcome: "resolved", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, Rauf danışır"], clarified: ["yes", 3, "Masanın modeli nədir?"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["yes", 5, "təlimatını indi WhatsApp-a göndərirəm"],
        farewell: ["yes", 7, "xoş günlər"], own: ["na"],
      },
    },
  },
  {
    id: "film-rauf-5", operator: "rauf", customer: "Ramil Əsgərov", phone: "+994551234225", minutesAgo: 60 * 96,
    lines: [
      o("Salam, Nümunə Mebel."),
      c("Salam, divanın parçasını dəyişmək olar? Uşaqlar ləkələyib."),
      o("Olar, amma parça sifarişlə gəlir, iki həftə çəkir.", { over: 2200 }),
      c("İki həftə çoxdur, daha tez olmaz?"),
      o("Yox, olmaz.", { over: 1500 }),
      c("Yaxşı, fikirləşərəm."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: -1 }, { turn: 6, mood: -1 }],
      signals: [], good: [], outcome: "unresolved", hadRequest: true, confidence: "medium",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["na"], hold_warning: ["na"],
        next_step: ["no"], farewell: ["no"], own: ["na"],
      },
    },
  },

  // Aysel Kərimova — sales, new: two calls so far.
  {
    id: "film-aysel-1", operator: "aysel", customer: "Toğrul Novruzov", phone: "+994501234231", minutesAgo: 140,
    lines: [
      o("Salam, Nümunə Mebel, Aysel danışır."),
      c("Salam, ofis üçün on iki stul lazımdır, topdan endirim olur?"),
      o("Bəli, on stuldan çox olanda on faiz endirim var. Hansı modeli istəyirsiniz?"),
      c("Qara rəngdə, oturacağı yumşaq olsun."),
      o("Onda Torino modeli uyğundur. Kommersiya təklifini bu gün saat beşə qədər e-poçtunuza göndərərəm."),
      c("Əla, gözləyirəm."),
      o("Sağ olun, xoş günlər."),
    ],
    reading: {
      moods: [{ turn: 2, mood: 0 }, { turn: 6, mood: 1 }],
      signals: [], good: [{ kind: "next_step", turn: 5, quote: "Kommersiya təklifini bu gün saat beşə qədər e-poçtunuza göndərərəm" }],
      outcome: "next_step", hadRequest: true, confidence: "high",
      checklist: {
        greeting: ["yes", 1, "Salam, Nümunə Mebel, Aysel danışır"], clarified: ["yes", 3, "Hansı modeli istəyirsiniz?"],
        empathy: ["na"], hold_warning: ["na"], next_step: ["yes", 5, "Kommersiya təklifini bu gün saat beşə qədər e-poçtunuza göndərərəm"],
        farewell: ["yes", 7, "xoş günlər"], own: ["na"],
      },
    },
  },
  {
    id: "film-aysel-2", operator: "aysel", customer: "Məryəm Əliyeva", phone: "+994551234232", minutesAgo: 60 * 52,
    lines: [
      o("Salam, Nümunə Mebel."),
      c("Salam, sifariş etdiyim güzgü çatladı gəlib, bu nə işdir?"),
      o("Hə, olur belə şeylər, daşınma zamanı."),
      c("Necə yəni olur? Mən pul vermişəm!"),
      o("Yaxşı, şəkil göndərin, baxarıq."),
      c("Nə vaxt cavab verəcəksiniz?"),
      o("Bilmirəm, menecer baxacaq."),
    ],
    reading: {
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }],
      signals: [{ kind: "rude_language", turn: 3, quote: "Hə, olur belə şeylər, daşınma zamanı" }],
      good: [], outcome: "unresolved", hadRequest: true, confidence: "medium",
      checklist: {
        greeting: ["no"], clarified: ["no"], empathy: ["no"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"], own: ["no"],
      },
    },
    after: { dismiss: ["rude_language"] },
  },
]

// Older calls, analysed last week and reviewed then: what «насколько сигналам можно верить» is counted from.
const OLDER: Script[] = Array.from({ length: 7 }, (_, index): Script => ({
  id: `film-old-${index + 1}`, operator: "ai", customer: "", phone: `+99450123430${index}`, minutesAgo: 60 * 24 * 9 + index * 60 * 9,
  summary: "Çatdırılma gecikib, müştəri şikayət edəcəyini dedi.", topics: ["çatdırılma"],
  lines: [
    o("Salam, Nümunə Mebel, sizə necə kömək edə bilərəm?"),
    c("Salam, şkafım hələ gətirilməyib, həftədir gözləyirəm."),
    o("Sifarişinizi yoxlayıram, bir dəqiqə gözləyin."),
    c("Sabaha qədər gəlməsə, istehlakçı hüquqlarına şikayət yazacam."),
    o("Başa düşürəm, sabah səhər menecer sizə zəng edəcək."),
    c("Yaxşı, gözləyirəm."),
  ],
  reading: {
    moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -1 }],
    signals: [{ kind: "complaint_intent", turn: 4, quote: "istehlakçı hüquqlarına şikayət yazacam" }],
    good: [{ kind: "next_step", turn: 5, quote: "sabah səhər menecer sizə zəng edəcək" }],
    outcome: "next_step", hadRequest: true, confidence: "high",
    checklist: {
      greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["yes", 5, "Başa düşürəm"],
      hold_warning: ["yes", 3, "bir dəqiqə gözləyin"], next_step: ["yes", 5, "sabah səhər menecer sizə zəng edəcək"], farewell: ["no"], own: ["no"],
    },
  },
  after: index === 2 ? { dismiss: ["complaint_intent"] } : { confirm: ["complaint_intent"] },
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
  const startedAt = ago(script.minutesAgo)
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

async function expectOk(outcome: Promise<unknown>, what: string) {
  const value = await outcome
  if (value !== "ok" && !(value && typeof value === "object" && (value as { ok?: unknown }).ok === true)) {
    throw new Error(`${what}: ${JSON.stringify(value)}`)
  }
}

async function main() {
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
